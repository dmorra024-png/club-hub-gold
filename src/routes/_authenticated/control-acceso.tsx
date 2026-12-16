import { useVoiceToolPort } from "@/hooks/useVoiceToolPort";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { SnoopLayout } from "@/components/SnoopLayout";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  ArrowRight,
  ArrowLeft as ArrowLeftIcon,
  Camera,
  CameraOff,
  KeyboardIcon,
  Users,
} from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import { verifySnoopSocioScan } from "@/lib/socio-qr-scanner.functions";
import { decodeLegacyMemberQr } from "@/lib/legacy-member-qr";
import { useAuth } from "@/hooks/useAuth";
import {getClubAccessControl} from "@/lib/club-access-control.functions";

export const Route = createFileRoute("/_authenticated/control-acceso")({
  validateSearch: (search: Record<string, unknown>) => ({
    scanner: search.scanner === true || search.scanner === "true",
  }),
  component: ControlAccesoPage,
});

type Recent = {
  id: string;
  direction: "in" | "out";
  created_at: string;
  member_number: string;
  first_name: string;
  last_name: string;
};

function ControlAccesoPage() {
  const { scanner: openScanner } = Route.useSearch();
  const { access, can, loading: accessLoading, accessError } = useAuth();
  const canScan = can("manage_members");
  const [accessCheckFailed, setAccessCheckFailed] = useState(false);
  const [accessControlEnabled,setAccessControlEnabled]=useState<boolean|null>(null);
  useEffect(()=>{
    if(accessLoading||!access.clubId)return;
    let active=true;
    const refresh=()=>getClubAccessControl().then(r=>{if(active){setAccessCheckFailed(false);setAccessControlEnabled(r.enabled);}})
      .catch(()=>{if(active){setAccessControlEnabled(null); setAccessCheckFailed(true);}});
    refresh();
    window.addEventListener("snoop:club-access-changed",refresh);
    return()=>{active=false;window.removeEventListener("snoop:club-access-changed",refresh);};
  },[accessLoading,access.clubId]);
  const scanPermission = useRef(false);
  scanPermission.current = canScan && accessControlEnabled===true;
  const autoStarted = useRef(false);
  const clubId = access.clubId;
  const [scannerOn, setScannerOn] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const cameraLife = useRef(0);
  const cameraPending = useRef(false);
  const cameraMounted = useRef(false);
  const cameraFailed = useRef(false);
  const scanning = useRef(false);
  const activeRequest = useRef(false);
  const statsGeneration = useRef(0);
  const [statsState, setStatsState] = useState<"loading" | "ready" | "error">("loading");
  const [manualCode, setManualCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [recents, setRecents] = useState<Recent[]>([]);
  const [insideNow, setInsideNow] = useState(0);
  const [inToday, setInToday] = useState(0);
  const [outToday, setOutToday] = useState(0);
  const readerRef = useRef<Html5Qrcode | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useVoiceToolPort("access.control", {
    ready: () => !accessLoading && !accessError && !accessCheckFailed && canScan &&
      accessControlEnabled === true && !!inputRef.current &&
      !inputRef.current.disabled && !!inputRef.current.getClientRects().length,
  });
  const lastScanRef = useRef<{ code: string; t: number }>({ code: "", t: 0 });

  async function refreshStats() {
    if (!clubId || !scanPermission.current) return;
    const version = ++statsGeneration.current;
    const [{ data, error }, totals] = await Promise.all([
      supabase.from("check_ins")
        .select("id,direction,created_at,member_id,members(member_number,first_name,last_name)")
        .eq("club_id", clubId).order("created_at", { ascending: false }).limit(50),
      (supabase as any).rpc("snoop_access_totals"),
    ]);
    if (version !== statsGeneration.current || !scanPermission.current) return;
    if (error || totals.error || !["entries", "exits", "inside"].every(k => Number.isInteger(totals.data?.[k]))) {
      setRecents([]);
      setStatsState("error");
      return;
    }
    const list: Recent[] = ((data as any[]) ?? []).map((r) => ({
      id: r.id,
      direction: r.direction,
      created_at: r.created_at,
      member_number: r.members?.member_number ?? "",
      first_name: r.members?.first_name ?? "",
      last_name: r.members?.last_name ?? "",
    }));
    setRecents(list);

    setInToday(totals.data.entries);
    setOutToday(totals.data.exits);
    setInsideNow(totals.data.inside);
    setStatsState("ready");
  }
  useEffect(() => {
    setRecents([]);
    setStatsState("loading");
    void refreshStats();
    return () => { statsGeneration.current++; };
  }, [clubId, canScan, accessControlEnabled]);

  // Focus manual input for hardware scanners
  useEffect(() => {
    if (!openScanner) inputRef.current?.focus();
  }, [openScanner]);

  async function registerScan(rawCode: string) {
    if (activeRequest.current || !scanPermission.current || !clubId) return;
    const code = rawCode.trim();
    const secure = code.startsWith("ssc2.");
    const number = decodeLegacyMemberQr(code) ?? (/^\d{1,5}$/.test(code) ? code.padStart(7, "0") : null);
    if (!secure && !number) return toast.error("Código no válido");
    const now = Date.now();
    if (lastScanRef.current.code === code && now - lastScanRef.current.t < 3000) return;
    lastScanRef.current = { code, t: now };
    activeRequest.current = true;
    setBusy(true);
    try {
      const match = secure ? await verifySnoopSocioScan({ data: { token: code } }) : null;
      const query = supabase.from("members")
        .select("id,first_name,last_name,member_number,dni_number")
        .eq("club_id", clubId);
      const { data: member, error: lookupError } = await (match
        ? query.eq("id", match.memberId)
        : query.eq("member_number", number!)).maybeSingle();
      if (lookupError) throw new Error("No se pudo consultar la ficha. Revisa la conexión.");
      if (!member || !member.dni_number?.trim()) return toast.error("No se encontró una identidad verificable en este club.");
      if (!scanPermission.current) return;
      const document = window.prompt(`Comprueba el documento original de ${member.first_name} ${member.last_name} · #${member.member_number}. Introduce el DNI o NIE para confirmar el movimiento.`);
      if (!document?.trim() || !scanPermission.current) return;
      const { data, error } = await (supabase as any).rpc("snoop_record_access", {
        p_member: member.id, p_request: crypto.randomUUID(), p_document: document.trim(),
      });
      if (error || !data?.id || data.member !== member.id || !["in", "out"].includes(data.direction)) {
        if (error?.code === "42501") throw new Error("No tienes permiso para registrar este acceso.");
        if (["23514", "23505"].includes(error?.code)) throw new Error(error.message);
        throw new Error("Movimiento sin confirmar. Comprueba el historial antes de repetir.");
      }
      toast.success(`${data.direction === "in" ? "✓ Entrada" : "↩ Salida"} · ${member.first_name} ${member.last_name}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error al registrar");
    } finally {
      activeRequest.current = false;
      setBusy(false);
      setManualCode("");
      void refreshStats();
      inputRef.current?.focus();
    }
  }

  async function toggleCamera() {
    if (!scanPermission.current) return;
    if (cameraPending.current) return;
    const version = ++cameraLife.current;
    if (scannerOn) {
      try {
        await readerRef.current?.stop();
      } catch {}
      try {
        await readerRef.current?.clear();
      } catch {}
      readerRef.current = null;
      setScannerOn(false);
      scanning.current = false;
      return;
    }
    cameraPending.current = true;
    cameraFailed.current = false;
    setCameraStarting(true);
    try {
      const reader = new Html5Qrcode("qr-reader");
      readerRef.current = reader;
      await reader.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decoded) => {
          if (scanning.current) return;
          scanning.current = true;
          registerScan(decoded).finally(() => setTimeout(() => {scanning.current = false;}, 1200));
        },
        () => {},
      );
      if (version !== cameraLife.current) {
        await reader.stop().catch(() => {});
        return;
      }
      setScannerOn(true);
    } catch (e: any) {
      if (version === cameraLife.current)
        toast.error(e?.message ?? "No se pudo acceder a la cámara");
    } finally {
      cameraPending.current = false;
      if (cameraMounted.current) {
        if (version !== cameraLife.current && !cameraFailed.current) autoStarted.current = false;
        setCameraStarting(false);
      }
    }
  }

  useEffect(() => {
    if (!openScanner || !clubId || !canScan || accessControlEnabled!==true || autoStarted.current) return;
    // Let the route settle; StrictMode's probe mount must not acquire a camera.
    const timer = setTimeout(() => {
      if (
        !cameraMounted.current ||
        !scanPermission.current ||
        autoStarted.current ||
        cameraPending.current
      )
        return;
      autoStarted.current = true;
      void toggleCamera();
    }, 0);
    return () => clearTimeout(timer);
  }, [openScanner, clubId, canScan, accessControlEnabled, cameraStarting]);
  useEffect(() => {
    if (!accessLoading && (!canScan || accessError || accessControlEnabled!==true)) {
      cameraLife.current++;
      const reader = readerRef.current;
      readerRef.current = null;
      setScannerOn(false);
      setCameraStarting(false);
      if (reader)
        void Promise.resolve()
          .then(() => reader.stop())
          .catch(() => {});
    }
  }, [accessLoading, canScan, accessError, accessControlEnabled]);
  useEffect(() => {
    cameraMounted.current = true;
    return () => {
      cameraMounted.current = false;
      autoStarted.current = false;
      cameraLife.current++;
      const reader = readerRef.current;
      if (reader)
        void Promise.resolve()
          .then(() => reader.stop())
          .catch(() => {});
    };
  }, []);

  useEffect(() => {
    const element = document.getElementById("qr-reader");
    const failed = () => {
      cameraFailed.current = true;
      cameraLife.current++;
      const reader = readerRef.current;
      readerRef.current = null;
      setScannerOn(false);
      setCameraStarting(false);
      if (reader)
        void Promise.resolve()
          .then(() => reader.stop())
          .catch(() => {});
      toast.error(
        "No se pudo reproducir la cámara. Revisa los permisos o utiliza el código manual.",
      );
    };
    element?.addEventListener("snoop:camera-play-error", failed);
    return () => element?.removeEventListener("snoop:camera-play-error", failed);
  }, []);

  if (!accessLoading && !canScan) return <Navigate to="/" />;
  if(accessControlEnabled===false)return <Navigate to="/" />;

  return (
    <SnoopLayout
      title="Control de acceso"
      subtitle="Escanea el QR del socio para registrar entrada o salida"
    >
      {accessCheckFailed && <p role="alert">No se pudo comprobar el control de acceso. <button onClick={() => window.location.reload()}>Reintentar</button></p>}
      {statsState === "error" && <p role="alert">No se pudo cargar el historial. <button onClick={() => void refreshStats()}>Reintentar</button></p>}
      <div className="grid md:grid-cols-3 gap-4 mb-6">
        <Stat label="Dentro ahora" value={statsState === "ready" ? insideNow : "—"} icon={Users} accent />
        <Stat label="Entradas hoy" value={statsState === "ready" ? inToday : "—"} icon={ArrowRight} />
        <Stat label="Salidas hoy" value={statsState === "ready" ? outToday : "—"} icon={ArrowLeftIcon} />
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        {/* Camera scanner */}
        <div className="bg-card/60 border border-neon/25 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.3em] text-neon-dim">
              <Camera className="w-4 h-4 text-neon" /> Cámara
            </div>
            <button
              onClick={toggleCamera}
              disabled={cameraStarting || !canScan || accessControlEnabled!==true}
              className="text-[11px] uppercase tracking-widest px-3 py-1.5 rounded-full border border-neon/40 text-neon hover:bg-neon/10 flex items-center gap-1.5"
            >
              {scannerOn ? (
                <>
                  <CameraOff className="w-3.5 h-3.5" /> Detener
                </>
              ) : (
                <>
                  <Camera className="w-3.5 h-3.5" /> Empezar
                </>
              )}
            </button>
          </div>
          <div className="relative w-full aspect-square bg-black/60 rounded-xl overflow-hidden">
            {/* Html5Qrcode exclusively owns this empty element's children. */}
            <div id="qr-reader" className="w-full" />
            {!scannerOn && (
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center text-xs text-muted-foreground">
                {cameraStarting
                  ? "Solicitando acceso a la cámara…"
                  : 'Pulsa "Empezar" para activar la cámara'}
              </div>
            )}
          </div>
        </div>

        {/* Manual / hardware scanner */}
        <div className="bg-card/60 border border-neon/25 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.3em] text-neon-dim mb-3">
            <KeyboardIcon className="w-4 h-4 text-neon" /> Lector físico / código manual
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manualCode) registerScan(manualCode);
            }}
          >
            <input
              ref={inputRef}
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Nº de socio o SNOOP:0000123"
              autoFocus={!openScanner}
              className="w-full bg-input border border-border rounded-lg px-4 py-3 text-lg font-mono focus:border-neon outline-none"
              disabled={busy || !canScan || accessControlEnabled!==true}
            />
            <button
              type="submit"
              disabled={busy || !manualCode || !canScan || accessControlEnabled!==true}
              className="mt-3 w-full bg-gradient-neon text-primary-foreground py-2.5 rounded-lg font-display uppercase tracking-[0.2em] text-xs glow-neon disabled:opacity-50"
            >
              Registrar
            </button>
          </form>
          <p className="text-[10px] text-muted-foreground mt-3 leading-relaxed">
            Usa el lector o escribe el número. Comprueba el documento del socio antes de confirmar.
          </p>
        </div>
      </div>

      {/* Recent list */}
      <div className="mt-8 bg-card/60 border border-neon/20 rounded-2xl overflow-hidden">
        <div className="px-5 py-3 border-b border-neon/15 text-[11px] uppercase tracking-[0.3em] text-neon-dim">
          Últimos movimientos
        </div>
        {recents.length === 0 ? (
          <div className="p-5 text-sm text-muted-foreground">Aún no hay registros de acceso.</div>
        ) : (
          <div className="divide-y divide-neon/10">
            {recents.map((r) => (
              <Link
                key={r.id}
                to="/soci"
                className="flex items-center justify-between px-5 py-3 hover:bg-neon/5"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] uppercase tracking-widest px-2 py-1 rounded-full ${r.direction === "in" ? "bg-neon/15 text-neon border border-neon/40" : "bg-destructive/10 text-destructive border border-destructive/40"}`}
                  >
                    {r.direction === "in" ? (
                      <ArrowRight className="w-3 h-3" />
                    ) : (
                      <ArrowLeftIcon className="w-3 h-3" />
                    )}
                    {r.direction === "in" ? "Entrada" : "Salida"}
                  </span>
                  <div>
                    <div className="text-sm text-foreground">
                      {r.first_name} {r.last_name}
                    </div>
                    <div className="text-[10px] text-muted-foreground font-mono">
                      Nº {r.member_number}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {new Date(r.created_at).toLocaleString("es-ES")}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </SnoopLayout>
  );
}

function Stat({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number | string;
  icon: any;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-5 ${accent ? "border-neon/50 bg-neon/5 glow-neon-soft" : "border-neon/20 bg-card/60"}`}
    >
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.3em] text-neon-dim">
        <Icon className="w-3.5 h-3.5 text-neon" /> {label}
      </div>
      <div className={`mt-2 font-display text-3xl ${accent ? "text-neon" : "text-foreground"}`}>
        {value}
      </div>
    </div>
  );
}
