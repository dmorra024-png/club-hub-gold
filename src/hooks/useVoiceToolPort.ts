import { useCommittedEffect } from "./useCommittedEffect";
import { useRef } from "react";
import { useAuth } from "./useAuth";
import { applicationPorts, voiceOwner, type VoicePort } from "@/lib/voice/application-ports";
/** Route-owned capabilities, not selectors or synthetic button clicks. */
export function useVoiceToolPort(name: string, handlers: VoicePort, registrationKey = name) {
  const { user, access, accessError } = useAuth();
  const latest = useRef(handlers);
  useCommittedEffect(() => {
    latest.current = handlers;
  });
  const owner =
    user && access.clubId && access.status === "active" && !accessError
      ? voiceOwner(user.id, access.clubId)
      : null;
  useCommittedEffect(() => {
    if (!owner) return;
    const port: VoicePort = {
      order: handlers.order ? (request) => latest.current.order!(request) : undefined,
      documentCheck: handlers.documentCheck ? () => latest.current.documentCheck?.() : undefined,
      manualChecks: handlers.manualChecks ? () => latest.current.manualChecks!() : undefined,
      choose: handlers.choose ? (n) => latest.current.choose!(n) : undefined,
      reveal: handlers.reveal ? (names) => latest.current.reveal!(names) : undefined,
      ready: () => latest.current.ready?.() ?? true,
      fieldCapabilities: handlers.fieldCapabilities ? (patch) => latest.current.fieldCapabilities!(patch) : undefined,
      refresh: handlers.refresh ? () => latest.current.refresh?.() : undefined,
      stageStock: handlers.stageStock ? (name, delta) => latest.current.stageStock?.(name, delta) ?? false : undefined,
      baseline: handlers.baseline ? () => latest.current.baseline!() : undefined,
      snapshot: () => {
        if (!latest.current.snapshot) throw Error("SNOOP_FORM_UNAVAILABLE");
        return latest.current.snapshot();
      },
      patch: (value) => {
        if (!latest.current.patch) throw Error("SNOOP_FORM_UNAVAILABLE");
        latest.current.patch(value);
      },
      open: (target, query) => {
        if (!latest.current.open) throw Error("SNOOP_FORM_UNAVAILABLE");
        latest.current.open(target, query);
      },
      search: (query) => {
        if (!latest.current.search) throw Error("SNOOP_FORM_UNAVAILABLE");
        return latest.current.search(query);
      },
    };
    return applicationPorts.register(owner, name, port);
  }, [owner, name, registrationKey]);
}
