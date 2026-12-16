import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkoutDecimal,
  checkoutWeight,
  checkoutCents,
  checkoutReceipt,
  checkoutRejection,
} from "../src/lib/order-checkout.ts";

test("checkout preserves decimal commas, rejects partial parses and distinguishes cents from thousandths", () => {
  assert.equal(checkoutDecimal(" 10,05 ", 2), 1005);
  assert.equal(checkoutDecimal("0.045", 3), 45);
  for (const invalid of ["1,2.3", "-1", "", "2x", "0.1234", "1e2", "Infinity", "0.123"]) {
    assert.equal(checkoutDecimal(invalid, 2), null);
  }
  assert.equal(checkoutWeight(1000, 1750), 0.571);
  assert.equal(checkoutCents(0.571, 1750), 999);
  assert.equal(checkoutCents(1.005, 100), 101);
  assert.equal(checkoutCents(100000, 1_000_000_000), null);
  assert.equal(checkoutWeight(1, 100000), null);
  assert.equal(checkoutWeight(1, 0), null);
});

test("checkout treats missing or malformed receipts and network errors as unconfirmed", () => {
  for (const bad of [null, 1, {}, "ok", ""]) assert.equal(checkoutReceipt(bad), false);
  assert.equal(checkoutReceipt("ae8539a6-ec65-4875-be2e-6d230d8a31c9"), true);
  assert.equal(checkoutRejection("", "fetch failed"), null);
  assert.equal(checkoutRejection("504", "timeout"), null);
  assert.match(checkoutRejection("42501", "secret")!, /autorización/);
  assert.match(checkoutRejection("23514", "ORDER_PRICE_MISMATCH")!, /precio/);
});
