import { useAuth } from "@/hooks/useAuth";
import { verifiedAccess } from "@/lib/auth-access";
import { supabase } from "@/integrations/supabase/client";
import { administerLocalCatalogAliases, CatalogAliasPair } from "@/lib/voice/catalog-aliases";
import { notifyCatalogChange } from "@/lib/voice/catalog-refresh";
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { gervisGlossary } from "@/lib/deepgram-pilot.functions";
import type { GlossaryPair, GlossaryInput } from "@/lib/gervis-snoop/glossary";

const copy = {
  it: [
    "Glossario del club",
    "Come si pronuncia",
    "Termine SNOOP",
    "Salva",
    "Elimina",
    "Confermi? Non inserire dati personali. Le voci sono condivise con il servizio vocale dalla prossima sessione.",
    "Esito non verificato. Ricarica prima di riprovare.",
    "Ricarica",
    "Modifica",
    "Verificato",
  ],
  es: [
    "Glosario del club",
    "Cómo se pronuncia",
    "Término SNOOP",
    "Guardar",
    "Eliminar",
    "¿Confirmas? No introduzcas datos personales. El servicio de voz recibirá estos términos en la próxima sesión.",
    "Resultado sin verificar. Recarga antes de reintentar.",
    "Recargar",
    "Editar",
    "Verificado",
  ],
  en: [
    "Club glossary",
    "Pronunciation",
    "SNOOP term",
    "Save",
    "Delete",
    "Confirm? Do not add personal data. These terms will be shared with the voice service next session.",
    "Outcome unverified. Reload before trying again.",
    "Reload",
    "Edit",
    "Verified",
  ],
};
const local = {
  it: [
    "Pronunce su questo dispositivo",
    "Nome esatto del prodotto",
    "Confermi? Solo per questo operatore e club su questo dispositivo. Le pronunce saranno usate da SNOOP per cercare i prodotti. Non inserire dati personali.",
    "Verifica la pronuncia e il nome esatto di un solo prodotto attivo. Non inserire dati personali.",
  ],
  es: [
    "Pronunciaciones en este dispositivo",
    "Nombre exacto del producto",
    "¿Confirmas? Solo para este operador y club en este dispositivo. SNOOP usará las pronunciaciones para buscar productos. No incluyas datos personales.",
    "Verifica la pronunciación y el nombre exacto de un único producto activo. No incluyas datos personales.",
  ],
  en: [
    "Pronunciations on this device",
    "Exact product name",
    "Confirm? Only for this operator and club on this device. SNOOP will use these pronunciations for product matching. Do not include personal data.",
    "Check the pronunciation and the exact name of one active product. Do not include personal data.",
  ],
};
type Props = { language: keyof typeof copy; remoteEnabled?: boolean };
export function GervisGlossary({ language, remoteEnabled = false }: Props) {
  const { user, access, accessError, loading } = useAuth();
  if (
    loading ||
    accessError ||
    !user?.id ||
    !access.clubId ||
    access.status !== "active" ||
    access.role !== "admin" ||
    !access.permissions.includes("manage_products")
  )
    return null;
  return (
    <ScopedGlossary
      key={JSON.stringify([user.id, access.clubId, remoteEnabled])}
      userId={user.id}
      clubId={access.clubId}
      language={language}
      remoteEnabled={remoteEnabled}
    />
  );
}
function ScopedGlossary({
  language,
  remoteEnabled,
  userId,
  clubId,
}: Props & { userId: string; clubId: string }) {
  const c = copy[language];
  const d = local[language];
  const [invalid, setInvalid] = useState(false);
  const run = useServerFn(gervisGlossary);
  const [items, setItems] = useState<GlossaryPair[]>([]);
  const empty = { phrase: "", meaning: "" };
  const [input, setInput] = useState(empty);
  const [state, setState] = useState<"initial" | "busy" | "read" | "verified" | "error">("initial");
  const pending = useRef(false);
  const change = async (operation: GlossaryInput["operation"], item = input) => {
    if (pending.current) return;
    if (
      operation !== "list" &&
      (state === "error" ||
        !window.confirm(
          (remoteEnabled ? c[5] : d[2]) +
            "\n" +
            c[operation === "approve" ? 3 : 4] +
            " · " +
            item.phrase +
            " → " +
            item.meaning,
        ))
    )
      return;
    const data: GlossaryInput =
      operation === "list"
        ? { operation }
        : { operation, item, requestId: crypto.randomUUID(), confirmed: true };
    pending.current = true;
    setState("busy");
    try {
      setInvalid(false);
      if (!remoteEnabled) {
        const scope = await verifiedAccess(userId);
        if (
          scope.status !== "active" ||
          scope.clubId !== clubId ||
          scope.role !== "admin" ||
          !scope.permissions.includes("manage_products")
        )
          throw Error("CATALOG_SCOPE");
        const pair = { phrase: item.phrase, target: item.meaning };
        if (data.operation === "approve") {
          const label = CatalogAliasPair.safeParse(pair);
          if (!label.success) {
            setInvalid(true);
            setState("read");
            return;
          }
          const result = await supabase
            .from("products")
            .select("name")
            .eq("club_id", clubId)
            .or("active.eq.true,active.is.null")
            .eq("name", label.data.target)
            .limit(2);
          if (result.error) throw Error("CATALOG_UNAVAILABLE");
          if (result.data.length !== 1 || result.data[0]?.name !== label.data.target) {
            setInvalid(true);
            setState("read");
            return;
          }
        }
        const session = await supabase.auth.getSession();
        if (session.data.session?.user.id !== userId) throw Error("CATALOG_SCOPE");
        const saved = administerLocalCatalogAliases(
          userId,
          clubId,
          data.operation === "list"
            ? { operation: "list" }
            : { operation: data.operation, item: pair, confirmed: data.confirmed },
        );
        setItems(saved.map(({ phrase, target }) => ({ phrase, meaning: target })));
        setState(data.operation === "list" ? "read" : "verified");
        if (data.operation !== "list") {
          setInput(empty);
          notifyCatalogChange(clubId);
        }
        return;
      }
      const result = await run({ data });
      if (
        data.operation !== "list" &&
        (result.status !== "verified" || result.requestId !== data.requestId)
      )
        throw Error();
      setItems(result.items);
      setState(result.status);
      if (operation !== "list") setInput(empty);
    } catch {
      setState("error");
    } finally {
      pending.current = false;
    }
  };
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && state === "initial") void change("list");
      }}
    >
      <summary className="cursor-pointer font-medium">
        {remoteEnabled ? c[0] : d[0]} · {items.length}/20
      </summary>
      <div className="grid gap-2 py-2 text-sm" aria-busy={state === "busy"}>
        {state === "busy" ? (
          "…"
        ) : state === "error" ? (
          <>
            <span role="alert">{c[6]}</span>
            <button type="button" onClick={() => change("list")}>
              {c[7]}
            </button>
          </>
        ) : (
          <>
            {items.map((item) => (
              <div key={item.phrase} className="flex flex-wrap gap-2 items-center">
                <span className="min-w-0 flex-1 break-words">
                  {item.phrase} → {item.meaning}
                </span>
                <button type="button" onClick={() => setInput(item)}>
                  {c[8]}
                </button>
                <button type="button" onClick={() => change("remove", item)}>
                  {c[4]}
                </button>
              </div>
            ))}
            {(["phrase", "meaning"] as const).map((field, i) => (
              <label key={field}>
                {i === 1 && !remoteEnabled ? d[1] : c[i + 1]}
                <input
                  className="w-full rounded-lg border p-2 bg-input"
                  autoComplete="off"
                  maxLength={remoteEnabled && i ? 100 : 60}
                  value={input[field]}
                  onChange={(event) => {
                    setInvalid(false);
                    setInput({ ...input, [field]: event.target.value });
                    setState("read");
                  }}
                />
              </label>
            ))}
            <button
              type="button"
              disabled={input.phrase.trim().length < 2 || input.meaning.trim().length < 2}
              onClick={() => change("approve")}
            >
              {c[3]}
            </button>
            {invalid && <span role="alert">{d[3]}</span>}
            {state === "verified" && <span aria-live="polite">{c[9]}</span>}
          </>
        )}
      </div>
    </details>
  );
}
