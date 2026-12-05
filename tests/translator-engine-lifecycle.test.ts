import assert from "node:assert/strict";
import {test} from "node:test";
import {createLocalEngine} from "../src/lib/translator/local-engine.ts";

class FakeWorker {
 static instances:FakeWorker[]=[];
 onerror:(()=>void)|null=null;
 onmessageerror:(()=>void)|null=null;
 onmessage:(({data}:{data:any})=>void)|null=null;
 messages:Array<{id:number;type:string;[key:string]:unknown}>=[];
 terminated=0;
 throwOnPost=false;
 url:string; options:WorkerOptions;
 constructor(url:string,options:WorkerOptions){this.url=url;this.options=options;FakeWorker.instances.push(this);}
 terminate(){this.terminated++;}
 postMessage(message:any){
  if(this.throwOnPost)throw Error("synthetic_private_browser_error");
  this.messages.push(message);
 }
 respond(data:any){this.onmessage?.({data});}
}

test("Local translator worker lifecycle fails closed without replay or remote fallback",async t=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,"Worker");
 Object.defineProperty(globalThis,"Worker",{value:FakeWorker,configurable:true,writable:true});
 try{
  for(const signal of ["onerror","onmessageerror"] as const){
   await t.test(signal+" rejects current and future calls immediately",async()=>{
    const engine=createLocalEngine(),worker=FakeWorker.instances.at(-1)!;
    const first=engine.prepare("es","en",()=>{});
    const second=engine.translateText("Synthetic phrase","es","en","es");
    const failures=[assert.rejects(first,{message:"LOCAL_ENGINE_UNAVAILABLE"}),assert.rejects(second,{message:"LOCAL_ENGINE_UNAVAILABLE"})];
    worker[signal]!();await Promise.all(failures);
    assert.equal(worker.terminated,1);
    let nextError:string|undefined;
    const next=engine.translateText("Synthetic phrase","es","en","es").catch((e:Error)=>{nextError=e.message;});
    await Promise.resolve();
    assert.equal(nextError,"ENGINE_CLOSED","A dead worker must not leave the next request waiting for 90–900 seconds");
    await next;
    assert.equal(worker.messages.length,2,"No automatic retry after uncertain worker failure");
    engine.dispose();worker[signal]!();assert.equal(worker.terminated,1);
   });
  }
  await t.test("synchronous postMessage failure closes all requests with a safe code",async()=>{
   const engine=createLocalEngine(),worker=FakeWorker.instances.at(-1)!;
   const pending=engine.prepare("es","en",()=>{});
   const checked=assert.rejects(pending,{message:"LOCAL_ENGINE_UNAVAILABLE"});
   worker.throwOnPost=true;
   await assert.rejects(engine.translateText("Synthetic phrase","es","en","es"),{message:"LOCAL_ENGINE_UNAVAILABLE"});
   await checked;assert.equal(worker.terminated,1);
   await assert.rejects(engine.prepare("es","en",()=>{}),{message:"ENGINE_CLOSED"});
   engine.dispose();
  });
  await t.test("recoverable model errors preserve the worker and explicit replacement alone restarts it",async()=>{
   const engine=createLocalEngine(),worker=FakeWorker.instances.at(-1)!;
   const failed=engine.translateText("Synthetic phrase","es","en","es");
   const checked=assert.rejects(failed,{message:"LANGUAGE_UNCERTAIN"});
   worker.respond({id:worker.messages[0].id,type:"error",code:"LANGUAGE_UNCERTAIN"});
   await checked;assert.equal(worker.terminated,0);
   const result=engine.translateText("Synthetic phrase","es","en","es");
   worker.respond({id:worker.messages[1].id,type:"result",value:{source:"es",target:"en",original:"Synthetic phrase",translated:"Synthetic result"}});
   assert.equal((await result).translated,"Synthetic result");
   engine.dispose();
   const replacement=createLocalEngine(),newWorker=FakeWorker.instances.at(-1)!;
   assert.notEqual(newWorker,worker);
   assert.equal(newWorker.messages.length,0,"No request or transcript is replayed into the replacement worker");
   replacement.dispose();
  });
  await t.test("normal progress, result and disposal keep their original contract",async()=>{
   const engine=createLocalEngine(),worker=FakeWorker.instances.at(-1)!;
   let progress="";
   const prepared=engine.prepare("it","en",value=>{progress=value;});
   worker.respond({id:worker.messages[0].id,type:"progress",value:"Synthetic model · 50%"});
   assert.equal(progress,"Synthetic model · 50%");
   worker.respond({id:worker.messages[0].id,type:"result"});await prepared;
   const pending=engine.translateText("Synthetic phrase","it","en","it");
   const checked=assert.rejects(pending,{message:"ENGINE_CLOSED"});
   engine.dispose();await checked;assert.equal(worker.terminated,1);
  });
 }finally{
  if(previous)Object.defineProperty(globalThis,"Worker",previous);
  else Reflect.deleteProperty(globalThis,"Worker");
  FakeWorker.instances=[];
 }
});
