import { useMobileKeyboard } from "@/hooks/useMobileKeyboard";
import { useClubTheme } from "@/hooks/useClubTheme";
import { useVoicePhase } from "@/components/VoiceSession";
import { SnoopWordmark } from "@/components/SnoopWordmark";
import { SnoopReferenceWaves } from "@/components/SnoopReferenceWaves";
import { SnoopDockIcon } from "@/components/SnoopDockIcon";
import { Link, Navigate, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Home,
  Users,
  Package,
  LogOut,
  Menu,
  X,
  Banknote,
  Settings,
  ScanLine,
  UserRound,
  Bell,
} from "lucide-react";
import type { Permission } from "@/lib/access-context";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {getClubAccessControl} from "@/lib/club-access-control.functions";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
const Translator=lazy(()=>import("./SnoopTranslator"));
const translatorPreview=import.meta.env.VITE_SNOOP_TRANSLATOR_PREVIEW==="true";
const NAV: {
  to: string;
  label: string;
  icon: typeof Home;
  permission?: Permission;
  admin?: boolean;
}[] = [
  { to: "/", label: "Inicio", icon: Home },
  { to: "/soci", label: "Socios", icon: Users, permission: "manage_members" },
  { to: "/productos", label: "Productos", icon: Package, permission: "manage_products" },
  { to: "/caja", label: "Caja", icon: Banknote, permission: "use_cash" },
  { to: "/control-acceso", label: "Control acceso", icon: ScanLine, permission: "manage_members" },
  { to: "/ajustes/informes", label: "Informes", icon: Banknote, permission: "view_reports" },
  { to: "/ajustes", label: "Ajustes", icon: Settings },
  { to: "/perfil", label: "Perfil", icon: UserRound },
];
export function SnoopLayout({
  children,
  title,
  subtitle,
  home = false,
  contentClassName,
}: {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  home?: boolean;
  contentClassName?: string;
}) {
  const voicePhase = useVoicePhase();
  const { user, access, isAdmin, isSuperAdmin, can, loading, accessError, retryAccess } = useAuth();
  useClubTheme(access.clubId);
  const nav = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [translatorOpen,setTranslatorOpen]=useState(false);
  const translatorAvailable=translatorPreview&&!loading&&!accessError&&access.status==="active"&&!!access.clubId;
  useEffect(()=>{if(!translatorAvailable||voicePhase!=="idle")setTranslatorOpen(false);},[translatorAvailable,voicePhase,access.clubId,user?.id]);
  const [clubAccessEnabled,setClubAccessEnabled]=useState<boolean|null>(null);
  useEffect(()=>{
    if(loading||!access.clubId)return;
    let active=true;
    const refresh=()=>{
      getClubAccessControl().then(result=>{
        if(active)setClubAccessEnabled(result.enabled);
      }).catch(()=>{if(active)setClubAccessEnabled(false);});
    };
    refresh();
    window.addEventListener("snoop:club-access-changed",refresh);
    return()=>{active=false;window.removeEventListener("snoop:club-access-changed",refresh);};
  },[access.clubId,loading]);
  const keyboard = useMobileKeyboard();
  // Portaled dialogs, sheets and dropdowns are rendered outside the shell.
  // Mark the body only while the Gestionale is mounted, so shared UI components
  // do not restyle Auth, SNOOP Socio or unrelated administrative surfaces.
  useEffect(() => {
    document.body.classList.add("snoop-management-ui");
    return () => document.body.classList.remove("snoop-management-ui");
  }, []);
  const trigger = useRef<HTMLButtonElement>(null),
    drawer = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    drawer.current?.querySelector<HTMLAnchorElement>("a")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
      if (e.key === "Tab") {
        const controls = drawer.current?.querySelectorAll<HTMLElement>("a,button");
        const first = controls?.[0],
          last = controls?.[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  if (!loading && !accessError && isSuperAdmin) return <Navigate to="/snoop-admin" />;
  if (!loading && !accessError && access.status !== "active") return <Navigate to="/club-status" />;
  const visible = NAV.filter(
    (item) => (!item.admin || isAdmin) && (!item.permission || can(item.permission)) && (item.to!=="/control-acceso" || clubAccessEnabled===true),
  );
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div
      className={`premium-shell snoop-unified-shell ${home ? "premium-shell-home" : ""}${import.meta.env.VITE_SNOOP_DESIGN_PREVIEW==="true"?" snoop-enterprise-preview":""}`}
      data-keyboard-open={keyboard}
      data-menu-open={open}
    >
      <a href="#main-content" className="premium-skip">
        Ir al contenido
      </a>
      <SnoopReferenceWaves />
      <aside className="snoop-desktop-rail" aria-label="Navegación de escritorio">
        <Link to="/" className="snoop-rail-logo" aria-label="SNOOP — Inicio"><SnoopWordmark /></Link>
        <p className="snoop-rail-club">{access.clubName || "SNOOP"}</p>
        <nav className="snoop-rail-links">
          {visible.map(item => (
            <Link key={item.to} to={item.to} aria-current={pathname === item.to ? "page" : undefined}>
              <item.icon size={19} aria-hidden="true" /><span>{item.label}</span>
            </Link>
          ))}
        </nav>
        {translatorAvailable&&<button type="button" className="snoop-translator-rail" disabled={voicePhase!=="idle"} onClick={()=>setTranslatorOpen(true)}><SnoopDockIcon kind="translator"/> Traductor</button>}
        <p className="snoop-rail-footer">SNOOP</p>
      </aside>
      <header className="premium-topbar">
        <button
          ref={trigger}
          type="button"
          className="premium-header-button"
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? "Cerrar menú" : "Abrir menú"}
          aria-expanded={open}
          aria-controls="snoop-menu"
        >
          {open ? <X /> : <Menu />}
        </button>
        <Link to="/" aria-label="SNOOP — Inicio" className="premium-header-brand">
          <SnoopWordmark />
        </Link>
        <div className="snoop-approved-header-actions">
          <Link to="/actividades" className="premium-header-button" aria-label="Ver actividades del club"><Bell /></Link>
          <Link to="/perfil" className="premium-header-button snoop-approved-header-user" aria-label="Mi perfil"><UserRound /></Link>
        </div>
      </header>
      {open && (
        <>
          <button
            className="premium-menu-backdrop"
            onClick={close}
            aria-label="Cerrar navegación"
            tabIndex={-1}
          />
          <aside
            ref={drawer}
            id="snoop-menu"
            className="premium-menu"
            aria-label="Menú principal"
            role="dialog"
            aria-modal="true"
          >
            <div className="premium-menu-heading">
              <SnoopWordmark />
              <button onClick={close} aria-label="Cerrar menú principal">
                <X />
              </button>
            </div>
            <nav>
              {visible.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={pathname === item.to ? "page" : undefined}
                  onClick={() => setOpen(false)}
                >
                  <item.icon size={19} />
                  <span>{item.label}</span>
                </Link>
              ))}
            </nav>
            <div className="premium-menu-account">
              <span>{user?.email}</span>
              <button
                onClick={async () => {
                  const { error } = await supabase.auth.signOut();
                  if (!error) {
                    setOpen(false);
                    await nav({ to: "/auth" });
                  }
                }}
              >
                <LogOut size={16} /> Salir
              </button>
            </div>
          </aside>
        </>
      )}
      <main id="main-content" className={`premium-main ${contentClassName ?? ""}`} tabIndex={-1}>
        {title && (
          <div className="premium-page-heading">
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
        )}
        {(loading || accessError) && (
          <div role={accessError ? "alert" : "status"} className="premium-access-status">
            {accessError || "Verificando sesión y permisos…"}
            {accessError && <button onClick={() => void retryAccess()}>Reintentar acceso</button>}
          </div>
        )}
        <div hidden={loading || !!accessError}>{children}</div>
      </main>
      {translatorAvailable&&translatorOpen&&<Suspense fallback={<div className="snoop-translator-overlay"><p role="status">Cargando traductor…</p><button onClick={()=>setTranslatorOpen(false)}>Cerrar</button></div>}><Translator key={access.clubId} onClose={()=>setTranslatorOpen(false)}/></Suspense>}
      <nav aria-label="Navegación principal" className={"premium-bottom-nav"+(translatorAvailable?" snoop-dock-five":"")} hidden={keyboard}>
        <Link to="/" aria-current={pathname === "/" ? "page" : undefined}>
          <SnoopDockIcon kind="home" />
          <span>Home</span>
        </Link>
        {can("manage_members") ? (
          <Link
            to="/soci/gestisci"
            search={{ scanner: true }}
            className="premium-qr"
            aria-label="Escanear socio para dispensación"
          >
            <SnoopDockIcon kind="qr" />
            <span>QR</span>
          </Link>
        ) : (
          <button
            className="premium-qr"
            disabled
            aria-label="Lector QR no autorizado"
            title="Sin permiso de gestión de socios"
          >
            <SnoopDockIcon kind="qr" />
            <span>QR</span>
          </button>
        )}
        <button
          type="button"
          className="premium-dock-voice"
          aria-label="SNOOP"
          aria-pressed={voicePhase === "recording"}
          aria-busy={voicePhase === "starting" || voicePhase === "processing"}
          disabled={
            loading ||
            !!accessError ||
            access.status !== "active" ||
            voicePhase === "starting" ||
            voicePhase === "processing" || translatorOpen
          }
          onClick={() => window.dispatchEvent(new Event("snoop:voice-toggle"))}
        >
          <span className="snoop-approved-assistant-mark" aria-hidden="true"><SnoopDockIcon kind="jarvis" /><span className="snoop-jarvis-microbrand">SNOOP</span></span>

        </button>
        {translatorAvailable&&<button type="button" className="snoop-dock-translator" aria-label="Traductor" aria-pressed={translatorOpen} disabled={voicePhase!=="idle"} onClick={()=>setTranslatorOpen(true)}><SnoopDockIcon kind="translator"/><span>Traductor</span></button>}
        <Link to="/perfil" aria-current={pathname === "/perfil" ? "page" : undefined}>
          <SnoopDockIcon kind="profile" />
          <span>Perfil</span>
        </Link>
      </nav>
    </div>
  );
}
