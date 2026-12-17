// Fixed endpoints and model IDs. See docs/snoop-adaptive-providers.md before issuing a tariff.
import { z } from "zod";
import { authorizeWorkersAi, FREE_AUDIO_MODEL, workersAiBinding } from "../workers-ai.server.ts";
import type { Plan } from "./planner.ts";

type Provider = "openai-eu" | "mistral";
type Proposal = { calls: { name: string; args: Record<string, unknown> }[]; reply?: string };
export type Charge = <T>(
  cost: { kind: "stt" | "luna" | "terra" | "llm"; maximum: number; restricted: boolean },
  perform: () => Promise<{ value: T; actual: number; usage: Record<string, number> }>,
) => Promise<T>;

const bounded = (min: number, max: number) => z.number().int().min(min).max(max);
const Contract = z.strictObject({
  revision: z.literal("2026-12-17"),
  expiresAt: z.iso.datetime(),
  usdPerEurFloorPpm: bounded(500000, 1500000),
  spreadBps: bounded(0, 10000),
  taxBps: bounded(0, 10000),
  overheadMicros: bounded(1, 3000000),
  minimumMicros: bounded(0, 3000000),
  stt: z
    .strictObject({
      minimumMs: bounded(0, 600000),
      quantumMs: bounded(1, 600000),
    })
    .nullable(),
  llm: z
    .strictObject({
      provider: z.enum(["openai-eu", "mistral"]),
      framingTokens: bounded(256, 64000),
    })
    .nullable(),
});
type Tariff = z.infer<typeof Contract>;

function fail(code: string): never {
  throw new Error(code);
}
function tariff(purpose: "administrative" | "transcription") {
  try {
    authorizeWorkersAi(purpose);
    const parsed = Contract.parse(JSON.parse(process.env.SNOOP_AI_TARIFF ?? ""));
    // Refuse to start a reservation spanning the end of validity.
    const ttl = Date.parse(parsed.expiresAt) - Date.now();
    if (ttl > 30000 && ttl <= 31 * 86400000) return parsed;
  } catch {
    /* never expose malformed bindings */
  }
  return fail("AI_CONFIG");
}

// USD prices in nanodollars. Round the converted cost upward once, never use floating
// point for the monetary boundary. The contract minimum is in gross micro EUR.
function euros(t: Tariff, nanoUsd: number) {
  const num = BigInt(nanoUsd) * 1000n * BigInt(10000 + t.spreadBps) * BigInt(10000 + t.taxBps);
  const den = BigInt(t.usdPerEurFloorPpm) * 100000000n;
  return t.overheadMicros + Math.max(t.minimumMicros, Number((num + den - 1n) / den));
}

// Canonical PCM only. Refuse compressed streams, alternate chunks, false durations,
// trailing data and non-canonical base64 before contacting any provider.
function inspectClip(audio: string) {
  if (typeof audio !== "string" || audio.length > 640060 || audio.length < 8592) fail("AI_AUDIO");
  let raw: string;
  try {
    raw = atob(audio);
  } catch {
    return fail("AI_AUDIO");
  }
  const size = raw.length - 44;
  const header = new DataView(Uint8Array.from(raw.slice(0, 44), (x) => x.charCodeAt(0)).buffer);
  if (
    size < 6400 ||
    size > 480000 ||
    size % 2 !== 0 ||
    btoa(raw) !== audio ||
    raw.slice(0, 4) !== "RIFF" ||
    header.getUint32(4, true) !== size + 36 ||
    raw.slice(8, 16) !== "WAVEfmt " ||
    header.getUint32(16, true) !== 16 ||
    header.getUint16(20, true) !== 1 ||
    header.getUint16(22, true) !== 1 ||
    header.getUint32(24, true) !== 16000 ||
    header.getUint32(28, true) !== 32000 ||
    header.getUint16(32, true) !== 2 ||
    header.getUint16(34, true) !== 16 ||
    raw.slice(36, 40) !== "data" ||
    header.getUint32(40, true) !== size
  )
    fail("AI_AUDIO");
  // Synthetic silence, a fixed offset or an isolated impulse must not be enough
  // to purchase a transcription by bypassing the frontend gate.
  let low = 32767,
    high = -32768,
    active = 0;
  for (let i = 44; i < raw.length; i += 2) {
    const sample = ((raw.charCodeAt(i) | (raw.charCodeAt(i + 1) << 8)) << 16) >> 16;
    low = Math.min(low, sample);
    high = Math.max(high, sample);
    if (Math.abs(sample) >= 48) active++;
    if (active >= 160 && high - low >= 128) break;
  }
  if (active < 160 || high - low < 128) fail("AI_AUDIO");
  return { bytes: raw.length, durationMs: Math.ceil(size / 32) };
}

// Cancellation while queued is provably unbilled. After dispatch, cancellation
// cannot establish whether the provider charged. Keep that reservation intact.
async function reserved<T>(
  charge: Charge,
  cost: Parameters<Charge>[0],
  signal: AbortSignal | undefined,
  t: Tariff,
  perform: () => Promise<{ value: T; actual: number; usage: Record<string, number> }>,
) {
  signal?.throwIfAborted();
  const stopped = Symbol();
  const out = await charge<T | typeof stopped>(cost, async () => {
    if (signal?.aborted || Date.parse(t.expiresAt) <= Date.now() + 15000)
      return { value: stopped, actual: 0, usage: { requests: 0 } };
    return perform();
  });
  signal?.throwIfAborted();
  if (out === stopped) fail("AI_CONFIG");
  return out;
}

export async function transcribe(
  audio: string,
  charge: Charge,
  signal?: AbortSignal,
): Promise<string> {
  const { bytes, durationMs } = inspectClip(audio);
  const t = tariff("transcription");
  if (!t.stt) fail("AI_CONFIG");
  const { minimumMs, quantumMs } = t.stt;
  const billedMs = Math.ceil(Math.max(minimumMs, durationMs) / quantumMs) * quantumMs;
  const maximum = euros(t, Math.ceil((billedMs * 513000) / 60000));
  let binding;
  try {
    binding = workersAiBinding();
  } catch {
    return fail("AI_CONFIG");
  }
  return reserved(charge, { kind: "stt", maximum, restricted: false }, signal, t, async () => {
    let stop: (() => void) | undefined;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: unknown;
    try {
      result = await Promise.race([
        binding.run(FREE_AUDIO_MODEL, {
          audio,
          task: "transcribe",
          vad_filter: true,
          condition_on_previous_text: false,
        }),
        new Promise<never>((_, reject) => {
          stop = () => reject(new Error());
          timer = setTimeout(stop, 8000);
          signal?.addEventListener("abort", stop, { once: true });
        }),
      ]);
    } catch {
      return fail("AI_UNAVAILABLE");
    } finally {
      clearTimeout(timer);
      if (stop) signal?.removeEventListener("abort", stop);
    }
    const decoded = z.object({ text: z.string().trim().min(1).max(1200) }).safeParse(result);
    if (!decoded.success) fail("AI_RESULT");
    // Cloudflare returns no final invoice. Keep the entire contractual bound.
    return {
      value: decoded.data.text,
      actual: maximum,
      usage: { durationMs, billedMs, bytes, requests: 1 },
    };
  });
}

const rates = {
  luna: { model: "gpt-6-luna", input: 100, write: 125, cached: 10, output: 500 },
  terra: { model: "gpt-6.1-terra", input: 1000, write: 1250, cached: 50, output: 5000 },
  llm: { model: "mistral-small-2603", input: 150, write: 150, cached: 150, output: 600 },
};
const outputLimit = { fast: 256, reason: 640, expert: 1000 };

function modelSpec(plan: Plan, provider: Provider) {
  if (plan.model === "local") fail("AI_LOCAL");
  const kind = provider === "mistral" ? "llm" : plan.model === "expert" ? "terra" : "luna";
  return { kind, price: rates[kind], tokens: outputLimit[plan.model] } as const;
}

function allowedName(name: string) {
  return /^snoop_[a-z0-9_]{1,58}$/.test(name) && name !== "snoop_execute";
}

export function serializePlan(plan: Plan, provider: Provider = "openai-eu"): string {
  const { price, tokens } = modelSpec(plan, provider);
  if (
    !tokens ||
    plan.calls.length ||
    !plan.messages.length ||
    plan.messages.length > 10 ||
    plan.tools.length > 12 ||
    plan.tools.some((t) => !allowedName(t.name))
  )
    fail("AI_LIMIT");
  // Select fields explicitly. Do not spread internal state, permit built-in tools,
  // pass web pages or attach previous response IDs to a model request.
  const input = plan.messages.map(({ role, content }) => ({ role, content }));
  // Defense in depth for sensitive identifiers, independent of domain routing.
  // Never perform an extra provider call to filter the first one.
  if (
    input.some(
      ({ role, content }) =>
        role === "user" &&
        /@|\b(?:iban|password|passwort|contraseña|bearer|session[_ -]?token|passaporto|passport|pasaporte|dni|nie)\b|\d{7,}|\+\d(?:[ -]?\d){7,}/iu.test(
          content,
        ),
    )
  )
    fail("AI_LOCAL");
  const defs = plan.tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
    strict: false,
  }));
  if (provider === "mistral") {
    return JSON.stringify({
      model: price.model,
      messages: input,
      max_tokens: tokens,
      reasoning_effort: "none",
      tools: defs.map((fn) => ({ type: "function", function: fn })),
      stream: false,
    });
  }
  return JSON.stringify({
    model: price.model,
    input,
    max_output_tokens: tokens,
    store: false,
    prompt_cache_options: { mode: "explicit", ttl: "30m" },
    reasoning: {
      effort: plan.model === "fast" ? "none" : plan.model === "reason" ? "low" : "medium",
    },
    service_tier: "default",
    truncation: "disabled",
    tools: defs.map((fn) => ({ type: "function", ...fn })),
  });
}

const count = z.number().int().min(0).max(1000000);
const openAIUsage = z.object({
  input_tokens: count,
  output_tokens: count,
  total_tokens: count,
  input_tokens_details: z.object({
    cached_tokens: count,
    cache_write_tokens: count,
    cache_write_tokens_details: z
      .object({ ttl_30m_tokens: count, ttl_12h_tokens: z.literal(0) })
      .optional(),
  }),
  output_tokens_details: z.object({ reasoning_tokens: count }),
});
const mistralUsage = z.object({
  prompt_tokens: count,
  completion_tokens: count,
  total_tokens: count,
  prompt_tokens_details: z.object({ cached_tokens: count.optional() }).nullish(),
});

function usageOf(provider: Provider, raw: unknown) {
  if (provider === "mistral") {
    const u = mistralUsage.parse(raw);
    return {
      inputTokens: u.prompt_tokens,
      outputTokens: u.completion_tokens,
      total: u.total_tokens,
      cachedTokens: u.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
    };
  }
  const u = openAIUsage.parse(raw);
  const input = u.input_tokens_details;
  if (
    input.cache_write_tokens_details &&
    input.cache_write_tokens_details.ttl_30m_tokens !== input.cache_write_tokens
  )
    fail("AI_UNCERTAIN");
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    total: u.total_tokens,
    cachedTokens: input.cached_tokens,
    cacheWriteTokens: input.cache_write_tokens,
    reasoningTokens: u.output_tokens_details.reasoning_tokens,
  };
}

const toolCall = z.object({
  name: z.string(),
  arguments: z.union([z.string(), z.record(z.string(), z.unknown())]),
});
function proposal(plan: Plan, provider: Provider, raw: unknown): Proposal {
  const calls: Proposal["calls"] = [];
  const seen = new Set<string>();
  function append(item: unknown) {
    const call = toolCall.parse(item);
    if (
      !allowedName(call.name) ||
      !plan.tools.some((t) => t.name === call.name) ||
      calls.length >= 5
    )
      fail("AI_RESULT");
    const data = typeof call.arguments === "string" ? JSON.parse(call.arguments) : call.arguments;
    const json = JSON.stringify(data);
    if (json.length > 4096 || /"(?:__proto__|prototype|constructor)"\s*:/.test(json))
      fail("AI_RESULT");
    const signature = JSON.stringify([call.name, data], (_key, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    );
    if (seen.has(signature)) fail("AI_RESULT");
    seen.add(signature);
    calls.push({ name: call.name, args: z.record(z.string(), z.unknown()).parse(data) });
  }
  let question = "";
  if (provider === "mistral") {
    const { choices } = z
      .object({
        choices: z
          .array(
            z.object({
              finish_reason: z.enum(["tool_calls", "stop"]),
              message: z.object({
                role: z.literal("assistant"),
                content: z.string().nullish(),
                tool_calls: z
                  .array(z.object({ type: z.literal("function"), function: toolCall }))
                  .nullish(),
              }),
            }),
          )
          .length(1),
      })
      .parse(raw);
    const { message, finish_reason } = choices[0];
    for (const c of message.tool_calls ?? []) append(c.function);
    if (Boolean(calls.length) !== (finish_reason === "tool_calls")) fail("AI_RESULT");
    question = message.content?.trim() ?? "";
  } else {
    const { output } = z
      .object({ status: z.literal("completed"), output: z.array(z.unknown()).max(12) })
      .parse(raw);
    for (const item of output) {
      const o = z
        .object({
          type: z.enum(["function_call", "reasoning", "message"]),
          status: z.literal("completed").optional(),
        })
        .parse(item);
      if (o.type === "function_call") append(item);
      if (o.type === "message") {
        const m = z
          .object({
            role: z.literal("assistant"),
            content: z.array(z.object({ type: z.literal("output_text"), text: z.string() })),
          })
          .parse(item);
        question += m.content
          .map((c) => c.text)
          .join("")
          .trim();
      }
    }
  }
  if (calls.length && !question) return { calls };
  if (calls.length || !question.endsWith("?")) fail("AI_RESULT");
  // A model can propose a clarification but cannot speak unchecked facts, confirmations,
  // links or private data. All operative responses come from verified tool results.
  const key = /\b(soci[oa]|member)\b/i.test(question)
    ? "member"
    : /\b(prodotto|producto|product)\b/i.test(question)
      ? "product"
      : /\b(data|fecha|date|periodo|period)\b/i.test(question)
        ? "date"
        : "intent";
  const prompts = {
    it: {
      member: "Quale socio intendi?",
      product: "Quale prodotto intendi?",
      date: "Per quale periodo?",
      intent: "Puoi precisare la richiesta?",
    },
    es: {
      member: "¿A qué socio te refieres?",
      product: "¿A qué producto te refieres?",
      date: "¿Para qué periodo?",
      intent: "¿Puedes precisar la petición?",
    },
    en: {
      member: "Which member do you mean?",
      product: "Which product do you mean?",
      date: "Which period?",
      intent: "Could you clarify your request?",
    },
  };
  return { calls: [], reply: prompts[plan.state.language][key] };
}

async function post(url: string, key: string, body: string, signal?: AbortSignal) {
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
        : AbortSignal.timeout(10000),
      redirect: "error",
      cache: "no-store",
    });
    if (!r.ok || !r.body) fail("AI_UNAVAILABLE");
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let data = "",
      size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 65536) {
        await reader.cancel();
        fail("AI_UNAVAILABLE");
      }
      data += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(data + decoder.decode()) as unknown;
  } catch {
    return fail("AI_UNAVAILABLE");
  }
}

export async function infer(plan: Plan, charge: Charge, signal?: AbortSignal): Promise<Proposal> {
  const t = tariff("administrative");
  if (!t.llm) fail("AI_CONFIG");
  const { provider, framingTokens } = t.llm;
  const mistral = provider === "mistral";
  const key = mistral ? process.env.SNOOP_MISTRAL_KEY : process.env.SNOOP_OPENAI_EU_KEY;
  if (!key?.trim()) fail("AI_CONFIG");
  const url = mistral
    ? "https://api.mistral.ai/v1/chat/completions"
    : "https://eu.api.openai.com/v1/responses";
  const { price, tokens, kind } = modelSpec(plan, provider);
  const body = serializePlan(plan, provider);
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > 24576) fail("AI_LIMIT");
  // Contract must cover tokenizer expansion and provider-added wrappers beyond wire bytes.
  // Never rely on the planned 508-token average. All output, including thinking, is capped.
  const maxInput = bytes + framingTokens;
  const cost = (n: number) => euros(t, mistral ? n : Math.ceil((n * 11) / 10));
  const maximum = cost(maxInput * price.write + tokens * price.output);
  const raw = await reserved(
    charge,
    { kind, maximum, restricted: plan.model === "expert" },
    signal,
    t,
    async () => {
      const result = await post(url, key, body, signal);
      try {
        const data = z
          .object({
            model: z.literal(price.model),
            usage: z.unknown(),
            service_tier: z.literal("default").optional(),
          })
          .parse(result);
        const { total, ...usage } = usageOf(provider, data.usage);
        const {
          inputTokens: i,
          cacheWriteTokens: w,
          cachedTokens: c,
          outputTokens: o,
          reasoningTokens: r,
        } = usage;
        if (!i || i > maxInput || o > tokens || i + o !== total || r > o || c + w > i)
          fail("AI_UNCERTAIN");
        const actual = cost(
          (i - w - c) * price.input + w * price.write + c * price.cached + o * price.output,
        );
        if (actual > maximum) fail("AI_UNCERTAIN");
        return { value: result, actual, usage: { ...usage, requests: 1, bytes } };
      } catch {
        return fail("AI_UNCERTAIN");
      }
    },
  );
  // A billed but malformed call still settled at measured usage. Never auto-replay.
  try {
    return proposal(plan, provider, raw);
  } catch {
    return fail("AI_RESULT");
  }
}
