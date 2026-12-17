import type { TurnState } from "./planner.ts";
import type { VoiceLanguage } from "../gervis-snoop/voice-copy.ts";
import type { ConversationProposalValue } from "../snoop-conversation.ts";
import type { OrderRequest } from "../voice/order-draft.ts";
import type { workspaceArgs } from "../gervis-snoop/session-tools.ts";
import type { z } from "zod";
export type Action =
  | { type: "draft"; proposal: ConversationProposalValue }
  | { type: "workspace"; query: z.infer<typeof workspaceArgs> }
  | { type: "translator"; source: VoiceLanguage; target: VoiceLanguage }
  | { type: "order"; request: OrderRequest }
  | { type: "message"; text: string; silent?: boolean; links?: string[]; clarify?: boolean }
  | { type: "stop" };
export type Result = { state: TurnState; actions: Action[]; words: string; localOnly?: boolean };
export function line(language: VoiceLanguage, it: string, es: string, en: string) {
  return { it, es, en }[language];
}
export function issue(language: VoiceLanguage, reason: unknown) {
  const say = (it: string, es: string, en: string) => line(language, it, es, en);
  const code = reason instanceof Error ? reason.message : "";
  if (/FORBIDDEN|PERMISSION|UNAUTHORIZED/.test(code))
    return say(
      "Manca il permesso per questa richiesta.",
      "Falta el permiso para esta solicitud.",
      "Permission is required for this request.",
    );
  if (code === "DRAFT_BUSY")
    return say(
      "Hai una bozza aperta. Controllala prima di uscire.",
      "Hay un borrador abierto. Revísalo antes de salir.",
      "You have an open draft. Review it before leaving.",
    );
  if (/STALE|SUPERSEDED/.test(code))
    return say(
      "La schermata è cambiata. Controlla la bozza.",
      "Ha cambiado la pantalla. Revisa el borrador.",
      "The screen changed. Check the draft.",
    );
  if (/AI_SAVING|AI_LOCAL|AI_LIMIT/.test(code))
    return say(
      "Disponibili i comandi locali e i moduli manuali.",
      "Puedes usar los comandos locales y los formularios.",
      "Local commands and manual forms are available.",
    );
  if (/AI_CONFIG|AI_UNAVAILABLE/.test(code))
    return say(
      "Servizio non disponibile. La bozza resta aperta.",
      "Servicio no disponible. El borrador sigue abierto.",
      "Service unavailable. The draft stays open.",
    );
  if (/AMBIGUOUS|AI_RESULT|AI_AUDIO|ARGUMENT|INVALID|CLARIFY/.test(code))
    return say(
      "Puoi precisare la richiesta?",
      "¿Puedes concretar la solicitud?",
      "Could you clarify the request?",
    );
  return say(
    "Non posso verificare l’esito. Controlla la schermata.",
    "No puedo verificar el resultado. Revisa la pantalla.",
    "I can’t verify the result. Check the screen.",
  );
}
