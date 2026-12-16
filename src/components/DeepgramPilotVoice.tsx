import { handleOrderDraft } from "@/lib/voice/order-draft-port";
import { orderNotice } from "@/lib/voice/order-notice";
import { getLocalCatalogAliases } from "@/lib/voice/catalog-aliases";
import { onCatalogChange } from "@/lib/voice/catalog-refresh";
import { getClubAccessControl } from "@/lib/club-access-control.functions";
import { connectionNotice } from "@/lib/voice/connection-result";
import { GervisGlossary } from "./GervisGlossary";
import {
  ChevronDown,
  Ellipsis,
  Headphones,
  Play,
  VolumeX,
  Languages,
  Mic,
  Pause,
  X,
} from "lucide-react";
import { flushSync } from "react-dom";
import { translatorHandoff, type TranslatorPair } from "@/lib/translator/handoff";
import { handleWorkspaceRequest } from "@/lib/gervis-snoop/workspace";
import { useVoiceDock } from "@/hooks/useVoiceDock";
import { SnoopVoiceCore, type VoicePhase } from "./SnoopVoiceCore";
import { SnoopWordmark } from "./SnoopWordmark";
import {
  voiceCopy,
  voiceField,
  voiceValue,
  voiceRejection,
  type VoiceLanguage,
} from "@/lib/gervis-snoop/voice-copy";
import "./gervis.css";
import { pendingExecution } from "@/lib/voice/pending-execution";
import { getClubTheme } from "@/lib/club-theme-storage";
import { ReplyGuard } from "@/lib/voice/reply-guard";
import { BargeIn, CaptureHealth, type ServerAudioHealthValue } from "@/lib/voice/audio-health";
import { PcmPlayback, resumePlaybackForAssistantText } from "@/lib/voice/pcm-playback";
import { VoiceTransport } from "@/lib/voice/transport";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useLocation } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { deepgramPilotCatalog } from "@/lib/deepgram-pilot.functions";
import { gatewayEvent, type GatewayEvent } from "@/lib/voice/gateway-events";
import type { DictationPhase } from "@/hooks/useWhisperDictation";

import { applyDeepgramDraft } from "@/lib/deepgram-draft-actions";
import { applicationPorts, voiceOwner } from "@/lib/voice/application-ports";
import type { AccountAccess } from "@/lib/access-context";
import { RECORDS_CHANGED } from "@/components/FinancialRecordDialog";
import { voiceGeneticsSource } from "@/lib/voice/source-links";

type Entry = { role: "user" | "assistant"; content: string };
type AudioState = {
  userId: string;
  ctx: AudioContext;
  stream: MediaStream;
  transport: VoiceTransport;
  node: AudioWorkletNode;
  source: MediaStreamAudioSourceNode;
  sink: GainNode;
  speaker: PcmPlayback;
  ready: boolean;
  gervis: boolean;
  openTranslator?: (pair: TranslatorPair, id?: string) => void;
  captureHealth: CaptureHealth;
  serverHealth: ServerAudioHealthValue | null;
  healthTimer?: ReturnType<typeof setInterval>;
};

export function DeepgramPilotVoice({
  requireGervis = false,
  glossary = false,
  preferenceOwner,
  onPhaseChange,
  access,
}: {
  requireGervis?: boolean;
  glossary?: boolean;
  preferenceOwner?: string;
  access: AccountAccess;
  onPhaseChange?: (phase: DictationPhase) => void;
}) {
  const navigate = useNavigate();
  const path = useLocation().pathname;
  const pathRef = useRef(path);
  pathRef.current = path;
  const accessRef = useRef(access);
  accessRef.current = access;
  const starting = useRef(false);
  const voiceValues = useRef<Record<string, Record<string, string>>>({});
  const utterancePath = useRef(path);
  const providerTurn = useRef<number | null>(null);
  const applying = useRef(false);
  const resumeRef = useRef<string | undefined>(undefined);
  const [usage, setUsage] = useState<{
    remainingSeconds: number;
    estimatedMicrousd: number | null;
  } | null>(null);
  const catalog = useServerFn(deepgramPilotCatalog);
  const audio = useRef<AudioState | null>(null);
  const activatingContext = useRef<AudioContext | null>(null);
  const activatingStream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const translator = useSyncExternalStore(
    translatorHandoff.subscribe,
    translatorHandoff.snapshot,
    translatorHandoff.serverSnapshot,
  );
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const diagnosticRef = useRef<HTMLDetailsElement>(null);
  const [running, setRunning] = useState(false);
  const [audioSuspended, setAudioSuspended] = useState(false);
  const [audioDiagnostic, setAudioDiagnostic] = useState<
    | (ReturnType<PcmPlayback["snapshot"]> & {
        microphoneLive: boolean;
        providerReady: boolean;
        connection: ReturnType<VoiceTransport["diagnostics"]>;
        input: ReturnType<CaptureHealth["snapshot"]>;
        server: ServerAudioHealthValue | null;
      })
    | null
  >(null);
  const [privateRecords, setPrivateRecords] = useState<Array<Record<string, unknown>>>([]);
  const [execution, setExecution] = useState<{
    id: string;
    token: string;
    enabled?: boolean;
    summary?: Record<string, unknown>;
    attested?: boolean;
    busy?: boolean;
    uncertain?: boolean;
    notice?: string;
  } | null>(null);
  const [status, setStatus] = useState("");
  const [resultNotice, setResultNotice] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  const [formatDiagnostic, setFormatDiagnostic] = useState<string | null>(null);
  const [language, setLanguage] = useState<VoiceLanguage>("es");
  const languageRef = useRef<VoiceLanguage>("es");
  const t = (key: Parameters<typeof voiceCopy>[1]) => voiceCopy(languageRef.current, key);
  const selectLanguage = (selected: VoiceLanguage) => {
    languageRef.current = selected;
    setLanguage(selected);
    try {
      if (preferenceOwner) {
        window.localStorage.setItem("snoop:voice-language:" + preferenceOwner, selected);
        window.localStorage.setItem("snoop:voice-language:owner", preferenceOwner);
      }
      window.localStorage.setItem("snoop:voice-language", selected);
      window.dispatchEvent(new Event("snoop:voice-language"));
    } catch {
      // Private browsing may disable persistence.
    }
  };
  // The new-member form uses the same voice-language preference; otherwise
  // selecting Spanish here can silently leave its local dictation in Italian.
  useEffect(() => {
    try {
      const fallback =
        (navigator.languages ?? [navigator.language])
          .map((locale) => locale.split("-")[0].toLowerCase())
          .find((v) => v === "it" || v === "es" || v === "en") ?? "es";
      const previousOwner = window.localStorage.getItem("snoop:voice-language:owner");
      const selected =
        (preferenceOwner &&
          window.localStorage.getItem("snoop:voice-language:" + preferenceOwner)) ??
        (!previousOwner || previousOwner === preferenceOwner
          ? window.localStorage.getItem("snoop:voice-language")
          : null) ??
        fallback;
      if (selected === "es" || selected === "it" || selected === "en") {
        languageRef.current = selected;
        setLanguage(selected);
      }
    } catch {
      // Storage can be blocked in a private tab. Keep the current language.
    }
  }, [preferenceOwner]);
  useEffect(() => {
    const clubId = access.clubId;
    if (!clubId || !requireGervis) return;
    return onCatalogChange(clubId, () => {
      const state = audio.current;
      if (state?.gervis && state.ready && accessRef.current.clubId === clubId) {
        state.transport.send({
          type: "AppCatalogChanged",
          aliases: getLocalCatalogAliases(state.userId, clubId),
        });
      }
    });
  }, [access.clubId, requireGervis, preferenceOwner]);
  const [consent, setConsent] = useState(false);
  const [lines, setLines] = useState<Entry[]>([]);
  const [gervisSession, setGervisSession] = useState(requireGervis);
  // Already-received session transcript only. No new storage or telemetry.
  const lastHeard = [...lines]
    .reverse()
    .find((line) => line.role === "user" && line.content.trim());

  const [citations, setCitations] = useState<{
    name: string;
    sources: string[];
    summary?: string;
    label: "webVerified" | "webUnavailable" | "webAmbiguous" | "webMissing";
  } | null>(null);
  const [verifiedCount, setVerifiedCount] = useState<number | null>(null);

  const interrupt = useCallback(() => {
    const state = audio.current;
    if (!state) return;
    state.speaker.interrupt();
    setStatus(voiceCopy(languageRef.current, "listening"));
  }, []);

  const stop = useCallback(
    (reason = "", preserveContext = false) => {
      generation.current++;
      starting.current = false;
      if (!preserveContext) {
        voiceValues.current = {};
        resumeRef.current = undefined;
      }
      setExpanded(false);
      setAudioDiagnostic(null);
      setHistoryOpen(false);
      if (!preserveContext) setLines([]);

      setFormatDiagnostic(null);
      setExecution(null);
      setPrivateRecords([]);
      setCitations(null);
      const state = audio.current;
      const pending = activatingContext.current;
      activatingStream.current?.getTracks().forEach((track) => track.stop());
      activatingStream.current = null;
      activatingContext.current = null;
      if (pending && pending !== state?.ctx) void pending.close().catch(() => {});
      audio.current = null;
      if (state) {
        resumeRef.current = preserveContext ? state.transport.checkpoint : undefined;
        clearInterval(state.healthTimer);
        state.ctx.onstatechange = null;
        state.node.port.onmessage = null;
        state.node.onprocessorerror = null;
        state.transport.stop();
        state.speaker.dispose();
        for (const node of [state.node, state.source, state.sink]) {
          try {
            node.disconnect();
          } catch {
            // An interrupted device can detach its nodes before teardown.
          }
        }
        state.stream.getTracks().forEach((track) => track.stop());
        void state.ctx.close().catch(() => {});
      }
      setResultNotice("");
      setStatus(reason);
      setPaused(preserveContext);
      setRunning(false);
      setAudioSuspended(false);
      onPhaseChange?.("idle");
    },
    [onPhaseChange],
  );

  useEffect(() => {
    const handleToggle = () => {
      if (!translatorHandoff.snapshot()) setOpen((value) => !value);
    };
    window.addEventListener("snoop:voice-toggle", handleToggle);
    return () => window.removeEventListener("snoop:voice-toggle", handleToggle);
  }, []);
  useEffect(() => {
    const onPageHide = () => {
      if (audio.current || starting.current) stop(voiceCopy(languageRef.current, "paused"), true);
    };
    const onHidden = () => {
      if (document.hidden) onPageHide();
    };
    document.addEventListener("visibilitychange", onHidden);
    document.addEventListener("freeze", onPageHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      document.removeEventListener("freeze", onPageHide);
      window.removeEventListener("pagehide", onPageHide);
      stop();
    };
  }, [stop]);
  useEffect(() => {
    if (!open && (audio.current || starting.current || paused)) stop();
  }, [open, paused, stop]);

  const play = useCallback((data: ArrayBuffer) => {
    const state = audio.current;
    if (!state) return;
    state.speaker.push(data);
  }, []);

  const start = async () => {
    if (
      audio.current ||
      starting.current ||
      !consent ||
      document.hidden ||
      translatorHandoff.snapshot()
    )
      return;
    starting.current = true;
    onPhaseChange?.("starting");
    setPaused(false);
    setStatus(t("checking"));
    setRunning(true);
    const current = ++generation.current;
    let ctx: AudioContext | undefined;
    let stream: MediaStream | undefined;
    let transport: VoiceTransport | undefined;
    try {
      // Audio activation stays in the click event for mobile Safari.
      ctx = new AudioContext({ sampleRate: 48000 });
      activatingContext.current = ctx;
      // Both activation requests belong to this gesture. Waiting for resume can
      // deadlock Safari before the microphone permission that unlocks its audio session.
      void ctx.resume().catch(() => {
        if (generation.current === current) {
          setAudioSuspended(true);
          setStatus(t("resume"));
        }
      });
      ctx.onstatechange = () => {
        if (audio.current?.ctx !== ctx) return;
        if ((ctx?.state as string) === "interrupted" || ctx?.state === "closed") {
          stop(t("paused"), true);
          return;
        }
        const paused = ctx?.state === "suspended";
        setAudioSuspended(paused);
        audio.current?.speaker.contextChanged();
        if (paused) setStatus(t("resume"));
        else if (audio.current?.ready) onPhaseChange?.("recording");
      };
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      if (generation.current !== current || document.hidden || translatorHandoff.snapshot()) {
        stream.getTracks().forEach((track) => track.stop());
        if (generation.current === current) stop(t("paused"), true);
        return;
      }
      activatingStream.current = stream;
      for (const track of stream.getAudioTracks()) {
        const lost = () => {
          if (generation.current === current) stop(t(track.muted ? "muted" : "micEnded"), true);
        };
        track.addEventListener("mute", lost, { once: true });
        track.addEventListener("ended", lost, { once: true });
        if (track.readyState !== "live" || track.muted) {
          lost();
          return;
        }
      }
      setStatus(t("checking"));
      // This call also verifies current club scope and the consented vocabulary.
      const names = await catalog({ data: { consent: true } });
      if (generation.current !== current) return;
      setVerifiedCount(names.categories.length);
      const { data: auth } = await supabase.auth.getSession();
      if (generation.current !== current) return;
      if (!auth.session?.access_token) throw Error(t("expired"));
      if (![16000, 24000, 44100, 48000].includes(ctx.sampleRate)) throw Error(t("unsupported"));
      const worklet =
        "class Capture extends AudioWorkletProcessor {process(inputs){const a=inputs[0]?.[0];if(a){this.v??=new Float32Array(2048);this.n??=0;for(const x of a){this.v[this.n++]=x;if(this.n===2048){const b=new ArrayBuffer(4096),d=new DataView(b);for(let i=0;i<2048;i++)d.setInt16(i*2,Math.max(-32768,Math.min(32767,this.v[i]*32768)),true);this.port.postMessage(b,[b]);this.n=0;}}}return true;}}registerProcessor('snoop-app-capture',Capture);";
      const blob = URL.createObjectURL(new Blob([worklet], { type: "application/javascript" }));
      try {
        await ctx.audioWorklet.addModule(blob);
      } finally {
        URL.revokeObjectURL(blob);
      }
      if (generation.current !== current) return;
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "snoop-app-capture");
      const sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);
      const target =
        (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/api/snoop-deepgram/socket";
      const state: AudioState = {
        userId: auth.session.user.id,
        ctx,
        stream,
        transport: null as unknown as VoiceTransport,
        node,
        source,
        sink,
        speaker: new PcmPlayback(ctx, (notice) => {
          if (generation.current !== current) return;
          if (notice === "blocked") {
            setAudioSuspended(true);
            setStatus(t("resume"));
          } else if (notice === "playing") {
            setAudioSuspended(false);
            setStatus(t("speaking"));
          } else if (notice === "idle") setStatus(t("listening"));
          else setStatus(t(notice === "empty" ? "noAudio" : notice));
        }),
        ready: false,
        gervis: false,
        captureHealth: new CaptureHealth(),
        serverHealth: null,
      };
      audio.current = state;
      activatingStream.current = null;
      if (activatingContext.current === ctx) activatingContext.current = null;
      state.speaker.contextChanged();
      if (!paused) setLines([]);
      setResultNotice("");
      setGervisSession(requireGervis);

      setRunning(true);
      const supportsEchoCancellation =
        stream.getAudioTracks()[0]?.getSettings?.().echoCancellation === true;
      const bargeIn = new BargeIn(supportsEchoCancellation);
      const replyGuard = new ReplyGuard(
        state.ctx.sampleRate,
        supportsEchoCancellation,
        state.speaker,
      );
      node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        if (
          generation.current !== current ||
          audio.current !== state ||
          document.hidden ||
          state.ctx.state !== "running" ||
          translatorHandoff.snapshot()
        )
          return;
        if (!state.captureHealth.record(event.data)) return;
        if (state.gervis) {
          replyGuard.capture(event.data, state.ctx.currentTime, state.speaker.playUntil, (frame) =>
            state.transport.capture(frame),
          );
          return;
        }
        const decision = bargeIn.inspect(
          event.data,
          state.ctx.currentTime,
          state.speaker.playUntil,
        );
        if (decision === "echo") return;
        if (decision === "interrupt") interrupt();
        state.transport.capture(event.data);
      };
      let actionQueue = Promise.resolve();
      // A late receipt from an older transaction can never close this review.
      let executionId: string | null = null;
      state.openTranslator = (pair, id) => {
        if (generation.current !== current || audio.current !== state) return;
        const club = accessRef.current.clubId;
        const opened =
          state.ready &&
          state.gervis &&
          !document.hidden &&
          accessRef.current.status === "active" &&
          accessRef.current.role === "admin" &&
          !!club &&
          !executionId &&
          !applying.current &&
          (!id || pathRef.current === utterancePath.current) &&
          translatorHandoff.open(voiceOwner(auth.session!.user.id, club), pair, flushSync);
        try {
          if (id) state.transport.send({ type: "AppTranslatorResult", id, opened });
          if (!opened) setResultNotice(t(executionId ? "reviewFirst" : "unavailable"));
        } finally {
          // Acknowledgement and teardown run in one task. Only a separate
          // operator gesture in the local translator can request its mic.
          if (opened) stop(t("paused"), true);
        }
      };
      const receive = async (message: GatewayEvent) => {
        if (generation.current !== current || document.hidden || translatorHandoff.snapshot())
          return;
        try {
          if (message.type === "AppLanguageUnverified") {
            setResultNotice(
              {
                it: "Cambio di lingua non confermato",
                es: "Cambio de idioma sin confirmar",
                en: "Language change unconfirmed",
              }[languageRef.current],
            );
            return;
          }
          if (message.type === "AppOrderDraft") {
            const club = accessRef.current.clubId;
            if (!state.gervis || !state.ready || !club) return;
            const turn = providerTurn.current;
            const startedHere = pathRef.current === utterancePath.current;
            const reply = await handleOrderDraft(message, {
              owner: voiceOwner(state.userId, club),
              access: accessRef.current,
              path: () => pathRef.current,
              current: () =>
                startedHere &&
                generation.current === current &&
                audio.current === state &&
                state.ready &&
                state.gervis &&
                !executionId &&
                !applying.current &&
                !document.hidden &&
                !translatorHandoff.snapshot() &&
                accessRef.current.clubId === club &&
                accessRef.current.status === "active" &&
                turn === providerTurn.current,
              navigate: async (to) => {
                await navigate({ to });
                if (turn === providerTurn.current) utterancePath.current = to;
              },
            });
            if (generation.current === current && state.ready && audio.current === state) {
              state.transport.send(reply);
              if (turn === providerTurn.current)
                setResultNotice(orderNotice(reply.result, languageRef.current));
            }
            return;
          }
          if (message.type === "AppWorkspace") {
            if (!state.ready || !state.gervis) return;
            void handleWorkspaceRequest(
              message,
              voiceOwner(auth.session!.user.id, accessRef.current.clubId!),
              () =>
                generation.current === current &&
                audio.current === state &&
                state.ready &&
                !document.hidden,
              (result) => state.transport.send(result),
            ).catch(() => {
              if (generation.current === current) setResultNotice(t("unavailable"));
            });
            return;
          }
          if (message.type === "AppTranslator") {
            state.openTranslator?.({ source: message.source, target: message.target }, message.id);
            return;
          }
          if (message.type === "AppLanguage") {
            if (state.ready && state.gervis) {
              selectLanguage(message.language);
              setResultNotice("");
              setStatus(t("listening"));
            }
            return;
          }
          if (message.type === "AppPrivateRecords" && Array.isArray(message.rows)) {
            setPrivateRecords(message.rows.slice(0, 6));
            if (message.gervis !== true) setExpanded(true);
            setResultNotice(message.rows.length ? t("records") : t("empty"));
          } else if (
            message.type === "AppAccessControlStatus" &&
            typeof message.enabled === "boolean"
          ) {
            setResultNotice(t(message.enabled ? "accessOn" : "accessOff"));
          } else if (message.type === "AppInspectionResult") {
            if (message.kind === "member_expiry") {
              const date = message.summary?.expiresAt;
              if (
                providerTurn.current !== message.turn ||
                pathRef.current !== "/soci/" + message.destination?.memberId ||
                typeof date !== "string" ||
                !/^\d{4}-\d{2}-\d{2}$/.test(date)
              ) {
                setResultNotice(t("unavailable"));
                return;
              }
              const label = { it: "Scadenza", es: "Caducidad", en: "Expiry" }[languageRef.current];
              setResultNotice(
                label +
                  " · " +
                  new Intl.DateTimeFormat(languageRef.current, {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }).format(new Date(date)),
              );
            } else if (message.kind === "stock_locations")
              setResultNotice(
                `${t("warehouse")} · ${String(message.summary.almacen)} · Stock · ${String(message.summary.dispensario)} · ${t("total")} · ${String(message.summary.total)} ${message.summary.unit_type === "gr" ? "g" : t("units")}`,
              );
            else if (message.kind === "wallet_balance")
              setResultNotice(
                message.summary?.enabled &&
                  typeof message.summary.balanceCents === "number" &&
                  Number.isSafeInteger(message.summary.balanceCents)
                  ? `${t("balance")} · ${new Intl.NumberFormat(languageRef.current, { style: "currency", currency: "EUR" }).format(message.summary.balanceCents / 100)}`
                  : t("walletOff"),
              );
            else if (
              message.kind === "cash_session" &&
              typeof message.summary?.recordedCents === "number" &&
              Number.isSafeInteger(message.summary.recordedCents)
            )
              setResultNotice(
                `${t("income")} · ${new Intl.NumberFormat(languageRef.current, { style: "currency", currency: "EUR" }).format(message.summary.recordedCents / 100)}`,
              );
            else
              setResultNotice(
                `${t("verified")} · ${Array.isArray(message.summary?.records) ? message.summary.records.length : (message.summary?.count ?? 0)}`,
              );
            if (
              message.kind === "member_history" &&
              Number.isInteger(message.turn) &&
              message.turn === providerTurn.current &&
              pathRef.current === utterancePath.current &&
              typeof message.destination?.memberId === "string"
            ) {
              await navigate({ to: "/soci/$id", params: { id: message.destination.memberId } });
              const owner = voiceOwner(auth.session!.user.id, accessRef.current.clubId!);
              const port = await applicationPorts.wait(
                owner,
                "member.sections",
                () => generation.current === current && accessRef.current.status === "active",
              );
              port.open?.("history");
            }
          } else if (message.type === "AppExecutionRejected") {
            const notice = voiceRejection(languageRef.current, message.code);
            setResultNotice(notice);
            setExecution((current) => (current ? { ...current, busy: false, notice } : null));
          } else if (message.type === "AppExecutionPrepared") {
            if (
              typeof message.id === "string" &&
              typeof message.token === "string" &&
              (typeof message.enabled === "boolean" || typeof message.summary?.label === "string")
            ) {
              executionId = message.id;
              pendingExecution(
                window.sessionStorage,
                voiceOwner(auth.session!.user.id, accessRef.current.clubId!),
              ).save(message.id);
              setExecution({
                id: message.id,
                token: message.token,
                enabled: message.enabled,
                summary: message.summary,
              });
              setPrivateRecords([]);
              setResultNotice("");
              setExpanded(false);
              setHistoryOpen(false);
            }
          } else if (message.type === "AppExecutionExpired") {
            if (message.id !== executionId) return;
            executionId = null;
            pendingExecution(
              window.sessionStorage,
              voiceOwner(auth.session!.user.id, accessRef.current.clubId!),
            ).clear(message.id);
            setExecution(null);
            setResultNotice(t("reviewExpired"));
          } else if (message.type === "AppExecutionCancelRequested") {
            if (message.id !== executionId) return;
            const notice = t("cancelFirst");
            setStatus(notice);
            setExecution((current) => (current ? { ...current, notice } : null));
          } else if (message.type === "AppExecutionResult") {
            if (message.id !== executionId) return;
            if (
              ["completed", "cancelled"].includes(message.status) &&
              typeof message.id === "string"
            )
              pendingExecution(
                window.sessionStorage,
                voiceOwner(auth.session!.user.id, accessRef.current.clubId!),
              ).clear(message.id);
            const notice = t(
              message.status === "completed"
                ? "confirmed"
                : message.status === "cancelled"
                  ? "cancelled"
                  : message.status === "confirmation_required"
                    ? "unconfirmed"
                    : "uncertain",
            );
            setResultNotice(notice);
            setStatus(notice);
            setExecution((current) =>
              ["completed", "confirmation_required", "cancelled"].includes(message.status)
                ? null
                : current
                  ? { ...current, busy: false, uncertain: message.status === "uncertain", notice }
                  : null,
            );
            if (
              message.status === "completed" &&
              typeof message.action === "string" &&
              auth.session?.user.id &&
              accessRef.current.clubId
            ) {
              const owner = voiceOwner(auth.session.user.id, accessRef.current.clubId);
              if (message.action === "theme.set") {
                try {
                  const clubId = accessRef.current.clubId;
                  const themeId = await getClubTheme(clubId);
                  if (generation.current === current && accessRef.current.clubId === clubId)
                    window.dispatchEvent(
                      new CustomEvent("snoop:club-theme-changed", { detail: { clubId, themeId } }),
                    );
                } catch {
                  setResultNotice(t("savedRefresh"));
                }
              }
              const port =
                message.action.startsWith("category.") ||
                message.action.startsWith("product.") ||
                message.action.startsWith("stock.")
                  ? "products.page"
                  : message.action.startsWith("fee.")
                    ? "admin.membership_fee"
                    : message.action.startsWith("member.")
                      ? "member.sections"
                      : message.action.startsWith("cash.")
                        ? "cash.page"
                        : message.action.startsWith("finance.")
                          ? "finance.page"
                          : null;
              if (port) {
                try {
                  await applicationPorts.get(owner, port)?.refresh?.();
                } catch {
                  setResultNotice(t("savedRefresh"));
                }
              }
              if (
                message.action.startsWith("cash.") ||
                message.action.startsWith("wallet.") ||
                message.action === "member.renew" ||
                message.action === "member.create"
              )
                window.dispatchEvent(new Event(RECORDS_CHANGED));
            }
          } else if (message.type === "AppAudioHealth") {
            state.serverHealth = message;
          } else if (message.type === "AppUsage") {
            const u = message.usage;
            if (Number.isFinite(u?.remainingSeconds) && u.remainingSeconds >= 0)
              setUsage({
                remainingSeconds: u.remainingSeconds,
                estimatedMicrousd: Number.isFinite(u.estimatedMicrousd)
                  ? u.estimatedMicrousd
                  : null,
              });
          } else if (message.type === "AppReady") {
            if (requireGervis && message.gervis !== true) {
              stop(t("invalidResponse"));
              return;
            }
            state.ready = true;
            state.gervis = message.gervis === true;
            setGervisSession(message.gervis === true);
            const oldRequest = pendingExecution(
              window.sessionStorage,
              voiceOwner(auth.session!.user.id, accessRef.current.clubId!),
            ).read();
            if (oldRequest) {
              executionId = oldRequest;
              state.transport.send({ type: "AppExecutionRecover", id: oldRequest });
            }
            state.speaker.beginResponse();
            if (state.ctx.state !== "running") {
              state.speaker.contextChanged();
              return;
            }
            onPhaseChange?.("recording");
            setStatus(t(message.awaitingName ? "sayName" : "listening"));
          } else if (
            message.type === "ConversationText" &&
            ["user", "assistant"].includes(message.role)
          ) {
            // Real Deepgram streams can omit AgentStartedSpeaking/AgentThinking.
            // An assistant transcript is a trustworthy new-turn boundary:
            // release the barge-in mute before its PCM audio arrives.
            resumePlaybackForAssistantText(state.speaker, message.role);
            setLines((prev) => [
              ...prev,
              {
                role: message.role,
                content: String(message.content).slice(0, 1200),
              },
            ]);
          } else if (message.type === "UserStartedSpeaking") {
            providerTurn.current = message.turn ?? null;
            utterancePath.current = pathRef.current;
            if (
              state.gervis &&
              !replyGuard.canInterrupt(state.ctx.currentTime, state.speaker.playUntil)
            )
              return;
            replyGuard.reset();
            setResultNotice("");
            setFormatDiagnostic(null);
            interrupt();
            setStatus(t("listening"));
          } else if (message.type === "AgentStartedSpeaking") {
            replyGuard.reset();
            // Deepgram can begin the next audio response without an AgentThinking event.
            // A previous interruption must suppress the old response, not all future speech.
            state.speaker.beginResponse();
            if (state.ctx.state !== "running") {
              setAudioSuspended(true);
              setStatus(t("resume"));
            }
          } else if (message.type === "AgentThinking") {
            state.speaker.beginResponse();
            setStatus(t("thinking"));
          } else if (message.type === "AgentAudioDone") {
            state.speaker.finishResponse();
          } else if (message.type === "AppProposal") {
            const result = message.result;
            setPrivateRecords([]);
            if (message.gervis === true) {
              setExpanded(false);
              setHistoryOpen(false);
            }
            if (!result.ok || !result.proposal) {
              if (message.gervis === true && result.reason === "format") {
                const safe = (s: unknown) =>
                  typeof s === "string" && /^[a-zA-Z0-9_.]{1,100}$/.test(s);
                const details = Array.isArray(result.fields)
                  ? result.fields
                      .slice(0, 8)
                      .filter((x) => x && safe(x.field) && safe(x.code))
                      .map((x) => x.field + ": " + x.code)
                      .join(" · ")
                  : "";
                setFormatDiagnostic(details || "proposal: invalid_arguments");
              }
              setResultNotice(
                result.reason === "format"
                  ? t("format")
                  : result.reason === "permission"
                    ? t("PERMISSION_DENIED")
                    : result.reason === "declined"
                      ? t("declined")
                      : t("technical"),
              );
              return;
            }
            if (result.proposal.intent === "stop") {
              stop();
              setOpen(false);
              return;
            }
            if (applying.current || pathRef.current !== utterancePath.current) {
              if (message.shortcut === true && message.id)
                state.transport.send({
                  type: "AppShortcutResult",
                  id: message.id,
                  target: result.proposal.target,
                  opened: false,
                });
              else if (message.id)
                state.transport.send({
                  type: "AppActionResult",
                  id: message.id,
                  status: "rejected",
                  code: "STALE",
                  applied: [],
                  skipped: [],
                });
              setResultNotice(t("stale"));
              return;
            }
            applying.current = true;
            try {
              const applied = await applyDeepgramDraft(result.proposal, {
                access: accessRef.current,
                owner: voiceOwner(auth.session!.user.id, accessRef.current.clubId!),
                path: () => pathRef.current,
                current: () => generation.current === current && audio.current === state,
                navigate: async (to) => {
                  await navigate({ to });
                  utterancePath.current = to;
                },
                last: voiceValues.current,
                reportDay: message.cashDay,
                operatorWords: message.correctionText,
                verifyNavigation: message.gervis === true,
                accessControlEnabled: async () => (await getClubAccessControl()).enabled,
              });
              if (generation.current !== current) return;
              if (message.shortcut === true && message.id)
                state.transport.send({
                  type: "AppShortcutResult",
                  id: message.id,
                  target: applied.proposal.target,
                  opened: true,
                });
              else if (message.id)
                state.transport.send({
                  type: "AppActionResult",
                  id: message.id,
                  status:
                    applied.proposal.intent === "review"
                      ? "confirmation_required"
                      : ["navigate", "search", "member_section"].includes(applied.proposal.intent)
                        ? "opened"
                        : "prepared",
                  applied: applied.applied,
                  skipped: applied.skipped,
                  code:
                    message.gervis === true && applied.searchOutcome === "multiple"
                      ? applied.proposal.target === "members"
                        ? "MEMBER_AMBIGUOUS"
                        : "PRODUCT_AMBIGUOUS"
                      : applied.skipped.length
                        ? "MANUAL_EDIT_PRESERVED"
                        : applied.proposal.intent === "review"
                          ? "CONFIRMATION_REQUIRED"
                          : "OK",
                });

              if (message.gervis === true) setFormatDiagnostic(null);
              setResultNotice(
                applied.searchOutcome === "multiple"
                  ? t("select")
                  : applied.skipped.length
                    ? t("protected")
                    : applied.proposal.intent === "review"
                      ? t("review")
                      : applied.proposal.intent === "stock_draft"
                        ? t("preview")
                        : ["navigate", "search", "member_section"].includes(applied.proposal.intent)
                          ? t("opened")
                          : t("draft"),
              );
            } catch (error) {
              if (generation.current !== current) return;
              const reason = error instanceof Error ? error.message : "";
              const reference =
                reason === "SNOOP_ACCESS_DISABLED" && message.gervis === true
                  ? "ACCESS_DISABLED"
                  : reason === "SNOOP_PRODUCT_NOT_FOUND" && message.gervis === true
                    ? "PRODUCT_NOT_FOUND"
                    : reason === "SNOOP_PROPOSAL_NOT_AUTHORIZED" && message.gervis === true
                      ? "PERMISSION_DENIED"
                      : reason === "SNOOP_FORM_FIELD_UNSUPPORTED" && message.gervis === true
                        ? "FIELD_UNSUPPORTED"
                        : reason === "SNOOP_FORM_FIELD_READ_ONLY" && message.gervis === true
                          ? "FIELD_READ_ONLY"
                          : reason === "SNOOP_FORM_NOT_APPLIED" && message.gervis === true
                            ? "FORM_NOT_APPLIED"
                            : reason === "SNOOP_STOCK_DRAFT_UNAVAILABLE" && message.gervis === true
                              ? "STOCK_DRAFT_UNAVAILABLE"
                              : reason === "SNOOP_MEMBER_NOT_FOUND" && message.gervis === true
                                ? "MEMBER_NOT_FOUND"
                                : reason === "SNOOP_MEMBER_SEARCH_UNAVAILABLE" &&
                                    message.gervis === true
                                  ? "MEMBER_SEARCH_UNAVAILABLE"
                                  : reason === "SNOOP_SURNAME_SPELLING_UNCLEAR" &&
                                      message.gervis === true
                                    ? "SURNAME_SPELLING_UNCLEAR"
                                    : reason === "SNOOP_EMAIL_CORRECTION_UNCLEAR" &&
                                        message.gervis === true
                                      ? "EMAIL_CORRECTION_UNCLEAR"
                                      : reason === "SNOOP_MEMBERSHIP_FEE_NOT_FOUND"
                                        ? "REFERENCE_NOT_FOUND"
                                        : reason === "SNOOP_MEMBERSHIP_FEE_AMBIGUOUS"
                                          ? "AMBIGUOUS_REFERENCE"
                                          : reason === "SNOOP_MEMBER_FIELD_DISABLED"
                                            ? "FIELD_DISABLED"
                                            : "FORM_UNAVAILABLE";
              if (message.shortcut === true && message.id)
                state.transport.send({
                  type: "AppShortcutResult",
                  id: message.id,
                  target: result.proposal.target,
                  opened: false,
                });
              else if (message.id)
                state.transport.send({
                  type: "AppActionResult",
                  id: message.id,
                  status: "rejected",
                  applied: [],
                  skipped: [],
                  code: reference,
                });
              setResultNotice(
                reason === "SNOOP_FORM_UNAVAILABLE_MEMBER_CARD" ? t("memberCard") : t(reference),
              );
            } finally {
              applying.current = false;
            }
          } else if (message.type === "AppReadFailure") {
            setPrivateRecords([]);
            setResultNotice(
              message.reason === "permission"
                ? t("PERMISSION_DENIED")
                : message.reason === "not_found"
                  ? t("VOICE_REFERENCE_NOT_FOUND")
                  : message.reason === "format"
                    ? t("format")
                    : t("technical"),
            );
          } else if (message.type === "AppAnalyticsResult") {
            if (message.turn !== providerTurn.current) return;
            const r = message.summary;
            const value = r.euros !== undefined ? r.euros + " €" : String(r.count);
            const change = r.comparison?.change_percent;
            const caption = [
              t(r.metric),
              value,
              r.cash_only ? t("cashOnly") : null,
              r.scope === "own" ? t("own") : "Club",
              r.from === r.to ? r.from : r.from + " – " + r.to,
              typeof change === "number"
                ? new Intl.NumberFormat(languageRef.current, {
                    signDisplay: "exceptZero",
                    maximumFractionDigits: 2,
                  }).format(change) + "%"
                : null,
            ];
            setResultNotice(caption.filter(Boolean).join(" · "));
          } else if (message.type === "AppActivityResult") {
            const summary = message.summary;
            if (
              Number.isSafeInteger(summary?.count) &&
              summary.count >= 0 &&
              [
                "new_members",
                "new_products",
                "stock_movements",
                "completed_orders",
                "cancelled_orders",
                "membership_receipts",
              ].includes(summary.metric)
            ) {
              setResultNotice(
                `${t(summary.metric)} · ${summary.count} · ${summary.scope === "own" ? t("own") : "Club"} · ${summary.from}${summary.from === summary.to ? "" : " – " + summary.to}`,
              );
            }
          } else if (message.type === "AppCashResult" || message.type === "AppCashPeriodResult") {
            const summary = message.summary;
            if (Number.isSafeInteger(summary?.cents)) {
              const dates = summary.day ?? [summary.from, summary.to].join(" – ");
              const amount = new Intl.NumberFormat(languageRef.current, {
                style: "currency",
                currency: "EUR",
              }).format(summary.cents / 100);
              const scope =
                summary.scope === "club"
                  ? "Club"
                  : summary.scope === "selected_collaborator"
                    ? t("staff")
                    : t("own");
              setResultNotice(`${amount} · ${scope} · ${dates}`);
            }
          } else if (
            message.type === "AppGeneticsResult" &&
            typeof message.name === "string" &&
            Array.isArray(message.sources)
          ) {
            const sources = [
              ...new Set(message.sources.filter((s) => voiceGeneticsSource(s, message.name))),
            ].slice(0, 9);
            const label =
              message.status === "ambiguous"
                ? "webAmbiguous"
                : message.status === "not_found"
                  ? "webMissing"
                  : message.status === "unavailable" || !sources.length
                    ? "webUnavailable"
                    : "webVerified";
            setCitations({
              name: message.name.slice(0, 100),
              label,
              sources: label === "webVerified" || label === "webAmbiguous" ? sources : [],
              summary: label === "webVerified" ? message.summary : undefined,
            });
            setResultNotice(t(label));
          } else if (message.type === "AppError") {
            stop(t(connectionNotice("PROVIDER_ERROR")), true);
          } else if (message.type === "AppClosed") {
            stop(t(connectionNotice(message.code)));
          }
        } catch {
          if (generation.current === current) stop(t("invalidResponse"));
        }
      };
      transport = new VoiceTransport({
        url: target,
        sampleRate: ctx.sampleRate,
        resume: resumeRef.current,
        foreground: () =>
          !document.hidden && !translatorHandoff.snapshot() && generation.current === current,
        payload: async () => {
          const { data } = await supabase.auth.getSession();
          if (!data.session || data.session.user.id !== auth.session!.user.id)
            throw Error("SESSION_EXPIRED");
          return {
            type: "AppStart",
            token: data.session.access_token,
            consent: true,
            synthetic: true,
            ...(requireGervis
              ? {
                  engine: "gervis",
                  aliases: getLocalCatalogAliases(state.userId, accessRef.current.clubId!),
                }
              : {}),
            language: languageRef.current,
            sampleRate: state.ctx.sampleRate,
          };
        },
        binary: play,
        message: (m) => {
          const event = gatewayEvent.safeParse(m);
          if (!event.success) {
            setResultNotice(t("invalidResponse"));
            return;
          }
          if (
            event.data.type === "AppOrderDraft" ||
            event.data.type === "AppProposal" ||
            event.data.type === "AppTranslator"
          )
            actionQueue = actionQueue
              .then(() => receive(event.data))
              .catch(() => {
                if (generation.current === current) stop(t("interrupted"));
              });
          else void receive(event.data);
        },
        phase: (phase) => {
          if (generation.current !== current) return;
          if (phase === "paused" || phase === "reconnecting") {
            replyGuard.reset();
            state.ready = false;
            setResultNotice("");
            setExecution((current) =>
              current ? { ...current, busy: false, uncertain: true } : null,
            );
          }
          if (phase === "paused") {
            interrupt();
            setStatus(t("localStandby"));
          }
          if (phase === "reconnecting") {
            state.speaker.interrupt();
            setStatus(t("reconnecting"));
          }
        },
        fatal: (code) => {
          if (generation.current !== current) return;
          const notice = connectionNotice(code);
          stop(
            t(notice),
            ![
              "invalidResponse",
              "expired",
              "PERMISSION_DENIED",
              "resumeExpired",
              "clubBudget",
              "providerCredit",
              "providerKey",
            ].includes(notice),
          );
        },
      });
      state.transport = transport;
      let previousFault: string | null = null;
      const diagnostic = () => ({
        ...state.speaker.snapshot(),
        microphoneLive: state.stream.getAudioTracks().some((t) => t.readyState === "live"),
        providerReady: state.ready,
        input: state.captureHealth.snapshot(),
        server: state.serverHealth,
        connection: state.transport.diagnostics(),
      });
      state.node.onprocessorerror = () => {
        if (audio.current !== state) return;
        state.captureHealth.processorFailed();
        stop(t("processor"), true);
      };
      let blockedSince: number | undefined;
      state.healthTimer = setInterval(() => {
        if (audio.current !== state || document.hidden) return;
        const fault = state.captureHealth.fault(
          state.ctx.state === "running",
          state.stream.getAudioTracks().some((t) => t.muted),
        );
        if (fault === "AUDIO_CONTEXT_BLOCKED") {
          blockedSince ??= performance.now();
          // Keep the tap-to-resume path for autoplay blocks. An abandoned or
          // interrupted session must not hold an open provider connection.
          if (performance.now() - blockedSince > 15000) {
            stop(t("paused"), true);
            return;
          }
          setAudioSuspended(true);
          setStatus(t("resume"));
        } else if (fault) {
          stop(
            t(
              fault === "MICROPHONE_MUTED"
                ? "muted"
                : fault === "AUDIO_PROCESSOR_ERROR"
                  ? "processor"
                  : "noFrames",
            ),
            true,
          );
          return;
        } else if (previousFault)
          setStatus(state.speaker.snapshot().scheduledNodes ? t("speaking") : t("listening"));
        if (!fault) blockedSince = undefined;
        previousFault = fault;
        if (accessRef.current.role === "admin" && diagnosticRef.current?.open)
          setAudioDiagnostic(diagnostic());
      }, 1000);
      await transport.start();
    } catch (error) {
      if (generation.current === current)
        stop(
          error instanceof DOMException &&
            ["NotAllowedError", "NotFoundError", "NotReadableError"].includes(error.name)
            ? t("micUnavailable")
            : error instanceof Error &&
                [t("expired"), t("unsupported")].some((notice) => notice === error.message)
              ? error.message
              : t("technical"),
          paused,
        );
    } finally {
      if (generation.current === current) starting.current = false;
    }
  };

  const compact = (running || paused) && !expanded && !execution;
  const visible = open && !translator;
  const pauseLabel = language === "it" ? "Pausa" : language === "es" ? "Pausar" : "Pause";
  const translatorLabel =
    language === "it" ? "Traduttore" : language === "es" ? "Traductor" : "Translator";

  const failed =
    !running &&
    !!status &&
    ![t("stopped"), t("closed"), t("paused")].some((entry) => entry === status);
  const phase: VoicePhase = failed
    ? "error"
    : audioSuspended || paused || status === t("localStandby")
      ? "paused"
      : !running
        ? "idle"
        : execution
          ? "review"
          : status === t("speaking")
            ? "speaking"
            : [t("thinking"), t("checking"), t("reconnecting")].some((entry) => entry === status)
              ? "working"
              : [t("noAudio"), t("invalid"), t("silent"), t("overflow")].some(
                    (entry) => entry === status,
                  )
                ? "error"
                : "listening";
  const canFloat = compact && running && !audioSuspended && phase !== "error";
  const { toggleDock, ...drag } = useVoiceDock(panelRef, visible, canFloat, preferenceOwner);
  const close = () => {
    stop();
    setOpen(false);
  };
  const operation = execution ? (execution.notice ?? t("reviewFirst")) : resultNotice;
  const caption = audioSuspended
    ? t("resume")
    : status && status !== operation
      ? status
      : running
        ? t("listening")
        : t("ready");
  const latest = lines.at(-1);
  return visible ? (
    <section
      ref={panelRef}
      role="dialog"
      aria-label="SNOOP Voice"
      className="gervis-panel"
      data-compact={compact}
      data-live={running && !audioSuspended}
      data-speaking={phase === "speaking"}
      data-phase={phase}
      lang={language}
    >
      <div className="gervis-heading">
        {canFloat ? (
          <button
            type="button"
            className="snoop-voice-handle"
            {...drag}
            aria-label={t("move")}
            title={t("move")}
            onClick={toggleDock}
          >
            <SnoopVoiceCore audio={audio} phase={phase} />
          </button>
        ) : (
          <SnoopVoiceCore audio={audio} phase={phase} />
        )}
        <div className="snoop-voice-identity">
          <SnoopWordmark />
          <p role={operation ? undefined : "status"} title={caption}>
            {caption}
          </p>
        </div>
        <div className="gervis-actions">
          {running && !execution && (
            <button
              type="button"
              aria-label={t(expanded ? "compact" : "details")}
              title={t(expanded ? "compact" : "details")}
              aria-expanded={expanded}
              onClick={() => {
                setExpanded(!expanded);
                setHistoryOpen(!expanded);
                if (panelRef.current) panelRef.current.scrollTop = 0;
              }}
            >
              {expanded ? <ChevronDown size={19} /> : <Ellipsis size={19} />}
            </button>
          )}
          {running && audioSuspended && (
            <button
              type="button"
              aria-label={t("resume")}
              onClick={() => {
                const state = audio.current;
                if (!state) return;
                void state.ctx
                  .resume()
                  .then(() => {
                    if (audio.current !== state) return;
                    const paused = state.ctx.state !== "running";
                    setAudioSuspended(paused);
                    if (!paused && state.ready) onPhaseChange?.("recording");
                    state.speaker.contextChanged();
                    if (paused) setStatus(t("resume"));
                    else if (!state.speaker.snapshot().scheduledNodes) setStatus(t("listening"));
                  })
                  .catch(() => {
                    if (audio.current === state) setStatus(t("resume"));
                  });
              }}
            >
              <Headphones size={18} />
            </button>
          )}

          {paused && (
            <button
              type="button"
              className="gervis-resume"
              aria-label={t("resume")}
              title={t("resume")}
              disabled={!consent}
              onClick={() => void start()}
            >
              <Play size={17} fill="currentColor" />
            </button>
          )}
          {running && !audioSuspended && (
            <button
              type="button"
              aria-label={t("interrupt")}
              title={t("interrupt")}
              onClick={interrupt}
            >
              <VolumeX size={18} />
            </button>
          )}
          {running && !execution && (
            <button
              type="button"
              aria-label={pauseLabel}
              title={pauseLabel}
              onClick={() => stop(t("paused"), true)}
            >
              <Pause size={15} fill="currentColor" />
            </button>
          )}
          <button
            type="button"
            className="snoop-voice-close"
            aria-label={t("close")}
            title={t("close")}
            onClick={close}
          >
            <X size={19} />
          </button>
        </div>
      </div>
      {operation && (
        <p className="gervis-operation" role="status" title={operation}>
          {operation}
        </p>
      )}
      {gervisSession && compact && running && lastHeard && (
        <p data-testid="gervis-last-heard" className="gervis-last-heard" title={lastHeard.content}>
          {lastHeard.content}
        </p>
      )}
      {!running && !paused && (
        <div className="snoop-voice-start">
          <p>{t("privacy")}</p>
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            {t("consent")}
          </label>
          <button
            type="button"
            className="gervis-primary"
            disabled={!consent}
            onClick={() => void start()}
          >
            <Mic size={17} />
            {t("start")}
          </button>
          {requireGervis && access.role === "admin" && (
            <GervisGlossary language={language} remoteEnabled={glossary} />
          )}
        </div>
      )}
      {!!privateRecords.length && expanded && (
        <section aria-label={t("authorized")}>
          <ol>
            {privateRecords.map((row, index) => (
              <li key={String(row.ref)}>
                {index + 1}.{" "}
                {String(
                  row.name ??
                    row.description ??
                    row.reference ??
                    (row.opened_at
                      ? `${t("register")} · ${String(row.opened_at)} · ${String(row.status)}`
                      : [row.first_name, row.last_name].filter(Boolean).join(" ")),
                )}
                {row.stock !== undefined
                  ? ` · ${row.stock_scope === "total" ? t("inventory") : "Stock"}: ${String(row.stock)} ${row.unit_type === "gr" ? "g" : row.unit_type === "unit" ? t("units") : t("unitUnknown")}`
                  : ""}
                {row.amount_cents !== undefined
                  ? ` · ${new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }).format(Number(row.amount_cents) / 100)}`
                  : ""}
                {row.created_at
                  ? ` · ${new Date(String(row.created_at)).toLocaleString(language, { timeZone: "Europe/Madrid" })}`
                  : ""}
                {row.price_cents !== undefined
                  ? ` · ${new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }).format(Number(row.price_cents) / 100)}`
                  : ""}
              </li>
            ))}
          </ol>
        </section>
      )}
      {execution && (
        <section aria-label={t("reviewTitle")}>
          {execution.summary ? (
            <>
              <strong>{String(execution.summary.label)}</strong>
              <dl>
                {[
                  ...Object.entries(execution.summary).filter(
                    ([key]) => !["label", "changes", "attestation"].includes(key),
                  ),
                  ...Object.entries(
                    execution.summary.changes && typeof execution.summary.changes === "object"
                      ? execution.summary.changes
                      : {},
                  ),
                ].map(([key, value], index) => (
                  <div key={index + "-" + key}>
                    <dt>{voiceField(language, key)}</dt>
                    <dd>{voiceValue(language, key, value)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p>{t(execution.enabled ? "enableControl" : "disableControl")}</p>
          )}
          {typeof execution.summary?.attestation === "string" && !execution.uncertain && (
            <label>
              <input
                type="checkbox"
                checked={execution.attested === true}
                onChange={(e) =>
                  setExecution((value) => (value ? { ...value, attested: e.target.checked } : null))
                }
              />
              {execution.summary.attestation}
            </label>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-11 rounded-xl border border-neon/60 bg-neon/10 px-3 text-sm disabled:opacity-50"
              disabled={
                execution.busy ||
                (!execution.uncertain &&
                  typeof execution.summary?.attestation === "string" &&
                  !execution.attested)
              }
              onClick={() => {
                if (!audio.current) return;
                setExecution({
                  ...execution,
                  busy: true,
                  notice: execution.uncertain ? t("checkingResult") : t("sending"),
                });
                audio.current.transport.send(
                  execution.uncertain
                    ? { type: "AppExecutionCheck", id: execution.id }
                    : {
                        type: "AppExecutionConfirm",
                        id: execution.id,
                        token: execution.token,
                        confirmed: true,
                        ...(execution.attested ? { receiptConfirmed: true } : {}),
                      },
                );
              }}
            >
              {execution.uncertain ? t("check") : t("confirm")}
            </button>
            <button
              type="button"
              className="min-h-11 rounded-xl border border-border px-3 text-sm disabled:opacity-50"
              disabled={execution.busy || execution.uncertain}
              onClick={() => {
                if (!audio.current) return;
                setExecution({ ...execution, busy: true, notice: t("cancelling") });
                audio.current.transport.send({
                  type: "AppExecutionCancel",
                  id: execution.id,
                  token: execution.token,
                });
              }}
            >
              {t("cancel")}
            </button>
          </div>
        </section>
      )}

      {execution && latest?.role === "assistant" && (
        <p className="snoop-review-reply" aria-live="polite">
          {latest.content}
        </p>
      )}
      {expanded &&
        !execution &&
        running &&
        gervisSession &&
        import.meta.env.VITE_SNOOP_TRANSLATOR_PREVIEW !== "false" && (
          <button
            type="button"
            className="snoop-voice-handoff"
            onClick={() =>
              audio.current?.openTranslator?.({
                source: language,
                target: language === "es" ? "en" : "es",
              })
            }
          >
            <Languages size={17} />
            {translatorLabel}
          </button>
        )}
      {citations && expanded && !execution && (
        <details className="snoop-web-citations">
          <summary>
            {t("sources")} · {citations.name}
          </summary>
          <p>{t(citations.label)}</p>
          {citations.summary && <p>{citations.summary}</p>}
          {citations.sources.length ? (
            citations.sources.map((source) => (
              <a
                key={source}
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: "block", overflowWrap: "anywhere" }}
              >
                {new URL(source).hostname}
              </a>
            ))
          ) : (
            <p>{t("noSources")}</p>
          )}
        </details>
      )}

      {historyOpen && expanded && !execution && lines.length > 0 && (
        <ol className="snoop-voice-history" aria-live="polite">
          {lines.map((line, i) => (
            <li key={i} data-role={line.role}>
              <b>{line.role === "user" ? t("you") : "SNOOP"}</b> {line.content}
            </li>
          ))}
        </ol>
      )}
      {access.role === "admin" && running && expanded && !execution && (
        <details ref={diagnosticRef}>
          <summary>{t("privateAudio")}</summary>
          <button
            type="button"
            onClick={() => {
              const state = audio.current;
              setAudioDiagnostic(
                state
                  ? {
                      ...state.speaker.snapshot(),
                      microphoneLive: state.stream
                        .getAudioTracks()
                        .some((track) => track.readyState === "live"),
                      providerReady: state.ready,
                      connection: state.transport.diagnostics(),
                      input: state.captureHealth.snapshot(),
                      server: state.serverHealth,
                    }
                  : null,
              );
            }}
          >
            {t("refreshAudio")}
          </button>
          {audioDiagnostic && (
            <pre style={{ fontSize: 10, whiteSpace: "pre-wrap" }}>
              {JSON.stringify(audioDiagnostic, null, 2)}
            </pre>
          )}
          <small>{t("diagnosticPrivacy")}</small>
          {formatDiagnostic && (
            <span
              className="block text-xs text-muted-foreground break-words"
              data-testid="gervis-format-diagnostic"
            >
              {language === "es"
                ? "Error técnico: "
                : language === "it"
                  ? "Errore tecnico: "
                  : "Technical error: "}
              {formatDiagnostic}
            </span>
          )}
          {usage && !compact && (
            <p style={{ fontSize: 11 }}>
              {t("minutesLeft")} · {(usage.remainingSeconds / 60).toFixed(1)} min ·{" "}
              {usage.estimatedMicrousd === null
                ? t("pendingCost")
                : `${t("estimate")} ${(usage.estimatedMicrousd / 1000000).toFixed(2)} USD`}
            </p>
          )}
          {verifiedCount !== null && (
            <p>
              {t("verifiedCategories")} · {verifiedCount}
            </p>
          )}
        </details>
      )}
    </section>
  ) : null;
}
