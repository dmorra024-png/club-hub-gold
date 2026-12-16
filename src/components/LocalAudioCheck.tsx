import { useEffect, useRef, useState } from "react";
import { Mic, Square, AudioLines, X } from "lucide-react";
import { translatorHandoff } from "@/lib/translator/handoff";
// Explicit device test on the isolated rehearsal host. No upload or persistent recording.
export function LocalAudioCheck({ close }: { close: () => void }) {
  const [state, setState] = useState<
    "ready" | "waiting" | "recording" | "playable" | "denied" | "failed"
  >("ready");
  const [src, setSrc] = useState("");
  const preview = useRef<string>("");
  const audio = useRef<HTMLAudioElement>(null);
  const capture = useRef<MediaRecorder | null>(null);
  const next = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const clear = () => {
    ++next.current;
    window.clearTimeout(timer.current);
    const live = capture.current;
    if (live?.state === "recording") live.stop();
    live?.stream.getTracks().forEach((t) => t.stop());
    capture.current = null;
    audio.current?.pause();
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = "";
  };
  useEffect(() => {
    const release = () => {
      clear();
      setSrc("");
      setState("ready");
    };
    const hidden = () => {
      if (document.hidden) release();
    };
    const detach = translatorHandoff.subscribe(() => {
      if (translatorHandoff.snapshot()) {
        release();
        close();
      }
    });
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clear();
      detach();
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  const record = async () => {
    if (translatorHandoff.snapshot()) return;
    clear();
    setSrc("");
    setState("waiting");
    const active = next.current;
    let stream: MediaStream | undefined;
    try {
      if (!isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error();
      stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (next.current !== active || document.hidden || translatorHandoff.snapshot()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      capture.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (active === next.current && event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (active === next.current) {
          clear();
          setState("failed");
        }
      };
      recorder.onstop = () => {
        recorder.stream.getTracks().forEach((t) => t.stop());
        if (next.current !== active) return;
        capture.current = null;
        window.clearTimeout(timer.current);
        if (!chunks.length) {
          setState("failed");
          return;
        }
        preview.current = URL.createObjectURL(
          new Blob(chunks, { type: recorder.mimeType || chunks[0].type }),
        );
        setSrc(preview.current);
        setState("playable");
      };
      recorder.start();
      setState("recording");
      timer.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 3000);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      if (active === next.current)
        setState(e instanceof DOMException && e.name === "NotAllowedError" ? "denied" : "failed");
    }
  };
  const messages = {
    ready: "Registra tre secondi e riascolta la tua voce.",
    waiting: "Consenti l’accesso al microfono.",
    recording: "In ascolto per tre secondi…",
    playable: "Microfono spento. Premi play per ascoltare.",
    denied: "Microfono bloccato. Controlla i permessi del sito.",
    failed: "Acquisizione non riuscita. Controlla il dispositivo e il browser.",
  };
  return (
    <section
      lang="it"
      aria-label="Diagnostica audio GERVIS"
      className="fixed inset-x-3 bottom-24 z-50 mx-auto max-w-md rounded-2xl border border-[#806330] bg-[#0b1629] p-5 text-sm text-white shadow-2xl"
      style={{ maxHeight: "70dvh", overflowY: "auto" }}
    >
      <div className="flex items-center justify-between gap-3">
        <strong className="flex items-center gap-2 text-[#edca80]">
          <AudioLines size={20} /> GERVIS · Test audio locale
        </strong>
        <button type="button" className="p-2" onClick={close} aria-label="Chiudi e cancella audio">
          <X size={20} />
        </button>
      </div>
      <p className="my-2 text-slate-300">
        Deepgram scollegato. La registrazione resta sul dispositivo e si cancella alla chiusura.
      </p>
      <p role="status" className="mb-3">
        {messages[state]}
      </p>
      {src && <audio ref={audio} controls src={src} className="mb-3 w-full" />}
      <button
        type="button"
        disabled={state === "waiting"}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#edca80] font-semibold text-[#0b1629]"
        onClick={() => (state === "recording" ? capture.current?.stop() : void record())}
      >
        {state === "recording" ? (
          <>
            <Square size={16} />
            Ferma
          </>
        ) : (
          <>
            <Mic size={18} />
            {src ? "Registra di nuovo" : "Prova microfono"}
          </>
        )}
      </button>
    </section>
  );
}
