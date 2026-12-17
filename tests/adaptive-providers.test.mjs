// Protocol and accounting fixtures only. No provider, external network or real keys.
import { describe, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { infer, transcribe, serializePlan } from "../src/lib/adaptive/providers.server.ts";
import { withSnoopWorkersAi } from "../src/lib/workers-ai.server.ts";
import { audioWav } from "../src/lib/adaptive/audio.ts";

describe("adaptive voice adapters, scoped provider fixtures", () => {
  const tone = (n) => audioWav(Float32Array.from({ length: n }, (_, i) => 0.05 * Math.sin(i / 8)));
  const clip = tone(3200);
  const tool = {
    name: "snoop_workspace",
    description: "Inspect",
    parameters: { type: "object", properties: {} },
  };
  const plan = {
    model: "fast",
    state: { language: "it", private: "omit" },
    messages: [{ role: "user", content: "Ispeziona" }],
    tools: [tool],
    calls: [],
  };
  const contract = {
    revision: "2026-12-17",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    usdPerEurFloorPpm: 1000000,
    spreadBps: 0,
    taxBps: 0,
    overheadMicros: 3,
    minimumMicros: 0,
    stt: { minimumMs: 10000, quantumMs: 1000 },
    llm: { provider: "openai-eu", framingTokens: 512 },
  };
  const env = {
    SNOOP_AI_TARIFF: JSON.stringify(contract),
    SNOOP_OPENAI_EU_KEY: "test-key",
    SNOOP_MISTRAL_KEY: "test-alt",
    AI_EXTERNAL_PROCESSING_ENABLED: "true",
    AI_PERSONAL_DATA_PROCESSING_ENABLED: "true",
    AI_VOICE_PROCESSING_ENABLED: "true",
    AI_VOICE_ONLY: "false",
    AI_CF_TRANSCRIBE_MODEL: "",
    AI_CF_TEXT_MODEL: "",
  };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const save = globalThis.fetch;
  let sent, held, settled, respond;
  beforeEach(() => {
    Object.assign(process.env, env);
    sent = [];
    held = [];
    settled = [];
    respond = () => Response.json(frame());
    globalThis.fetch = async (url, options) => {
      sent.push({ url, options, body: JSON.parse(options.body) });
      return respond();
    };
  });
  afterEach(() => {
    globalThis.fetch = save;
    for (const [k, v] of Object.entries(before))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  function config(change) {
    process.env.SNOOP_AI_TARIFF = JSON.stringify({ ...contract, ...change });
  }
  async function charge(cost, perform) {
    held.push(cost);
    assert.equal(sent.length, held.length - 1);
    try {
      const result = await perform();
      settled.push(result);
      return result.value;
    } catch (error) {
      settled.push({ actual: cost.maximum, uncertain: true });
      throw error;
    }
  }
  const audio = (
    audio = clip,
    run = async (model, input) => {
      sent.push({ model, input });
      return { text: " Pronto " };
    },
  ) =>
    withSnoopWorkersAi({ SNOOP_RESOURCE_NAMESPACE: "snoop-pilot", SNOOP_AI: { run } }, () =>
      transcribe(audio, charge),
    );
  function frame() {
    return {
      model: "gpt-6-luna",
      service_tier: "default",
      status: "completed",
      usage: {
        input_tokens: 500,
        output_tokens: 100,
        total_tokens: 600,
        input_tokens_details: {
          cached_tokens: 100,
          cache_write_tokens: 100,
          cache_write_tokens_details: { ttl_30m_tokens: 100, ttl_12h_tokens: 0 },
        },
        output_tokens_details: { reasoning_tokens: 50 },
      },
      output: [
        {
          type: "function_call",
          name: "snoop_workspace",
          arguments: '{"operation":"form_status"}',
        },
      ],
    };
  }

  test("unverified tariff, missing processor permission and stale FX never reserve or call", async () => {
    for (const bad of [
      { revision: "bad" },
      { expiresAt: "2026-01-01T00:00:00Z" },
      { expiresAt: new Date(Date.now() + 32 * 86400000).toISOString() },
      { overheadMicros: 0 },
      { unknown: "1" },
      { usdPerEurFloorPpm: 0 },
      { taxBps: -1 },
    ]) {
      config(bad);
      await assert.rejects(infer(plan, charge), /AI_CONFIG/);
      await assert.rejects(audio(), /AI_CONFIG/);
    }
    config({ llm: null, stt: null });
    await assert.rejects(audio(), /AI_CONFIG/);
    await assert.rejects(infer(plan, charge), /AI_CONFIG/);
    config({});
    process.env.AI_VOICE_ONLY = "true";
    process.env.AI_VOICE_PROCESSING_ENABLED = "false";
    await assert.rejects(infer(plan, charge), /AI_CONFIG/);
    await assert.rejects(audio(), /AI_CONFIG/);
    assert.equal(held.length + sent.length, 0);
  });
  test("STT bills verified minimum, rounds upward, auto language and local VAD support", async () => {
    assert.equal(await audio(), "Pronto");
    assert.deepEqual(held, [{ kind: "stt", restricted: false, maximum: 89 }]);
    assert.equal(settled[0].actual, 89);
    assert.deepEqual(settled[0].usage, {
      durationMs: 200,
      billedMs: 10000,
      bytes: 6444,
      requests: 1,
    });
    assert.deepEqual(sent[0], {
      model: "@cf/openai/whisper-large-v3-turbo",
      input: {
        task: "transcribe",
        audio: clip,
        condition_on_previous_text: false,
        vad_filter: true,
      },
    });
    await audio(tone(240000));
    assert.equal(settled[1].usage.billedMs, 15000);
    assert.equal(settled[1].actual, 132);
  });
  test("forged, truncated, too short and oversize WAV clips are denied before reservation", async () => {
    const impulse = new Float32Array(3200);
    await assert.rejects(audio(audioWav(impulse)), /AI_AUDIO/);
    impulse[32] = 1;
    await assert.rejects(audio(audioWav(impulse)), /AI_AUDIO/);
    const raw = Buffer.from(clip, "base64");
    for (const i of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
      const forged = Buffer.from(raw);
      forged[i] ^= 1;
      await assert.rejects(audio(forged.toString("base64")), /AI_AUDIO/);
    }
    for (const value of [
      "xxx",
      clip + "=",
      clip.slice(0, -4),
      clip.repeat(80),
      Buffer.concat([raw, Buffer.from("data")]).toString("base64"),
    ])
      await assert.rejects(audio(value), /AI_AUDIO/);
    assert.equal(held.length + sent.length, 0);
  });
  test("reservation denied, local turns or hidden tool dispatch cannot buy inference", async () => {
    await assert.rejects(
      infer(plan, async () => {
        throw Error("denied");
      }),
      /denied/,
    );
    for (const p of [
      { model: "local" },
      { messages: [{ role: "user", content: "X".repeat(25000) }] },
      { calls: [{}] },
      { tools: [{ ...tool, name: "snoop_execute" }] },
    ])
      await assert.rejects(infer({ ...plan, ...p }, charge), /AI_LIMIT|AI_LOCAL/);
    assert.equal(held.length + sent.length, 0);
  });
  test("Luna pins endpoint and standard price. Reasoning and cache writes count only once", async () => {
    const proposal = await infer(plan, charge);
    assert.deepEqual(proposal, {
      calls: [{ name: "snoop_workspace", args: { operation: "form_status" } }],
    });
    const { body, url, options } = sent[0];
    assert.equal(url, "https://eu.api.openai.com/v1/responses");
    assert.equal(options.redirect, "error");
    assert.equal(options.body.includes("omit"), false);
    assert.equal(body.model, "gpt-6-luna");
    assert.equal(body.store, false);
    assert.equal(body.prompt_cache_options.mode, "explicit");
    assert.equal(body.service_tier, "default");
    assert.equal(body.max_output_tokens, 256);
    assert.equal(body.reasoning.effort, "none");
    assert.equal(held[0].kind, "luna");
    assert.equal(
      held[0].maximum,
      3 + Math.ceil(((125 * (Buffer.byteLength(options.body) + 512) + 256 * 500) * 11) / 10000),
    );
    assert.equal(settled[0].actual, 106);
    assert.equal(settled[0].usage.reasoningTokens, 50);
    assert.equal(settled[0].usage.outputTokens, 100);
    assert.equal(JSON.parse(serializePlan({ ...plan, model: "reason" })).reasoning.effort, "low");
  });
  test("Terra restricted, with VAT, FX and card costs rounded only upwards", async () => {
    config({ usdPerEurFloorPpm: 950000, spreadBps: 200, taxBps: 2100 });
    respond = () => Response.json({ ...frame(), model: "gpt-6.1-terra" });
    await infer({ ...plan, model: "expert" }, charge);
    assert.equal(held[0].kind, "terra");
    assert.equal(held[0].restricted, true);
    assert.equal(sent[0].body.max_output_tokens, 1000);
    assert.equal(settled[0].actual, 3 + Math.ceil((930 * 1.1 * 1.02 * 1.21) / 0.95));
  });
  test("uncertain bill retains reserve for malformed usage, wrong tier, timeout and quota. No retries", async () => {
    const noUsage = frame();
    delete noUsage.usage;
    const badUsage = frame();
    badUsage.usage.total_tokens = 601;
    const high = frame();
    Object.assign(high.usage, { output_tokens: 257, total_tokens: 757 });
    const long = frame();
    long.usage.input_tokens_details.cache_write_tokens_details.ttl_12h_tokens = 1;
    for (const x of [
      noUsage,
      badUsage,
      high,
      long,
      { ...frame(), service_tier: "fast" },
      { ...frame(), model: "other" },
      503,
      429,
      "network",
    ]) {
      respond = () => {
        if (x === "network") throw Error("private provider error");
        return typeof x === "number" ? new Response("private", { status: x }) : Response.json(x);
      };
      await assert.rejects(infer(plan, charge), /AI_UNAVAILABLE|AI_UNCERTAIN/);
      assert.equal(sent.length, held.length);
      assert.equal(settled.at(-1).actual, held.at(-1).maximum);
    }
    assert.equal(sent.length, 9);
  });
  test("never forward provider claims, unknown tools or prototype keys as commands", async () => {
    const item = frame().output[0],
      message = {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Ho ricevuto 12 €." }],
      };
    for (const output of [
      [{ ...item, name: "snoop_execute" }],
      [{ ...item, name: "snoop_workspace2" }],
      [{ ...item, arguments: '{"a":{"__proto__":{}}}' }],
      [message],
      [item, message],
      Array(5).fill(item),
      [
        { ...item, arguments: '{"b":2,"a":1}' },
        { ...item, arguments: '{"a":1,"b":2}' },
      ],
    ]) {
      respond = () => Response.json({ ...frame(), output });
      await assert.rejects(infer(plan, charge), /AI_RESULT/);
      assert.equal(settled.at(-1).actual, 106);
    }
    message.content[0].text = "Quale socio ha pagato 101 euro?";
    respond = () => Response.json({ ...frame(), output: [message] });
    assert.deepEqual(await infer(plan, charge), { calls: [], reply: "Quale socio intendi?" });
  });
  test("opt-in Mistral function calls use the second adapter, one provider per turn", async () => {
    config({ llm: { provider: "mistral", framingTokens: 512 } });
    respond = () =>
      Response.json({
        model: "mistral-small-2603",
        usage: { prompt_tokens: 200, completion_tokens: 10, total_tokens: 210 },
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              tool_calls: [
                { type: "function", function: { name: "snoop_workspace", arguments: { a: 1 } } },
              ],
            },
          },
        ],
      });
    assert.deepEqual(await infer(plan, charge), {
      calls: [{ name: "snoop_workspace", args: { a: 1 } }],
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "https://api.mistral.ai/v1/chat/completions");
    assert.equal(sent[0].body.model, "mistral-small-2603");
    assert.equal(sent[0].body.reasoning_effort, "none");
    assert.equal(settled[0].actual, 39);
  });

  test("sensitive identifiers do not leave the server even when planning was bypassed", async () => {
    for (const content of ["ana@invalid.test", "Use password x", "DNI E123", "+34 601 000 0 00"]) {
      await assert.rejects(
        infer({ ...plan, messages: [{ role: "user", content }] }, charge),
        /AI_LOCAL/,
      );
    }
    assert.equal(held.length + sent.length, 0);
  });
  test("cancellation during reservation spends zero and never starts network", async () => {
    const c = new AbortController();
    const stop = async (cost, perform) => {
      c.abort();
      return charge(cost, perform);
    };
    await assert.rejects(infer(plan, stop, c.signal), { name: "AbortError" });
    assert.equal(sent.length, 0);
    assert.equal(held.length, 1);
    assert.equal(settled[0].actual, 0);
    assert.deepEqual(settled[0].usage, { requests: 0 });
    await assert.rejects(infer(plan, charge, c.signal), { name: "AbortError" });
    assert.equal(held.length, 1);
  });
  test("cancellation in flight does not release an uncertain hold", async () => {
    const c = new AbortController();
    respond = () => {
      c.abort();
      sent.at(-1).options.signal.throwIfAborted();
    };
    await assert.rejects(infer(plan, charge, c.signal), /AI_UNAVAILABLE/);
    assert.equal(sent.length, 1);
    assert.equal(settled[0].actual, held[0].maximum);
  });

  // Real service adapter and charge wrapper with isolated RPC receipts.
  async function turn(mode = "F") {
    const { beginTurn } = await import("../src/lib/adaptive/charge.server.ts");
    const calls = [];
    const meter = await beginTurn(
      {
        async rpc(name, input) {
          calls.push({ name, input });
          const data =
            name === "snoop_ai_reserve"
              ? { allowed: true, mode, requestId: input.p_id, maximum: input.p_max }
              : true;
          return { data, error: null };
        },
      },
      { clubId: crypto.randomUUID(), userId: crypto.randomUUID() },
      crypto.randomUUID(),
      mode,
      { turn: 42, web: null },
    );
    return { calls, meter };
  }
  test("real turn accounting reserves before dispatch, settles validated counts, no raw content", async () => {
    const { calls, meter } = await turn();
    let order = "";
    respond = () => {
      order = calls.map((c) => c.name).join(" ");
      return Response.json(frame());
    };
    await infer(plan, meter.charge);
    assert.equal(order, "snoop_ai_reserve snoop_ai_settle snoop_ai_reserve");
    assert.equal(calls.length, 4);
    const grant = calls.at(-2).input,
      receipt = calls.at(-1).input;
    assert.equal(grant.p_kind, "luna");
    assert.equal(receipt.p_id, grant.p_id);
    assert.equal(receipt.p_actual, 106);
    assert.equal(receipt.p_usage.cacheWriteTokens, 100);
    assert.equal(JSON.stringify(receipt).includes("Ispeziona"), false);
  });
  test("S refuses expert mode before dispatch and preserves uncertain fast reservations", async () => {
    const { calls, meter } = await turn("S");
    await assert.rejects(infer({ ...plan, model: "expert" }, meter.charge), /AI_SAVING/);
    assert.equal(sent.length, 0);
    respond = () => Response.json({ ...frame(), usage: null });
    await assert.rejects(infer(plan, meter.charge), /AI_UNCERTAIN/);
    assert.equal(sent.length, 1);
    assert.equal(calls.at(-1).input.p_actual, null);
  });
});
