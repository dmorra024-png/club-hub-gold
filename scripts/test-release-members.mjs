import assert from "node:assert/strict";
import { chromium, webkit, devices } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:3000";
const dir = ".sandbox/screenshots/release/operations";
await mkdir(dir, { recursive: true });
const profile = process.argv[2] ?? "chromium";
const isPhone = profile === "webkit";
const browser = await (isPhone ? webkit : chromium).launch();
const page = await browser.newPage({
  ...(isPhone ? devices["iPhone 13"] : { viewport: { width: 1440, height: 950 } }),
  locale: "es-ES",
  serviceWorkers: "block",
  timezoneId: "Europe/Madrid",
});
const errors = [];
const writes = [];
page.setDefaultTimeout(9500);
const identifier = randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
const capture = (name) =>
  page.screenshot({
    path: dir + "/" + profile + "-" + name + ".png",
    animations: "disabled",
    scale: "css",
  });
page.on("pageerror", (err) => errors.push(err.message));
page.on("requestfailed", (request) => {
  if (new URL(request.url()).pathname.endsWith("/rpc/snoop_access_context"))
    errors.push("Club verification interrupted: " + request.failure()?.errorText);
});
page.on("request", (r) => {
  if (r.url().includes("/rpc/")) writes.push(r.url().split("/").pop());
});
await page.route("**/*", (route) =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
);
const members = async (dni) =>
  page.evaluate(async (d) => {
    const r = await fetch(
      "/__snoop_preview/rest/v1/members?dni_number=eq." + encodeURIComponent(d),
    );
    if (!r.ok) throw Error("Read-back failed");
    return r.json();
  }, dni);
const visit = (path) => page.goto(origin + path, { waitUntil: "networkidle" });
try {
  const response = await visit("/soci/importar");
  assert.match(await response.text(), /const demoKey=/, "requires isolated synthetic preview");
  const csv = [
    "Nombre,Apellidos,DNI,Nacimiento,Vencimiento",
    "Lucía,Ruiz," + identifier + ",1988-05-04,2099-12-01",
    "Pedro,Duplicado,DEMO100,1979-01-03,2099-12-01",
    "Luis,Menor,H" + identifier + ",2020-03-07,2099-12-01",
    "Clara,Desconocida,X" + identifier + ",1900-01-01,2099-12-01",
    "Inés,Caducada,Z" + identifier + ",1994-09-04,2000-09-15",
  ].join("\r\n");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: /Verificar y previsualizar/i }).click();
  await page.getByText("1 listos · 4 excluidos").waitFor();
  for (const reason of [
    "Documento ya registrado en este club",
    "No acredita 18 años",
    "Nacimiento sin verificar",
    "Cuota caducada",
  ])
    assert.ok((await page.locator("main").innerText()).includes(reason));
  assert.deepEqual(await members(identifier), []);
  await capture("preview");
  await page.getByRole("button", { name: /Confirmar e importar \(1\)/i }).click();
  await page.getByText("Importados", { exact: true }).waitFor();
  const batch = await members(identifier);
  assert.equal(batch.length, 1);
  assert.equal(batch[0].first_name, "Lucía");
  assert.equal(batch[0].registration_pending, true);
  await capture("receipt");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Deshacer lote" }).first().click();
  await page.getByText("Importación deshecha.").waitFor();
  assert.deepEqual(await members(identifier), []);
  console.log("PASS import, four exclusions, verified receipt and undo");
  await page.waitForLoadState("networkidle");
  await visit("/soci/nuovo");
  const input = (label) => page.getByLabel(label).first();
  await input(/^Nombre \*/).fill("Sara");
  await input(/^Apellidos \*/).fill("Torres");
  await input(/^Número de DNI/).fill("A" + identifier);
  await input(/^Ciudad/).fill("Barcelona");
  await input(/^Teléfono/).fill("600123456");
  await page.getByRole("button", { name: /Mensual/ }).click();
  const create = page.getByRole("button", { name: /Crear socio/i });
  for (const [date, message] of [
    ["1900-01-01", "Fecha de nacimiento no válida"],
    ["2020-04-04", "El socio debe ser mayor de edad"],
  ]) {
    await input(/^Fecha de nacimiento/).fill(date);
    await create.click();
    await page.getByRole("alert").filter({ hasText: message }).first().waitFor();
  }
  await input(/^Fecha de nacimiento/).fill("1990-04-04");
  await create.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").fill("12,00");
  assert.equal(writes.includes("snoop_register_member_with_avalador"), false);
  await capture("confirmation");
  await dialog.getByRole("button", { name: "Confirmar aportación" }).click();
  await page.waitForURL(/\/soci\/[a-f0-9-]{36}$/);
  // The SPA updates its URL before the member and club scope are loaded.
  // Wait for the authorized card, then use the real navigation instead of
  // aborting a WebKit document with an outstanding access-context request.
  await page.getByRole("heading", { name: "Sara Torres", exact: true }).waitFor();
  const saved = await members("A" + identifier);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, new URL(page.url()).pathname.split("/").pop());
  const receipts = await page.evaluate(
    async (id) =>
      (await fetch("/__snoop_preview/rest/v1/membership_receipts?member_id=eq." + id)).json(),
    saved[0].id,
  );
  assert.deepEqual(
    receipts.map((row) => row.amount_cents),
    [1200],
  );
  console.log("PASS registration, birth validation, explicit payment, one persisted receipt");
  if (isPhone) await page.getByRole("button", { name: "Abrir menú", exact: true }).click();
  await page.getByRole("link", { name: "Control acceso", exact: true }).click();
  await page.waitForURL(
    (url) =>
      url.origin === origin &&
      url.pathname === "/control-acceso" &&
      (url.search === "" || url.search === "?scanner=false"),
  );
  await page.waitForLoadState("networkidle");
  const code = page.getByPlaceholder("Nº de socio o SNOOP:0000123");
  const access = async (document, raw) => {
    page.once("dialog", (d) => d.accept(document));
    await code.fill(raw);
    const pending = page.waitForResponse((r) => r.url().endsWith("/rpc/snoop_record_access"));
    await code.press("Enter");
    return pending;
  };
  assert.equal((await access("WRONG", saved[0].member_number)).status(), 400);
  const correct = await access("A" + identifier, "SNOOP:" + saved[0].member_number);
  assert.equal(correct.status(), 200);
  assert.equal((await correct.json()).direction, "in");
  const logs = await page.evaluate(
    async (id) => (await fetch("/__snoop_preview/rest/v1/check_ins?member_id=eq." + id)).json(),
    saved[0].id,
  );
  assert.deepEqual(
    logs.map((row) => row.direction),
    ["in"],
  );
  await page.getByText("✓ Entrada · Sara Torres", { exact: true }).first().waitFor();
  await capture("access");
  console.log("PASS denied identity mismatch then verified access recorded once");
  assert.deepEqual(errors, []);
} catch (e) {
  console.error("Screen on failure:", (await page.locator("body").innerText()).slice(-900), errors);
  await capture("failure");
  throw e;
} finally {
  await browser.close();
}
