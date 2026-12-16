import { verifiedAccess, authDeadline } from "@/lib/auth-access";
import { resumeRoute } from "@/lib/resume-route";
import { SnoopWordmark } from "@/components/SnoopWordmark";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export const Route = createFileRoute("/auth")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Acceso | SNOOP" },
      {
        name: "description",
        content: "Accede a la gestión de tu club con SNOOP.",
      },
      { property: "og:title", content: "Acceso | SNOOP" },
      {
        property: "og:description",
        content: "Accede a la gestión de tu club con SNOOP.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const nav = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);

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

  async function enter() {
    const { data, error } = await authDeadline(supabase.auth.getSession());
    if (error) throw error;
    if (data.session) {
      const access = await verifiedAccess(data.session.user.id);
      await nav({ to: resumeRoute(data.session.user.id, access) as "/", replace: true });
    }
  }
  useEffect(() => {
    void enter().catch(() => {});
  }, [nav]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name },
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) throw error;
        if (!data.session) {
          toast.success("Cuenta creada. Revisa tu email para confirmarla.");
          setMode("signin");
          return;
        }
        toast.success("Cuenta creada. Entrando...");
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
      }
      await enter();
    } catch (err: any) {
      toast.error(err.message ?? "Error de acceso");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="snoop-auth">
      <div>
        <SnoopWordmark />
        <section className="snoop-auth-panel" aria-labelledby="access-title">
          <h1 id="access-title">{mode === "signin" ? "Accede a tu club" : "Crea tu cuenta"}</h1>
          <div className="snoop-auth-mode" role="group" aria-label="Tipo de acceso">
            <button
              type="button"
              aria-pressed={mode === "signin"}
              onClick={() => setMode("signin")}
            >
              Entrar
            </button>
            <button
              type="button"
              aria-pressed={mode === "signup"}
              onClick={() => {
                setForgotOpen(false);
                setMode("signup");
              }}
            >
              Registrarse
            </button>
          </div>
          <form onSubmit={submit} className="space-y-4">
            {mode === "signup" && (
              <Field label="Nombre completo">
                <input
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="auth-input"
                />
              </Field>
            )}
            <Field label="Email">
              <input
                required
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="auth-input"
              />
            </Field>
            <Field label="Contraseña">
              <input
                required
                type="password"
                minLength={mode === "signin" ? 6 : 12}
                placeholder={mode === "signin" ? undefined : "Mínimo 12 caracteres"}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="auth-input"
              />
            </Field>

            <button
              disabled={loading}
              className="w-full mt-4 bg-gradient-neon text-primary-foreground py-3 rounded-lg font-display font-semibold uppercase tracking-[0.25em] text-sm hover:opacity-90 disabled:opacity-50 transition glow-neon"
            >
              {loading ? "Verificando cuenta…" : mode === "signin" ? "Entrar" : "Crear cuenta"}
            </button>
          </form>

          {mode === "signin" && (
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
          )}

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

          <p className="snoop-auth-help">
            El acceso al club debe ser asignado por un{" "}
            <span className="text-neon">administrador</span>.
          </p>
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
