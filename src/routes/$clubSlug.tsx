import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { SnoopWordmark } from "@/components/SnoopWordmark";
import { BrandImage } from "@/components/BrandImage";

export const Route = createFileRoute("/$clubSlug")({
  component: ClubLogin,
});

type Club = {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  city: string | null;
};

function ClubLogin() {
  const { clubSlug } = Route.useParams();
  const nav = useNavigate();
  const [club, setClub] = useState<Club | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setClub(null);
    setFailed(false);
    setNotFound(false);
    (async () => {
      const { data, error } = await supabase
        .from("clubs")
        .select("id, name, slug, logo_url, city")
        .eq("slug", clubSlug.toLowerCase())
        .eq("active", true)
        .maybeSingle();
      if (cancelled) return;
      if (error) setFailed(true);
      else if (!data) setNotFound(true);
      else setClub(data as Club);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) nav({ to: "/" });
    });
    return () => {
      cancelled = true;
    };
  }, [clubSlug, nav, retry]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      nav({ to: "/" });
    } catch (err: any) {
      toast.error(err.message ?? "Error de acceso");
    } finally {
      setLoading(false);
    }
  }

  async function sendReset(e: React.FormEvent) {
    e.preventDefault();
    if (!forgotEmail) return;
    setForgotLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(forgotEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      toast.success("Email enviado. Revisa tu correo.");
      setForgotOpen(false);
      setForgotEmail("");
    } catch (err: any) {
      toast.error(err.message ?? "Error");
    } finally {
      setForgotLoading(false);
    }
  }

  if (failed || notFound || !club || club.slug !== clubSlug.toLowerCase()) {
    return (
      <main className="snoop-auth">
        <div>
          <SnoopWordmark />
          <section className="snoop-auth-panel text-center" role={failed ? "alert" : "status"}>
            {failed ? (
              <>
                <h1>Club no disponible</h1>
                <p>Comprueba la conexión e inténtalo de nuevo.</p>
                <button
                  type="button"
                  className="bg-gradient-neon w-full mt-5"
                  onClick={() => setRetry((n) => n + 1)}
                >
                  Reintentar
                </button>
              </>
            ) : notFound ? (
              <>
                <h1>Club no encontrado</h1>
                <p className="text-sm text-muted-foreground break-words">
                  El club <span className="text-neon">/{clubSlug}</span> no existe o no está activo.
                </p>
                <a href="/auth" className="block mt-4 text-neon">
                  Volver a iniciar sesión
                </a>
              </>
            ) : (
              <p>Consultando el club…</p>
            )}
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="snoop-auth">
      <div>
        <SnoopWordmark />
        <section className="snoop-auth-panel">
          {club.logo_url && (
            <BrandImage
              src={club.logo_url}
              alt={club.name}
              className="w-16 h-16 mx-auto mb-4 object-contain rounded-xl"
            />
          )}
          <h1 className="break-words">{club.name}</h1>
          <p className="mb-5 text-center text-sm text-muted-foreground">
            Acceso privado{club.city && " · " + club.city}
          </p>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Email">
              <input
                required
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="auth-input"
              />
            </Field>
            <Field label="Contraseña">
              <input
                required
                type="password"
                autoComplete="current-password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="auth-input"
              />
            </Field>

            <button
              disabled={loading}
              className="w-full mt-4 bg-gradient-neon text-primary-foreground py-3 rounded-lg font-display font-semibold uppercase tracking-[0.25em] text-sm hover:opacity-90 disabled:opacity-50 transition glow-neon"
            >
              {loading ? "Verificando cuenta…" : "Entrar"}
            </button>
          </form>

          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => {
                setForgotOpen(true);
                setForgotEmail(email);
              }}
              className="text-[11px] uppercase tracking-[0.25em] text-neon-dim hover:text-neon transition"
            >
              ¿Olvidaste la contraseña?
            </button>
          </div>

          {forgotOpen && (
            <form onSubmit={sendReset} className="mt-4 border-t border-neon/20 pt-4 space-y-3">
              <Field label="Email de recuperación">
                <input
                  required
                  type="email"
                  autoComplete="email"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  className="auth-input"
                />
              </Field>
              <div className="flex gap-2">
                <button
                  disabled={forgotLoading}
                  className="flex-1 bg-gradient-neon text-primary-foreground py-2 rounded-md text-xs uppercase tracking-widest disabled:opacity-50 font-semibold"
                >
                  {forgotLoading ? "Enviando…" : "Enviar link"}
                </button>
                <button
                  type="button"
                  onClick={() => setForgotOpen(false)}
                  className="flex-1 border border-border text-muted-foreground py-2 rounded-md text-xs uppercase tracking-widest"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span>{label}</span>
      {children}
    </label>
  );
}
