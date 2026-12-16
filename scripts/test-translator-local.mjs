import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFileSync,statSync,existsSync,mkdtempSync,rmSync} from "node:fs";
import {resolve,join,extname} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {chromium,webkit} from "playwright-core";
const root=resolve("public");
const second=process.argv.includes("--italian")?"it":"en";
const secondPhrase=second==="it"?"Buongiorno. Come stai?":"Good morning. How are you?";
const folder=mkdtempSync(join(tmpdir(),"snoop-translation-audio-"));
for(const [lang,text] of [["es","Buenos días. ¿Cómo estás?"],[second,secondPhrase]])execFileSync("espeak-ng",["-v",lang,"-s","140","-w",join(folder,lang+".wav"),text]);
const server=createServer((req,res)=>{
 const path=new URL(req.url,"http://127.0.0.1").pathname;
 if(path==="/"){res.writeHead(200,{"Content-Type":"text/html"});res.end("<!doctype html><title>Local translator acceptance</title>");return;}
 const file=path.startsWith("/audio/")?join(folder,path.slice(7)):resolve(root,"."+path);
 if((!file.startsWith(root+"/")&&!file.startsWith(folder+"/"))||!existsSync(file)||!statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.writeHead(200,{"Content-Type":({".js":"application/javascript",".mjs":"application/javascript",".wasm":"application/wasm",".wav":"audio/wav"})[extname(file)]||"application/octet-stream"});
 res.end(readFileSync(file));
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const url="http://127.0.0.1:"+server.address().port;
const failures=[];
try{
 for(const [label,provider] of [["Chromium",chromium],["WebKit",webkit]]){
  const browser=await provider.launch({headless:true,...(provider===webkit && process.env.TEST_WEBKIT_EXECUTABLE_PATH ? {executablePath:process.env.TEST_WEBKIT_EXECUTABLE_PATH} : {})});try{
   const context=await browser.newContext();const page=await context.newPage();
   page.on("console",msg=>console.log(label+" browser: "+msg.text()));
   page.on("pageerror",error=>console.error(label+" browser error: "+error.message));
   page.on("requestfailed",req=>console.error(label+" request failed: "+new URL(req.url()).origin+new URL(req.url()).pathname+" "+req.failure()?.errorText));
   let afterPrepare=false,postPreparationRequests=[];
   await context.route("**/*",route=>{
    const u=new URL(route.request().url());
    if(afterPrepare&&u.origin!==url){postPreparationRequests.push(u.origin);return route.abort();}
    return route.continue();
   });
   await page.goto(url);
   await page.evaluate(async(second)=>{
    const worker=new Worker("/translator-engine.worker.js",{type:"module"});
    let sequence=0;
    window.callTranslator=(payload)=>new Promise((resolve,reject)=>{
     const id=++sequence,timeout=setTimeout(()=>reject(Error("translator timeout")),600000);
     const cb=({data})=>{if(data.id!==id)return;if(data.type==="progress"||data.type==="transcript")return;clearTimeout(timeout);worker.removeEventListener("message",cb);data.type==="error"?reject(Error(data.code+" at "+(data.stage??"unknown"))):resolve(data.value)};
     worker.addEventListener("message",cb);worker.postMessage({...payload,id});
    });
    window.testAudio={};
    for(const lang of ["es",second]){
     const bytes=await(await fetch("/audio/"+lang+".wav")).arrayBuffer();
     const ctx=new AudioContext(),decoded=await ctx.decodeAudioData(bytes);
     const offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*16000),16000),source=offline.createBufferSource();
     source.buffer=decoded;source.connect(offline.destination);source.start();
     window.testAudio[lang]=(await offline.startRendering()).getChannelData(0);await ctx.close();
    }
   },second);
   console.log(label+" preparing real public model files");
   await page.evaluate((second)=>window.callTranslator({type:"prepare",a:"es",b:second}),second);
   afterPrepare=true;await context.setOffline(true);
   const cases=second==="it"?[
    ["es","it","Buenos días. ¿Cómo estás?",/buenos?\s+d[ií]as/i,/buon\s*giorno/i],
    ["it","es",secondPhrase,/buon\s*giorno/i,/buenos?\s+d[ií]as/i]
   ]:[["es","en","Buenos días. ¿Cómo estás?",/buenos?\s+d[ií]as/i,/morning/i],["en","es","Good morning. How are you?",/good morning/i,/buenos?\s+d[ií]as/i]];
   for(const [source,target,phrase,originalExpected,translatedExpected] of cases){
    try{
     const direct=await page.evaluate(({source,phrase,second})=>window.callTranslator({type:"translate_text",a:"es",b:second,source,text:phrase}),{source,phrase,second});
     console.log(label+" TEXT "+JSON.stringify(direct));
     assert.equal(direct.target,target);assert.match(direct.translated,translatedExpected,JSON.stringify(direct));
    }catch(error){failures.push(label+" text "+source+": "+error.message);}
    for(const mode of ["forced","auto"]){
     try{
      const value=await page.evaluate(({source,mode,second})=>window.callTranslator({type:"translate",a:"es",b:second,forced:mode==="forced"?source:undefined,audio:window.testAudio[source]}),{source,mode,second});
      console.log(label+" OFFLINE "+mode+" "+source+" -> "+target+": "+JSON.stringify(value));
      assert.ok(Number.isFinite(value.timing?.recognitionMs)&&Number.isFinite(value.timing?.translationMs),"Missing measured phase latency");
      assert.equal(value.source,source);assert.equal(value.target,target);
      assert.match(value.original,originalExpected,JSON.stringify(value));assert.match(value.translated,translatedExpected,JSON.stringify(value));
     }catch(error){failures.push(label+" "+mode+" "+source+": "+error.message);}
    }
   }
   assert.deepEqual(postPreparationRequests,[]);
   console.log(label+" completed real-model offline checks.");
  }catch(error){failures.push(label+" initialization/privacy: "+error.message);}finally{await browser.close();}
 }
}finally{await new Promise(r=>server.close(r));rmSync(folder,{recursive:true,force:true});}

assert.deepEqual(failures,[],"Real-model failures:\n"+failures.join("\n"));
console.log("PASS both browsers, both directions, text, forced and automatic speech offline.");
