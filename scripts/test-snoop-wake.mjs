import { connectGervisGateway } from "../tests/helpers/gervis-browser-gateway.mjs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const scope = { club: crypto.randomUUID(), user: crypto.randomUUID(), token: "test.only.fake" };
async function wait(check) {
  for (let n = 0; n < 150; n++) {
    const result = await check();
    if (result) return result;
    await delay(20);
  }
  throw Error("Missing simulated provider receipt");
}
for (const [utterance, wakes] of [
  ["Apri il socio numero 25", false],
  ["Snoop, apri il socio numero 25", true],
]) {
  const events = [];
  const gw = await connectGervisGateway(scope, (data) => {
    if (typeof data === "string") events.push(JSON.parse(data));
  });
  try {
    await gw.start(
      JSON.stringify({
        type: "AppStart",
        engine: "gervis",
        language: "it",
        token: scope.token,
        consent: true,
        synthetic: true,
        sampleRate: 48000,
        awaitName: true,
      }),
    );
    await wait(() => events.some((m) => m.type === "AppReady" && m.awaitingName));
    gw.send(JSON.stringify({ type: "AppCatalogChanged", aliases: [] }));
    await wait(async () => (await gw.report()).listenUpdates === 1);
    assert.deepEqual((await gw.report()).unexpected, []);
    const call = {
      id: "draft-one",
      name: "snoop_order_draft",
      args: { operation: "open", member_number: "25" },
      utterance,
    };
    await gw.testFrame(call);
    if (wakes) {
      const checked = await wait(() => events.find((m) => m.type === "AppOrderDraft"));
      assert.equal(checked.query.member_number, "25");
      // A redelivered tool request must never resubmit a draft.
      await gw.testFrame(call);
      await delay(100);
      assert.equal(events.filter((m) => m.type === "AppOrderDraft").length, 1);
      assert.ok(!events.some((m) => m.type === "AppClosed"));
    } else {
      await wait(() => events.some((m) => m.type === "AppClosed" && m.code === "IDLE_PAUSED"));
      assert.ok(
        !events.some(
          (m) =>
            m.type === "ConversationText" || m.type === "AppOrderDraft" || m.type === "AppProposal",
        ),
      );
    }
    assert.deepEqual((await gw.report()).unexpected, []);
  } finally {
    await gw.close();
  }
}
console.log(
  "PASS SNOOP standby gate, catalog refresh and duplicate function-call suppression in Workerd (synthetic provider).",
);
