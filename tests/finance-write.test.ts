import { test } from "node:test";
import assert from "node:assert/strict";
import { FinanceWrites } from "../src/lib/finance-write.ts";

type Fields = Record<string, string | number | null>;
const expense = { amount_cents: 125, payment_method: "banco", description: "Prueba" };

function fixture() {
  const calls: Fields[] = [];
  const records = new Map<string, Fields>();
  let failure: "offline" | "dropped" | "denied" | undefined;
  const db = {
    from(table: string) {
      let row: Fields;
      const criteria: Fields = {};
      const query = {
        eq(key: string, value: string) {
          criteria[key] = value;
          return query;
        },
        insert(fields: Fields) {
          row = fields;
          return query;
        },
        select() {
          return query;
        },
        async single() {
          calls.push(row);
          const id = String(row.id);
          if (failure === "denied") return { error: { code: "42501" }, data: null };
          if (records.has(id)) return { error: { code: "23505" }, data: null };
          const stored = table === "snoop_expenses" ? { ...row, cancelled_at: null } : row;
          records.set(id, stored);
          if (failure) throw Error("connection lost after commit");
          return { error: null, data: stored };
        },
        async maybeSingle() {
          if (failure === "offline") throw Error("no connection");
          const data = records.get(String(criteria.id));
          assert.deepEqual(criteria, {
            club_id: data?.club_id,
            created_by: data?.created_by,
            id: data?.id,
          });
          return { error: null, data };
        },
      };
      return query;
    },
  };
  return {
    calls,
    records,
    db,
    setFailure: (value: typeof failure) => {
      failure = value;
    },
  };
}

test("unacknowledged writes reuse their request, verified success enables a new identical purchase", async () => {
  const client = fixture();
  const writer = new FinanceWrites();
  const save = () => writer.create(client.db, "snoop_expenses", "a", "admin", expense);
  client.setFailure("offline");
  await assert.rejects(save(), /confirmar/);
  client.setFailure(undefined);
  const first = await save();
  assert.equal(first, client.calls[0].request_id);
  assert.deepEqual(client.calls[0], client.calls[1]);
  assert.equal(client.records.size, 1);
  assert.notEqual(await save(), first);
  assert.equal(client.records.size, 2);
});

test("supplier and purchase receipts can be recovered after commit without a second insert", async () => {
  const client = fixture();
  const writer = new FinanceWrites();
  client.setFailure("dropped");
  const supplier = await writer.create(client.db, "snoop_suppliers", "a", "admin", {
    name: "Prueba",
  });
  const purchase = await writer.create(client.db, "snoop_purchases", "a", "admin", {
    amount_cents: 500,
    supplier_id: supplier,
    status: "pendiente",
  });
  assert.equal(client.calls[0].request_id, undefined);
  assert.equal(client.calls[1].request_id, purchase);
  assert.equal(client.records.size, 2);
});

test("denied, wrong amount or already cancelled are never acknowledged", async () => {
  const client = fixture();
  const writer = new FinanceWrites();
  const save = () => writer.create(client.db, "snoop_expenses", "a", "admin", expense);
  client.setFailure("denied");
  await assert.rejects(save(), /autorización/);
  client.setFailure("offline");
  await assert.rejects(save(), /confirmar/);
  const stored = client.records.get(String(client.calls[1].id))!;
  client.setFailure(undefined);
  stored.amount_cents = 1;
  await assert.rejects(save(), /confirmar/);
  stored.amount_cents = 125;
  stored.cancelled_at = "2026-01-01";
  await assert.rejects(save(), /confirmar/);
  assert.equal(client.records.size, 1);
});
