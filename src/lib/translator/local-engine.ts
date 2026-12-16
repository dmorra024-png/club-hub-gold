import type {Language,LocalEngine,Translation,Transcript} from "./protocol";
export function createLocalEngine():LocalEngine{
 const worker=new Worker("/translator-engine.worker.js",{type:"module",name:"snoop-local-translator"});
 let seq=0,dead=false;
 const pending=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void;progress?:(value:string)=>void;transcript?:(value:Transcript)=>void;timer:ReturnType<typeof setTimeout>}>();
 function fail(error:Error){for(const p of pending.values()){clearTimeout(p.timer);p.reject(error)}pending.clear();}
 // A crashed/undecodable worker cannot recover in-place. Stop once and reject
 // future calls immediately; the existing UI may explicitly create a new engine.
 function close(error:Error){
  if(dead)return;
  dead=true;worker.terminate();fail(error);
 }
 worker.onerror=()=>close(Error("LOCAL_ENGINE_UNAVAILABLE"));
 worker.onmessageerror=()=>close(Error("LOCAL_ENGINE_UNAVAILABLE"));
 worker.onmessage=({data})=>{
   if(dead)return;
   const p=pending.get(data?.id);if(!p)return;
   if(data.type==="progress"){p.progress?.(String(data.value));return;}
   if(data.type==="transcript"){p.transcript?.(data.value);return;}
   clearTimeout(p.timer);pending.delete(data.id);
   if(data.type==="error")p.reject(Error(String(data.code)));
   else p.resolve(data.value);
 };
 function call<T>(message:Record<string,unknown>,ms:number,transfer:Transferable[]=[],progress?:(value:string)=>void,transcript?:(value:Transcript)=>void):Promise<T>{
  if(dead)return Promise.reject(Error("ENGINE_CLOSED"));
  return new Promise((resolve,reject)=>{
    const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("LOCAL_TIMEOUT"));close(Error("ENGINE_CLOSED"));},ms);
    pending.set(id,{resolve,reject,progress,transcript,timer});
    // postMessage can fail synchronously (for example a detached audio buffer).
    // Never leave its timer armed or silently replay an unacknowledged request.
    try{worker.postMessage({...message,id},transfer);}
    catch{close(Error("LOCAL_ENGINE_UNAVAILABLE"));}
  });
 }
 return {
  prepare:(a,b,progress)=>call<void>({type:"prepare",a,b},900000,[],progress),
  translate:(audio,a,b,forced,onTranscript)=>call<Translation>({type:"translate",audio,a,b,forced},90000,[audio.buffer as ArrayBuffer],undefined,onTranscript),
  translateText:(text,a,b,source)=>call<Translation>({type:"translate_text",text,a,b,source},90000),
  dispose:()=>close(Error("ENGINE_CLOSED"))
 };
}
