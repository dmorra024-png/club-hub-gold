import { test } from "node:test";
import assert from "node:assert/strict";
import {
  confirmedStock,
  formatStockQuantity,
  stockAfterMovement,
  validStockQuantity,
} from "../src/lib/stock-quantity.ts";

test("stock quantities preserve thousandths in movement, correction and display", () => {
  assert.equal(stockAfterMovement(8.705, -0.005), 8.7);
  assert.equal(stockAfterMovement(1.005, -1.004), 0.001);
  assert.equal(stockAfterMovement(0.005, 0.295), 0.3);
  assert.equal(stockAfterMovement(1.005, -1.006), -0.001);
  assert.ok(Number.isNaN(stockAfterMovement(1, 0.0001)));
  assert.equal(formatStockQuantity(7), "7.00");
  assert.equal(formatStockQuantity(1.25), "1.25");
  assert.equal(formatStockQuantity(-0.005), "-0.005");
  assert.equal(formatStockQuantity(NaN), "—");
  assert.equal(validStockQuantity(0.005, "gr"), true);
  assert.equal(validStockQuantity(0.005, "unit"), false);
  assert.equal(validStockQuantity(-0.001), false);
});

test("stock confirmation requires the exact persisted balance, including zero", () => {
  assert.equal(confirmedStock("0.000", 0), true);
  assert.equal(confirmedStock(1.005, 1.005), true);
  assert.equal(confirmedStock("1.000", 1.005), false);
  for (const bad of [false, null, {}, "", "0e0", "0.", " 0", "0.0000"])
    assert.equal(confirmedStock(bad, 0), false);
});
