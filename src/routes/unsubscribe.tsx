import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SnoopWordmark } from "@/components/SnoopWordmark";

export const Route = createFileRoute("/unsubscribe")({
  component: Unsubscribe,
  validateSearch: (s: Record<string, unknown>) => ({
    token: typeof s.token === "string" ? s.token : "",
  }),
});

function Unsubscribe() {
  const { token } = useSearch({ from: "/unsubscribe" });
  return (
    <main className="snoop-auth">
      <div>
        <SnoopWordmark />
        <section className="snoop-auth-panel text-center">
          <h1>Preferencias de correo</h1>
          {token ? (
            <UnsubscribeForm key={token} token={token} />
          ) : (
            <p role="alert" className="text-muted-foreground">
              Abre el enlace completo que recibiste por correo para gestionar la baja.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

type Status = "loading" | "valid" | "sending" | "done" | "used" | "error" | "invalid";

function UnsubscribeForm({ token }: { token: string }) {
  const [state, setState] = useState<Status>("loading");

  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch(`/email/unsubscribe?token=${encodeURIComponent(token)}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (response.status === 400 || response.status === 404) return setState("invalid");
        if (!response.ok) return setState("error");
        const result = await response.json();
        if (result?.reason === "already_unsubscribed") return setState("used");
        setState(result?.valid === true ? "valid" : "invalid");
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    }
    void check();
    return () => controller.abort();
  }, [token]);

  async function confirm() {
    if (state !== "valid") return;
    setState("sending");
    try {
      const response = await fetch("/email/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (!response.ok) return setState("error");
      const result = await response.json();
      if (result?.reason === "already_unsubscribed") return setState("used");
      setState(result?.success === true ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  return (
    <div aria-live="polite">
      {state === "loading" && <p className="text-muted-foreground">Verificando enlace…</p>}
      {state === "valid" && (
        <>
          <p>¿Confirmas que quieres dejar de recibir estos correos?</p>
          <button type="button" onClick={confirm} className="mt-6 w-full bg-gradient-neon">
            Confirmar baja
          </button>
        </>
      )}
      {state === "sending" && <p>Guardando preferencias…</p>}
      {state === "done" && <p className="text-neon">Listo. Te hemos dado de baja.</p>}
      {state === "used" && <p>Este enlace de baja ya se ha utilizado.</p>}
      {state === "invalid" && <p role="alert">El enlace no es válido o ha caducado.</p>}
      {state === "error" && (
        <p role="alert">No se pudo verificar la baja. Comprueba tu conexión y vuelve a abrir el enlace.</p>
      )}
    </div>
  );
}
