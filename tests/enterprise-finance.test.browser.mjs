import assert from "node:assert/strict";
import {test} from "node:test";
import {build} from "esbuild";
import {createServer} from "node:http";
import {once} from "node:events";
import {mkdir,writeFile} from "node:fs/promises";
import {existsSync} from "node:fs";
import {resolve} from "node:path";
import {chromium,webkit,devices} from "playwright-core";

// Real Finanzas React route, with explicitly synthetic auth/data and shell ports.
// This proves component read-state handling, not live Supabase, RLS or full app styling.
test("Finanzas rendered component isolates club snapshots and distinguishes errors from zero",{timeout:120000},async()=>{
 const stubs={
  "@tanstack/react-router":'export const createFileRoute=()=>x=>x;const nav=()=>{};export const useNavigate=()=>nav;',
  "@/components/SnoopLayout":'import React from "react";export function SnoopLayout(p){return React.createElement("main",null,React.createElement("h1",null,p.title),p.children)}',
  "@/hooks/useVoiceToolPort":'export const useVoiceToolPort=(name,port)=>{window.__refresh=port.refresh};',
  "@/hooks/useAuth":'import {useSyncExternalStore} from "react";export function useAuth(){return useSyncExternalStore(cb=>{window.__listeners.add(cb);return()=>window.__listeners.delete(cb)},()=>window.__auth)}',
  "@/integrations/supabase/client":`export const supabase={from(table){
   let row;
   const filters={};
   const q={
    select(){return q},
    eq(k,v){filters[k]=v;return q},
    order(){return q},
    range(start,end){return window.__read(table,filters.club_id).then(r=>({...r,count:r.data?.length,data:r.data?.slice(start,end+1)??null}))},
    insert(values){row=values;return q},
    async single(){
      window.__writes++;
      if(table!=="snoop_expenses")throw Error("unexpected table");
      if(window.__records.some(r=>r.id===row.id))return {data:null,error:{code:"23505"}};
      const data={...row,cancelled_at:null};
      window.__records.push(data);
      if(window.__offline)throw Error("simulated lost acknowledgement");
      return {data,error:null};
    },
    async maybeSingle(){
      if(window.__offline)throw Error("simulated outage");
      const data=window.__records.find(r=>["club_id","created_by","id"].every(k=>r[k]===filters[k]));
      return {data,error:null};
    }
   };return q;
  }};`,
 };
 const source=`import React from 'react';import{createRoot}from'react-dom/client';import{Route}from'./src/routes/_authenticated/ajustes.finanzas.tsx';
 window.__listeners=new Set();window.__auth={isAdmin:true,loading:false,access:{clubId:'club-a'},user:{id:'admin-a'}};window.__held=[];window.__mode='held';window.__writes=0;window.__records=[];
 window.__switch=(club,user)=>{window.__auth={...window.__auth,access:{clubId:club},user:{id:user}};for(const cb of window.__listeners)cb()};
 window.__read=(table,club)=>{if(window.__mode==='held')return new Promise(resolve=>window.__held.push({table,club,resolve}));return Promise.resolve(window.__reply(table,club,window.__mode))};
 window.__reply=(table,club,mode)=>mode==='error'?{data:null,error:{message:'private upstream'}}:{error:null,data:table==='snoop_expenses'?[{id:club+'-expense',category:'otros',description:club==='club-a'?'A confidential rent':'B authorized rent',amount_cents:club==='club-a'?98765:2300,payment_method:'efectivo',occurred_on:'2026-12-05',supplier_id:null,cancelled_at:null},...window.__records.filter(r=>r.club_id===club)]:[]};
 const priorReply=window.__reply;
 window.__reply=(table,club,mode)=> mode==="large" && table==="snoop_expenses" ? {error:null,data:Array.from({length:501},(_,n)=>({id:"expense-"+n,description:"Synthetic",amount_cents:100,payment_method:"efectivo",cancelled_at:null}))} : priorReply(table,club,mode);
 window.__release=(club,mode)=>{const held=window.__held.filter(x=>x.club===club);window.__held=window.__held.filter(x=>x.club!==club);for(const q of held)q.resolve(window.__reply(q.table,q.club,mode))};
 createRoot(document.getElementById('root')).render(React.createElement(Route.component));`;
 const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'synthetic-ports',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'synthetic'}:null);b.onLoad({filter:/.*/,namespace:'synthetic'},args=>({contents:stubs[args.path],loader:'js',resolveDir:process.cwd()}));b.onResolve({filter:/^@\//},args=>({path:resolve('src',args.path.slice(2))+'.ts'}));}}]});
 const js=bundle.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'text/javascript':'text/html');res.end(req.url==='/fixture.js'?js:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#07101c;color:#f5dc9a;font:16px sans-serif}button,input,select{padding:10px;margin:4px}main{max-width:900px;margin:auto} [role=alert]{color:#ff8585}</style><div id="root"></div><script src="/fixture.js"></script>');});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const results=[];
 try{
 for(const [name,engine,device]of[['samsung',chromium,{...devices['Galaxy S9+'],viewport:{width:360,height:800}}],['iphone-webkit',webkit,devices['iPhone 13']]]){
  const browser=await engine.launch({headless:true,...(engine===chromium?{executablePath:existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined,args:['--no-sandbox']}:{executablePath:process.env.TEST_WEBKIT_EXECUTABLE_PATH})});
  try{
   const context=await browser.newContext(device);const page=await context.newPage();
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(`http://127.0.0.1:${server.address().port}/`);
   await page.getByRole('button',{name:'Contabilidad',exact:true}).click();
   await page.getByRole('status').filter({hasText:'Cargando resumen'}).waitFor();
   assert(!(await page.locator('body').innerText()).includes('0,00'));
   await page.evaluate(()=>{window.__oldRefresh=window.__refresh;window.__switch('club-b','admin-b')});
   await page.waitForFunction(()=>window.__held.filter(q=>q.club==='club-b').length===3);
   // A previous mutation's completion can still hold the old page port/closure.
   // It must not invalidate an in-flight read for the newly authenticated scope.
   await page.evaluate(()=>{void window.__oldRefresh()});
   assert.equal(await page.evaluate(()=>window.__held.filter(q=>q.club==='club-a').length),3,'Stale A refresh must not launch reads or invalidate B');
   await page.evaluate(()=>window.__release('club-b','ready'));
   await page.getByText('23,00',{exact:false}).first().waitFor();
   await page.evaluate(()=>window.__release('club-a','ready'));
   assert(!(await page.locator('body').innerText()).includes('987,65'));
   await page.getByRole('button',{name:'Gastos',exact:true}).click();
   await page.getByText('B authorized rent',{exact:true}).waitFor();
   assert(!(await page.locator('body').innerText()).includes('A confidential rent'));
   await page.evaluate(()=>{window.__mode='error';window.__switch('club-b','admin-c')});
   await page.getByRole('alert').filter({hasText:'No se pudieron cargar Finanzas'}).waitFor();
   assert(!(await page.locator('body').innerText()).includes('B authorized rent'));
   await page.getByRole('button',{name:'Contabilidad',exact:true}).click();
   assert(!(await page.locator('body').innerText()).includes('0,00'));
   assert(!(await page.locator('body').innerText()).includes('23,00'));
   await mkdir('.sandbox/screenshots/finance',{recursive:true});
   await page.screenshot({path:`.sandbox/screenshots/finance/${name}-read-error.png`,fullPage:true});
   await page.evaluate(()=>window.__mode='ready');
   await page.getByRole('button',{name:'Reintentar carga'}).click();
   await page.getByText('23,00',{exact:false}).first().waitFor();
   assert.equal(await page.getByRole('alert').count(),0);
   await page.evaluate(()=>{window.__mode='large';return window.__refresh()});
   await page.getByText('501,00',{exact:false}).first().waitFor();
   assert.deepEqual(errors,[]);
   assert.equal(await page.evaluate(()=>window.__writes),0);
   await page.evaluate(()=>{window.__mode="ready";window.__offline=true;return window.__refresh()});
   await page.getByRole("button",{name:"Gastos",exact:true}).click();
   await page.getByLabel("Descripción",{exact:true}).fill("Recibo sintético");
   const amount=page.getByLabel("Importe en euros",{exact:true});
   const save=page.getByRole("button",{name:"Registrar gasto",exact:true});
   await amount.fill("1,25");
   await save.click();
   await page.getByRole("alert").filter({hasText:"No se pudo confirmar"}).waitFor();
   assert.equal(await amount.inputValue(),"1,25");
   assert.equal(await page.getByText("Registro guardado correctamente.").count(),0);
   await page.evaluate(()=>{window.__offline=false});
   await save.click();
   await page.getByText("Registro guardado correctamente.",{exact:true}).waitFor();
   await page.getByText("Recibo sintético",{exact:true}).waitFor();
   assert.equal(await amount.inputValue(),"");
   assert.deepEqual(await page.evaluate(()=>window.__records.map(r=>[r.club_id,r.created_by,r.amount_cents,r.request_id===r.id])),[["club-b","admin-c",125,true]]);
   assert.equal(await page.evaluate(()=>window.__writes),2);
   assert.deepEqual(errors,[]);
   results.push({browser:name,result:'PASS',component:'actual Finanzas route',syntheticAuthAndData:true,fullAppStylingVerified:false,scopeSwitch:true,outOfOrder:true,staleScopeRefresh:true,errorNotZero:true,retry:true,paginated:501,readPhaseWrites:0,simulatedWriteAttempts:2,uniqueExpenses:1});
  }finally{await browser.close()}
 }
 await writeFile('.sandbox/screenshots/finance/browser-results.json',JSON.stringify(results,null,2)+'\n');
 }finally{await new Promise(r=>server.close(r))}
});
