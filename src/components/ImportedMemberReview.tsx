import { useRef, useState } from "react";
import { SignaturePad, type SignaturePadHandle } from "@/components/SignaturePad";
import { CONTRACT_TEXT_ES, CONTRACT_VERSION, compressImage, uploadToSnoopDocs } from "@/lib/snoop";
import { isAdult } from "@/lib/member-administration";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type Props = {
  club: string;
  member: { id: string; birth_date: string; dni_number: string };
  onVerified: () => Promise<void>;
};

export function ImportedMemberReview({ club, member, onVerified }: Props) {
  const pad = useRef<SignaturePadHandle>(null);
  const lock = useRef(false);
  const [document, setDocument] = useState<File>();
  const [sponsor, setSponsor] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function verify() {
    if (lock.current || !consent || !document || !isAdult(member.birth_date)) return;
    if (!pad.current || pad.current.isEmpty()) return setMessage("Falta la firma del socio.");
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const signature = await pad.current.toBlob();
      if (!signature?.size) throw Error();
      const image = await compressImage(document);
      const path = `clubs/${club}/members/${member.id}`;
      await uploadToSnoopDocs(image, `${path}/dni.jpg`);
      await uploadToSnoopDocs(signature, `${path}/signature.png`);
      const { data, error } = await (supabase as any).rpc("snoop_confirm_import", {
        p_member: member.id,
        p_birth: member.birth_date,
        p_document: member.dni_number,
        p_version: CONTRACT_VERSION,
        p_sponsor: sponsor.trim() || null,
      });
      if (error || data !== member.id) {
        setMessage(
          error?.code === "23514"
            ? error.message
            : "Verificación sin confirmar. Vuelve a cargar la ficha antes de repetir.",
        );
        return;
      }
      toast.success("Identidad e inscripción verificadas.");
      await onVerified();
    } catch {
      setMessage("No se pudo completar la verificación. Comprueba los documentos y la conexión.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <details className="rounded-2xl border border-primary/40 bg-card p-5">
      <summary className="cursor-pointer font-semibold text-primary">
        Inscripción importada · Verificar identidad
      </summary>
      <div className="mt-4 space-y-4 text-sm">
        <p>
          El acceso está bloqueado. Comprueba los datos con el documento original, incluida la fecha
          de nacimiento.
        </p>
        <label className="block">
          Nº de socio avalador, si lo requiere el club
          <input
            value={sponsor}
            onChange={(e) => setSponsor(e.target.value)}
            maxLength={60}
            disabled={busy}
            placeholder="Ej. 0000123"
            className="block rounded-lg bg-input w-full p-3 mt-2 border border-border"
          />
        </label>
        <label className="block">
          Foto del documento
          <input
            type="file"
            accept="image/*"
            disabled={busy}
            className="mt-2 block w-full min-w-0"
            onChange={(event) => setDocument(event.target.files?.[0])}
          />
        </label>
        <div
          tabIndex={0}
          className="max-h-44 overflow-y-auto whitespace-pre-line rounded-lg bg-background p-4 text-muted-foreground"
        >
          {CONTRACT_TEXT_ES}
        </div>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={consent}
            disabled={busy}
            onChange={(e) => setConsent(e.target.checked)}
          />
          Identidad y mayoría de edad comprobadas. El socio ha leído y acepta el contrato.
        </label>
        <SignaturePad ref={pad} />
        {message && <p role="alert">{message}</p>}
        <button
          type="button"
          disabled={busy || !document || !consent || !isAdult(member.birth_date)}
          onClick={verify}
          className="rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? "Verificando…" : "Confirmar inscripción"}
        </button>
      </div>
    </details>
  );
}
