import assert from "node:assert/strict";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { chromium, webkit, devices } from "playwright-core";
import { fromJSON } from "seroval";
const pendingResume = process.argv.includes("--pending-resume");
const handoff = process.argv.includes("--handoff");
const allDestinations = process.argv.includes("--all-destinations");
const orderDraft = process.argv.includes("--order-draft");
const orderScenario = orderDraft ? await import("./test-voice-order.mjs") : null;
const gervisDrafts = orderDraft || allDestinations || process.argv.includes("--gervis-drafts");
const thirdExecutionId = "70000000-0000-4000-8000-000000000003";
const secondExecutionId = "70000000-0000-4000-8000-000000000002";
const executionUI = process.argv.includes("--execution-ui");
const startupOnly = process.argv.includes("--startup-only");
const nativeAudio = process.argv.includes("--native-audio");
assert(
  !nativeAudio || (startupOnly && !pendingResume),
  "Native audio uses the isolated startup scenario",
);
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3074";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const api = new URL(
  process.env.TEST_SUPABASE_URL ||
    (await readFile(".env", "utf8")).match(/^VITE_SUPABASE_URL=["']?([^\s"']+)/m)[1],
  base,
);
// TanStack emits both SSR wrappers and server implementations; filesystem/hash
// ordering must not decide which one the test reads. Require one unique real ID.
async function serverFunctionId(name, prefix) {
  const values = new Set();
  for (const file of (await readdir(".output/server/_ssr")).filter((file) =>
    file.startsWith(prefix),
  )) {
    const code = await readFile(".output/server/_ssr/" + file, "utf8");
    const pattern = new RegExp(
      "id:\\s*[\"'`]([a-f0-9]+)[\"'`],\\s*name:\\s*[\"'`]" + name + "[\"'`]",
      "g",
    );
    for (const match of code.matchAll(pattern)) values.add(match[1]);
  }
  assert.equal(values.size, 1, "Expected one compiled server function: " + name);
  return [...values][0];
}
const statusId = await serverFunctionId("deepgramPilotStatus", "deepgram-pilot.functions-"),
  catalogId = await serverFunctionId("deepgramPilotCatalog", "deepgram-pilot.functions-"),
  cashId = await serverFunctionId("getCashReport", "cash-sessions.functions-"),
  historyId = await serverFunctionId("getMemberOrderHistory", "member-order-history.functions-"),
  collaboratorListId = await serverFunctionId("listCollaborators", "platform.functions-"),
  walletStatusId = await serverFunctionId("walletMemberStatus", "wallet-management.functions-");
const recentWalletId = allDestinations ? await serverFunctionId("getRecentWalletTopups", "cash-sessions.functions-") : null;
const clubWalletId = allDestinations ? await serverFunctionId("getClubWalletSettings", "wallet-club-settings.functions-") : null;
const accessSettingsId = await serverFunctionId(
    "getClubAccessControl",
    "club-access-control.functions-",
  ),
  mermaSettingsId = await serverFunctionId("getClubMermaSettings", "club-merma.functions-");
const uid = "00000000-0000-4000-8000-000000000001",
  club = "10000000-0000-4000-8000-000000000001";
const user = {
  id: uid,
  email: "synthetic@example.test",
  role: "authenticated",
  aud: "authenticated",
  app_metadata: { provider: "email" },
  user_metadata: { full_name: "Synthetic Tester" },
};
const exp = Math.floor(Date.now() / 1000) + 3600,
  enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const auth = {
  user,
  access_token: `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ sub: uid, exp, role: "authenticated", aud: "authenticated" })}.synthetic`,
  refresh_token: "synthetic",
  expires_at: exp,
  expires_in: 3600,
  token_type: "bearer",
};
const proposal = (intent, target, fields = {}) => ({
  intent,
  target,
  member: {},
  product: {},
  query: null,
  declined: [],
  question: "Verifica la bozza",
  asking: null,
  ...fields,
});
await mkdir(".sandbox/deepgram", { recursive: true });
const browserResults = [];
const selectedDevice = process.argv.find((arg) => arg.startsWith("--device="))?.slice(9);
for (const [label, engine, device] of [
  ["pixel", chromium, devices["Pixel 7"]],
  ["samsung", chromium, devices["Galaxy S9+"]],
  ["iphone-webkit", webkit, devices["iPhone 13"]],
  ["desktop-chromium", chromium, { viewport: { width: 1440, height: 1000 } }],
  ["tablet-webkit", webkit, devices["iPad Pro 11"]],
].filter(
  ([label]) =>
    (!selectedDevice || selectedDevice === label) &&
    (!process.argv.includes("--desktop") || label === "desktop-chromium"),
)) {
  const browser = await engine.launch({
    headless: true,
    ...(engine === chromium
      ? {
          executablePath: existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined,
          args: ["--no-sandbox"],
        }
      : process.env.TEST_WEBKIT_EXECUTABLE_PATH
        ? { executablePath: process.env.TEST_WEBKIT_EXECUTABLE_PATH }
        : {}),
  });
  let gateway;
  try {
    const context = await browser.newContext({ ...device, serviceWorkers: "block" });
    let accessFeature = false;
    let accountRole = "admin",
      unavailable = false;
    let writes = 0,
      statusCalls = 0,
      catalogCalls = 0,
      sockets = 0,
      peer,
      actionReceipts = [],
      stops = 0;
    const unexpected = [];
    const extraExecutions = new Set();
    const receiptExecutions = new Set();
    let executionConfirms = 0,
      executionChecks = 0,
      executionCancels = 0,
      executionRecoveries = 0;
    const recoveredExecutionId = crypto.randomUUID();
    const reloadExecutionId = crypto.randomUUID();
    let capturedInputBytes = 0,
      capturedInputSignal = false;
    let firstReady, firstFailure, subsequentReady;
    const readyFirst = new Promise((resolve, reject) => {
      firstReady = resolve;
      firstFailure = reject;
    });
    await context.addInitScript(
      ({ auth, key, pendingResume, nativeAudio }) => {
        localStorage.setItem(key, JSON.stringify(auth));
        localStorage.setItem("snoop:voice-language", "it");
        window.__audio = {
          started: 0,
          stopped: 0,
          played: 0,
          interrupted: 0,
          worklet: null,
          suspendDuringStart: !pendingResume,
          pendingResume,
          nonzero: 0,
        };
        if (nativeAudio) {
          const NativeAudioContext = window.AudioContext;
          window.AudioContext = class extends NativeAudioContext {
            constructor(options) {
              super(options);
              window.__audio.context = this;
            }
            createBufferSource() {
              const source = super.createBufferSource();
              const connect = source.connect.bind(source),
                start = source.start.bind(source),
                stop = source.stop.bind(source);
              source.stop = (...args) => {
                const state = window.__audio;
                state.stopCalledAt ??= performance.now();
                return stop(...args);
              };
              source.connect = (target, ...args) => {
                if (target === this.destination) {
                  const tap = this.createAnalyser();
                  tap.fftSize = 256;
                  connect(tap);
                  tap.connect(target);
                  const samples = new Float32Array(tap.fftSize);
                  const timer = setInterval(() => {
                    tap.getFloatTimeDomainData(samples);
                    const rms = Math.sqrt(
                      samples.reduce((sum, x) => sum + x * x, 0) / samples.length,
                    );
                    const state = window.__audio;
                    if (rms > 0.05) state.firstSignalAt ??= performance.now();
                    if (
                      state.firstSignalAt &&
                      state.stopCalledAt &&
                      state.beforeInterruption &&
                      rms < 0.001
                    ) {
                      state.firstSilentAt ??= performance.now();
                      if (++state.quietFrames >= 3) {
                        state.silentAt = state.firstSilentAt;
                        clearInterval(timer);
                      }
                    } else {
                      state.quietFrames = 0;
                      state.firstSilentAt = null;
                    }
                    if (state.firstSignalAt && performance.now() - state.firstSignalAt > 3000)
                      clearInterval(timer);
                    window.__audio.outputRms = Math.max(window.__audio.outputRms || 0, rms);
                  }, 5);
                  // WebKit can suppress ended after disconnect. Measure actual post-stop silence at the analyser.
                  return target;
                }
                return connect(target, ...args);
              };
              source.start = (...args) => {
                window.__audio.played++;
                return start(...args);
              };
              return source;
            }
          };
          Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: {
              async getUserMedia() {
                window.__audio.started++;
                const ctx = window.__audio.context,
                  osc = ctx.createOscillator(),
                  gain = ctx.createGain(),
                  media = ctx.createMediaStreamDestination();
                osc.frequency.value = 440;
                gain.gain.value = 0.2;
                osc.connect(gain);
                gain.connect(media);
                osc.start();
                window.__audio.stream = media.stream;
                const track = media.stream.getAudioTracks()[0],
                  stop = track.stop.bind(track);
                track.stop = () => {
                  window.__audio.stopped++;
                  osc.stop();
                  stop();
                };
                return media.stream;
              },
            },
          });
          return; // Keep the browser's actual AudioWorklet and Web Audio implementation.
        }
        const track = {
          readyState: "live",
          muted: false,
          stop() {
            this.readyState = "ended";
            window.__audio.stopped++;
          },
          addEventListener() {},
          getSettings() {
            return { echoCancellation: true };
          },
        };
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: {
            async getUserMedia() {
              track.readyState = "live";
              window.__audio.started++;
              window.__audio.unlockResume?.();
              if (window.__audio.hold)
                await new Promise((r) => {
                  window.__audio.release = r;
                });
              if (window.__audio.suspendDuringStart) {
                window.__audio.suspendDuringStart = false;
                window.__audio.context.state = "interrupted";
              }
              return { getTracks: () => [track], getAudioTracks: () => [track] };
            },
          },
        });
        class Node {
          connect() {}
          disconnect() {}
        }
        window.AudioContext = class {
          constructor() {
            window.__audio.context = this;
            this.state = pendingResume ? "suspended" : "running";
            this.sampleRate = 48000;
            this.currentTime = 1;
            this.destination = new Node();
            this.audioWorklet = { addModule: async () => {} };
          }
          async resume() {
            if (window.__audio.pendingResume && window.__audio.started === 0)
              await new Promise((resolve) => {
                window.__audio.unlockResume = resolve;
              });
            this.state = "running";
            this.onstatechange?.();
          }
          async close() {}
          createMediaStreamSource() {
            return new Node();
          }
          createGain() {
            return Object.assign(new Node(), { gain: { value: 0 } });
          }
          createBuffer(ch, len, rate) {
            const samples = new Float32Array(len);
            return { duration: len / rate, getChannelData: () => samples };
          }
          createBufferSource() {
            return Object.assign(new Node(), {
              start() {
                if (this.buffer?.getChannelData(0).some((value) => value !== 0))
                  window.__audio.nonzero++;
                window.__audio.played++;
              },
              stop() {
                window.__audio.interrupted++;
              },
            });
          }
        };
        window.AudioWorkletNode = class extends Node {
          constructor() {
            super();
            this.port = { onmessage: null };
            window.__audio.worklet = this;
            this.timer = setInterval(() => {
              if (window.__audio.context.state === "running")
                this.port.onmessage?.({ data: new ArrayBuffer(4096) });
            }, 43);
          }
          disconnect() {
            clearInterval(this.timer);
          }
        };
      },
      { auth, key: `sb-${api.hostname.split(".")[0]}-auth-token`, pendingResume, nativeAudio },
    );
    await context.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      const json = (data) =>
        route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
      if (u.pathname.endsWith("/" + statusId)) {
        statusCalls++;
        await new Promise((r) => setTimeout(r, 650));
        return json({
          result: {
            enabled: !unavailable,
            unavailable,
            engine: gervisDrafts ? "gervis" : "deepgram",
          },
          context: {},
        });
      }
      if (u.pathname.endsWith("/" + catalogId)) {
        const data = fromJSON(JSON.parse(req.postData())).data;
        assert.deepEqual(data, { consent: true });
        catalogCalls++;
        return json({
          result: { categories: ["Flores"], products: ["Amnesia Haze"] },
          context: {},
        });
      }
      if (u.pathname.endsWith("/" + cashId)) {
        const data = fromJSON(JSON.parse(req.postData())).data;
        const day = data.day ?? "2026-10-25";
        return json({
          result: {
            day,
            admin: true,
            start: "2026-10-24T22:00:00.000Z",
            end: "2026-10-25T23:00:00.000Z",
            movements: [],
            sessions: [],
            profiles: [],
            refunds: [],
            auditRecords: [],
          },
          context: {},
        });
      }
      if (recentWalletId && u.pathname.endsWith("/"+recentWalletId)) return json({result:[],context:{}});
      if (clubWalletId && u.pathname.endsWith("/"+clubWalletId))
        return json({result:{configured:true,clubEnabled:true,operationsReady:true},context:{}});
      if (u.origin === api.origin) {
        if (orderScenario && req.method() === "GET") {
          const fixture = orderScenario.orderFixtures(u, club);
          if (fixture) {
            assert.equal(req.headers().authorization, "Bearer " + auth.access_token);
            return json(fixture);
          }
        }
        if (allDestinations && req.method() === "POST") {
          if (u.pathname === "/rest/v1/rpc/snoop_access_totals") {
            assert.deepEqual(req.postDataJSON() ?? {}, {});
            return json({ entries: 0, exits: 0, inside: 0 });
          }
          if (u.pathname === "/rest/v1/rpc/snoop_member_import" && req.postDataJSON()?.p_action === "history") {
            assert.deepEqual(req.postDataJSON(), { p_action:"history", p_club:club, p_request:null,p_rows:null });
            return json([]);
          }
          if (u.pathname === "/rest/v1/rpc/snoop_inventory_cost_report") {
            const {p_day:day} = req.postDataJSON();
            assert.deepEqual(req.postDataJSON(),{p_day:day});
            assert.match(day,/^\d{4}-\d{2}-\d{2}$/);
            return json({
              day, start_at:day+"T00:00:00Z", end_at:day+"T23:59:59Z", cost_basis:"synthetic",
              opening_eur:0,incoming_eur:0,outgoing_eur:0,closing_eur:0,opening_sale_eur:0,
              incoming_sale_eur:0,outgoing_sale_eur:0,closing_sale_eur:0,closing_expected_profit_eur:0,
              missing_sale_price:0,missing_cost:0,invalid_quantities:0,lines:[],
            });
          }
        }
        if (gervisDrafts && req.method() === "POST" && u.pathname === "/rest/v1/rpc/snoop_member_import") {
          const payload = req.postDataJSON();
          assert.deepEqual(payload, { p_action:"check", p_club:club, p_request:null, p_rows:[payload.p_rows[0]] });
          assert.equal(u.search, "");
          assert(["12345678Z", "00000000T"].includes(payload.p_rows[0]));
          return json(payload.p_rows[0] === "12345678Z" ? payload.p_rows : []);
        }
        let data = [];
        if (
          req.method() !== "GET" &&
          !["/rpc/snoop_access_context", "/rpc/current_club_id"].some((p) => u.pathname.endsWith(p))
        ) {
          writes++;
          unexpected.push(u.pathname);
        }
        if (u.pathname.endsWith("/auth/v1/user")) data = user;
        if (u.pathname.endsWith("/rpc/current_club_id")) data = club;
        if (u.pathname.endsWith("/rpc/snoop_access_context"))
          data = {
            role: accountRole,
            status: "active",
            clubId: club,
            clubName: "Club sintético",
            permissions: ["manage_members", "manage_products", "use_cash", "view_reports"],
          };
        if (u.pathname.endsWith("/club_member_field_config")) {
          assert.equal(u.searchParams.get("club_id"), "eq." + club);
          data = [
            { field_key: "address", visible: true, required: false },
            { field_key: "postal_code", visible: !gervisDrafts, required: false },
            ...(gervisDrafts
              ? [
                  { field_key: "phone", visible: true, required: true },
                  { field_key: "dni_number", visible: true, required: true },
                  { field_key: "email", visible: true, required: false },
                  { field_key: "avalador", visible: true, required: true },
                ]
              : []),
          ];
        }
        if (u.pathname.endsWith("/membership_plans")) {
          // Registration adds an explicit club filter. Existing member-card and
          // fee-settings queries select * under the authenticated RLS session.
          if (u.searchParams.get("select") === "id,name,duration_days,price_cents")
            assert.equal(u.searchParams.get("club_id"), "eq." + club);
          else assert.equal(u.searchParams.get("select"), "*");
          assert.equal(req.headers().authorization, "Bearer " + auth.access_token);
          data = [
            {
              id: "60000000-0000-4000-8000-000000000001",
              name: "Semestral sintética",
              duration_days: 180,
              price_cents: 3000,
            },
          ];
        }
        if (u.pathname.endsWith("/member_discounts"))
          data = [
            {
              id: "50000000-0000-4000-8000-000000000001",
              name: "Descuento sintético",
              percentage_basis_points: 1000,
              active: true,
              valid_from: null,
              valid_until: null,
            },
          ];
        if (u.pathname.endsWith("/member_discount_assignments")) data = { discount_id: null };
        if (u.pathname.endsWith("/members")) {
          const member = {
            id: club,
            club_id: club,
            member_number: "1042",
            first_name: "Marco",
            last_name: "Rossi",
            birth_date: "1995-03-12",
            city: "Palma",
            phone: null,
            email: null,
            dni_number: "SYNTHETIC",
            joined_at: "2026-01-01",
            expires_at: "2030-01-01",
            plan_id: null,
          };
          data = u.searchParams.get("id") ? member : [member];
          if (
            gervisDrafts &&
            u.searchParams.get("select")?.includes("plan:membership_plans!") &&
            !u.searchParams.get("id")
          ) {
            data = [
              {
                ...member,
                id: "10000000-0000-4000-8000-000000000221",
                member_number: "1024",
                first_name: "Maria",
              },
              member,
            ];
          }
        }
        if (u.pathname.endsWith("/product_categories"))
          data = [
            {
              id: club,
              club_id: club,
              name: "Flores",
              unit_type: gervisDrafts ? "gr" : "unit",
              is_smokeable: gervisDrafts,
              archived: false,
            },
          ];
        if (u.pathname.endsWith("/products"))
          data = [
            {
              id: club,
              club_id: club,
              category_id: club,
              name: "Amnesia Haze",
              active: true,
              stock: gervisDrafts ? 100 : 0,
              buy_price: 0,
              sell_price: 0,
            },
            ...(gervisDrafts
              ? [
                  {
                    id: secondExecutionId,
                    club_id: club,
                    category_id: club,
                    name: "Synthetic Haze",
                    active: true,
                    stock: 55,
                    buy_price: 0,
                    sell_price: 0,
                  },
                ]
              : []),
          ];
        return json(data);
      }
      if (u.pathname.includes(collaboratorListId)) return json({ result: [], context: {} });
      if (u.pathname.includes(walletStatusId))
        return json({
          result: { enabled: true, clubEnabled: true, balanceCents: 12345, cashSessionId: club },
          context: {},
        });
      if (u.pathname.includes(historyId))
        return json({ result: { orders: [], ownOnly: false, hasMore: false }, context: {} });
      if (u.pathname.includes(accessSettingsId))
        return json({ result: { enabled: accessFeature }, context: {} });
      if (u.pathname.includes(mermaSettingsId))
        return json({ result: { maxMermaPerGram: 0.1 }, context: {} });
      if (u.pathname.includes("_serverFn")) {
        unexpected.push(u.pathname);
        return json({ result: { available: false }, context: {} });
      }
      if (u.origin !== new URL(base).origin) return route.abort();
      return route.continue();
    });
    if (gervisDrafts) {
      const { connectGervisGateway } = await import("../tests/helpers/gervis-browser-gateway.mjs");
      gateway = await connectGervisGateway(
        { user: uid, club, token: auth.access_token },
        (message) => {
          if (typeof message === "string") {
            const event = JSON.parse(message);
            if (event.type === "AppReady") {
              assert.equal(event.gervis, true);
              firstReady();
            }
            if (event.type === "AppError" || (event.type === "AppClosed" && !stops))
              console.warn("Unexpected gateway status", event.code);
          }
          peer.send(message);
        },
      );
    }
    await context.routeWebSocket("**/api/snoop-deepgram/socket", (ws) => {
      sockets++;
      peer = ws;
      ws.onMessage((message) => {
        if (message === "STOP") {
          gateway?.send(message);
          stops++;
          return;
        }
        if (typeof message !== "string") {
          gateway?.send(message);
          capturedInputBytes += message.byteLength;
          const pcm = Buffer.from(message);
          for (let i = 0; i + 1 < pcm.length; i += 2)
            if (Math.abs(pcm.readInt16LE(i)) > 16) {
              capturedInputSignal = true;
              break;
            }
          return;
        }
        const m = JSON.parse(message);
        if (["AppWorkspaceResult", "AppTranslatorResult", "AppOrderDraftResult"].includes(m.type)) {
          gateway.send(message);
          return;
        }
        if (executionUI && m.type === "AppExecutionRecover") {
          executionRecoveries++;
          assert([recoveredExecutionId, reloadExecutionId].includes(m.id));
          assert.equal(
            executionConfirms,
            m.id === recoveredExecutionId ? 7 : 8,
            "Recovery must never confirm a write automatically",
          );
          extraExecutions.add(m.id);
          peer.send(
            JSON.stringify({
              type: "AppExecutionPrepared",
              id: m.id,
              token: uid,
              action: "category.create",
              summary: {
                label: "Recovered synthetic proposal",
                changes: { name: "Recovered category" },
              },
            }),
          );
          return;
        }
        if (executionUI && m.type === "AppExecutionConfirm") {
          executionConfirms++;
          assert.equal(m.confirmed, true);
          if (receiptExecutions.has(m.id)) assert.equal(m.receiptConfirmed, true);
          assert([club, secondExecutionId].includes(m.id) || extraExecutions.has(m.id));
          assert.equal(m.token, uid);
          peer.send(
            JSON.stringify({
              type: "AppExecutionResult",
              id: m.id,
              status: m.id === club ? "uncertain" : "completed",
            }),
          );
          return;
        }
        if (executionUI && m.type === "AppExecutionCancel") {
          executionCancels++;
          assert.equal(m.id, thirdExecutionId);
          assert.equal(m.token, uid);
          peer.send(JSON.stringify({ type: "AppExecutionResult", id: m.id, status: "cancelled" }));
          return;
        }
        if (executionUI && m.type === "AppExecutionCheck") {
          executionChecks++;
          assert.equal(m.id, club);
          peer.send(
            JSON.stringify({
              type: "AppExecutionResult",
              id: club,
              status: "completed",
              enabled: false,
            }),
          );
          return;
        }
        if (m.type === "AppActionResult") {
          assert.equal(typeof m.id, "string");
          assert.notEqual(m.status, "completed");
          actionReceipts.push(m);
          gateway?.send(message);
          return;
        }
        assert.equal(m.type, "AppStart");
        assert.equal(m.token, auth.access_token);
        assert.equal(m.language, "it");
        assert.equal(m.consent, true);
        assert.equal(m.synthetic, true);
        if (gateway) return gateway.start(message).catch(firstFailure);
        ws.send(JSON.stringify({ type: "AppReady" }));
        firstReady();
        subsequentReady?.();
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(60000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/productos", { waitUntil: "domcontentloaded" });
    console.log(label + ": loaded");
    await page
      .getByRole("heading", { name: "Productos", exact: true })
      .waitFor()
      .catch(async (e) => {
        console.error("Synthetic page state:", await page.locator("body").innerText());
        throw e;
      });
    // One normal dock click, also valid if the asynchronous provider check is still pending.
    const voiceEntry = page.getByRole("button", { name: "SNOOP", exact: true });
    assert.equal(await voiceEntry.count(), 1, "One voice entry per viewport");
    if (label === "desktop-chromium") {
      await voiceEntry.waitFor();
      const box = await voiceEntry.boundingBox();
      assert(
        box && box.x >= 0 && box.x + box.width <= 248,
        "Desktop voice control stays in the existing rail, outside forms",
      );
    }
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "No horizontal overflow",
    );
    await voiceEntry.click();
    const panel = page.getByRole("dialog", { name: "SNOOP Voice" });
    await panel.waitFor();
    if (gervisDrafts) {
      assert.equal(await panel.getByRole("combobox").count(),0,"Voice only, no language picker");
      assert.equal(await panel.getAttribute("lang"),"it");
      assert.doesNotMatch(await page.locator("body").innerText(),/\b(?:GERVIS|JARVIS)\b/i);
    }
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Avvia voce", exact: true }).click();
    if (pendingResume)
      await page.waitForFunction(() => window.__audio.started === 1, {}, { timeout: 4000 });
    let readyDeadline;
    try {
      await Promise.race([
        readyFirst,
        new Promise((_, reject) => {
          readyDeadline = setTimeout(
            () => reject(Error("Synthetic provider did not become ready")),
            20000,
          );
        }),
      ]);
    } finally {
      clearTimeout(readyDeadline);
    }
    if (executionUI) {
      peer.send(
        JSON.stringify({ type: "AppExecutionPrepared", id: club, token: uid, enabled: false }),
      );
      await panel.getByRole("button", { name: "Conferma modifica", exact: true }).click();
      await panel.getByRole("button", { name: "Verifica esito", exact: true }).click();
      await panel
        .getByRole("status")
        .filter({ hasText: "Operazione completata e verificata dal server." })
        .waitFor();
      peer.send(
        JSON.stringify({
          type: "AppPrivateRecords",
          kind: "members",
          rows: [{ ref: "record-1", first_name: "Ana", last_name: "Synthetic" }],
        }),
      );
      await panel
        .locator('[aria-label="Dati autorizzati"]')
        .getByText("1. Ana Synthetic", { exact: true })
        .waitFor();
      peer.send(
        JSON.stringify({
          type: "AppExecutionPrepared",
          id: secondExecutionId,
          token: uid,
          action: "member.renew",
          summary: {
            label: "Renovar cuota",
            member_name: "Ana Synthetic",
            plan: "Synthetic fee",
            amount_cents: 1000,
            method: "cash",
          },
        }),
      );
      const review = panel.locator('[aria-label="Conferma operazione"]');
      await review.getByText("Ana Synthetic", { exact: true }).waitFor();
      // A late backend reply for the previous transaction must leave the
      // current review and its confirmation token intact.
      peer.send(JSON.stringify({ type: "AppExecutionResult", id: club, status: "completed" }));
      peer.send(JSON.stringify({ type: "AppExecutionExpired", id: club }));
      peer.send(
        JSON.stringify({
          type: "ConversationText",
          role: "assistant",
          content: "Late reply delivered",
        }),
      );
      await panel.getByText("Late reply delivered", { exact: false }).waitFor();
      assert.equal(executionConfirms, 1);
      assert((await review.innerText()).includes("10,00"));
      assert((await review.innerText()).includes("Contanti"));
      await review.getByRole("button", { name: "Conferma modifica", exact: true }).click();
      await review.waitFor({ state: "hidden" });
      peer.send(
        JSON.stringify({
          type: "AppExecutionPrepared",
          id: thirdExecutionId,
          token: uid,
          action: "category.update",
          summary: {
            label: "Actualizar categoría",
            name: "Synthetic",
            changes: { name: "Cancelled name", archived: true },
          },
        }),
      );
      await panel.getByRole("button", { name: "Annulla proposta", exact: true }).click();
      await review.waitFor({ state: "hidden" });
      for (const [action, title, changes, expected] of [
        [
          "product.create",
          "Crear ficha",
          { name: "Synthetic Binder", buy_price_cents: 420, sell_price_cents: 1350 },
          ["4,20", "13,50"],
        ],
        ["cash.open", "Abrir caja", { opening_cash_cents: 5000 }, ["50,00"]],
        [
          "cash.close",
          "Cerrar caja",
          { closing_cash_cents: 4950, notes: "Synthetic cash count" },
          ["49,50", "Synthetic cash count"],
        ],
        ["discount.create", "Crear descuento", { percentage_basis_points: 1250 }, ["12,5"]],
        ["wallet.topup", "Recarga de créditos", { amount_cents: 1250, method: "cash" }, ["12,50"]],
      ]) {
        const id = crypto.randomUUID();
        extraExecutions.add(id);
        if (action === "wallet.topup") receiptExecutions.add(id);
        peer.send(
          JSON.stringify({
            type: "AppExecutionPrepared",
            id,
            token: uid,
            action,
            summary: {
              label: title,
              changes,
              ...(action === "wallet.topup"
                ? { attestation: "Confirmo el cobro de la recarga." }
                : {}),
            },
          }),
        );
        await review.getByText(title, { exact: true }).waitFor();
        // Provider audio phases must not erase a pending transaction's review notice.
        peer.send(JSON.stringify({ type: "AgentThinking" }));
        const phaseMarker = `Synthetic pending review ${action}`;
        peer.send(
          JSON.stringify({ type: "ConversationText", role: "assistant", content: phaseMarker }),
        );
        await panel.getByText(phaseMarker, { exact: false }).waitFor();
        await panel
          .getByRole("status")
          .filter({ hasText: "Controlla le modifiche prima di confermare." })
          .waitFor();
        assert(
          !(await panel.innerText()).includes("Proposta annullata"),
          "A new proposal cannot retain a cancelled-operation message",
        );
        assert.equal(
          await panel.getByRole("region", { name: "Dati autorizzati", exact: true }).count(),
          0,
          "A new confirmation cannot display the previous lookup as its target",
        );
        const confirmBox = await review
          .getByRole("button", { name: "Conferma modifica", exact: true })
          .boundingBox();
        const cancelBox = await review
          .getByRole("button", { name: "Annulla proposta", exact: true })
          .boundingBox();
        assert(
          confirmBox && cancelBox && confirmBox.height >= 44 && cancelBox.height >= 44,
          "Both confirmation controls need mobile touch targets",
        );
        assert(
          confirmBox.x + confirmBox.width <= cancelBox.x ||
            confirmBox.y + confirmBox.height <= cancelBox.y,
          "Confirmation and cancellation controls must never overlap",
        );
        const text = await review.innerText();
        for (const value of expected)
          assert(text.includes(value), title + " must display " + value);
        assert(!text.includes(id), "Never display an internal UUID as an operation label");
        await page.screenshot({
          path: `.sandbox/deepgram/${label}-${action}-confirmation.png`,
          fullPage: true,
          animations: "disabled",
        });
        if (action === "wallet.topup") {
          assert(
            await review
              .getByRole("button", { name: "Conferma modifica", exact: true })
              .isDisabled(),
          );
          await review.getByRole("checkbox", { name: "Confirmo el cobro de la recarga." }).check();
        }
        await review.getByRole("button", { name: "Conferma modifica", exact: true }).click();
        await review.waitFor({ state: "hidden" });
      }
      peer.send(
        JSON.stringify({ type: "AppExecutionRejected", code: "VOICE_HUMAN_DOCUMENTS_REQUIRED" }),
      );
      await panel.getByRole("status").filter({ hasText: "Completa documento e firma" }).waitFor();
      assert.equal(executionCancels, 1);
      assert.equal(writes, 0);
      peer.send(
        JSON.stringify({
          type: "AppExecutionPrepared",
          id: recoveredExecutionId,
          token: uid,
          action: "category.create",
          summary: {
            label: "Recovered synthetic proposal",
            changes: { name: "Recovered category" },
          },
        }),
      );
      await review.getByText("Recovered synthetic proposal", { exact: true }).waitFor();
      await panel.getByRole("button", { name: "Chiudi assistente", exact: true }).click();
      assert.equal(executionConfirms, 7);
      await voiceEntry.click();
      await panel.waitFor();
      await panel.getByRole("button", { name: "Avvia voce", exact: true }).click();
      await review.getByText("Recovered synthetic proposal", { exact: true }).waitFor();
      assert.equal(executionRecoveries, 1);
      assert.equal(executionConfirms, 7);
      await review.getByRole("button", { name: "Conferma modifica", exact: true }).click();
      await review.waitFor({ state: "hidden" });
      assert.equal(executionConfirms, 8);
      assert.equal(
        await page.evaluate(
          () =>
            Object.keys(sessionStorage).filter((k) => k.startsWith("snoop:voice-pending:")).length,
        ),
        0,
      );
      await panel.getByRole("button", { name: "Chiudi assistente", exact: true }).click();
      assert.equal(executionChecks, 1);
      // A third consecutive session can prepare a request before a complete reload.
      await voiceEntry.click();
      await panel.waitFor();
      let subsequentDeadline;
      const readyThird = new Promise((resolve, reject) => {
        subsequentReady = resolve;
        subsequentDeadline = setTimeout(
          () => reject(Error("Third voice session did not become ready")),
          20000,
        );
      });
      try {
        await panel.getByRole("button", { name: "Avvia voce", exact: true }).click();
        await readyThird;
      } finally {
        clearTimeout(subsequentDeadline);
      }
      assert.equal(await page.evaluate(() => window.__audio.started), 3);
      peer.send(
        JSON.stringify({
          type: "AppExecutionPrepared",
          id: reloadExecutionId,
          token: uid,
          action: "category.create",
          summary: {
            label: "Recovered synthetic proposal",
            changes: { name: "Reloaded category" },
          },
        }),
      );
      await review.getByText("Recovered synthetic proposal", { exact: true }).waitFor();
      await panel.getByRole("button", { name: "Chiudi assistente", exact: true }).click();
      await page.waitForLoadState("networkidle");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Productos", exact: true }).waitFor();
      await voiceEntry.click();
      await panel.getByRole("checkbox").check();
      await panel.getByRole("button", { name: "Avvia voce", exact: true }).click();
      await review.getByText("Recovered synthetic proposal", { exact: true }).waitFor();
      assert.equal(executionRecoveries, 2);
      assert.equal(executionConfirms, 8, "Reload must not repeat a persistent write");
      await review.getByRole("button", { name: "Conferma modifica", exact: true }).click();
      await review.waitFor({ state: "hidden" });
      assert.equal(executionConfirms, 9);
      await panel.getByRole("button", { name: "Chiudi assistente", exact: true }).click();
      assert.deepEqual(errors, []);
      browserResults.push({
        browser: label,
        scenario: "execution-confirmation",
        confirmationRequests: executionConfirms,
        recoveredProposals: executionRecoveries,
        statusReads: executionChecks,
        syntheticGateway: true,
        persistenceTestedSeparately: true,
        physicalDevice: false,
        result: "PASS",
      });
      console.log(
        "PASS " +
          label +
          ": explicit confirmation and uncertain-result reconciliation UI (synthetic gateway; persistence tested separately in PostgreSQL)",
      );
      await context.close();
      continue;
    }
    if (startupOnly) {
      assert.equal(await page.evaluate(() => window.__audio.started), 1);
      for (let n = 0; n < 40 && !capturedInputBytes; n++) await page.waitForTimeout(25);
      assert(
        capturedInputBytes > 0,
        "Microphone PCM must reach the socket before a reply is accepted",
      );
      // Synthetic last mile only: no ASR, reasoning, TTS or physical speaker.
      if (nativeAudio)
        await page.evaluate(() => {
          window.__audio.beforePCM = performance.now();
        });
      peer.send(JSON.stringify({ type: "AgentStartedSpeaking" }));
      const tone = Buffer.alloc(24000);
      for (let i = 0; i < tone.length; i += 2)
        tone.writeInt16LE(Math.round(8192 * Math.sin((2 * Math.PI * 440 * i) / 2 / 24000)), i);
      peer.send(tone);
      await page.waitForFunction(
        nativeAudio ? () => window.__audio.outputRms > 0.05 : () => window.__audio.nonzero > 0,
      );
      let latency = null;
      if (nativeAudio) {
        await page.evaluate(() => {
          window.__audio.beforeInterruption = performance.now();
        });
        peer.send(JSON.stringify({ type: "UserStartedSpeaking" }));
        await page
          .waitForFunction(() => window.__audio.silentAt !== undefined, undefined, {
            timeout: 5000,
          })
          .catch(async (error) => {
            console.error(
              "Synthetic interruption timing",
              await page.evaluate(() => {
                const {
                  stopCalledAt,
                  beforeInterruption,
                  firstSignalAt,
                  firstSilentAt,
                  quietFrames,
                } = window.__audio;
                return {
                  stopCalledAt,
                  beforeInterruption,
                  firstSignalAt,
                  firstSilentAt,
                  quietFrames,
                };
              }),
            );
            throw error;
          });
        latency = await page.evaluate(() => {
          const s = window.__audio;
          return {
            firstRenderedMs: s.firstSignalAt - s.beforePCM,
            stopCalledMs: s.stopCalledAt - s.beforeInterruption,
            silentMs: s.silentAt - s.beforeInterruption,
          };
        });
        assert(Object.values(latency).every((t) => Number.isFinite(t) && t >= 0));
        console.log(label, "Synthetic transport + Web Audio (ms)", JSON.stringify(latency));
      }
      await panel.getByRole("button", { name: "Chiudi assistente", exact: true }).click();
      assert.equal(sockets, 1);
      assert.equal(writes, 0);
      if (nativeAudio)
        await page.waitForFunction(
          () =>
            window.__audio.stream.getTracks().every((track) => track.readyState === "ended") &&
            window.__audio.context.state === "closed",
        );
      else assert.equal(await page.evaluate(() => window.__audio.stopped), 1);
      console.log(
        "PASS " +
          label +
          (nativeAudio
            ? ": actual capture PCM reaches WebSocket and returned PCM produces a measured output signal (synthetic stream/provider, no physical microphone or speaker)"
            : ": pending audio activation never blocks microphone consent; output and stop recover (simulated device/provider)"),
      );
      if (nativeAudio)
        assert(
          capturedInputSignal,
          "Actual capture PCM must contain the synthetic microphone signal, not just silent buffers",
        );
      browserResults.push({
        browser: label,
        scenario: nativeAudio ? "native-duplex" : "pending-resume",
        syntheticAuth: true,
        syntheticProvider: true,
        syntheticMediaStream: nativeAudio,
        physicalMicrophone: false,
        physicalSpeaker: false,
        liveDeepgram: false,
        inputBytes: capturedInputBytes,
        inputSignal: capturedInputSignal,
        latency,
        outputRms: nativeAudio ? await page.evaluate(() => window.__audio.outputRms) : null,
        automaticWrites: writes,
        result: "PASS",
      });
      await context.close();
      continue;
    }
    // The context was interrupted during getUserMedia, before audio.current existed.
    // Old code misses that event and never offers recovery despite a ready socket.
    await panel.getByRole("button", { name: "Riattiva audio", exact: true }).waitFor();
    peer.send(JSON.stringify({ type: "AgentStartedSpeaking" }));
    const audiblePcm = Buffer.alloc(4800);
    for (let i = 0; i < audiblePcm.length; i += 2) audiblePcm.writeInt16LE(8192, i);
    peer.send(audiblePcm);
    await panel.getByRole("button", { name: "Dettagli SNOOP" }).click();
    await panel.locator("summary").filter({ hasText: "Diagnostica audio privata" }).click();
    let metadata;
    for (let attempt = 0; attempt < 20; attempt++) {
      await panel.getByRole("button", { name: "Aggiorna diagnostica audio" }).click();
      metadata = JSON.parse(await panel.locator("pre").innerText());
      if (metadata.bufferedSamples === 2400) break;
      await page.waitForTimeout(25);
    }
    assert.equal(metadata.bufferedSamples, 2400);
    assert.equal(metadata.scheduledSamples, 0);
    assert.equal(
      await page.evaluate(() => window.__audio.played),
      0,
      "Suspended context must not claim playback",
    );
    await panel.getByRole("button", { name: "Riattiva audio", exact: true }).click();
    await page.waitForFunction(() => window.__audio.played > 0 && window.__audio.nonzero > 0);
    await panel.getByRole("button", { name: "Riduci SNOOP" }).click();
    assert(
      (await panel.boundingBox()).height < 220,
      "active voice must leave the actual form visible",
    );
    assert.equal(sockets, 1);
    assert.equal(catalogCalls, 1);
    assert.equal(statusCalls, 1);
    // A valid next response need not include AgentThinking. Interrupting an old
    // answer must not permanently mute future Deepgram audio.
    peer.send(JSON.stringify({ type: "UserStartedSpeaking" }));
    peer.send(JSON.stringify({ type: "AgentStartedSpeaking" }));
    peer.send(Buffer.alloc(4800));
    await page.waitForFunction(() => window.__audio.played > 0);
    await page.evaluate(() => {
      window.__audio.context.state = "suspended";
      window.__audio.context.onstatechange?.();
    });
    await panel.getByRole("button", { name: "Riattiva audio", exact: true }).click();
    await page.waitForFunction(() => window.__audio.context.state === "running");
    const send = async (p, extra = {}) => {
      const actionId = "action-" + crypto.randomUUID();
      if (gateway) {
        const feedback = await gateway.turn(page, { id: actionId, ...p.scripted });
        if (p.intent === "stop") return;
        const receipt = actionReceipts.find((r) => r.id === actionId);
        assert(receipt, p.scripted.name + ": " + JSON.stringify(feedback));
        assert.equal(feedback.ok, receipt.status !== "rejected", JSON.stringify(feedback));
        assert.equal(feedback.status, receipt.status, JSON.stringify(feedback));
        return receipt;
      }
      peer.send(JSON.stringify({ type: "UserStartedSpeaking" }));
      peer.send(JSON.stringify({ type: "AgentThinking" }));
      peer.send(
        JSON.stringify({
          type: "AppProposal",
          id: actionId,
          result: { ok: true, proposal: p },
          ...extra,
        }),
      );
      if (p.intent === "stop") return;
      // The real provider waits for FunctionCallResponse. Do not inject a second
      // command while the preceding application action is still being acknowledged.
      for (let attempt = 0; attempt < 300; attempt++) {
        const result = actionReceipts.find((receipt) => receipt.id === actionId);
        if (result) return result;
        await page.waitForTimeout(20);
      }
      throw Error("Application did not acknowledge synthetic action " + p.intent);
    };
    if (gervisDrafts) {
      // A settled screenshot misses the frames where a Sonner toast slides in
      // or is swiped away. Record the actual hit target throughout the journey.
      await page.evaluate(() => {
        const sample = { frames: 0, withToast: 0, blocked: null, request: 0 };
        window.__voiceHitTest = sample;
        function inspect() {
          sample.request = requestAnimationFrame(inspect);
          const bar = document.querySelector('.gervis-panel[data-compact="true"]');
          if (!bar) return;
          sample.frames++;
          if (document.querySelector("[data-sonner-toast]")) sample.withToast++;
          for (const control of bar.querySelectorAll('button,[role="status"]')) {
            const box = control.getBoundingClientRect();
            if (!box.height || !box.width) continue;
            const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            if (!control.contains(top) && !sample.blocked) {
              sample.blocked = {
                path: location.pathname,
                target: control.getAttribute("aria-label") || control.getAttribute("role"),
                hit: top?.tagName,
                className: top?.getAttribute("class"),
                toast: Boolean(top?.closest("[data-sonner-toast]")),
                controlTop: box.top,
                hitTop: top?.getBoundingClientRect().top,
              };
            }
          }
        }
        inspect();
      });
      const { compileGervisAction } = await import("../src/lib/gervis-snoop/action-contract.ts");
      const semantic = (name, args, utterance = Object.values(args).join(" ")) => {
        const r = compileGervisAction(name, args);
        assert.equal(r.ok, true, JSON.stringify(r));
        return { ...r.proposal, scripted: { name, args, utterance } };
      };
      const draft = (fields, utterance) => semantic("snoop_draft_member", fields, utterance);
      const capture = async (name, notice) => {
        await panel
          .getByRole("status")
          .filter({ hasText: notice })
          .waitFor()
          .catch(async (error) => {
            console.error(label, name, "Last status:", await panel.getByRole("status").innerText());
            throw error;
          });
        await page
          .waitForFunction(() => {
            const shell = document.querySelector(".premium-shell");
            const bar = document.querySelector('.gervis-panel[data-compact="true"]');
            return (
              bar &&
              shell &&
              bar.getBoundingClientRect().bottom <= shell.getBoundingClientRect().top
            );
          })
          .catch(async (error) => {
            console.error(
              label,
              name,
              await page.evaluate(() => ({
                top: document.querySelector(".premium-shell")?.getBoundingClientRect().top,
                bottom: document.querySelector(".gervis-panel")?.getBoundingClientRect().bottom,
                scrollY,
              })),
            );
            throw error;
          });
        assert(
          await panel.evaluate((bar) => {
            return [...bar.querySelectorAll('button,[role="status"]')].every((control) => {
              const box = control.getBoundingClientRect();
              const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
              return top && control.contains(top);
            });
          }),
          "Notifications must not cover the current voice result or controls",
        );
        assert(
          await panel.evaluate(
            (bar) =>
              bar.scrollWidth <= bar.clientWidth &&
              bar.scrollHeight <= bar.clientHeight &&
              bar.clientHeight <= 110 &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
          "Voice bar must fit the viewport",
        );
        await page.screenshot({
          path: ".sandbox/deepgram/" + label + "-gervis-" + name + ".png",
          scale: "css",
          animations: "disabled",
        });
      };
      const assertApplied = async (p, keys) => {
        const receipt = await send(p);
        assert.equal(receipt.status, "prepared", JSON.stringify(receipt));
        assert.deepEqual([...receipt.applied].sort(), [...keys].sort());
        assert.deepEqual(receipt.skipped, []);
      };
      if (orderScenario) {
        await orderScenario.testVoiceOrder({gateway, page, label, club});
        assert.equal(sockets, 1);
        assert.equal(writes, 0, JSON.stringify(unexpected));
        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);
        await send(semantic("snoop_stop", {}, "Termina la conversazione."));
        await panel.waitFor({state:"hidden"});
        browserResults.push({browser:label, scenario:"order-draft", syntheticAudio:true, syntheticProvider:true, automaticWrites:writes, result:"PASS"});
        console.log("PASS", label, "voice cart: open, multi-add, correction, total, removal, ambiguity, stock, discard, no checkout");
        await context.close();
        continue;
      }
      if (allDestinations) {
        const {voiceDestinations} = await import("../src/lib/voice/destinations.ts");
        const routes = [];
        for (const [section, path] of Object.entries(voiceDestinations)) {
          const result = await send(semantic("snoop_open", {section}, "Aprimi " + section.replaceAll("_"," ")));
          assert.equal(result.status, "opened", section + " " + JSON.stringify(result));
          if(section === "access_control") {
            const input = page.getByPlaceholder("Nº de socio o SNOOP:0000123");
            await input.waitFor();
            assert(await input.isEnabled());
          }
          // Catch transient mounts followed by a redirect, not just a router notification.
          await page.waitForTimeout(300);
          assert.equal(new URL(page.url()).pathname,path,section);
          const layout = await panel.evaluate((bar) => {
            const shell=document.querySelector(".premium-shell");
            return {
              barBottom:bar.getBoundingClientRect().bottom,
              shellTop:shell?.getClientRects().length ? shell.getBoundingClientRect().top : null,
              scrollWidth:document.documentElement.scrollWidth,
              innerWidth,
              strip:document.body.style.getPropertyValue("--gervis-height"),
              install:document.querySelector(".snoop-install-control")?.getClientRects().length || 0,
            };
          });
          assert(layout.shellTop !== null && layout.barBottom <= layout.shellTop &&
              layout.scrollWidth <= layout.innerWidth && layout.install === 0, section + " overlaps the voice bar or exceeds the viewport " + JSON.stringify(layout));
          await page.screenshot({path:".sandbox/deepgram/"+label+"-route-"+section+".png",scale:"css",animations:"disabled"});
          routes.push(section);
          if (section==="home" && process.argv.includes("--dock")) {
            const handle=panel.locator(".snoop-voice-handle");
            const pos=await handle.boundingBox();
            const viewport=page.viewportSize();
            await page.mouse.move(pos.x+pos.width/2,pos.y+pos.height/2);
            await page.mouse.down();
            await page.mouse.move(viewport.width*.8,viewport.height*.47,{steps:10});
            await page.mouse.up();
            await page.waitForFunction(()=>document.querySelector('.gervis-panel')?.dataset.detached==="true");
            const orb=await panel.boundingBox();
            assert.equal(orb.width,60);
            assert.equal(orb.height,60);
            assert(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("snoop:voice-orb:"))));
            await page.screenshot({path:".sandbox/deepgram/"+label+"-floating.png",scale:"css",animations:"disabled"});
            // Simulate the visual viewport with focus, leaving keyboard
            // detection entirely to the real application hook.
            await page.evaluate(()=>{
              const field=document.createElement("input");
              field.id="keyboard-probe";
              field.style.cssText="position:fixed;top:200px;left:100px;width:110px;font-size:16px";
              document.body.append(field);
              field.focus();
            });
            await page.setViewportSize({...viewport,height:viewport.height-290});
            await page.waitForFunction(()=>document.body.dataset.snoopKeyboard==="true" && !document.querySelector('.gervis-panel')?.dataset.detached);
            assert(await panel.evaluate(bar=>bar.getBoundingClientRect().bottom<=document.querySelector(".premium-shell").getBoundingClientRect().top));
            await page.evaluate(()=>document.getElementById("keyboard-probe").remove());
            await page.setViewportSize(viewport);
            await page.waitForFunction(()=>document.body.dataset.snoopKeyboard==="false" && document.querySelector('.gervis-panel')?.dataset.detached==="true");
            await handle.click();
            await page.waitForFunction(()=>!document.querySelector('.gervis-panel')?.dataset.detached);
            assert(!await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("snoop:voice-orb:"))));
            console.log("PASS",label,"drag, saved 60px core, keyboard avoidance, restore and re-dock");
          }
          if(section === "member_create") {
            if (process.argv.includes("--dock")) {
              const view = page.viewportSize();
              const field = page.getByLabel("Nombre *",{exact:true});
              await field.focus();
              await page.setViewportSize({...view,height:view.height-290});
              await page.waitForFunction(()=>document.body.dataset.snoopKeyboard==="true");
              await page.waitForFunction(()=> {
                const f=document.activeElement.getBoundingClientRect();
                const bar=document.querySelector(".gervis-panel").getBoundingClientRect();
                return f.top>=bar.bottom && f.bottom<=visualViewport.height;
              });
              await page.screenshot({path:".sandbox/deepgram/"+label+"-keyboard.png",scale:"css",animations:"disabled"});
              await field.blur();
              await page.setViewportSize(view);
              await page.waitForFunction(()=>document.body.dataset.snoopKeyboard==="false");
            }
            await assertApplied(draft({first_name:"Ana"}),["first_name"]);
            const disabled = await send(semantic("snoop_open",{section:"access_control"},"Apri il controllo accessi"));
            assert.equal(disabled.status,"rejected");
            assert.equal(disabled.code,"ACCESS_DISABLED");
            assert.equal(new URL(page.url()).pathname,path);
            assert.equal(await page.getByLabel("Nombre *",{exact:true}).inputValue(),"Ana");
            // Enable only the synthetic response for the authorized scenario.
            accessFeature = true;
          }
        }
        assert.equal(routes.length,Object.keys(voiceDestinations).length);
        assert.equal(sockets,1);
        assert.equal(writes,0,JSON.stringify(unexpected));
        assert.deepEqual(unexpected,[]);
        assert.deepEqual(errors,[]);
        await send(semantic("snoop_stop",{},"Termina la conversazione."));
        await panel.waitFor({state:"hidden"});
        browserResults.push({browser:label,scenario:"routes",routes,disabledPreservedDraft:true,syntheticAudio:true,syntheticProvider:true,automaticWrites:writes,result:"PASS"});
        console.log("PASS",label,routes.length,"verified routes, disabled control preserves the form, one socket, no writes");
        await context.close();
        continue;
      }
      const opened = await send(
        semantic(
          "snoop_open",
          { section: "member_create" },
          "Mi apri la scheda per una nuova iscrizione?",
        ),
      );
      assert.equal(opened.status, "opened", JSON.stringify(opened));
      await page.getByLabel("Nombre *", { exact: true }).waitFor();
      await assertApplied(
        draft(
          { first_name: "Ana", last_name: "Pruebat", birth_date: "1995-03-12" },
          "Se llama Ana Pruebat, nació el 12 de marzo de 1995.",
        ),
        ["first_name", "last_name", "birth_date"],
      );
      await assertApplied(
        semantic(
          "snoop_correct_surname",
          { letters: ["P", "r", "u", "e", "b", "a"] },
          "Please correct only the surname to P R U E B A",
        ),
        ["last_name"],
      );
      await assertApplied(draft({ phone: "+34000000000" }), ["phone"]);
      await assertApplied(draft({ dni_number: "12345678Z" }), ["dni_number"]);
      await assertApplied(draft({ email: "ana.prueba@example.test" }), ["email"]);
      const correction = "Leva il punto tra Ana e Prueba";
      await assertApplied(semantic("snoop_correct_email_dot", {}, correction), ["email"]);
      await panel.getByTestId("gervis-last-heard").filter({hasText:correction}).waitFor();
      assert.equal(await page.getByLabel("Nombre *", { exact: true }).inputValue(), "Ana");
      assert.equal(await page.getByLabel("Apellidos *", { exact: true }).inputValue(), "Prueba");
      assert.equal(
        await page.getByLabel("Fecha de nacimiento *", { exact: true }).inputValue(),
        "1995-03-12",
      );
      assert.equal(
        await page.getByLabel("Teléfono *", { exact: true }).inputValue(),
        "+34000000000",
      );
      assert.equal(
        await page.getByLabel("Número de DNI / NIE *", { exact: true }).inputValue(),
        "12345678Z",
      );
      assert.equal(
        await page.getByLabel("Email", { exact: true }).inputValue(),
        "anaprueba@example.test",
      );
      await page.locator('[data-voice-document="duplicate"]').waitFor();
      await capture("member", "Bozza aggiornata");
      const ask = (name, args, utterance) =>
        gateway.turn(page, { id: "action-" + crypto.randomUUID(), name, args, utterance });
      const fields = await ask("snoop_workspace", { operation: "form_status" }, "Che altro manca?");
      assert.equal(fields.status, "read", JSON.stringify(fields));
      assert.equal(fields.screen, "member_create");
      assert.deepEqual(
        fields.filled.filter((f) => ["email", "first_name", "birth_date"].includes(f)).sort(),
        ["birth_date", "email", "first_name"],
      );
      assert(!fields.missing.includes("phone"));
      assert(!fields.visible.includes("postal_code"));
      assert.doesNotMatch(JSON.stringify(fields), /@|Prueba|12345678Z/);
      assert.equal(fields.document_check, "duplicate");
      await assertApplied(draft({ dni_number: "00000000T" }), ["dni_number"]);
      await page.locator('[data-voice-document="no_match"]').waitFor();
      const resolved = await ask("snoop_workspace", {operation:"form_status"}, "E adesso?");
      assert.equal(resolved.document_check, "no_match");
      assert.doesNotMatch(JSON.stringify(resolved), /@|Prueba|12345678Z|00000000T/);
      assert.equal(await page.getByLabel("Número de DNI / NIE *", { exact: true }).inputValue(), "00000000T");
      assert.equal(await page.getByLabel("Apellidos *", { exact: true }).inputValue(), "Prueba");
      if (handoff) {
        const original = await page
          .locator("input[data-voice-field]")
          .evaluateAll((nodes) => nodes.map((n) => n.value));
        assert(original.includes("anaprueba@example.test"));
        const opening = await ask(
          "snoop_translator",
          { source: "it", target: "es" },
          "Aprimi il traduttore italiano spagnolo",
        );
        assert.equal(opening.status, "opened", JSON.stringify(opening));
        const closeTranslator = page.getByRole("button", { name: "Cerrar traductor" });
        await closeTranslator.waitFor();
        await page.waitForFunction(() => window.__audio.stopped === 1);
        await page.screenshot({ path: ".sandbox/deepgram/" + label + "-translator.png" });
        await closeTranslator.click();
        await closeTranslator.waitFor({ state: "hidden" });
        assert.deepEqual(
          await page
            .locator("input[data-voice-field]")
            .evaluateAll((nodes) => nodes.map((n) => n.value)),
          original,
        );
        assert.equal(writes, 0);
        assert.equal(sockets, 1);
        assert.equal(stops, 1);
        assert.deepEqual(errors, []);
        browserResults.push({
          browser: label,
          scenario: "translator-return",
          syntheticProvider: true,
          syntheticAudio: true,
          automaticWrites: writes,
          result: "PASS",
        });
        console.log(label, "Translator handoff PASS");
        await context.close();
        continue;
      }
      const priorLanguages = await page.locator("input[data-voice-field]").evaluateAll(nodes=>nodes.map(n=>n.value));
      for (const [language, phrase] of [
        ["es", "Da adesso parlami in spagnolo"],
        ["it", "Háblame en italiano"],
        ["en", "Switch to English"],
        ["es", "Ahora hablamos en español"],
        ["it", "Continuiamo in italiano"],
      ]) {
        const reply = await ask("snoop_language", { language }, phrase);
        assert.equal(reply.status, "applied", JSON.stringify(reply));
        await page.waitForFunction(
          (lang) => document.querySelector(".gervis-panel")?.lang === lang,
          language,
        );
        assert.equal(await page.evaluate(()=>localStorage.getItem("snoop:voice-language")), language);
        assert.equal(await page.evaluate(()=>{
          const key=localStorage.getItem("snoop:voice-language:owner");
          return key && localStorage.getItem("snoop:voice-language:"+key);
        }),language);
      }
      for(const [language, phrase] of [["en","Could you tell me what is still missing?"],["es","¿Puedes decirme qué falta en la ficha?"],["it","Mi puoi dire cosa manca nella scheda?"]]){
        const reply=await ask("snoop_workspace",{operation:"form_status"},phrase);
        assert.equal(reply.status,"read");
        await page.waitForFunction(lang=>document.querySelector(".gervis-panel")?.lang===lang,language);
      }
      assert.equal(sockets,1,"Language changes must stay on the original connection");
      assert.deepEqual(await page.locator("input[data-voice-field]").evaluateAll(nodes=>nodes.map(n=>n.value)),priorLanguages);
      const hidden = await send(draft({ postal_code: "07001" }));
      assert.equal(hidden.status, "rejected");
      assert.equal(hidden.code, "FIELD_DISABLED");
      await assertApplied(draft({ city: "Palma" }), ["city"]);
      await page.getByLabel("Email", { exact: true }).fill("manual@example.test");
      const preserved = await send(draft({ email: "other@example.test" }));
      assert.deepEqual(preserved.skipped, ["email"]);
      assert.equal(
        await page.getByLabel("Email", { exact: true }).inputValue(),
        "manual@example.test",
      );
      assert.equal(await page.getByLabel("Apellidos *", { exact: true }).inputValue(), "Prueba");
      // Same voice connection, real route-mounted forms and stock port.
      await assertApplied(draft({ avalador_first_name: "Marco", avalador_last_name: "Rossi" }), [
        "avalador_first_name",
        "avalador_last_name",
      ]);
      assert.equal(
        await page.getByLabel("Nombre avalador *", { exact: true }).inputValue(),
        "Marco",
      );
      assert.equal(
        await page.getByLabel("Apellidos avalador *", { exact: true }).inputValue(),
        "Rossi",
      );
      await page.getByRole("button", { name: "Buscar socio existente", exact: true }).click();
      await page.getByRole("button", { name: /Marco Rossi.*1042/ }).waitFor();
      assert.equal(
        await page.getByRole("button", { name: /Marco Rossi.*1042/ }).getAttribute("aria-pressed"),
        "false",
      );
      await assertApplied(semantic("snoop_draft_category", { name: "Synthetic category" }), [
        "name",
      ]);
      await page.waitForFunction(
        () =>
          document.querySelector('input[placeholder="ej. Flores"]')?.value === "Synthetic category",
      );
      const product = (fields) => semantic("snoop_draft_product", fields);
      await assertApplied(product({ name: "Synthetic product", category: null, stock: "" }), [
        "name",
      ]);
      await page.waitForFunction(
        () =>
          document.querySelector('input[placeholder="ej. Amnesia Haze"]')?.value ===
          "Synthetic product",
      );
      await assertApplied(product({ category: "Flores" }), ["category"]);
      assert.equal(await page.getByLabel("Categoría", { exact: true }).inputValue(), club);
      await assertApplied(
        product({
          name: "Synthetic product",
          category: "Flores",
          stock: "125.50",
          buy_price: "3.50",
          sell_price: "8.75",
          destination: "almacen",
          strain: "hibrida",
        }),
        ["name", "category", "stock", "buy_price", "sell_price", "destination", "strain"],
      );
      assert.equal(await page.getByLabel("Categoría", { exact: true }).inputValue(), club);
      assert.equal(
        await page.getByLabel("Cantidad inicial (gr)", { exact: true }).inputValue(),
        "125.5",
      );
      assert.equal(
        Number(
          (await page.getByLabel("P. compra €", { exact: true }).inputValue()).replace(",", "."),
        ),
        3.5,
      );
      assert.equal(
        Number(
          (await page.getByLabel("P. venta €", { exact: true }).inputValue()).replace(",", "."),
        ),
        8.75,
      );
      await capture("product", "Bozza aggiornata");
      await assertApplied(product({ stock: "126.25", buy_price: "4.25" }), ["stock", "buy_price"]);
      await page.getByLabel("P. venta €", { exact: true }).fill("9.50");
      const kept = await send(product({ sell_price: "10.00" }));
      assert.deepEqual(kept.skipped, ["sell_price"]);
      assert.equal(
        Number(
          (await page.getByLabel("P. venta €", { exact: true }).inputValue()).replace(",", "."),
        ),
        9.5,
      );
      const find = (query) =>
        send(semantic("snoop_find_product", { query }, "Cerca il prodotto " + query));
      assert.equal((await find("Amnesia Haze")).status, "opened");
      assert.equal(
        await page.getByPlaceholder("Buscar en todos los productos…").inputValue(),
        "Amnesia Haze",
      );
      assert.equal((await find("Synthetic unknown")).code, "PRODUCT_NOT_FOUND");
      assert.equal((await find("Haze")).code, "PRODUCT_AMBIGUOUS");
      await page.waitForFunction(() => {
        const input = document.querySelector('input[placeholder="Buscar en todos los productos…"]');
        const bar = document.querySelector(".gervis-panel");
        return (
          input &&
          bar &&
          input.getBoundingClientRect().top > bar.getBoundingClientRect().bottom &&
          input.getBoundingClientRect().bottom < innerHeight - 80
        );
      });
      const ambiguous = await send(semantic("snoop_draft_stock", { name: "Haze", delta: "+2.25" }));
      assert.equal(ambiguous.code, "PRODUCT_AMBIGUOUS");
      await capture("ambiguity", "Più risultati. Selezionane uno.");
      await page.getByText("Elige producto", { exact: true }).waitFor();
      assert.equal(await page.getByText("Confirmar movimiento", { exact: true }).count(), 0);
      await page.getByRole("button", { name: "Cancelar", exact: true }).click();
      assert.equal((await find("Synthetic unknown")).code, "PRODUCT_NOT_FOUND");
      for (const delta of ["+25.50", "-12.25"]) {
        const movement = await send(semantic("snoop_draft_stock", { name: "Amnesia Haze", delta }));
        assert.equal(movement.status, "prepared", JSON.stringify(movement));
        await page.getByText("Confirmar movimiento", { exact: true }).waitFor();
        await page.getByText(delta.startsWith("+") ? "125.50" : "87.75", { exact: true }).waitFor();
        await page.waitForFunction(() => {
          const review = [...document.querySelectorAll("button")].find(
            (b) => b.innerText.trim().toLowerCase() === "confirmar",
          );
          const bar = document.querySelector(".gervis-panel")?.getBoundingClientRect();
          return (
            review &&
            bar &&
            review.getBoundingClientRect().top > bar.bottom &&
            review.getBoundingClientRect().bottom < innerHeight - 80
          );
        });
        if (delta.startsWith("+")) await capture("stock", "Movimento in attesa di conferma");
        await page.getByRole("button", { name: "Cancelar", exact: true }).click();
      }
      const options = await send(
        semantic("snoop_find_member", { query: "Rossi" }, "Mi trovi Rossi?"),
      );
      assert.equal(options.code, "MEMBER_AMBIGUOUS", JSON.stringify(options));
      await page.waitForURL("**/soci/gestisci");
      const choices = page.getByRole("region", {
        name: "Coincidencias verificadas por búsqueda de voz",
      });
      await choices.waitFor();
      assert.equal(await choices.getByRole("link").count(), 2);
      const pick = await ask(
        "snoop_workspace",
        { operation: "choose_member", position: 2 },
        "Aprimi il secondo",
      );
      assert.equal(pick.status, "opened", JSON.stringify(pick));
      await page.waitForURL("**/soci/" + club);
      await page.getByRole("heading", { name: "Marco Rossi", exact: true }).waitFor();
      const member = await send(
        semantic("snoop_find_member", { query: "Marco Rossi" }, "Mi cerchi Marco Rossi?"),
      );
      assert.equal(member.status, "opened", JSON.stringify(member));
      await page.waitForURL("**/soci/" + club);
      const selected = await ask(
        "snoop_workspace",
        { operation: "selected_member" },
        "Quando gli scade la tessera?",
      );
      assert.equal(selected.status, "read", JSON.stringify(selected));
      assert(selected.reference && !JSON.stringify(selected).includes(club));
      const expiry = await ask(
        "snoop_member_expiry",
        { reference: selected.reference },
        "E la data della tessera?",
      );
      assert.equal(expiry.status, "read", JSON.stringify(expiry));
      assert.equal(expiry.summary.privateDisplay, true);
      assert.doesNotMatch(JSON.stringify(expiry), /2030|Rossi/);
      await capture("expiry", "Scadenza · 1 gen 2030");
      const activity = await gateway.turn(page, {
        id: "count-new-members",
        name: "snoop_activity_summary",
        args: { metric: "new_members", last_days: 1 },
        utterance: "Quanti nuovi soci abbiamo registrato oggi?",
      });
      assert.equal(activity.status, "read", JSON.stringify(activity));
      assert.equal(activity.summary.count, 14);
      assert.equal(activity.summary.scope, "club");
      await capture("activity", "Nuovi soci · 14 · Club");
      const comparison = await ask(
        "snoop_analytics",
        { compare_previous: true },
        "E rispetto al giorno precedente in percentuale?",
      );
      assert.equal(comparison.status, "read", JSON.stringify(comparison));
      assert.equal(comparison.summary.comparison.change_percent, 0);
      assert.equal(comparison.summary.count, 14);
      await capture("comparison", "0%");
      await page.waitForURL("**/soci/" + club);
      const samples = await page.evaluate(() => {
        const check = window.__voiceHitTest;
        cancelAnimationFrame(check.request);
        return check;
      });
      console.log(label, "voice hit targets", JSON.stringify(samples));
      assert(samples.frames > 0 && samples.withToast > 0, "No live notification frames checked");
      assert.equal(samples.blocked, null, JSON.stringify(samples));
      assert.equal(await panel.getAttribute("lang"), "it");
      assert.equal(await page.evaluate(() => localStorage.getItem("snoop:voice-language")), "it");
      assert(capturedInputSignal && capturedInputBytes > 0, "PCM signal never reached the gateway");
      assert.equal(
        sockets,
        1,
        "Gervis must retain the voice socket after field errors and corrections",
      );
      assert.equal(writes, 0, JSON.stringify(unexpected));
      assert.deepEqual(errors, []);
      await send(semantic("snoop_stop", {}, "Termina la conversazione."));
      await panel.waitFor({ state: "hidden" });
      await page.waitForFunction(() => window.__audio.stopped === 1);
      assert.equal(stops, 1, "An explicit stop must close the original voice socket");
      browserResults.push({
        browser: label,
        scenario: "gervis-drafts",
        checkedFrames: samples.frames,
        notificationFrames: samples.withToast,
        blockedTarget: samples.blocked,
        gateway: "local-workerd",
        syntheticProvider: true,
        syntheticAudio: true,
        physicalMicrophone: false,
        liveDeepgram: false,
        receipts: actionReceipts.length,
        inputSignal: capturedInputSignal,
        automaticWrites: writes,
        result: "PASS",
      });
      console.log(
        "PASS " +
          label +
          ": Gervis real mounted forms, member and sponsor draft, compound product, price correction, signed stock preview, hidden field rejection, manual preservation, one voice socket",
      );
      await context.close();
      continue;
    }
    await send(
      proposal("member", "member_create", {
        member: { first_name: "Ana", last_name: "Prueba", birth_date: "1995-03-12", city: "Palma" },
      }),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("label")].some(
        (l) => l.textContent.includes("Nombre *") && l.querySelector("input")?.value === "Ana",
      ),
    );
    assert.equal(await page.getByLabel("Apellidos *", { exact: true }).inputValue(), "Prueba");
    assert.equal(
      await page.getByLabel("Fecha de nacimiento *", { exact: true }).inputValue(),
      "1995-03-12",
    );
    await send(
      proposal("member", "member_create", { member: { email: "synthetic.member@example.test" } }),
    );
    await page.getByLabel("Email", { exact: true }).waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some(
        (i) => i.value === "synthetic.member@example.test",
      ),
    );
    await page.getByLabel("Email", { exact: true }).fill("manual@example.test");
    await send(proposal("member", "member_create", { member: { email: "other@example.test" } }));
    assert.equal(
      await page.getByLabel("Email", { exact: true }).inputValue(),
      "manual@example.test",
    );
    await send(
      proposal("member", "member_create", {
        member: {
          address: "Calle Sintética 12",
          postal_code: "07001",
          plan_name: "Semestral sintética",
        },
      }),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some((i) => i.value === "Calle Sintética 12"),
    );
    assert.equal(await page.getByLabel("Código postal", { exact: true }).inputValue(), "07001");
    assert.equal(
      await page.getByRole("button", { name: /Semestral sintética/ }).getAttribute("aria-pressed"),
      "true",
    );
    const invalidFee = await send(
      proposal("member", "member_create", {
        member: { city: "No aplicar", plan_name: "Cuota inexistente" },
      }),
    );
    assert.equal(invalidFee.status, "rejected");
    assert.equal(invalidFee.code, "REFERENCE_NOT_FOUND");
    assert.equal(await page.getByLabel("Ciudad *", { exact: true }).inputValue(), "Palma");
    await page.getByLabel("Dirección", { exact: true }).fill("Dirección manual");
    await send(proposal("member", "member_create", { member: { address: "Dirección tardía" } }));
    assert.equal(
      await page.getByLabel("Dirección", { exact: true }).inputValue(),
      "Dirección manual",
    );
    await page.getByLabel("Apellidos *", { exact: true }).fill("Manual");
    await send(
      proposal("member", "member_create", { member: { last_name: "Modelo", city: "Inca" } }),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some((i) => i.value === "Inca"),
    );
    assert.equal(await page.getByLabel("Apellidos *", { exact: true }).inputValue(), "Manual");
    await page.screenshot({
      path: ".sandbox/deepgram/" + label + "-member.png",
      fullPage: true,
      timeout: 60000,
      animations: "disabled",
    });

    await send(proposal("search", "members", { query: "Marco Rossi" }));
    await page.getByRole("heading", { name: "Marco Rossi", exact: true }).waitFor();
    await send(proposal("member_edit", null, { member: { last_name: "Bianchi", city: "Inca" } }));
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some((i) => i.value === "Bianchi"),
    );
    assert.equal(await page.getByLabel("Nombre", { exact: true }).inputValue(), "Marco");
    assert.equal(await page.getByLabel("Ciudad", { exact: true }).inputValue(), "Inca");
    await page.getByLabel("Apellido", { exact: true }).fill("Manual");
    await send(proposal("member_edit", null, { member: { last_name: "Modelo", city: "Madrid" } }));
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some((i) => i.value === "Madrid"),
    );
    assert.equal(await page.getByLabel("Apellido", { exact: true }).inputValue(), "Manual");
    assert.equal(writes, 0, "member correction is a draft, never a hidden update");
    await page.getByRole("button", { name: "Hacer pedido", exact: true }).click();
    await page.getByRole("heading", { name: "Nuevo pedido", exact: true }).waitFor();
    await send(proposal("member_edit", null, { member: { last_name: "Hidden" } }));
    await page.waitForFunction(() =>
      document.body.innerText.includes("Apri prima la scheda socio."),
    );
    assert.equal(writes, 0, "hidden parent editor cannot write from the nested order route");
    await page.getByRole("link", { name: "Cancelar borrador", exact: true }).click();
    await page.getByRole("heading", { name: "Marco Rossi", exact: true }).waitFor();
    assert.equal(await page.getByLabel("Apellido", { exact: true }).inputValue(), "Manual");
    for (const section of ["qr", "discounts", "renewal", "history"])
      await send(proposal("member_section", null, { query: section }));
    await page.getByText("Sin registros visibles.", { exact: true }).waitFor();
    assert.equal(writes, 0, "opening renewal/history never charges or writes");
    await send(
      proposal("administrative_draft", null, {
        form: { kind: "member_discount", fields: { discount_name: "Descuento inexistente" } },
      }),
    );
    await page.waitForFunction(() =>
      document.body.innerText.includes("Modulo non disponibile. Nulla salvato."),
    );
    assert.equal(await page.getByLabel("Descuento asignado", { exact: true }).inputValue(), "");
    await send(
      proposal("administrative_draft", null, {
        form: { kind: "member_discount", fields: { discount_name: "Descuento sintético" } },
      }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('select[aria-label="Descuento asignado"]')?.value ===
        "50000000-0000-4000-8000-000000000001",
    );
    if (process.env.TEST_WALLET_ENABLED === "true") {
      const wallet = page.getByLabel("Monedero del socio", { exact: true });
      await wallet.waitFor();
      await send(
        proposal("administrative_draft", null, {
          form: { kind: "wallet_topup", fields: { amount: "25,50" } },
        }),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some((input) => input.value === "25,50"),
      );
      assert.equal(await wallet.getByRole("checkbox").isChecked(), false);
      await wallet.getByRole("checkbox").check();
      await send(
        proposal("administrative_draft", null, {
          form: { kind: "wallet_topup", fields: { amount: "30,25" } },
        }),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some((input) => input.value === "30,25"),
      );
      assert.equal(
        await wallet.getByRole("checkbox").isChecked(),
        false,
        "changed voice amount must revoke prior confirmation",
      );
      assert.equal(writes, 0, "wallet preparation never calls topup or activation");
      await page.screenshot({
        path: ".sandbox/deepgram/" + label + "-wallet-draft.png",
        fullPage: false,
      });
    }

    await page.screenshot({
      path: ".sandbox/deepgram/" + label + "-member-edit.png",
      fullPage: true,
    });
    await send(proposal("navigate", "profile"));
    await page.getByRole("heading", { name: "Mi perfil", exact: true }).waitFor();
    assert.equal(sockets, 1, "profile navigation must preserve the voice session");
    await page.getByRole("button", { name: "Abrir menú", exact: true }).click({ trial: true });
    await send(proposal("navigate", "cash_report"), { cashDay: "2026-10-25" });
    await page.waitForFunction(
      () => document.querySelector('input[aria-label="Fecha del informe"]')?.value === "2026-10-25",
    );
    assert.equal(sockets, 1, "dated report must retain the same voice session");
    await send(proposal("cash_draft", "cash", { cash: { opening_cash: "50,25" } }));
    await page.waitForFunction(
      () => document.querySelector('input[aria-label="Dinero inicial (€)"]')?.value === "50,25",
    );
    await page.getByLabel("Dinero inicial (€)", { exact: true }).fill("75");
    await send(proposal("cash_draft", "cash", { cash: { opening_cash: "60" } }));
    await page.waitForFunction(() =>
      document.body.innerText.includes("Modifiche manuali mantenute. Rivedi la bozza."),
    );
    assert.equal(await page.getByLabel("Dinero inicial (€)", { exact: true }).inputValue(), "75");
    assert.equal(writes, 0, "cash draft must never open a session automatically");
    await send(proposal("review", null));
    await page.waitForFunction(() =>
      document.body.innerText.includes("Verifica e conferma nel modulo."),
    );
    assert(
      actionReceipts.some(
        (receipt) =>
          receipt.status === "confirmation_required" && receipt.code === "CONFIRMATION_REQUIRED",
      ),
    );
    assert.equal(writes, 0, "review requires explicit manual confirmation and never saves");
    peer.send(
      JSON.stringify({
        type: "AppCashPeriodResult",
        summary: { from: "2026-10-24", to: "2026-10-25", cents: 1750, scope: "club" },
      }),
    );
    await page.waitForFunction(() =>
      document.body.innerText
        .replace(/\s+/g, " ")
        .includes("17,50 € · Club · 2026-10-24 – 2026-10-25"),
    );
    peer.send(
      JSON.stringify({
        type: "AppGeneticsResult",
        name: "Amnesia Haze",
        verified: true,
        sources: [
          "https://www.leafly.com/strains/amnesia-haze",
          "javascript:alert(1)",
          "https://untrusted.invalid/steal",
          "https://www.leafly.com/shop/amnesia-haze",
        ],
      }),
    );
    await panel.getByRole("button", { name: "Dettagli SNOOP", exact: true }).click();
    await panel.locator("summary").filter({ hasText: "Fonti" }).click();
    assert.equal(
      await panel.locator("a").count(),
      1,
      "only verified informational citations may be linked",
    );
    assert.equal(
      await panel.locator("a").getAttribute("href"),
      "https://www.leafly.com/strains/amnesia-haze",
    );
    await panel.locator("summary").filter({ hasText: "Fonti" }).click();
    await panel.getByRole("button", { name: "Riduci SNOOP", exact: true }).click();
    await send(
      proposal("administrative_draft", "collaborators", {
        form: {
          kind: "collaborator_invite",
          fields: { first_name: "Ana", last_name: "Prueba", email: "synthetic@example.test" },
        },
      }),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some(
        (input) => input.value === "synthetic@example.test",
      ),
    );
    await page.getByLabel("Apellidos", { exact: true }).fill("Manual");
    await send(
      proposal("administrative_draft", "collaborators", {
        form: { kind: "collaborator_invite", fields: { last_name: "Modelo" } },
      }),
    );
    await page.waitForFunction(() =>
      document.body.innerText.includes("Modifiche manuali mantenute. Rivedi la bozza."),
    );
    assert.equal(await page.getByLabel("Apellidos", { exact: true }).inputValue(), "Manual");
    for (let round = 0; round < 4; round++) {
      await send(
        proposal("administrative_draft", "membership_fees", {
          form: {
            kind: "membership_fee",
            fields: { name: "Cuota sintética", duration_days: "180", price: "30,25" },
          },
        }),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some((input) => input.value === "30.25"),
      );
      await send(
        proposal("administrative_draft", "membership_fees", {
          form: { kind: "membership_fee", fields: { price: "32,50" } },
        }),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some((input) => input.value === "32.5"),
      );
      await send(
        proposal("administrative_draft", "membership_fees", {
          form: { kind: "membership_fee", fields: { price: "33,50" } },
        }),
      );
      await page
        .waitForFunction(() =>
          [...document.querySelectorAll("input")].some((input) => input.value === "33.5"),
        )
        .catch(async (error) => {
          console.error(
            "Fee correction metadata",
            JSON.stringify({
              browser: label,
              round,
              receipts: actionReceipts
                .slice(-4)
                .map(({ status, code, applied, skipped }) => ({ status, code, applied, skipped })),
            }),
          );
          await page.screenshot({ path: ".sandbox/deepgram/" + label + "-fee-failure.png" });
          throw error;
        });
      await page.getByRole("button", { name: "Guardar", exact: true }).click({ trial: true });
      assert(
        (await panel.boundingBox()).height <= 120,
        "active voice must stay compact above the form",
      );
      if (round < 3) await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    }
    await page.screenshot({
      path: ".sandbox/deepgram/" + label + "-fee-draft.png",
      fullPage: false,
    });
    await page.getByLabel("Precio (€)", { exact: true }).fill("45.75");
    await send(
      proposal("administrative_draft", "membership_fees", {
        form: { kind: "membership_fee", fields: { price: "40,50" } },
      }),
    );
    await page.waitForFunction(() =>
      document.body.innerText.includes("Modifiche manuali mantenute. Rivedi la bozza."),
    );
    assert.equal(await page.getByLabel("Precio (€)", { exact: true }).inputValue(), "45.75");
    assert.equal(writes, 0, "consecutive corrections must never save a fee");
    await send(
      proposal("administrative_draft", "general_settings", {
        form: {
          kind: "discount",
          fields: {
            name: "Descuento de prueba",
            percentage: "12,50",
            valid_from: "2026-11-18",
            valid_until: "2026-12-31",
          },
        },
      }),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some(
        (input) => input.value === "Descuento de prueba",
      ),
    );
    await send(
      proposal("administrative_draft", "general_settings", {
        form: { kind: "discount", fields: { percentage: "15,25" } },
      }),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some((input) => input.value === "15,25"),
    );
    assert.equal(
      writes,
      0,
      "administrative drafts must not invite, save fees, assign discounts or top up",
    );
    await page.screenshot({
      path: ".sandbox/deepgram/" + label + "-discount-draft.png",
      fullPage: false,
    });
    await send(
      proposal("product", "product_create", {
        product: { name: "Amnesia Haze", category: "Flores" },
      }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('input[placeholder="ej. Amnesia Haze"]')?.value === "Amnesia Haze",
    );
    assert.equal(await page.getByLabel("Categoría", { exact: true }).inputValue(), club);
    await page.screenshot({
      path: ".sandbox/deepgram/" + label + "-product.png",
      fullPage: true,
      timeout: 60000,
      animations: "disabled",
    });
    await send(proposal("search", "products", { query: "Amnesia Haze" }));
    await page.waitForFunction(
      () =>
        document.querySelector('input[placeholder="Buscar en todos los productos…"]')?.value ===
        "Amnesia Haze",
    );
    await send(proposal("category", "categories", { product: { name: "Categoría sintética" } }));
    await page.waitForFunction(
      () =>
        document.querySelector('input[placeholder="ej. Flores"]')?.value === "Categoría sintética",
    );
    assert.equal(sockets, 1, "internal navigation must retain the same authenticated socket");
    assert(
      actionReceipts.some((r) => r.applied.includes("first_name")),
      "application must acknowledge the actual patched fields",
    );
    assert(
      actionReceipts.some((r) => r.skipped.includes("last_name")),
      "manual edits must be reported as preserved",
    );
    peer.send(Buffer.alloc(2400));
    await page.waitForFunction(() => window.__audio.played > 0);
    peer.send(JSON.stringify({ type: "UserStartedSpeaking" }));
    await page.waitForFunction(() => window.__audio.interrupted > 0);
    await send(proposal("stop", null));
    await panel.waitFor({ state: "hidden" });
    await page.waitForFunction(() => window.__audio.stopped > 0);
    assert(stops > 0);
    assert.equal(writes, 0, JSON.stringify(unexpected));
    assert.deepEqual(unexpected, []);
    console.log(label + ": drafts and audio passed; checking provider failure");
    await page.evaluate(() => {
      window.__audio.hold = true;
    });
    await page.getByRole("button", { name: "SNOOP", exact: true }).click();
    await panel.getByRole("button", { name: "Avvia voce", exact: true }).click();
    await page.waitForFunction(() => !!window.__audio.release);
    await page.getByRole("button", { name: "SNOOP", exact: true }).click();
    await panel.waitFor({ state: "hidden" });
    await page.evaluate(() => window.__audio.release());
    await page.waitForFunction(() => window.__audio.stopped === 2);
    assert.equal(sockets, 1, "closing during pending microphone permission must not connect later");
    unavailable = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { name: "Productos", exact: true })
      .waitFor()
      .catch(async (e) => {
        console.error("Synthetic page state:", await page.locator("body").innerText());
        throw e;
      });
    await page.getByRole("button", { name: "SNOOP", exact: true }).click();
    await page
      .getByRole("alert")
      .filter({ hasText: "No se pudo verificar el asistente" })
      .waitFor();
    assert.equal(await page.getByRole("dialog", { name: "SNOOP", exact: true }).count(), 0);
    assert.equal(await page.getByRole("dialog", { name: "SNOOP Voice" }).count(), 0);
    assert.equal(sockets, 1, "failed verification must never open a provider session");
    console.log(label + ": provider failure passed; checking collaborator");
    accountRole = "collaborator";
    unavailable = false;
    const readsBeforeStaff = statusCalls;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { name: "Productos", exact: true })
      .waitFor()
      .catch(async (e) => {
        console.error("Synthetic page state:", await page.locator("body").innerText());
        throw e;
      });
    await page.getByRole("button", { name: "SNOOP", exact: true }).click();
    await page.getByLabel("Sesión de voz", { exact: true }).waitFor();
    await page
      .getByText("Permite transcribir con Cloudflare Whisper. El audio no se guarda.", {
        exact: true,
      })
      .waitFor();
    assert.equal(
      statusCalls,
      readsBeforeStaff,
      "collaborators retain legacy without querying the admin gate",
    );
    assert.equal(sockets, 1);
    await page.getByRole("button", { name: "Terminar escucha", exact: true }).click();
    await page.getByLabel("Sesión de voz", { exact: true }).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Abrir menú", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Menú principal", exact: true })
      .getByRole("link", { name: "Ajustes", exact: true })
      .click();
    await page.getByRole("heading", { name: "Ajustes", exact: true }).waitFor();
    await page.getByRole("link", { name: "Mi perfil", exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: /Colaboradores/ }).count(), 0);
    assert.equal(await page.getByRole("link", { name: /Cuotas/ }).count(), 0);
    assert.equal(writes, 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS " +
        label +
        ": Deepgram dock, consent, one persistent socket, real member/product/category forms, search, protected manual edits, streamed playback/interruption, stop, no automatic writes (audio/provider simulated)",
    );
    browserResults.push({
      browser: label,
      syntheticAuth: true,
      syntheticAudio: true,
      syntheticProvider: true,
      automaticWrites: writes,
      walletDraft: process.env.TEST_WALLET_ENABLED === "true",
      result: "PASS",
    });
    await context.close();
  } finally {
    await gateway?.close();
    await browser.close();
  }
}

assert(browserResults.length > 0, "No selected browser scenarios ran");
await writeFile(
  orderDraft ? ".sandbox/deepgram/order-results.json" : allDestinations ? ".sandbox/deepgram/routes-results.json" : executionUI
    ? ".sandbox/deepgram/execution-results.json"
    : gervisDrafts
      ? handoff
        ? ".sandbox/deepgram/handoff-results.json"
        : ".sandbox/deepgram/gervis-drafts-results.json"
      : startupOnly
        ? `.sandbox/deepgram/${nativeAudio ? "native-duplex" : "pending-resume"}-results.json`
        : ".sandbox/deepgram/administrative-results.json",
  JSON.stringify(browserResults, null, 2),
);
