import { useState } from "react";
import { line } from "@/lib/adaptive/protocol";
import type { VoiceLanguage } from "@/lib/gervis-snoop/voice-copy";

// Optional download on the private synthetic build only. Cache keys match
// the translator, but files are fetched from our verified same-origin build.
export function OfflineSpeechSetup({ language }: { language: VoiceLanguage }) {
  const [step, setStep] = useState(0);
  const say = (it: string, es: string, en: string) => line(language, it, es, en);
  async function prepare() {
    setStep(1);
    try {
      const cache = await caches.open("snoop-translator-public-models-v1");
      const models = [
        "config.json",
        "generation_config.json",
        "preprocessor_config.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "onnx/encoder_model_quantized.onnx",
        "onnx/decoder_model_merged_quantized.onnx",
      ];
      const runtime = [
        "transformers.min.js",
        "ort-wasm-simd-threaded.jsep.mjs",
        "ort-wasm-simd-threaded.jsep.wasm",
      ];
      let n = 1;
      for (const file of [...runtime, ...models]) {
        const local = runtime.includes(file);
        const dest = local
          ? "/translator-runtime/" + file
          : "https://huggingface.co/Xenova/whisper-base/resolve/main/" + file;
        if (!(await cache.match(dest))) {
          const res = await fetch(local ? dest : "/local-speech/" + file, {
            redirect: "error",
            cache: "no-store",
          });
          if (!res.ok || res.headers.get("content-type")?.includes("text/html"))
            throw Error("MISSING");
          await cache.put(dest, res);
        }
        setStep(++n);
      }
      window.dispatchEvent(new Event("snoop:offline-ready"));
    } catch {
      setStep(-1);
    }
  }
  return (
    <button
      type="button"
      className="gervis-primary"
      data-prepare-speech
      disabled={step > 0}
      onClick={prepare}
    >
      {step < 0
        ? say(
            "Download non riuscito. Riprova",
            "No se pudo descargar. Reintentar",
            "Download failed. Retry",
          )
        : step > 0
          ? Math.min(100, (step - 1) * 10) + " %"
          : say("Prepara la voce locale", "Preparar voz local", "Prepare local speech") +
            " · ~105 MB"}
    </button>
  );
}
