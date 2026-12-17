// Install only the pinned prebuilt browser distribution, not a new app dependency.
// npm registry verifies package integrity during pack. No install scripts.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  cpSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "snoop-translator-"));
const output = resolve("public/translator-runtime");
try {
  const archive = execFileSync(
    "npm",
    ["pack", "@huggingface/transformers@3.8.1", "--ignore-scripts", "--silent"],
    { cwd: temp, encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .at(-1);
  const expected =
    "tsTk4zVjImqdqjS8/AOZg2yNLd1z9S5v+7oUPpXaasDRwEDhB+xnglK1k5cad26lL5/ZIaeREgWWy0bs9y9pPA==";
  if (
    createHash("sha512")
      .update(readFileSync(join(temp, archive)))
      .digest("base64") !== expected
  )
    throw Error("Invalid translator archive");
  execFileSync("tar", ["-xzf", archive], { cwd: temp });
  const dist = join(temp, "package", "dist");
  mkdirSync(output, { recursive: true });
  for (const name of readdirSync(dist))
    if (/\.(?:js|mjs|wasm)$/.test(name)) cpSync(join(dist, name), join(output, name));
  for (const name of ["LICENSE", "LICENSE.txt", "NOTICE"])
    if (existsSync(join(temp, "package", name)))
      cpSync(join(temp, "package", name), join(output, name));
  if (!existsSync(join(output, "transformers.min.js")))
    throw Error("Pinned self-contained browser bundle missing");
  if (!readdirSync(output).some((n) => n.endsWith(".wasm")))
    throw Error("Pinned WASM distribution missing");
  console.log("Prepared pinned local translator browser runtime.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}

// Adaptive speech is optional for deployments using only the original engine.
if (process.env.SNOOP_PREPARE_ADAPTIVE === "1") await import("./prepare-adaptive-audio.mjs");
