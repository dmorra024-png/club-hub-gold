import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ChevronDown, Ellipsis, Mic, Pause, Send, VolumeX, X } from "lucide-react";
import { useVoiceDock } from "@/hooks/useVoiceDock";
import type { DictationPhase } from "@/hooks/useWhisperDictation";
import { translatorHandoff } from "@/lib/translator/handoff";
import { localVoice } from "@/lib/translator/protocol";
import { voiceCopy, type VoiceLanguage } from "@/lib/gervis-snoop/voice-copy";
import { AdaptiveCapture, CachedRecognizer, cachedRecognition } from "@/lib/adaptive/audio-browser";
import { audioWav } from "@/lib/adaptive/audio";
import { SnoopVoiceCore, type VoicePhase } from "./SnoopVoiceCore";
import { SnoopWordmark } from "./SnoopWordmark";
import { OfflineSpeechSetup } from "./OfflineSpeechSetup";
import "./gervis.css";
import "./adaptive-voice.css";

type Reply = {
  reply: string;
  language: VoiceLanguage;
  localOnly?: boolean;
  links?: string[];
  silent?: boolean;
  stop?: boolean;
};
type Props = {
  offlineOnly?: boolean;
  onClose?: () => void;
  scope: string;
  language: VoiceLanguage;
  children?: ReactNode;
  onTurn: (input: {
    text?: string;
    audio?: string;
    signal: AbortSignal;
    localOnly?: boolean;
  }) => Promise<Reply>;
  onPhase: (phase: DictationPhase) => void;
};
const copy = {
  review: [
    "Revisa el texto antes de enviarlo.",
    "Verifica il testo prima di inviarlo.",
    "Check the transcript before sending.",
  ],
  needCache: [
    "Usa el teclado o prepara los modelos del traductor en este dispositivo.",
    "Scrivi o prepara i modelli del traduttore su questo dispositivo.",
    "Type or prepare translator models on this device.",
  ],
  privateMic: [
    "La transcripción se realiza en el dispositivo.",
    "La trascrizione avviene sul dispositivo.",
    "Speech is transcribed on this device.",
  ],
  privacy: [
    "Se envían al servicio autorizado las frases detectadas. La detección se realiza aquí y puede captar otras voces.",
    "Le frasi rilevate vengono inviate al servizio autorizzato. Il rilevamento è locale e può captare altre voci.",
    "Detected phrases are sent to the authorized service. Local detection may also pick up other voices.",
  ],
  local: ["Transcribir en el dispositivo", "Trascrivi sul dispositivo", "Transcribe on device"],
  type: ["Escribe a SNOOP", "Scrivi a SNOOP", "Ask SNOOP"],
  submit: ["Enviar", "Invia", "Send"],
  clip: [
    "Frase demasiado larga. Repítela en dos partes.",
    "Frase troppo lunga. Ripetila in due parti.",
    "Too long. Please repeat in two parts.",
  ],
  typeInstead: [
    "Escribe tu petición. Voz local no disponible.",
    "Scrivi la richiesta. Voce locale non disponibile.",
    "Type your request. Local voice unavailable.",
  ],
  fail: [
    "Sin respuesta. Comprueba el resultado.",
    "Nessuna risposta. Controlla l’esito.",
    "No reply. Check the outcome.",
  ],
  offline: ["Solo funciones locales", "Solo funzioni locali", "Local features only"],
};
function publicLink(value: string) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !url.hostname.includes(".") ||
      value.length > 2048
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

// Scope changes erase all transient speech, text and browser resources.
export function AdaptiveVoice(props: Props) {
  return <ScopedVoice key={props.scope + String(!!props.offlineOnly)} {...props} />;
}
function ScopedVoice(props: Props) {
  const [language, setLanguage] = useState(props.language);
  const [open, setOpen] = useState(false),
    [expanded, setExpanded] = useState(true);
  const [consent, setConsent] = useState(false),
    [ready, setReady] = useState(false);
  const [local, setLocal] = useState(false),
    [cached, setCached] = useState(false);
  const [text, setText] = useState(""),
    [reply, setReply] = useState(""),
    [notice, setNotice] = useState("");
  const [links, setLinks] = useState<string[]>([]);
  const [showSetup, setShowSetup] = useState(true);
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const latest = useRef(props);
  latest.current = props;
  const selected = useRef(language);
  selected.current = language;
  const panel = useRef<HTMLElement>(null);
  const meter = useRef({ speaker: { level: 0 }, captureHealth: { level: 0 } });
  const capture = useRef<AdaptiveCapture | null>(null);
  const offline = useRef(new CachedRecognizer());
  const current = useRef<AbortController | null>(null);
  const transcribeHere = useRef(false);
  const localOnly = useRef(!!props.offlineOnly);
  const speech = useRef<SpeechSynthesisUtterance | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const session = useSyncExternalStore(
    translatorHandoff.subscribe,
    translatorHandoff.snapshot,
    translatorHandoff.serverSnapshot,
  );
  const visible = open && !session;
  const compact = !expanded && ready;
  const { toggleDock, ...drag } = useVoiceDock(
    panel,
    visible,
    compact && phase !== "error",
    props.scope,
  );
  const t = (key: Parameters<typeof voiceCopy>[1]) => voiceCopy(selected.current, key);
  const msg = (key: keyof typeof copy) =>
    copy[key][selected.current === "es" ? 0 : selected.current === "it" ? 1 : 2];

  const cancelSpeech = useCallback(() => {
    clearTimeout(timer.current);
    const utterance = speech.current;
    speech.current = null;
    meter.current.speaker.level = 0;
    if (utterance) {
      utterance.onend = utterance.onerror = utterance.onboundary = null;
      window.speechSynthesis?.cancel();
    }
  }, []);
  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    capture.current?.close();
    capture.current = null;
    offline.current.close();
    cancelSpeech();
    meter.current.captureHealth.level = 0;
    latest.current.onPhase("idle");
    setShowSetup(true);
    setReady(false);
    setExpanded(true);
    setPhase("paused");
  }, [cancelSpeech]);
  const close = useCallback(() => {
    stop();
    setOpen(false);
    setConsent(false);
    setText("");
    setReply("");
    setLinks([]);
    setNotice("");
    setPhase("idle");
    localOnly.current = !!latest.current.offlineOnly;
    latest.current.onClose?.();
  }, [stop]);
  function listen(barge = false) {
    cancelSpeech();
    capture.current?.setMode("listening", barge);
    setPhase(capture.current ? "listening" : "idle");
    latest.current.onPhase(capture.current ? "recording" : "idle");
  }
  function speak(answer: Reply) {
    const engine = window.speechSynthesis;
    const voice = engine && localVoice(engine.getVoices(), answer.language);
    // Never implicitly send replies to a system cloud voice or speak private fields.
    if (
      !capture.current ||
      answer.silent ||
      !voice ||
      !answer.reply ||
      engine.speaking ||
      engine.pending
    ) {
      listen();
      return;
    }
    const utterance = (speech.current = new SpeechSynthesisUtterance(answer.reply.slice(0, 480)));
    utterance.voice = voice;
    utterance.lang = voice.lang;
    const ended = () => {
      if (speech.current === utterance) listen();
    };
    utterance.onend = utterance.onerror = ended;
    // Native TTS exposes word boundaries, not an output waveform.
    utterance.onboundary = (e) => {
      meter.current.speaker.level = 0.35 + Math.min(0.6, (e.charLength || 4) * 0.06);
    };
    meter.current.speaker.level = 0.35;
    capture.current.setMode("reply");
    setPhase("speaking");
    timer.current = setTimeout(ended, 45000);
    try {
      engine.speak(utterance);
    } catch {
      ended();
    }
  }
  async function turn(input: string | Float32Array) {
    if (current.current || document.hidden || translatorHandoff.snapshot()) return;
    cancelSpeech();
    const controller = (current.current = new AbortController());
    const { signal } = controller;
    capture.current?.setMode("busy");
    latest.current.onPhase("processing");
    if (typeof input === "string" && !capture.current) setShowSetup(false);
    setPhase("working");
    setNotice("");
    setLinks([]);
    setReply("");
    const timeout = setTimeout(() => {
      if (current.current !== controller) return;
      controller.abort();
      current.current = null;
      listen();
      setShowSetup(true);
      setNotice(msg("fail"));
    }, 45000);
    try {
      const noCloud = localOnly.current || !navigator.onLine;
      // Offline Whisper-base can hallucinate in noisy rooms. It only creates
      // an editable question. Never submit that transcript as an instruction.
      if (typeof input !== "string" && (transcribeHere.current || noCloud)) {
        const draft = await offline.current.transcribe(input, selected.current, signal);
        if (signal.aborted) return;
        stop();
        setText((existing) => (existing.trim() ? existing : draft));
        setNotice(msg("review"));
        return;
      }
      const data = typeof input === "string" ? { text: input } : { audio: audioWav(input) };
      if (signal.aborted) return;
      const answer = await latest.current.onTurn({ ...data, localOnly: noCloud, signal });
      if (signal.aborted || document.hidden || translatorHandoff.snapshot()) return;
      selected.current = answer.language;
      setLanguage(answer.language);
      setReply(answer.reply);
      setLinks(answer.links ?? []);
      if (answer.stop) {
        close();
        return;
      }
      if (answer.localOnly && !noCloud) {
        localOnly.current = true;
        setNotice(msg("offline"));
        if (capture.current && !(await cachedRecognition())) {
          if (!signal.aborted) {
            stop();
            setNotice(msg("typeInstead"));
          }
          return;
        }
      }
      if (!signal.aborted) speak(answer);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof Error && error.message === "Local model unavailable") {
        stop();
        setNotice(msg("typeInstead"));
      } else {
        listen();
        setShowSetup(true);
        setNotice(navigator.onLine ? msg("fail") : t("offline"));
      }
    } finally {
      clearTimeout(timeout);
      if (current.current === controller) current.current = null;
    }
  }
  function start() {
    if (
      !consent ||
      current.current ||
      capture.current ||
      document.hidden ||
      translatorHandoff.snapshot()
    )
      return;
    if (localOnly.current && !cached) return;
    transcribeHere.current = local || localOnly.current;
    setPhase("working");
    latest.current.onPhase("starting");
    setNotice("");
    const mic = new AdaptiveCapture({
      ready: () => {
        setReady(true);
        setExpanded(false);
        setPhase("listening");
        latest.current.onPhase("recording");
        if (panel.current) panel.current.scrollTop = 0;
      },
      error: (key) => {
        stop();
        setPhase("error");
        setNotice(t(key));
      },
      interrupt: () => listen(true),
      limit: () => setNotice(msg("clip")),
      clip: (samples) => void turn(samples),
      meter: (level) => {
        meter.current.captureHealth.level = level;
      },
    });
    capture.current = mic;
    void mic.start();
  }

  useEffect(() => {
    if (!visible) return;
    let live = true;
    const refresh = () =>
      void cachedRecognition().then((v) => {
        if (live) setCached(v);
      });
    refresh();
    window.addEventListener("snoop:offline-ready", refresh);
    return () => {
      window.removeEventListener("snoop:offline-ready", refresh);
      live = false;
    };
  }, [visible]);
  useEffect(() => {
    const toggle = () => {
      if (translatorHandoff.snapshot()) return;
      if (open) close();
      else {
        setOpen(true);
        window.speechSynthesis?.getVoices();
      }
    };
    window.addEventListener("snoop:voice-toggle", toggle);
    return () => window.removeEventListener("snoop:voice-toggle", toggle);
  }, [open, close]);
  useEffect(() => {
    const pause = () => {
      if (capture.current || current.current) stop();
    };
    const visibility = () => {
      if (document.hidden) pause();
    };
    const unsubscribe = translatorHandoff.subscribe(() => {
      if (translatorHandoff.snapshot()) pause();
    });
    window.addEventListener("pagehide", pause);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pause);
      stop();
    };
  }, [stop]);
  const caption = t(
    phase === "speaking"
      ? "speaking"
      : phase === "working"
        ? "thinking"
        : phase === "paused"
          ? "paused"
          : phase === "listening"
            ? "listening"
            : "ready",
  );
  if (!visible) return null;
  return (
    <section
      ref={panel}
      className="gervis-panel snoop-adaptive"
      data-compact={compact}
      data-phase={phase}
      data-live={ready}
      aria-label="SNOOP"
      role="dialog"
      lang={language}
    >
      <div className="gervis-heading">
        {compact ? (
          <button
            type="button"
            className="snoop-voice-handle"
            {...drag}
            onClick={toggleDock}
            aria-label={t("move")}
          >
            <SnoopVoiceCore phase={phase} audio={meter} />
          </button>
        ) : (
          <SnoopVoiceCore phase={phase} audio={meter} />
        )}
        <div className="snoop-voice-identity">
          <SnoopWordmark />
          <p role="status">{caption}</p>
        </div>
        <div className="gervis-actions">
          {!ready && (
            <button
              type="button"
              disabled={phase === "working"}
              onClick={() => setShowSetup(!showSetup)}
              aria-label={t(showSetup ? "compact" : "details")}
              aria-expanded={showSetup}
            >
              {showSetup ? <ChevronDown size={18} /> : <Mic size={18} />}
            </button>
          )}
          {ready && (
            <button
              type="button"
              onClick={() => {
                setExpanded(!expanded);
                if (panel.current) panel.current.scrollTop = 0;
              }}
              aria-label={t(expanded ? "compact" : "details")}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronDown size={18} /> : <Ellipsis size={18} />}
            </button>
          )}
          {phase === "speaking" && (
            <button type="button" onClick={() => listen()} aria-label={t("interrupt")}>
              <VolumeX size={18} />
            </button>
          )}
          {(ready || phase === "working") && (
            <button type="button" aria-label={t("stop")} onClick={stop}>
              <Pause size={17} />
            </button>
          )}
          <button type="button" aria-label={t("close")} onClick={close}>
            <X size={19} />
          </button>
        </div>
      </div>
      {notice && (
        <p role="alert" className="gervis-operation">
          {notice}
        </p>
      )}
      {reply && (
        <p role="status" className="gervis-last-heard" title={reply}>
          {reply}
        </p>
      )}
      {!compact && (
        <>
          {links
            .slice(0, 6)
            .map(publicLink)
            .map(
              (url, i) =>
                url && (
                  <a
                    key={i}
                    href={url.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                  >
                    {url.hostname}
                  </a>
                ),
            )}
          <form
            className="snoop-question"
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim() || phase === "working") return;
              void turn(text.trim());
              setText("");
            }}
          >
            <input
              aria-label={msg("type")}
              placeholder={msg("type")}
              value={text}
              autoComplete="off"
              maxLength={700}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              disabled={!text.trim() || phase === "working"}
              type="submit"
              aria-label={msg("submit")}
            >
              <Send size={17} />
            </button>
          </form>
          {!ready && showSetup && (
            <div className="snoop-voice-start">
              {localOnly.current && !cached ? (
                <>
                  <p role="status">{msg("needCache")}</p>
                  {import.meta.env?.VITE_SNOOP_ISOLATED_WHISPER === "true" && (
                    <OfflineSpeechSetup language={language} />
                  )}
                </>
              ) : (
                <>
                  <p>{msg(localOnly.current ? "privateMic" : "privacy")}</p>
                  {cached && !localOnly.current && (
                    <label>
                      <input
                        type="checkbox"
                        checked={local}
                        onChange={(e) => setLocal(e.target.checked)}
                      />
                      {msg("local")}
                    </label>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    {t("consent")}
                  </label>
                  <button
                    className="gervis-primary"
                    type="button"
                    disabled={!consent || phase === "working" || !!text.trim()}
                    onClick={start}
                  >
                    <Mic size={17} />
                    {t("start")}
                  </button>
                </>
              )}
            </div>
          )}
          {(ready || showSetup) && props.children}
        </>
      )}
    </section>
  );
}
