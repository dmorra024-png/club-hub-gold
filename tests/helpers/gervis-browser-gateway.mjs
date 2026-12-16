import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

// This function runs inside Workerd as the ONLY outbound service. No network
// fallback. Speech recognition and model decisions are scripted. The actual
// gateway, UI, browser capture pipeline and acknowledgements remain in the loop.
function fixture({ user, club, token }) {
  const responses = new Map(),
    unexpected = [];
  let pending, listenUpdates = 0;
  return async (request) => {
    const url = new URL(request.url);
    const auth = request.headers.get("authorization");
    if (url.hostname === "control.invalid") {
      if (request.method === "POST") pending = await request.json();
      return Response.json({ result: responses.get(url.searchParams.get("id")), unexpected, listenUpdates });
    }
    if (url.hostname === "bnwanxbmprbymbutoths.supabase.co") {
      if (
        url.pathname === "/rest/v1/rpc/snoop_voice_usage" &&
        request.headers.get("apikey") === "sb_secret_synthetic-meter" &&
        request.method === "POST"
      ) {
        const p = await request.json();
        if (p.p_actor !== user || p.p_club !== club) throw Error("Meter identity");
        return Response.json({
          session: p.p_id,
          sequence: p.p_sequence,
          state: p.p_operation === "close" ? "closed" : "active",
          leaseUntil: new Date(Date.now() + 30000).toISOString(),
          reservedSeconds: 30 * (p.p_sequence + 1),
          remainingSeconds: 3500,
          monthlySeconds: 3600,
          connectedMs: p.p_connected_ms,
          estimatedMicrousd: null,
          billedCostVerified: false,
        });
      }
      if (auth !== "Bearer " + token) throw Error("Unverified user");
      if (url.pathname === "/auth/v1/user") return Response.json({ id: user });
      if (url.pathname === "/rest/v1/rpc/snoop_access_context")
        return Response.json({
          role: "admin",
          status: "active",
          clubId: club,
          permissions: ["manage_members", "manage_products", "use_cash", "view_reports"],
        });
      if (url.searchParams.get("club_id") !== "eq." + club) throw Error("Missing club");
      if (
        request.method === "HEAD" &&
        url.pathname === "/rest/v1/members" &&
        request.headers.get("prefer") === "count=exact" &&
        url.searchParams.getAll("created_at").length === 2
      )
        return new Response(null, { headers: { "content-range": "0-13/14" } });
      if (
        request.method === "GET" &&
        url.pathname === "/rest/v1/members" &&
        url.searchParams.get("select") === "expires_at" &&
        url.searchParams.get("id") === "eq." + club
      )
        return Response.json([{ expires_at: "2030-01-01" }]);
      if (request.method === "GET" && url.searchParams.get("select") === "name") {
        if (url.pathname === "/rest/v1/products") return Response.json([{ name: "Amnesia Haze" }]);
        if (url.pathname === "/rest/v1/product_categories")
          return Response.json([{ name: "Flores" }]);
      }
    }
    if (
      url.hostname === "agent.deepgram.com" &&
      url.pathname === "/v1/agent/converse" &&
      auth === "Token test-provider-only"
    ) {
      const [client, server] = Object.values(new WebSocketPair());
      server.binaryType = "arraybuffer";
      server.accept();
      let voice;
      const send = (payload) => server.send(JSON.stringify(payload));
      server.addEventListener("message", ({ data }) => {
        if (typeof data !== "string") {
          if (!pending || !new Uint8Array(data).some(Boolean)) return;
          const { id, name, args, utterance } = pending;
          pending = undefined;
          send({ type: "UserStartedSpeaking" });
          send({ type: "ConversationText", role: "user", content: utterance });
          send({ type: "AgentThinking" });
          send({
            type: "FunctionCallRequest",
            functions: [{ id, name, client_side: true, arguments: JSON.stringify(args) }],
          });
          return;
        }
        const msg = JSON.parse(data);
        if (msg.type === "UpdateSpeak") {
          const v = msg.speak.provider;
          voice = { "flux-paola-it": "Italian", "flux-carmen-es": "Spanish", "flux-kit-en": "English" }[v.model];
          if (!voice || v.type !== "deepgram" || v.version !== "v2") unexpected.push("Invalid speak update");
          send({ type: "SpeakUpdated" });
        }
        if (msg.type === "UpdatePrompt") {
          if (!voice || msg.prompt !== "\nReply language now: " + voice + ".") unexpected.push("Wrong prompt delta");
          voice = undefined;
          send({ type: "PromptUpdated" });
        }
        if (msg.type === "UpdateListen") {
          if (msg.listen.provider.language_hints.join() !== "it,es,en" || !msg.listen.provider.keyterms?.length) unexpected.push("Wrong terms");
          listenUpdates++;
          send({ type: "ListenUpdated" });
        }
        if (msg.type === "Settings") {
          if (
            !msg.agent.think.prompt.includes("You are SNOOP") ||
            /\b(?:jarvis|gervis)\b/i.test(msg.agent.think.prompt) ||
            msg.agent.think.provider.model !== "gpt-4.1-mini" ||
            msg.agent.listen.provider.language_hints.join() !== "it,es,en" ||
            data.includes(token) ||
            data.includes(club) ||
            data.includes(user)
          )
            throw Error("Wrong model, language or private metadata");
          send({ type: "SettingsApplied" });
        }
        if (msg.type === "FunctionCallResponse") {
          responses.set(msg.id, JSON.parse(msg.content));
          send({ type: "AgentStartedSpeaking" });
          server.send(new Int16Array(1200).fill(2048).buffer);
          send({ type: "AgentAudioDone" });
        }
      });
      return new Response(null, { status: 101, webSocket: client });
    }
    unexpected.push(request.method + " " + url.pathname);
    return new Response("Prohibited operation", { status: 403 });
  };
}

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = require(
  require.resolve("miniflare", { paths: [require.resolve("wrangler")] }),
);
const { outputFiles } = await build({
  entryPoints: ["src/lib/deepgram-app-gateway.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  external: ["node:*"],
  target: "es2022",
});

export async function connectGervisGateway({ user, club, token }, onMessage) {
  const origin = "https://gervis-test.invalid";
  const compatibilityDate = "2026-11-05";
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "app",
          modules: true,
          compatibilityDate,
          compatibilityFlags: ["nodejs_compat"],
          script:
            outputFiles[0].text +
            "\nexport default{fetch(req,env,ctx){req.waitUntil=ctx.waitUntil.bind(ctx);return deepgramAppSocket(req,env)}}",
          bindings: {
            SNOOP_VOICE_EXECUTION_PILOT_ENABLED: "false",
            GERVIS_SNOOP_EXPERIMENTAL: "true",
            SNOOP_GERVIS_ORIGIN: origin,
            DEEPGRAM_API_KEY: "test-provider-only",
            SNOOP_DEEPGRAM_PILOT_ENABLED: "true",
            SNOOP_DEEPGRAM_PILOT_USER_ID: user,
            SNOOP_DEEPGRAM_PILOT_CLUB_ID: club,
            SUPABASE_URL: "https://bnwanxbmprbymbutoths.supabase.co",
            SUPABASE_PUBLISHABLE_KEY: "synthetic-public-key",
            SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic-meter",
            SNOOP_RESOURCE_NAMESPACE: "snoop-pilot",
          },
          outboundService: "fake",
        },
        {
          name: "fake",
          modules: true,
          compatibilityDate,
          script:
            "export default { fetch: (" +
            fixture.toString() +
            ")(" +
            JSON.stringify({ user, club, token }) +
            ") };",
        },
      ],
    }),
  );
  try {
    const service = await mf.getWorker("fake");
    let socket;
    let closing = false;
    return {
      async start(startFrame) {
        // Use the browser handshake time. Creating the socket before loading
        // the page would consume the gateway's authentication deadline.
        assert.equal(socket, undefined);
        const result = await mf.dispatchFetch(origin + "/api/snoop-deepgram/socket", {
          headers: { Origin: origin, Upgrade: "websocket" },
        });
        assert.equal(result.status, 101);
        socket = result.webSocket;
        socket.binaryType = "arraybuffer";
        socket.accept();
        socket.addEventListener("message", ({ data }) => {
          if (!closing) onMessage(typeof data === "string" ? data : Buffer.from(data));
        });
        socket.send(startFrame);
      },
      send(data) {
        if (closing) return; // Discard frames already queued during teardown.
        socket.send(typeof data === "string" ? data : new Uint8Array(data).buffer);
      },
      async testFrame(call) {
        await service.fetch("https://control.invalid/", {method:"POST",body:JSON.stringify(call)});
        socket.send(Int16Array.from({length:2048},(_,i)=>Math.round(6000*Math.sin(i/20))).buffer);
      },
      async report() {
        return (await service.fetch("https://control.invalid/")).json();
      },
      async turn(page, call) {
        await service.fetch("https://control.invalid/", {
          method: "POST",
          body: JSON.stringify(call),
        });
        await page.evaluate(() => {
          // A real AudioContext advances between turns. Exercise the input path
          // after the 50–100 ms reply and acoustic tail, with non-DC speech-band PCM.
          const audio = window.__audio;
          audio.context.currentTime += 0.4;
          const frame = Int16Array.from({ length: 2048 }, (_, i) =>
            Math.round(5000 * Math.sin(i * 2 * Math.PI * 320 / audio.context.sampleRate)));
          audio.worklet.port.onmessage({ data: frame.buffer });
        });
        // STOP closes the socket and has no FunctionCallResponse. The caller
        // verifies both the STOP frame and the physical track's simulated stop.
        if (call.name === "snoop_stop") return;
        for (let i = 0; i < 250; i++) {
          const { result, unexpected } = await (
            await service.fetch("https://control.invalid/?id=" + call.id)
          ).json();
          assert.deepEqual(unexpected, []);
          if (result) {
            assert.equal(result.persisted, false, JSON.stringify(result));
            return result;
          }
          await page.waitForTimeout(50);
        }
        throw Error("No simulated provider acknowledgement for " + call.name);
      },
      async close() {
        closing = true;
        socket?.close();
        await mf.dispose();
      },
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
