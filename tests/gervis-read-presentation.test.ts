import {test} from "node:test";
import assert from "node:assert/strict";
import {gervisSpokenRead} from "../src/lib/gervis-snoop/read-presentation.ts";
test("Authenticated numeric reads present exact euros, not raw cents, and retain separate stock units",()=>{
  assert.deepEqual(gervisSpokenRead({cents:125000,orderCents:1275,feeCents:0,stock:250.5,buy_price:3.5,sell_price:8}),{euros:"1250.00",orderEuros:"12.75",feeEuros:"0.00",stock:250.5,buy_price_euros:"3.50",sell_price_euros:"8.00"});
  assert.deepEqual(gervisSpokenRead({cash:125000,expected:null,difference:-175},true),{cashEuros:"1250.00",expectedEuros:null,differenceEuros:"-1.75"});
  assert.throws(()=>gervisSpokenRead({cents:1.234}));
  assert.throws(()=>gervisSpokenRead({buy_price:"1,234"}));
});
