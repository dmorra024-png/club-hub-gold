import { test } from "node:test";
import assert from "node:assert/strict";
import { readReportPages, stockAtCutoff } from "../src/lib/report-pages.ts";

test("report reads beyond 500 and 1000, including a lower server-side row cap", async () => {
  const source = Array.from({ length: 1053 }, (_, i) => ({ id: String(i), cents: 100 }));
  for (const cap of [100, 500, 1000]) {
    const all = await readReportPages(async (from, to) => ({
      data: source.slice(from, Math.min(to + 1, from + cap)),
      error: null,
      count: source.length,
    }));
    assert.equal(all.length, 1053);
    assert.equal(
      all.reduce((sum, row) => sum + row.cents, 0),
      105300,
    );
  }
  assert.deepEqual(await readReportPages(async () => ({ data: [], count: 0, error: null })), []);
});

test("incomplete or changing finance pages never become zero totals", async () => {
  await assert.rejects(
    readReportPages(async () => ({ error: null, data: null })),
    /READ_FAILED/,
  );
  await assert.rejects(
    readReportPages(async () => ({ error: null, data: [], count: 3 })),
    /INCOMPLETE/,
  );
  await assert.rejects(
    readReportPages(async () => ({ error: null, data: [{ id: "a" }], count: 3 })),
    /INCONSISTENT/,
  );
  await assert.rejects(
    readReportPages(async (offset) => ({
      error: null,
      data: [{ id: String(offset) }],
      count: offset + 3,
    })),
    /CHANGED/,
  );
});

test("historical stock starts at the selected day's closing balance, respecting later debits and credits", () => {
  const balances = stockAtCutoff(
    [
      { id: "a", stock: 3.485 },
      { id: "b", stock: 5 },
    ],
    [
      { product_id: "a", delta: -1.295 },
      { product_id: "a", delta: 0.065 },
    ],
  );
  assert.equal(balances.get("a"), 4.715);
  assert.equal(balances.get("b"), 5);
});
