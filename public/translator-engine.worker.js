// Worker has no application credentials, no server tools, and no Gervis imports.
// The only network requests are public model downloads during explicit preparation.
const supported=new Set(["es","en","de","it","fr"]);
const nativeFetch=self.fetch.bind(self);
const cacheName="snoop-translator-public-models-v1";
let preparing=false,ready=false,busy=false,runtime,asr,preparedPair="";
const models=new Map();
let stage="idle";
self.fetch=async (input,init)=>{
 const url=new URL(input instanceof Request?input.url:input,self.location.origin);
 const isAsset=url.origin===self.location.origin&&url.pathname.startsWith("/translator-runtime/");
 const isModel=url.origin==="https://huggingface.co"&&/^\/Xenova\/(whisper-base|opus-mt-(es|en|de|it|fr)-(es|en|de|it|fr))\/resolve\//.test(url.pathname);
 if(!isAsset&&!isModel)throw Error("NETWORK_BLOCKED");
 if((init?.method??(input instanceof Request?input.method:"GET"))!=="GET")throw Error("NETWORK_BLOCKED");
 const cache=await caches.open(cacheName),key=url.href,cached=await cache.match(key);
 if(cached)return cached;
 if(!preparing)throw Error("OFFLINE_MODEL_MISSING");
 const response=await nativeFetch(key,{credentials:"omit",referrerPolicy:"no-referrer",redirect:"follow"});
 if(response.ok)await cache.put(key,response.clone());
 return response;
};
const pair=(a,b)=>a+"-"+b;
const directions=(a,b)=>a==="en"||b==="en"?[pair(a,b),pair(b,a)]:[pair(a,"en"),pair("en",b),pair(b,"en"),pair("en",a)];
const emit=(id,type,extra={})=>self.postMessage({id,type,...extra});
async function load(id,task,name){
 return runtime.pipeline(task,name,{device:"wasm",dtype:"q8",progress_callback:p=>{
   if(p.status==="progress")emit(id,"progress",{value:name+" · "+Math.round(p.progress||0)+"%"});
 }});
}
async function prepare(id,a,b){
 if(!supported.has(a)||!supported.has(b)||a===b)throw Error("LANGUAGE_PAIR");
 preparing=true;
 try{
  stage="runtime_import";
  runtime??=await import("/translator-runtime/transformers.min.js");
  stage="runtime_configuration";
  runtime.env.allowLocalModels=false;runtime.env.useBrowserCache=true;
  runtime.env.backends.onnx.wasm.numThreads=1;
  runtime.env.backends.onnx.wasm.proxy=false;
  runtime.env.backends.onnx.wasm.wasmPaths=self.location.origin+"/translator-runtime/";
  stage="speech_model";
  asr??=await load(id,"automatic-speech-recognition","Xenova/whisper-base");
  // Keep the memory footprint bounded. Prime model cache one direction at a time.
  for(const key of directions(a,b)){stage="translation_model_"+key;const model=await load(id,"translation","Xenova/opus-mt-"+key);await model.dispose();}
  preparedPair=pair(a,b);ready=true;
 }finally{preparing=false;}
}
function normalizeAudio(audio){
 let peak=0,sum=0;
 for(const v of audio){if(!Number.isFinite(v))throw Error("AUDIO_INVALID");peak=Math.max(peak,Math.abs(v));sum+=v*v;}
 if(peak<.004||Math.sqrt(sum/audio.length)<.0015)throw Error("NO_SPEECH");
 const gain=Math.min(8,.85/peak),out=new Float32Array(audio.length);
 for(let i=0;i<out.length;i++)out[i]=audio[i]*gain;
 return out;
}
async function languageOf(audio,a,b){
 // 3.8.1 generation defaults to English. Read the actual first decoder logits.
 const features=await asr.processor(audio),config=asr.model.generation_config;
 if(!config?.lang_to_id)throw Error("LANGUAGE_UNCERTAIN");
 const start=config.decoder_start_token_id??50258;
 const ids=new runtime.Tensor("int64",BigInt64Array.of(BigInt(start)),[1,1]);
 const out=await asr.model({input_features:features.input_features,decoder_input_ids:ids});
 try{
  const logits=out.logits.data;
  const ranked=Object.entries(config.lang_to_id).map(([token,id])=>({lang:token.slice(2,-2),score:Number(logits[Number(id)])})).filter(x=>Number.isFinite(x.score)).sort((x,y)=>y.score-x.score);
  const best=ranked[0];
  if(!best||!ranked[1]||![a,b].includes(best.lang))throw Error("LANGUAGE_UNCERTAIN");
  const posterior=1/ranked.reduce((n,x)=>n+Math.exp(x.score-best.score),0);
  if(posterior<.45||best.score-ranked[1].score<.45)throw Error("LANGUAGE_UNCERTAIN");
  return best.lang;
 }finally{
  for(const tensor of Object.values(out))if(typeof tensor?.dispose==="function")tensor.dispose();
  features.input_features.dispose?.();ids.dispose?.();
 }
}
async function translateStep(id,text,a,b){
 const key=pair(a,b);
 if(!models.has(key)){
  for(const model of models.values())await model.dispose();models.clear();
  models.set(key,await load(id,"translation","Xenova/opus-mt-"+key));
 }
 const result=await models.get(key)(text,{max_new_tokens:256});
 const value=result?.[0]?.translation_text?.trim();
 if(!value)throw Error("TRANSLATION_EMPTY");
 return value;
}
async function translateText(id,text,source,target){
 return source==="en"||target==="en"?await translateStep(id,text,source,target):await translateStep(id,await translateStep(id,text,source,"en"),"en",target);
}
self.onmessage=async({data:m})=>{
 if(busy){emit(m.id,"error",{code:"ENGINE_BUSY"});return;}busy=true;
 try{
  if(m.type==="prepare"){ready=false;await prepare(m.id,m.a,m.b);emit(m.id,"result");return;}
  if(!ready||preparedPair!==pair(m.a,m.b))throw Error("ENGINE_NOT_READY");
  if(m.type==="translate_text"){
   if(![m.a,m.b].includes(m.source)||typeof m.text!=="string"||!m.text.trim()||m.text.length>1000)throw Error("TEXT_INVALID");
   stage="text_translation";
   const target=m.source===m.a?m.b:m.a;
   emit(m.id,"result",{value:{source:m.source,target,original:m.text,translated:await translateText(m.id,m.text,m.source,target)}});return;
  }
  if(m.type!=="translate"||!(m.audio instanceof Float32Array)||m.audio.length<1600||m.audio.length>16*16000)throw Error("ENGINE_NOT_READY");
  const audio=normalizeAudio(m.audio);
  stage="language_detection";
 let source=m.forced;
  if(![m.a,m.b].includes(source))source=await languageOf(audio,m.a,m.b);
  const target=source===m.a?m.b:m.a;
  stage="speech_recognition";
 const result=await asr(audio,{language:source,task:"transcribe",max_new_tokens:192,do_sample:false});
  const original=String(result?.text??"").trim();if(!original)throw Error("NO_SPEECH");
  stage="text_translation";
 const translated=await translateText(m.id,original,source,target);
  emit(m.id,"result",{value:{source,target,original,translated}});
 }catch(e){const code=String(e?.message||"");const safe=/^[A-Z_]{3,48}$/.test(code)?code:"LOCAL_ENGINE_FAILED";emit(m.id,"error",{code:safe,stage});
 // Only public runtime/model preparation diagnostics, never conversation values.
 if(m.type==="prepare")console.warn("Translator initialization stage:",stage,String(e?.message||"").slice(0,400));
 }
 finally{busy=false;}
};
