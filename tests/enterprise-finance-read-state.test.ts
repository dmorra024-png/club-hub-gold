import assert from "node:assert/strict";
import { test } from "node:test";
import { FinanceReadCoordinator, currentFinanceState, financeScope, FINANCE_LOAD_ERROR, type FinanceLoadState } from "../src/lib/finance-load-state.ts";

type Rows = { expenses: { amount_cents:number; description:string }[] };
const defer = <T>() => { let resolve!:(v:T)=>void, reject!:(e:unknown)=>void; const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;}); return {promise,resolve,reject}; };
const rows=(description:string,amount_cents:number):Rows=>({expenses:[{description,amount_cents}]});

test("Finance snapshot belongs to both authenticated identity and club before effects run",()=>{
 const a=financeScope("synthetic-admin-a","club-a",true);
 const b=financeScope("synthetic-admin-b","club-b",true);
 const state:FinanceLoadState<Rows>={scope:a,status:"ready",data:rows("A only",1250),error:null};
 assert.equal(currentFinanceState(state,a),state);
 assert.equal(currentFinanceState(state,b),null);
 assert.equal(currentFinanceState(state,financeScope("synthetic-admin-b","club-a",true)),null);
 assert.equal(currentFinanceState(state,""),null);
 assert.equal(financeScope("admin","club-a",false),"");
 assert.equal(financeScope(undefined,"club-a",true),"");
});

test("Finance suppresses club A late response after club B becomes current",async()=>{
 const read=new FinanceReadCoordinator<Rows>();
 const a=defer<Rows>(),b=defer<Rows>();
 const states:FinanceLoadState<Rows>[]=[];
 const old=read.load("a",()=>a.promise,v=>states.push(v));
 const latest=read.load("b",()=>b.promise,v=>states.push(v));
 b.resolve(rows("B only",2300)); await latest;
 a.resolve(rows("A secret",99999)); await old;
 assert.equal(states.at(-1)?.scope,"b");
 assert.equal(states.at(-1)?.status,"ready");
 assert(!JSON.stringify(states).includes("A secret"));
 assert.equal(states.filter(s=>s.status==="ready").length,1);
});

test("Finance loading and failure carry no old rows or fabricated successful zero summary",async()=>{
 const read=new FinanceReadCoordinator<Rows>();
 const states:FinanceLoadState<Rows>[]=[];
 await read.load("a",async()=>rows("Existing expense",1250),v=>states.push(v));
 await read.load("a",async()=>{throw Error("private upstream credential");},v=>states.push(v));
 assert.equal(states.at(-2)?.status,"loading");
 assert.equal(states.at(-2)?.data,null);
 assert.deepEqual(states.at(-1),{scope:"a",status:"error",data:null,error:FINANCE_LOAD_ERROR});
 assert(!JSON.stringify(states).includes("private upstream"));
 await read.load("a",async()=>({expenses:[]}),v=>states.push(v));
 assert.deepEqual(states.at(-1),{scope:"a",status:"ready",data:{expenses:[]},error:null});
});

test("Finance same-club refresh ignores stale errors and cleanup suppresses unmounted writes",async()=>{
 const read=new FinanceReadCoordinator<Rows>();
 const old=defer<Rows>(); const states:FinanceLoadState<Rows>[]=[];
 const pending=read.load("a",()=>old.promise,v=>states.push(v));
 await read.load("a",async()=>rows("Fresh",3210),v=>states.push(v));
 old.reject(Error("obsolete failure"));await pending;
 assert.equal(states.at(-1)?.status,"ready");
 const unmounted=defer<Rows>();
 const finishing=read.load("a",()=>unmounted.promise,v=>states.push(v));
 read.invalidate();unmounted.resolve(rows("Unmounted",100));await finishing;
 assert.equal(states.at(-1)?.status,"loading");
 assert(!JSON.stringify(states).includes("Unmounted"));
});
