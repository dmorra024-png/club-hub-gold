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
 const isModel=url.origin==="https://huggingface.co"&&/^\/Xenova\/(whisper-tiny|opus-mt-(es|en|de|it|fr)-(es|en|de|it|fr))\/resolve\//.test(url.pathname);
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
  asr??=await load(id,"automatic-speech-recognition","Xenova/whisper-tiny");
  // Keep the memory footprint bounded. Prime model cache one direction at a time.
  for(const key of directions(a,b)){stage="translation_model_"+key;const model=await load(id,"translation","Xenova/opus-mt-"+key);await model.dispose();}
  preparedPair=pair(a,b);ready=true;
 }finally{preparing=false;}
}
async function languageOf(audio,a,b){
 // Whisper 3.8.1 defaults to English unless a language is supplied. Inspect
 // the first decoder token without the usual forced language prefix.
 const features=await asr.processor(audio);
 const config=asr.model.generation_config;
 const start=config?.decoder_start_token_id??50258;
 const out=await asr.model.generate({inputs:features.input_features,decoder_input_ids:[[start]],max_new_tokens:1,begin_suppress_tokens:[],suppress_tokens:[],forced_decoder_ids:null,return_timestamps:false});
 const tokens=out.tolist()[0];
 const token=asr.tokenizer.decode([tokens.at(-1)],{skip_special_tokens:false});
 const match=/^<\|([a-z]{2})\|>$/.exec(token);
 if(!match||![a,b].includes(match[1]))throw Error("LANGUAGE_UNCERTAIN");
 return match[1];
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
self.onmessage=async({data:m})=>{
 if(busy){emit(m.id,"error",{code:"ENGINE_BUSY"});return;}busy=true;
 try{
  if(m.type==="prepare"){ready=false;await prepare(m.id,m.a,m.b);emit(m.id,"result");return;}
  if(m.type!=="translate"||!ready||preparedPair!==pair(m.a,m.b)||!(m.audio instanceof Float32Array)||m.audio.length<1600||m.audio.length>16*16000)throw Error("ENGINE_NOT_READY");
  stage="language_detection";
 let source=m.forced;
  if(![m.a,m.b].includes(source))source=await languageOf(m.audio,m.a,m.b);
  const target=source===m.a?m.b:m.a;
  stage="speech_recognition";
 const result=await asr(m.audio,{language:source,task:"transcribe",max_new_tokens:192});
  const original=String(result?.text??"").trim();if(!original)throw Error("NO_SPEECH");
  stage="text_translation";
 const translated=source==="en"||target==="en"?await translateStep(m.id,original,source,target):await translateStep(m.id,await translateStep(m.id,original,source,"en"),"en",target);
  emit(m.id,"result",{value:{source,target,original,translated}});
 }catch(e){const code=String(e?.message||"");const safe=/^[A-Z_]{3,48}$/.test(code)?code:"LOCAL_ENGINE_FAILED";emit(m.id,"error",{code:safe,stage});
 // Only public runtime/model preparation diagnostics, never conversation values.
 if(m.type==="prepare")console.warn("Translator initialization stage:",stage,String(e?.message||"").slice(0,400));
 }
 finally{busy=false;}
};
