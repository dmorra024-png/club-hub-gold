import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  documentProbe,
  documentVerdict,
  type DocumentCheck,
} from "@/lib/gervis-snoop/document-check";

export const documentNotice: Record<DocumentCheck, string> = {
  checking: "Comprobando si el documento ya existe…",
  duplicate: "Este documento ya está registrado en el club. Revisa la ficha antes de continuar.",
  no_match: "Sin coincidencias en el club. Vuelve a comprobar el documento antes de guardar.",
  forbidden: "No tienes permiso para comprobar documentos en este club.",
  unavailable:
    "No se pudo comprobar el documento. La validación al guardar sigue siendo obligatoria.",
};

/** Only active on a dictated DNI/NIE. Abort on edit, account switch or unmount.
 * No document goes into a query string, log, conversation snapshot or local storage.
 */
export function useVoiceDocumentCheck(actor: string, club: string, number: string) {
  const [last, setLast] = useState<{
    actor: string;
    club: string;
    number: string;
    status: DocumentCheck;
  }>();
  const valid = !!actor && !!documentProbe(club, number);
  useEffect(() => {
    const probe = documentProbe(club, number);
    setLast(undefined);
    if (!actor || !probe) return;
    let live = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const debounce = setTimeout(async () => {
      let status: DocumentCheck = "unavailable";
      try {
        const { data, error } = await supabase
          .rpc("snoop_member_import", probe)
          .abortSignal(controller.signal);
        status = documentVerdict(probe.p_rows[0], data, error);
      } catch {
        // Surface a technical failure separately from an authorization denial.
      } finally {
        clearTimeout(timeout);
        if (live) setLast({ actor, club, number, status });
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(debounce);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [actor, club, number]);
  if (!valid) return;
  return last?.actor === actor && last.club === club && last.number === number
    ? last.status
    : "checking";
}
