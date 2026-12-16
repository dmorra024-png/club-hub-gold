import { useMobileKeyboard } from "@/hooks/useMobileKeyboard";
import { useClubTheme } from "@/hooks/useClubTheme";
import { useVoiceToolPort } from "@/hooks/useVoiceToolPort";
import { useCommittedEffect } from "@/hooks/useCommittedEffect";
import { useVoicePhase } from "@/components/VoiceSession";
import { SnoopWordmark } from "@/components/SnoopWordmark";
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
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardList,
  Landmark,
  Store,
} from "lucide-react";
import type { Permission } from "@/lib/access-context";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {getClubAccessControl} from "@/lib/club-access-control.functions";
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { translatorHandoff } from "@/lib/translator/handoff";
import { voiceOwner } from "@/lib/voice/application-ports";
import Translator from "./SnoopTranslator";
const translatorEnabled = import.meta.env.VITE_SNOOP_TRANSLATOR_PREVIEW !== "false";
const enterprise = import.meta.env.VITE_SNOOP_DESIGN_PREVIEW !== "false";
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
  { to: "/actividades", label: "Actividades", icon: ClipboardList },
  { to: "/ajustes/informes", label: "Informes", icon: ChartNoAxesCombined, permission: "view_reports" },
  { to: "/ajustes/finanzas", label: "Finanzas", icon: Landmark, admin: true },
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
  const translation = useSyncExternalStore(
    translatorHandoff.subscribe,
    translatorHandoff.snapshot,
    translatorHandoff.serverSnapshot,
  );
  const owner = user?.id && access.clubId ? voiceOwner(user.id, access.clubId) : "";
  const translatorOpen = translation?.owner === owner;
  const translatorPanel = useRef<HTMLElement>(null);
  const translatorTrigger = useRef<HTMLButtonElement>(null);
  const overlay = open || translatorOpen;
  const mainContent = useRef<HTMLElement>(null);
  useVoiceToolPort(
    "screen:" + pathname,
    {
      ready: () =>
        !loading && !accessError && !overlay && !!mainContent.current?.getClientRects().length,
    },
    pathname,
  );
  const closeTranslator = () => {
    if (!translation) return;
    translatorHandoff.close(translation);
    requestAnimationFrame(() => {
      if (translatorHandoff.snapshot()) return;
      const resume = document.querySelector<HTMLButtonElement>(".gervis-resume");
      (resume ?? translatorTrigger.current)?.focus({ preventScroll: true });
    });
  };
  const translatorAvailable =
    translatorEnabled&&!loading&&!accessError&&access.status==="active"&&!!access.clubId &&
    !!owner && !isSuperAdmin;
  useCommittedEffect(() => {
    if (translatorAvailable && !open)
      return translatorHandoff.attach(owner, () => !!translatorPanel.current?.isConnected);
  }, [translatorAvailable, owner, open]);
  const [accessClub, setAccessClub] = useState<string | null>(null);
  const clubAccessEnabled = !!access.clubId && accessClub === access.clubId;
  useEffect(()=>{
    setAccessClub(null);
    if(loading || accessError || !access.clubId || !can("manage_members"))return;
    let active=true, request = 0;
    const refresh=()=>{
      const version = ++request;
      getClubAccessControl().then(result=>{
        if(active && request === version) setAccessClub(result.enabled ? access.clubId : null);
      }).catch(()=>{if(active && request === version) setAccessClub(null);});
    };
    refresh();
    window.addEventListener("snoop:club-access-changed",refresh);
    return()=>{active=false;window.removeEventListener("snoop:club-access-changed",refresh);};
  }, [access.clubId, access.permissions, loading, accessError, user?.id]);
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
  const activeSection = visible
    .filter(({to}) => pathname === to || pathname.startsWith(to + "/"))
    .sort((a, b) => b.to.length - a.to.length)[0];
  const navigationLink = (item: (typeof NAV)[number]) => (
    <Link
      key={item.to}
      to={item.to}
      activeOptions={{ exact: true }}
      aria-current={item === activeSection ? "page" : undefined}
      onClick={() => setOpen(false)}
    >
      <item.icon size={19} aria-hidden="true" />
      <span>{item.label}</span>
    </Link>
  );
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div
      className={`premium-shell snoop-unified-shell ${home ? "premium-shell-home" : ""}${enterprise?" snoop-enterprise-preview":""}`}
      data-keyboard-open={keyboard}
      data-menu-open={open}
    >
      <a href="#main-content" className="premium-skip" inert={overlay}>
        Ir al contenido
      </a>
      <aside className="snoop-desktop-rail" aria-label="Navegación de escritorio" inert={overlay}>
        <Link to="/" className="snoop-rail-logo" aria-label="SNOOP — Inicio"><SnoopWordmark /></Link>
        <div className="snoop-rail-club">
          <Store aria-hidden="true" />
          <div>
            <b>{access.clubName || "SNOOP"}</b>
            <span>{isAdmin ? "Administrador" : "Colaborador"}</span>
          </div>
        </div>
        <nav className="snoop-rail-links" aria-label="Secciones">
          <p>Operaciones</p>
          {visible.filter(item => !item.to.startsWith("/ajustes") && item.to !== "/perfil").map(navigationLink)}
          <p>Administración</p>
          {visible.filter(item => item.to.startsWith("/ajustes")).map(navigationLink)}
        </nav>
      </aside>
      <header className="premium-topbar" inert={translatorOpen}>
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
        <div className="snoop-breadcrumb" inert={open}>
          <Link to="/">Panel del club</Link><ChevronRight size={14} aria-hidden="true" />
          <span>{title || activeSection?.label || "Inicio"}</span>
        </div>
        <Link to="/" aria-label="SNOOP — Inicio" className="premium-header-brand" inert={open}>
          <SnoopWordmark />
        </Link>
        <div className="snoop-approved-header-actions" inert={open}>
          <Link to="/actividades" className="premium-header-button" aria-label="Ver actividades del club"><Bell /></Link>
          <Link to="/perfil" className="premium-header-button snoop-approved-header-user" aria-label="Mi perfil">
            <UserRound />
            <span>{String(user?.user_metadata?.full_name || "Mi perfil")}</span>
          </Link>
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
            <nav>{visible.map(navigationLink)}</nav>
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
      <main
        ref={mainContent}
        id="main-content"
        inert={overlay}
        className={`premium-main ${contentClassName ?? ""}`}
        tabIndex={-1}
      >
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
      {translatorAvailable&&translatorOpen&&<Suspense
        fallback={
          <div className="snoop-translator-overlay">
            <p role="status">Cargando traductor…</p>
            <button onClick={closeTranslator}>Cerrar</button>
          </div>
        }
      >
        <Translator
          key={owner}
          panelRef={translatorPanel}
          pair={translation.pair}
          onClose={closeTranslator}
        />
      </Suspense>}
      <nav inert={overlay} aria-label="Navegación principal" className={"premium-bottom-nav"+(translatorAvailable?" snoop-dock-five":"")} hidden={keyboard}>
        <Link to="/" activeOptions={{ exact: true }} aria-current={pathname === "/" ? "page" : undefined} title="Inicio">
          <SnoopDockIcon kind="home" />
          <span>Home</span>
        </Link>
        {can("manage_members") ? (
          <Link
            to="/soci/gestisci"
            search={{ scanner: true }}
            className="premium-qr"
            title="Escanear socio"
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
          title="GERVIS · Asistente de voz"
          aria-pressed={voicePhase === "recording"}
          aria-busy={voicePhase === "starting" || voicePhase === "processing"}
          disabled={
            loading ||
            !!accessError ||
            access.status !== "active" ||
            voicePhase === "processing" || translatorOpen
          }
          onClick={() => window.dispatchEvent(new Event("snoop:voice-toggle"))}
        >
          <span className="snoop-approved-assistant-mark" aria-hidden="true"><SnoopDockIcon kind="jarvis" /><span className="snoop-jarvis-microbrand">GERVIS</span></span>

        </button>
        {translatorAvailable && (
          <button
            type="button"
            title="Traductor"
            ref={translatorTrigger}
            className="snoop-dock-translator"
            aria-label="Traductor"
            aria-pressed={translatorOpen}
            disabled={voicePhase!=="idle"}
            onClick={() => translatorHandoff.open(owner, undefined, flushSync)}
          >
            <SnoopDockIcon kind="translator" />
            <span>Traductor</span>
          </button>
        )}
        <Link to="/perfil" title="Perfil" aria-current={pathname === "/perfil" ? "page" : undefined}>
          <SnoopDockIcon kind="profile" />
          <span>Perfil</span>
        </Link>
      </nav>
    </div>
  );
}
