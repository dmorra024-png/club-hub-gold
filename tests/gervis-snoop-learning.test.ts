import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approveGervisLearning,
  forgetGervisLearning,
  type GervisLearningStore,
  type GervisLearningRecord,
} from "../src/lib/gervis-snoop/learning.ts";

test("Gervis may learn a pronunciation only after explicit club-scoped approval", async () => {
  const records = new Map<string, GervisLearningRecord>();
  const key = (club: string, kind: string, phrase: string) => JSON.stringify([club, kind, phrase]);
  const store: GervisLearningStore = {
    async list(club) {
      return [...records.values()].filter((x) => x.clubId === club);
    },
    async upsert(item) {
      records.set(key(item.clubId, item.kind, item.phrase), item);
    },
    async remove(club, kind, phrase) {
      records.delete(key(club, kind, phrase));
    },
  };
  const ctx = {
    clubId: "club-a",
    userId: "operator",
    confirmed: true,
    canManage: true,
    at: "2026-11-27T14:00:00.000Z",
  };
  const word = {
    kind: "pronunciation" as const,
    phrase: "Fortitten Frut",
    meaning: "Forbidden Fruit",
  };
  assert.deepEqual(await approveGervisLearning(store, { ...ctx, confirmed: false }, word), {
    ok: false,
    reason: "approval_required",
  });
  assert.equal((await store.list("club-a")).length, 0);
  assert.deepEqual(await approveGervisLearning(store, ctx, word), { ok: true });
  assert.equal((await store.list("club-a")).length, 1);
  assert.deepEqual(await store.list("club-b"), [], "never mix club memories");
  assert.deepEqual(
    await approveGervisLearning(store, ctx, {
      kind: "pronunciation",
      phrase: "password",
      meaning: "secret",
    }),
    { ok: false, reason: "private_data" },
  );
  assert.equal((await store.list("club-a")).length, 1);
  assert.deepEqual(
    await forgetGervisLearning(store, { clubId: "club-a", confirmed: true, canManage: true }, word),
    { ok: true },
  );
  assert.deepEqual(await store.list("club-a"), []);
});

import { administerGlossary } from "../src/lib/gervis-snoop/glossary.ts";
test("operator glossary confirms, verifies readback, suppresses duplicate approvals and rejects stale deletes", async () => {
  let records: GervisLearningRecord[] = [];
  let writes = 0;
  const store: GervisLearningStore = {
    list: async () => records,
    upsert: async (entry) => {
      writes++;
      records = [entry];
    },
    remove: async () => {
      writes++;
      records = [];
    },
  };
  const submit = (data: unknown) => administerGlossary(store, "club", "admin", data);
  const review = {
    operation: "approve",
    item: { phrase: "Caha", meaning: "Caja" },
    confirmed: true,
    requestId: crypto.randomUUID(),
  };
  for (const payload of [
    { ...review, confirmed: false },
    { ...review, club: "foreign" },
    { ...review, item: { phrase: "test@example.test", meaning: "Email" } },
  ])
    await assert.rejects(submit(payload));
  assert.equal(writes, 0);
  assert.equal((await submit(review)).status, "verified");
  assert.equal((await submit(review)).requestId, review.requestId);
  assert.equal(writes, 1);
  const update = {
    ...review,
    item: { phrase: "Caha", meaning: "Caja central" },
    requestId: crypto.randomUUID(),
  };
  await submit(update);
  await assert.rejects(submit({ ...review, operation: "remove" }), /CONFLICT/);
  const list = await submit({ operation: "list" });
  assert.deepEqual(list.items, [update.item]);
  assert.deepEqual(
    (await submit({ ...update, operation: "remove", requestId: crypto.randomUUID() })).items,
    [],
  );
  store.upsert = async () => {};
  await assert.rejects(submit(review), /UNCERTAIN/);
});
