import { chromium, webkit, devices } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { uid } from "../tests/helpers/separation-db.mjs";

const origin = "http://127.0.0.1:3000";
const member = "/soci/" + uid(501);
const screens = [
  "/",
  "/soci",
  "/soci/nuovo",
  "/soci/gestisci",
  "/soci/importar",
  member,
  member + "/pedido",
  "/productos",
  "/productos#almacen",
  "/caja",
  "/cuotas",
  "/control-acceso",
  "/actividades",
  "/geneticas",
  "/ajustes",
  ...[
    "colaboradores",
    "cuotas",
    "dispositivos",
    "finanzas",
    "generales",
    "informes",
    "monedero",
    "personalizaciones",
    "socios",
    "tema-visual",
  ].map((name) => "/ajustes/" + name),
  "/perfil",
  "/snoop-demo",
  "/club-status",
  "/snoop-admin",
  "/auth",
  "/club-demo",
  "/reset-password",
  "/unsubscribe",
];
const sizes = [
  ["desktop", chromium, { viewport: { width: 1440, height: 950 } }],
  ["android", chromium, { ...devices["Pixel 7"], viewport: { width: 360, height: 800 } }],
  ["tablet", chromium, { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }],
  ["iphone", webkit, devices["iPhone 13"]],
];
let failures = 0;
for (const [device, engine, settings] of sizes) {
  if (process.argv[2] && device !== process.argv[2]) continue;
  const dir = ".sandbox/screenshots/release/" + device;
  await mkdir(dir + "/full", { recursive: true });
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      ...settings,
      deviceScaleFactor: 1,
      locale: "es-ES",
      timezoneId: "Europe/Madrid",
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const results = [];
    for (const [index, path] of screens.entries()) {
      if (process.argv[3] && !process.argv.slice(3).includes(String(index))) continue;
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("response", (response) => {
        if (response.status() >= 400)
          errors.push(response.status() + " " + new URL(response.url()).pathname);
      });
      page.setDefaultTimeout(15000);
      try {
        await page.goto(origin + path, { waitUntil: "networkidle" });
        if (path === "/cuotas") await page.waitForURL(origin + "/caja");
        if (path === "/geneticas") await page.waitForURL(origin + "/productos");
        if (path === "/reset-password")
          await page.getByText(/Enlace inválido o caducado/).waitFor();
        if (path === "/unsubscribe") {
          await page
            .getByRole("alert")
            .filter({
              hasText: "Abre el enlace completo que recibiste por correo para gestionar la baja.",
            })
            .waitFor();
          assert.equal(await page.getByRole("button", { name: "Confirmar baja" }).count(), 0);
        } else
          await page.waitForFunction(
            () =>
              document.body.innerText.trim().length > 40 &&
              !/^(?:Cargando|Conectando|Preparando)/i.test(document.body.innerText.trim()),
          );
        await page.evaluate(() => document.fonts.ready);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(350);
      } catch (e) {
        errors.push(e.message.slice(0, 130));
      }
      const details = await page.evaluate(() => {
        const overflow = [];
        for (const el of document.querySelectorAll(
          "main a, main button, main input, main h1, main h2, main article, main section",
        )) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || (r.right <= innerWidth + 2 && r.left >= -2)) continue;
          let parent = el.parentElement;
          while (parent && getComputedStyle(parent).overflowX === "visible")
            parent = parent.parentElement;
          if (!parent) overflow.push((el.innerText || el.id || el.tagName).slice(0, 32));
        }
        return {
          path: location.pathname + location.hash,
          heading: document.querySelector("h1")?.innerText ?? "",
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          overflow,
          excerpt: document.body.innerText.split("\n").slice(-14).join(" ").slice(0, 225),
        };
      });
      if (
        details.path.replace(/\/$/, "") !==
        (path === "/cuotas" ? "/caja" : path === "/geneticas" ? "/productos" : path).replace(
          /\/$/,
          "",
        )
      )
        errors.push("redirect to " + details.path);
      if (details.width < details.scrollWidth || details.overflow.length) errors.push("overflow");
      if (details.excerpt.includes("No se pudo cargar esta pantalla"))
        errors.push("error boundary");
      const file =
        index.toString().padStart(2, "0") +
        "-" +
        (path.slice(1).replaceAll(/[\/#]/g, "-") || "inicio") +
        ".png";
      await page.screenshot({ path: dir + "/" + file, animations: "disabled", timeout: 20000 });
      await page.screenshot({
        path: dir + "/full/" + file,
        fullPage: true,
        animations: "disabled",
        timeout: 20000,
      });
      results.push({ file, path, details, errors });
      await writeFile(dir + "/results.json", JSON.stringify(results, null, 2));
      console.log(device, index, path, errors.length ? errors.join(" | ") : "OK");
      if (errors.length) failures++;
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
assert.equal(failures, 0, "Review failed routes in the per-device results.json");
