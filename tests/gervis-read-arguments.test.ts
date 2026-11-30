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
