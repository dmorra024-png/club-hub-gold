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
export function GervisGlossary({ language }: { language: keyof typeof copy }) {
  const c = copy[language];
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
          c[5] +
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
        {c[0]} · {items.length}/20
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
                {c[i + 1]}
                <input
                  className="w-full rounded-lg border p-2 bg-input"
                  autoComplete="off"
                  maxLength={i ? 100 : 60}
                  value={input[field]}
                  onChange={(event) => {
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
            {state === "verified" && <span aria-live="polite">{c[9]}</span>}
          </>
        )}
      </div>
    </details>
  );
}
