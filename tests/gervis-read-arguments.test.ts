import assert from "node:assert/strict";
import {test} from "node:test";
import {resolveGervisCashPeriod,resolveGervisCashOpenerDay} from "../src/lib/gervis-snoop/read-arguments.ts";
test("Relative reports resolve once on Madrid local dates, including midnight and DST",()=>{
  assert.deepEqual(resolveGervisCashPeriod({last_days:7},new Date("2026-11-29T23:30:00Z")),{from:"2026-11-24",to:"2026-11-30",collaborator:undefined});
  assert.deepEqual(resolveGervisCashPeriod({last_days:7},new Date("2026-03-29T00:30:00Z")),{from:"2026-03-23",to:"2026-03-29",collaborator:undefined});
  assert.deepEqual(resolveGervisCashPeriod({from:"2026-11-01",to:"2026-11-07"}),{from:"2026-11-01",to:"2026-11-07",collaborator:undefined});
  for(const x of [{last_days:0},{last_days:367},{last_days:7,from:"2026-11-01",to:"2026-11-07"},{from:"2026-11-01"},{from:"2026-11-07",to:"2026-11-01"},{last_days:7,club_id:"other"}]) assert.throws(()=>resolveGervisCashPeriod(x));
});
test("Cash opener date is explicit or Madrid today; invalid date and injected scope rejected",()=>{
  assert.equal(resolveGervisCashOpenerDay({},new Date("2026-11-29T23:30:00Z")),"2026-11-30");
  assert.equal(resolveGervisCashOpenerDay({day:"2026-11-26"}),"2026-11-26");
  assert.throws(()=>resolveGervisCashOpenerDay({day:"2026-02-30"}));
  assert.throws(()=>resolveGervisCashOpenerDay({day:"2026-11-26",club_id:"other"}));
});

test("Read validation failures identify safe fields without exposing private values", async()=>{
  const {gervisReadFailure}=await import("../src/lib/gervis-snoop/read-arguments.ts");
  const {gervisToolFeedback}=await import("../src/lib/gervis-snoop/tool-feedback.ts");
  let error:unknown;
  try { resolveGervisCashPeriod({last_days:"PRIVATE_VALUE",club_id:"PRIVATE_CLUB"}); } catch(e) {error=e;}
  const feedback=gervisToolFeedback(gervisReadFailure(error,"CASH_UNAVAILABLE")) as any;
  assert.equal(feedback.error_kind,"format");
  assert(feedback.fields.some((v:any)=>v.field==="last_days"));
  assert(!JSON.stringify(feedback).includes("PRIVATE"));
  assert.equal((gervisToolFeedback(gervisReadFailure(Error("AUTH_FORBIDDEN"),"AUTH_FORBIDDEN")) as any).error_kind,"permission");
  assert.deepEqual(gervisReadFailure(Error("private provider response"),"CASH_UNAVAILABLE"),{ok:false,persisted:false,code:"CASH_UNAVAILABLE"});
  assert.equal((gervisReadFailure(new SyntaxError("private input"),"CASH_UNAVAILABLE").fields ?? [])[0]?.code,"invalid_json");
  assert.equal(resolveGervisCashPeriod({last_days:7}).from.length,10);
});
