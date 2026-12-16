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
