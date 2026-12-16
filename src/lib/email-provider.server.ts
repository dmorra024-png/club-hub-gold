import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export class WebhookError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function verifyWebhookRequest<T = unknown>({
  req,
  secret,
  parser,
}: {
  req: Request;
  secret?: string;
  parser?: (body: string) => T;
}) {
  if (!secret || secret.length < 32)
    throw new WebhookError(
      "missing_secret",
      "EMAIL_WEBHOOK_SECRET must contain at least 32 characters",
    );
  const timestamp = req.headers.get("x-clubhub-timestamp");
  if (!timestamp) throw new WebhookError("missing_timestamp", "Missing timestamp");
  if (!/^\d{10}$/.test(timestamp))
    throw new WebhookError("invalid_timestamp", "Timestamp must be Unix seconds");
  if (Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000)
    throw new WebhookError("stale_timestamp", "Expired timestamp");
  const reader = req.body?.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  if (reader) {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1_048_576) {
        await reader.cancel();
        throw new WebhookError("body_too_large", "Body exceeds limit");
      }
      chunks.push(value);
    }
  }
  const body = Buffer.concat(chunks).toString("utf8");
  const signature = req.headers.get("x-clubhub-signature") ?? "";
  const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
  if (
    !/^sha256=[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    throw new WebhookError("invalid_signature", "Invalid signature");
  try {
    return { body, timestamp, payload: parser ? parser(body) : (JSON.parse(body) as T) };
  } catch {
    throw new WebhookError("invalid_payload", "Invalid webhook payload");
  }
}

export function parseEmailWebhookPayload(body: string) {
  return z
    .object({
      version: z.literal("1"),
      type: z.string().min(1),
      run_id: z.string().min(1),
      data: z.record(z.string(), z.unknown()),
    })
    .parse(JSON.parse(body));
}

export class EmailAPIError extends Error {
  status: number;
  retryAfterSeconds: number | null;
  constructor(status: number, retryAfterSeconds: number | null) {
    super(`Email provider request failed (${status})`);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function sendProviderEmail(
  payload: {
    to: string;
    from: string;
    subject: string;
    html: string;
    text: string;
    idempotency_key?: string;
    unsubscribe_token?: string;
    [key: string]: unknown;
  },
  options: { apiKey: string; from?: string; endpoint?: string },
) {
  const endpoint = new URL(
    options.endpoint || process.env.EMAIL_API_URL || "https://api.resend.com/emails",
  );
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  if (
    (endpoint.protocol !== "https:" && !(local && endpoint.protocol === "http:")) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error("EMAIL_API_URL must be HTTPS");
  const from = options.from || process.env.EMAIL_FROM;
  if (!from || !options.apiKey) throw new Error("Configure EMAIL_FROM and EMAIL_API_KEY");
  if (!payload.idempotency_key) throw new Error("Email idempotency key required");
  const response = await fetch(endpoint, {
    method: "POST",
    // Cloudflare Workers rejects redirect:"error" with TypeError before any network I/O.
    // manual ensures redirect responses never forward credentials to another origin.
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": payload.idempotency_key,
    },
    body: JSON.stringify({
      from,
      to: [payload.to],
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      ...(payload.attachments ? { attachments: payload.attachments } : {}),
    }),
  });
  // Treat all redirects as failures and do not follow Location with the bearer key.
  if (!response.ok || (response.status >= 300 && response.status < 400)) {
    const retry = Number(response.headers.get("retry-after"));
    throw new EmailAPIError(
      response.status,
      Number.isFinite(retry) && retry > 0 ? Math.min(retry, 3600) : null,
    );
  }
  const result = (await response.json()) as { id?: unknown };
  if (typeof result.id !== "string" || !result.id)
    throw new Error("Email provider returned no message ID");
  return { success: true, message_id: result.id };
}


/** Mailjet v3.1 transactional sender. Dedicated provider-specific secrets.
 * Do not accept endpoints from environment or forward credentials on redirects.
 * Resend remains untouched until the operator explicitly configures Mailjet.
 */
export async function sendMailjetEmail(
  payload: { to: string; subject: string; html: string; text: string },
  options: { apiKey: string; secretKey: string; from: string },
) {
  if (!options.apiKey || !options.secretKey || !options.from)
    throw new Error("Mailjet credentials and verified sender are required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(options.from))
    throw new Error("Mailjet sender must be a verified email address");
  const credentials = Buffer.from(options.apiKey + ":" + options.secretKey).toString("base64");
  const response = await fetch("https://api.mailjet.com/v3.1/send", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: "Basic " + credentials,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      Messages: [{
        From: { Email: options.from, Name: "SNOOP Socio" },
        To: [{ Email: payload.to }],
        Subject: payload.subject,
        HTMLPart: payload.html,
        TextPart: payload.text,
      }],
    }),
  });
  if (!response.ok) {
    const retry = Number(response.headers.get("retry-after"));
    throw new EmailAPIError(
      response.status,
      Number.isFinite(retry) && retry > 0 ? Math.min(retry, 3600) : null,
    );
  }
  const data = (await response.json()) as {
    Messages?: Array<{Status?: unknown;To?: Array<{MessageID?: unknown}>}>;
  };
  const accepted = data?.Messages?.[0];
  const messageId = accepted?.To?.[0]?.MessageID;
  if (data?.Messages?.length !== 1 || accepted?.Status !== "success" ||
      (typeof messageId !== "number" && typeof messageId !== "string") ||
      !String(messageId))
    throw new Error("Mailjet did not confirm message acceptance");
  return { success: true, message_id: String(messageId) };
}
