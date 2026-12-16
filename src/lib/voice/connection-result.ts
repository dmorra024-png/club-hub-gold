// Stable error codes only. Do not send raw provider HTTP bodies, tokens or instructions to the UI.
export function providerRejection(status: number) {
  if (status === 401 || status === 403) return "PROVIDER_CONFIGURATION";
  if (status === 402) return "PROVIDER_PAYMENT_REQUIRED";
  if (status === 429) return "PROVIDER_RATE_LIMIT";
  return "PROVIDER_UNAVAILABLE";
}
export function connectionNotice(code: string) {
  switch (code) {
    case "AUTH_FORBIDDEN":
      return "PERMISSION_DENIED";
    case "AUTH_FAILED":
    case "SESSION_EXPIRED":
    case "AUTH_REQUIRED":
    case "AUTH_INVALID":
      return "expired";
    case "VOICE_BUDGET_EXHAUSTED":
      return "clubBudget";
    case "PROVIDER_RATE_LIMIT":
      return "providerRate";
    case "PROVIDER_PAYMENT_REQUIRED":
      return "providerCredit";
    case "PROVIDER_CONFIGURATION":
      return "providerKey";
    case "SESSION_LIMIT":
    case "VOICE_SESSION_BUSY":
      return "sessionBusy";
    case "VOICE_LEASE_EXPIRED":
    case "VOICE_USAGE_UNAVAILABLE":
    case "VOICE_USAGE_INVALID":
    case "VOICE_USAGE_CONFIG_REQUIRED":
      return "meter";
    case "VOICE_RESUME_INVALID":
      return "resumeExpired";
    case "AUTH_UNAVAILABLE":
    case "CATALOG_UNAVAILABLE":
    case "AUTH_CONFIG":
      return "technical";
    case "INVALID_VOICE_RESPONSE":
    case "GERVIS_UNAVAILABLE":
      return "invalidResponse";
    default:
      return code.startsWith("PROVIDER_") ? "providerDown" : "offline";
  }
}
