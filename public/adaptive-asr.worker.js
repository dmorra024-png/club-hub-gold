// Opportunistic local Whisper. Reuse models prepared by the translator without
// opening a translator session or downloading a model on the operator's behalf.
const cache = await caches.open("snoop-translator-public-models-v1");
self.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const runtime =
    url.origin === self.location.origin && url.pathname.startsWith("/translator-runtime/");
  const model =
    url.origin === "https://huggingface.co" &&
    url.pathname.startsWith("/Xenova/whisper-base/resolve/");
  if (request.method !== "GET" || (!runtime && !model)) throw Error("NETWORK_BLOCKED");
  const cached = await cache.match(url.href);
  if (!cached) throw Error("MODEL_MISSING");
  return cached;
};
const runtime = await import("/translator-runtime/transformers.min.js");
runtime.env.allowLocalModels = false;
runtime.env.useBrowserCache = false;
runtime.env.backends.onnx.wasm.numThreads = 1;
runtime.env.backends.onnx.wasm.proxy = false;
runtime.env.backends.onnx.wasm.wasmPaths = self.location.origin + "/translator-runtime/";
const asr = await runtime.pipeline("automatic-speech-recognition", "Xenova/whisper-base", {
  device: "wasm",
  dtype: "q8",
  session_options: { enableCpuMemArena: false, enableMemPattern: false },
});
const ids = asr.model.generation_config.lang_to_id;
async function recognize(samples, preferred) {
  const audio = new Float32Array(samples.length + 3200);
  audio.set(samples, 3200);
  const { input_features } = await asr.processor(audio);
  audio.fill(0);
  let encoder_outputs, output;
  try {
    const model = asr.model;
    ({ encoder_outputs } = await model._prepare_encoder_decoder_kwargs_for_generation({
      inputs_tensor: input_features,
      model_inputs: { input_features },
      model_input_name: "input_features",
      generation_config: model.generation_config,
    }));
    const decoder_input_ids = new runtime.Tensor(
      "int64",
      BigInt64Array.of(BigInt(model.generation_config.decoder_start_token_id)),
      [1, 1],
    );
    const probe = await model({ input_features, encoder_outputs, decoder_input_ids });
    const logits = probe.logits.data;
    const scores = ["it", "es", "en"]
      .map((lang) => ({
        lang,
        score: logits[ids["<|" + lang + "|>"]] + (lang === preferred ? 0.65 : 0),
      }))
      .sort((a, b) => b.score - a.score);
    decoder_input_ids.dispose();
    for (const t of Object.values(probe)) if (t !== encoder_outputs) t?.dispose?.();
    output = await model.generate({
      input_features,
      encoder_outputs,
      language: scores[0].lang,
      task: "transcribe",
      return_timestamps: false,
      max_new_tokens: Math.min(144, 24 + Math.ceil(samples.length / 16000) * 8),
      do_sample: false,
    });
    return asr.tokenizer.batch_decode(output, { skip_special_tokens: true })[0]?.trim();
  } finally {
    output?.dispose?.();
    encoder_outputs?.dispose?.();
    input_features.dispose?.();
  }
}
self.onmessage = async ({ data: { samples, language } }) => {
  try {
    if (!(samples instanceof Float32Array) || samples.length < 3200 || samples.length > 240000)
      throw Error();
    const text = await recognize(samples, language);
    self.postMessage({ text });
  } catch {
    self.postMessage({ error: true });
  } finally {
    samples?.fill?.(0);
  }
};

self.postMessage({ ready: true });
