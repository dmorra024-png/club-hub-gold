import { cpSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

// A second local build cannot overwrite the release or inherit the repository .env files.
const directory = resolve(".sandbox/preview");
mkdirSync(directory, { recursive: true });
for (const name of [
  "package.json",
  "src",
  "public",
  "server",
  "scripts",
  "tsconfig.json",
  "vite.config.ts",
  "apps/socio",
]) {
  cpSync(resolve(name), resolve(directory, name), { recursive: true });
}
if (!existsSync(directory + "/node_modules"))
  symlinkSync(resolve("node_modules"), directory + "/node_modules", "dir");
execFileSync(process.execPath, [resolve("node_modules/vite/bin/vite.js"), "build"], {
  cwd: directory,
  stdio: "inherit",
  env: {
    PATH: process.env.PATH,
    HOME: directory,
    NODE_ENV: "production",
    CI: "true",
    VITE_SNOOP_ISOLATED_WHISPER: process.env.SNOOP_PREVIEW_WHISPER ? "true" : "",
    VITE_SUPABASE_URL: "/__snoop_preview",
    SUPABASE_URL: "http://127.0.0.1:3025/__snoop_preview",
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_isolated_synthetic",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_isolated_synthetic",
  },
});

// This public demo is deliberately generated outside both production builds.
execFileSync(
  process.execPath,
  ["apps/socio/build-offline-demo.mjs", directory + "/socio-demo.html"],
  { stdio: "inherit" },
);

// Optional, explicitly prepared public weights. Never copy a directory or expose a path.
if(process.env.SNOOP_PREVIEW_WHISPER){
 const {createHash}=await import("node:crypto")
 const {readFileSync}=await import("node:fs")
 for(const [file,hash] of Object.entries({
  "config.json":"d1d347fdb422e6347c2f843a90d375aa67ea3f4b3e20d2c3075f9a9f6243685b",
  "generation_config.json":"3bba359e33fdd6dc1c10f71846a477d339b0242f462f70ea1dd73274caa38d05",
  "onnx/decoder_model_merged_quantized.onnx":"a6beb6baabb66f00b6a686d828c95ffca6146d51900cbad0266cad38f64cf861",
  "onnx/encoder_model_quantized.onnx":"3e345e977b55620a37c0c2b2af0644e019afdfad562dcf71eb929bb7274285f9",
  "preprocessor_config.json":"a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  "tokenizer.json":"27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  "tokenizer_config.json":"2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",

 })){
 const source=resolve(process.env.SNOOP_PREVIEW_WHISPER,file)
 if(createHash("sha256").update(readFileSync(source)).digest("hex")!==hash)throw Error("Whisper asset checksum mismatch")
 cpSync(source,resolve(directory,".output/public/local-speech",file))
 }
}
