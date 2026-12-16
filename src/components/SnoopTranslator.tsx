import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import {
  ArrowLeftRight,
  Mic,
  Square,
  X,
  Volume2,
  Languages,
  ShieldCheck,
  Check,
  LoaderCircle,
  Pencil,
} from "lucide-react";
import {
  languages,
  localVoice,
  resample16k,
  type Language,
  type Translation,
  type Transcript,
  type LocalEngine,
} from "@/lib/translator/protocol";
import { createLocalEngine } from "@/lib/translator/local-engine";
import type { TranslatorPair } from "@/lib/translator/handoff";
type Status =
  | "idle"
  | "loading"
  | "ready"
  | "starting"
  | "listening"
  | "processing"
  | "choosing"
  | "speaking"
  | "error";
type Capture = {
  ctx: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  node: ScriptProcessorNode;
  gain: GainNode;
};
export default function SnoopTranslator({
  onClose,
  panelRef,
  pair,
}: {
  onClose: () => void;
  panelRef: Ref<HTMLElement>;
  pair?: TranslatorPair;
}) {
  const [a, setA] = useState<Language>(pair?.source ?? "es"),
    [b, setB] = useState<Language>(pair?.target ?? "en");
  const [status, setStatus] = useState<Status>("idle"),
    [info, setInfo] = useState("Descarga los modelos una vez para usar el traductor local.");
  const [result, setResult] = useState<Translation | null>(null),
    [consent, setConsent] = useState(false);
  const [partial, setPartial] = useState<Transcript | null>(null),
    [editing, setEditing] = useState(false),
    [draft, setDraft] = useState("");
  const [voiceMissing, setVoiceMissing] = useState(false);
  const [forced, setForced] = useState<Language | undefined>();
  const forcedRef = useRef<Language | undefined>(undefined);
  forcedRef.current = forced;
  const engine = useRef<LocalEngine | null>(null),
    capture = useRef<Capture | null>(null),
    epoch = useRef(0),
    working = useRef(false),
    closed = useRef(false),
    closeButton = useRef<HTMLButtonElement>(null);
  const startingContext = useRef<AudioContext | null>(null),
    echoUntil = useRef(0),
    isEditing = useRef(false);
  isEditing.current = editing;
  const cancelSpeech = useRef<(() => void) | null>(null);
  const activationTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [voiceVersion, setVoiceVersion] = useState(0);
  const finishChoice = useRef<((source?: Language) => void) | null>(null);
  function chooseSource() {
    setStatus("choosing");
    setInfo(
      "Micrófono en pausa. Elige el idioma de la última frase antes de que se borre en 20 segundos.",
    );
    return new Promise<Language | undefined>((resolve) => {
      const timeout = setTimeout(() => finishChoice.current?.(), 20_000);
      finishChoice.current = (source) => {
        clearTimeout(timeout);
        finishChoice.current = null;
        resolve(source);
      };
    });
  }
  function releaseCapture() {
    finishChoice.current?.();
    clearTimeout(activationTimer.current);
    const c = capture.current,
      pending = startingContext.current;
    capture.current = null;
    startingContext.current = null;
    if (pending) void pending.close().catch(() => {});
    if (c) {
      c.ctx.onstatechange = null;
      c.node.onaudioprocess = null;
      c.stream.getTracks().forEach((t) => t.stop());
      for (const node of [c.source, c.node, c.gain]) {
        try {
          node.disconnect();
        } catch {
          /* Device already detached. */
        }
      }
      void c.ctx.close().catch(() => {});
    }
    cancelSpeech.current?.();
    working.current = false;
  }
  const dispose = useCallback(() => {
    epoch.current++;
    releaseCapture();
    engine.current?.dispose();
    engine.current = null;
  }, []);
  const stop = useCallback(() => {
    dispose();
    setStatus("idle");
    setResult(null);
    setPartial(null);
    setEditing(false);
    setDraft("");
    setInfo("Sesión finalizada. El audio y el texto no se guardan.");
  }, [dispose]);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    stop();
    onClose();
  }, [stop, onClose]);
  const pause = useCallback(() => {
    if (closed.current || (!capture.current && !startingContext.current && !working.current))
      return;
    stop();
    setInfo("Audio interrumpido. Vuelve a preparar los idiomas para continuar.");
  }, [stop]);
  useEffect(() => {
    closed.current = false;
    closeButton.current?.focus();
    const changed = () => setVoiceVersion((v) => v + 1);
    window.speechSynthesis?.addEventListener("voiceschanged", changed);
    return () => {
      closed.current = true;
      dispose();
      window.speechSynthesis?.removeEventListener("voiceschanged", changed);
    };
  }, [dispose]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    const hidden = () => {
      if (document.hidden) pause();
    };
    window.addEventListener("keydown", key);
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("freeze", pause);
    window.addEventListener("pagehide", pause);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", hidden);
      document.removeEventListener("freeze", pause);
      window.removeEventListener("pagehide", pause);
    };
  }, [close, pause]);
  function changePair() {
    stop();
    setForced(undefined);
  }
  const voices =
    typeof window !== "undefined" && window.speechSynthesis
      ? window.speechSynthesis.getVoices()
      : [];
  const hasVoices = !!localVoice(voices, a) && !!localVoice(voices, b);
  void voiceVersion;
  async function prepare() {
    if (!consent || a === b || closed.current || document.hidden) return;
    const id = ++epoch.current;
    engine.current?.dispose();
    setStatus("loading");
    setInfo("Preparando modelos locales…");
    try {
      const local = createLocalEngine();
      engine.current = local;
      await local.prepare(a, b, (p) => {
        if (id === epoch.current && !closed.current) setInfo(p);
      });
      if (id === epoch.current && !closed.current) {
        setStatus("ready");
        setInfo("Modelos preparados. Inicia la conversación.");
      }
    } catch (error) {
      if (id === epoch.current && !closed.current) {
        setStatus("error");
        setInfo(
          error instanceof Error && error.message === "MODEL_STORAGE_FULL"
            ? "Falta espacio para los idiomas. Libera almacenamiento del navegador y vuelve a prepararlos."
            : "No se pudieron preparar los modelos. Comprueba conexión, almacenamiento y compatibilidad.",
        );
      }
    }
  }
  async function speak(value: Translation, id: number) {
    const voice = localVoice(window.speechSynthesis?.getVoices() ?? [], value.target);
    if (!voice) {
      setVoiceMissing(true);
      return;
    }
    setVoiceMissing(false);
    setStatus("speaking");
    await new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(value.translated);
      u.voice = voice;
      u.lang = voice.lang;
      const finish = () => {
        clearTimeout(timeout);
        u.onend = u.onerror = null;
        echoUntil.current = performance.now() + 240;
        cancelSpeech.current = null;
        resolve();
      };
      const cancel = () => {
        finish();
        window.speechSynthesis.cancel();
      };
      const timeout = setTimeout(cancel, 30000);
      u.onend = u.onerror = finish;
      if (id === epoch.current && !document.hidden) {
        cancelSpeech.current = cancel;
        try {
          window.speechSynthesis.speak(u);
        } catch {
          finish();
          setVoiceMissing(true);
        }
      } else finish();
    });
  }
  async function start() {
    if (
      status !== "ready" ||
      !engine.current ||
      closed.current ||
      startingContext.current ||
      capture.current ||
      document.hidden
    )
      return;
    const id = ++epoch.current;
    setStatus("starting");
    setInfo("Activando micrófono…");
    let stream: MediaStream | undefined, ctx: AudioContext | undefined;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) throw Error("MIC");
      ctx = new AudioContext();
      startingContext.current = ctx;
      // Request both from the same user gesture. Mobile audio activation may wait
      // for the permission prompt to resolve.
      const resumed = ctx.resume().then(
        () => true,
        () => false,
      );
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (id !== epoch.current || closed.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      if (
        document.hidden ||
        !stream.getAudioTracks().some((t) => t.readyState === "live" && !t.muted)
      )
        throw Error("MIC");
      const source = ctx.createMediaStreamSource(stream),
        node = ctx.createScriptProcessor(2048, 1, 1),
        gain = ctx.createGain();
      gain.gain.value = 0;
      capture.current = { ctx, stream, source, node, gain };
      startingContext.current = null;
      const interrupted = () => {
        if (id === epoch.current) pause();
      };
      for (const track of stream.getAudioTracks()) {
        track.addEventListener("ended", interrupted, { once: true });
        track.addEventListener("mute", interrupted, { once: true });
      }
      activationTimer.current = setTimeout(interrupted, 10000);
      if (!(await resumed) || ctx.state !== "running" || document.hidden) throw Error("MIC");
      if (id !== epoch.current || closed.current) return;
      clearTimeout(activationTimer.current);
      ctx.onstatechange = () => {
        if (ctx?.state !== "running") interrupted();
      };
      const rate = ctx.sampleRate;
      let chunks: Float32Array[] = [],
        lead: Float32Array[] = [],
        samples = 0,
        silence = 0,
        voiced = 0,
        speaking = false,
        noise = 0.004;
      const reset = () => {
        chunks = [];
        lead = [];
        samples = 0;
        silence = 0;
        voiced = 0;
        speaking = false;
      };
      async function finish() {
        if (working.current || !speaking) return;
        const audio = new Float32Array(samples);
        let offset = 0;
        for (const c of chunks) {
          audio.set(c, offset);
          offset += c.length;
        }
        const valid = voiced >= rate * 0.24;
        reset();
        if (!valid) return;
        working.current = true;
        setPartial(null);
        setResult(null);
        setStatus("processing");
        setInfo("Reconociendo voz…");
        let pcm: Float32Array | undefined;
        try {
          const local = engine.current;
          if (!local) throw Error("ENGINE_CLOSED");
          pcm = resample16k(audio, rate);
          const input = pcm;
          const recognize = (language?: Language) =>
            local.translate(input.slice(), a, b, language, (t) => {
              if (id === epoch.current && !closed.current) {
                setPartial(t);
                setInfo("Traduciendo…");
              }
            });
          let translated: Translation;
          let review = false;
          const requested = forcedRef.current;
          try {
            translated = await recognize(requested);
          } catch (error) {
            if (id !== epoch.current || closed.current) return;
            if (requested || !(error instanceof Error) || error.message !== "LANGUAGE_UNCERTAIN")
              throw error;
            // Keep only this utterance in RAM and let the operator name its language.
            // Never guess a language, retry unattended, or forward audio to SNOOP.
            for (const track of capture.current?.stream.getAudioTracks() ?? [])
              track.enabled = false;
            const source = await chooseSource();
            if (id !== epoch.current || closed.current) return;
            if (!source) {
              setInfo("Frase descartada. Escuchando.");
              return;
            }
            setStatus("processing");
            setInfo("Reconociendo la última frase…");
            review = true;
            translated = await recognize(source);
          }
          if (id !== epoch.current || closed.current) return;
          setResult(translated);
          setPartial(null);
          if (review || translated.review) {
            setInfo("Revisa el original. Puedes corregirlo o escuchar la traducción.");
            return;
          }
          await speak(translated, id);
          if (id === epoch.current && !closed.current)
            setInfo("Escuchando. Habla en cualquiera de los dos idiomas.");
        } catch (error) {
          if (id === epoch.current && !closed.current) {
            if (
              error instanceof Error &&
              ["LOCAL_TIMEOUT", "ENGINE_CLOSED", "LOCAL_ENGINE_UNAVAILABLE"].includes(error.message)
            ) {
              stop();
              setInfo("El motor local se detuvo. Prepara los idiomas de nuevo.");
            } else setInfo("No se pudo traducir la frase. Repite o reinicia si el error continúa.");
          }
        } finally {
          pcm?.fill(0);
          audio.fill(0);
          if (id === epoch.current && !closed.current) {
            for (const track of capture.current?.stream.getAudioTracks() ?? [])
              track.enabled = true;
            working.current = false;
            setStatus("listening");
            reset();
          }
        }
      }
      node.onaudioprocess = (e) => {
        if (
          id !== epoch.current ||
          working.current ||
          isEditing.current ||
          document.hidden ||
          performance.now() < echoUntil.current
        ) {
          reset();
          return;
        }
        const data = new Float32Array(e.inputBuffer.getChannelData(0));
        let energy = 0;
        for (const v of data) energy += v * v;
        const rms = Math.sqrt(energy / data.length);
        const loud = rms > Math.max(0.006, Math.min(0.025, noise * 2.8));
        if (!speaking && !loud) noise = noise * 0.96 + rms * 0.04;
        if (!speaking) {
          lead.push(data);
          if (lead.length > Math.ceil((rate * 0.32) / data.length)) lead.shift();
          if (!loud) return;
          speaking = true;
          chunks = [...lead];
          samples = chunks.reduce((n, c) => n + c.length, 0);
          voiced = data.length;
          silence = 0;
          return;
        }
        chunks.push(data);
        samples += data.length;
        if (loud) {
          voiced += data.length;
          silence = 0;
        } else silence += data.length;
        if (silence >= rate * 0.48 || samples >= rate * 15) void finish();
      };
      source.connect(node);
      node.connect(gain);
      gain.connect(ctx.destination);
      setStatus("listening");
      setInfo("Escuchando. Habla en cualquiera de los dos idiomas.");
    } catch {
      if (id !== epoch.current || closed.current) return;
      epoch.current++;
      if (!capture.current) stream?.getTracks().forEach((t) => t.stop());
      releaseCapture();
      setStatus("ready");
      setInfo("No se pudo acceder al micrófono.");
    }
  }
  const active = ["starting", "listening", "processing", "choosing", "speaking"].includes(status),
    loading = status === "loading";
  const busy = loading || status === "starting" || status === "processing" || status === "speaking";
  const visible = result ?? partial;
  const badge =
    status === "choosing"
      ? "Elige el idioma"
      : active
        ? status === "listening"
          ? "Escuchando"
          : status === "speaking"
            ? "Reproduciendo"
            : "Procesando"
        : status === "ready"
          ? "Listo"
          : loading
            ? "Preparando"
            : "Local";
  async function correct() {
    if (!result || !engine.current || working.current || !draft.trim()) return;
    working.current = true;
    const id = epoch.current,
      wasActive = !!capture.current;
    setEditing(false);
    setStatus("processing");
    setInfo("Traduciendo corrección…");
    try {
      const next = await engine.current.translateText(draft.trim(), a, b, result.source);
      if (id === epoch.current && !closed.current) {
        setResult(next);
        await speak(next, id);
      }
      if (id === epoch.current && !closed.current)
        setInfo(
          wasActive
            ? "Escuchando. Habla en cualquiera de los dos idiomas."
            : "Modelos preparados. Inicia la conversación.",
        );
    } catch {
      if (id === epoch.current && !closed.current) setInfo("No se pudo traducir la corrección.");
    } finally {
      if (id === epoch.current && !closed.current) {
        working.current = false;
        setStatus(wasActive ? "listening" : "ready");
      }
    }
  }
  return (
    <div className="snoop-translator-overlay snoop-translator-v2">
      <section
        ref={panelRef}
        className="snoop-translator-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="translator-title"
      >
        <header className="translator-header">
          <div className="translator-brand">
            <Languages aria-hidden="true" />
            <div>
              <h2 id="translator-title">Traductor</h2>
              <span>SNOOP</span>
            </div>
          </div>
          <button
            ref={closeButton}
            className={pair ? "translator-return" : "translator-icon-button"}
            aria-label="Cerrar traductor"
            onClick={close}
          >
            {pair &&
              (pair.source === "it"
                ? "Torna a SNOOP"
                : pair.source === "en"
                  ? "Back to SNOOP"
                  : "Volver a SNOOP")}
            <X size={21} />
          </button>
        </header>
        <div className="translator-languages">
          <label>
            Colaborador
            <select
              disabled={active || loading}
              value={a}
              onChange={(e) => {
                changePair();
                setA(e.target.value as Language);
              }}
            >
              {Object.entries(languages).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <ArrowLeftRight size={20} aria-hidden="true" />
          <label>
            Socio
            <select
              disabled={active || loading}
              value={b}
              onChange={(e) => {
                changePair();
                setB(e.target.value as Language);
              }}
            >
              {Object.entries(languages).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="translator-mode" aria-label="Idioma de entrada">
          <button
            aria-pressed={!forced}
            disabled={busy || status === "choosing"}
            onClick={() => setForced(undefined)}
          >
            Auto
          </button>
          <button
            aria-pressed={forced === a}
            disabled={busy || status === "choosing"}
            onClick={() => setForced(a)}
          >
            {languages[a]}
          </button>
          <button
            aria-pressed={forced === b}
            disabled={busy || status === "choosing"}
            onClick={() => setForced(b)}
          >
            {languages[b]}
          </button>
        </div>
        <div className="translator-conversation" aria-live="polite">
          {status === "choosing" ? (
            <div className="translator-empty">
              <strong>¿En qué idioma se ha hablado?</strong>
              <div className="translator-mode" role="group" aria-label="Última frase">
                <button onClick={() => finishChoice.current?.(a)}>{languages[a]}</button>
                <button onClick={() => finishChoice.current?.(b)}>{languages[b]}</button>
                <button onClick={() => finishChoice.current?.()}>Descartar</button>
              </div>
            </div>
          ) : visible ? (
            <>
              <div className="translator-original">
                <small>{languages[visible.source]} · Original</small>
                {editing ? (
                  <div className="translator-edit">
                    <textarea
                      maxLength={1000}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      aria-label="Corregir texto original"
                    />
                    <button onClick={() => void correct()} disabled={!draft.trim() || busy}>
                      <Check size={17} /> Traducir
                    </button>
                    <button onClick={() => setEditing(false)}>Cancelar</button>
                  </div>
                ) : (
                  <>
                    <p>{visible.original}</p>
                    {result && !busy && (
                      <button
                        className="translator-inline"
                        onClick={() => {
                          setDraft(result.original);
                          setEditing(true);
                        }}
                      >
                        <Pencil size={14} /> Corregir
                      </button>
                    )}
                  </>
                )}
              </div>
              <div className="translator-translated">
                <small>{languages[visible.target]} · Traducción</small>
                <p>{result?.translated ?? "…"}</p>
                {result && (
                  <button
                    className="translator-inline"
                    disabled={busy || !localVoice(voices, result.target)}
                    onClick={async () => {
                      if (working.current) return;
                      working.current = true;
                      const id = epoch.current;
                      try {
                        await speak(result, id);
                      } finally {
                        if (id === epoch.current && !closed.current) {
                          working.current = false;
                          setStatus(capture.current ? "listening" : "ready");
                        }
                      }
                    }}
                  >
                    <Volume2 size={17} /> Escuchar
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="translator-empty">
              <Languages size={40} />
              <strong>Dos idiomas. Una conversación.</strong>
              <p>Habla y escucha la traducción en el otro idioma.</p>
            </div>
          )}
        </div>
        <div className="translator-controls">
          <div className="translator-status">
            <span className={active ? "translator-dot active" : "translator-dot"} />
            {badge}
          </div>
          <p role="status">{info}</p>
          {status === "ready" ? (
            <button
              className="translator-mic"
              aria-label="Iniciar conversación"
              onClick={() => void start()}
            >
              <Mic size={31} />
            </button>
          ) : active || loading ? (
            <button
              className={"translator-mic" + (busy ? " translator-mic-busy" : "")}
              aria-label="Finalizar conversación"
              onClick={stop}
            >
              {busy ? <LoaderCircle size={29} /> : <Square size={25} />}
            </button>
          ) : (
            <button
              className="translator-mic"
              aria-label="Preparar idiomas"
              disabled={!consent || a === b}
              onClick={() => void prepare()}
            >
              <Mic size={31} />
            </button>
          )}
          <strong>
            {status === "ready"
              ? "Iniciar conversación"
              : active
                ? "Finalizar"
                : loading
                  ? "Cancelar preparación"
                  : "Preparar idiomas"}
          </strong>
          {!active && !loading && status !== "ready" && (
            <label className="translator-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />{" "}
              Descargar modelos públicos y permitir micrófono.
            </label>
          )}
          {(!hasVoices || voiceMissing) && (
            <p className="translator-voice-note">
              Instala las voces locales de ambos idiomas para escuchar. No usamos voces en red.
            </p>
          )}
        </div>
        <footer className="translator-footer">
          <ShieldCheck size={15} /> Privado · Procesamiento local · Sin coste de API
        </footer>
      </section>
    </div>
  );
}
