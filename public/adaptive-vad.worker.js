// Recognition is opt-in. The worker only fetches pinned, same-origin build assets.
const root = "/translator-runtime/speech-v6/";
const ort = await import(root + "ort.wasm.min.mjs");
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = self.location.origin + root;
const session = await ort.InferenceSession.create(root + "silero_vad_v6.onnx", {
  executionProviders: ["wasm"],
  enableCpuMemArena: false,
  enableMemPattern: false,
});
const sampleRate = new ort.Tensor("int64", [16000n]);
const context = new Float32Array(576);
let state;
let chain = Promise.resolve();
let previous;
async function predict({ frame, id }) {
  if (!(frame instanceof Float32Array) || frame.length !== 512) throw Error("FRAME");
  if (id !== previous) {
    previous = id;
    state?.dispose();
    state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
    context.fill(0);
  }
  context.set(frame, 64);
  const input = new ort.Tensor("float32", context, [1, 576]);
  const { stateN, output } = await session.run({ input, sr: sampleRate, state });
  const p = output.data[0];
  input.dispose();
  output.dispose();
  state.dispose();
  state = stateN;
  context.set(frame.subarray(448));
  if (!Number.isFinite(p)) throw Error("VAD");
  if (id !== -1) self.postMessage({ id, frame, p }, [frame.buffer]);
}
// Compile the first inference before enabling the live microphone queue.
await predict({ frame: new Float32Array(512), id: -1 });
self.onmessage = ({ data }) => {
  chain = chain.then(() => predict(data)).catch(() => self.postMessage({ error: true }));
};
self.postMessage({ ready: true });
