// Build-only. No install scripts and no external downloads at recognition time.
// Weights + ONNX runtime run in a dedicated Worker, outside the UI thread.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const out = resolve("public/translator-runtime/speech-v6");
const tmp = mkdtempSync(join(tmpdir(), "snoop-speech-"));
mkdirSync(out, { recursive: true });
function install(name, sha512, files) {
  const bundle = execFileSync("npm", ["pack", name, "--silent", "--ignore-scripts"], {
    cwd: tmp,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .at(-1);
  const bytes = readFileSync(join(tmp, bundle));
  if (createHash("sha512").update(bytes).digest("base64") !== sha512)
    throw Error("Unexpected audio dependency " + name);
  for (const file of files) {
    const data = execFileSync("tar", ["-xOf", bundle, "package/dist/" + file], {
      cwd: tmp,
      maxBuffer: 25 * 1024 * 1024,
    });
    writeFileSync(join(out, file), data);
  }
}
try {
  install(
    "@ricky0123/vad-web@0.0.31",
    "ePVq8TvB21sdHSxVMZOEIf9JVa7MAYpaIaNXeGgsPOiMCN8xbPCdF2LS5aYj7VRR3ZxzutedgV9ZplV65IA1Fg==",
    ["silero_vad_v6.onnx"],
  );
  install(
    "onnxruntime-web@1.22.0",
    "Ud/+EBo6mhuaQWt/OjaOk0iNWjXqJoeeMFr6xQEERZdIZH2OWpGzuujz7lfuOBjUa6TEE/sc4nb7Da5dNL34fg==",
    ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"],
  );
  copyFileSync("scripts/speech-licenses.txt", join(out, "LICENSE.txt"));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
