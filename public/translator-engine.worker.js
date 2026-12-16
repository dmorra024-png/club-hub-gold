import { acousticLanguage, corroborated, recognizeClip } from "./translator-language.js";
// The worker has no application credentials or access to assistant tools.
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
 if(response.ok){
   // Store the stream once. A clone would buffer all weights for the unread
   // branch until cache.put resolves, including on small mobile devices.
   try{await cache.put(key,response);}
   catch(error){if(error?.name==="QuotaExceededError")throw Error("MODEL_STORAGE_FULL");throw error;}
   const persisted=await cache.match(key);
   if(!persisted)throw Error("OFFLINE_MODEL_MISSING");
   return persisted;
 }
 return response;
};
const pair=(a,b)=>a+"-"+b;
const directions=(a,b)=>a==="en"||b==="en"?[pair(a,b),pair(b,a)]:[pair(a,"en"),pair("en",b),pair(b,"en"),pair("en",a)];
const emit=(id,type,extra={})=>self.postMessage({id,type,...extra});
async function load(id,task,name){
 // Transformers 3.8.1 reallocates and copies the entire weight buffer per
 // chunk when progress_callback is supplied and Content-Length is missing.
 // Keep its native arrayBuffer path and report progress per model instead.
 if(preparing)emit(id,"progress",{value:task==="translation"?
   "Preparando traducción · "+name.slice(-5).toUpperCase().replace("-"," → "):
   "Preparando reconocimiento de voz…"});
 return runtime.pipeline(task,name,{device:"wasm",dtype:"q8",session_options:{enableCpuMemArena:false,enableMemPattern:false}});
}
async function prepare(id,a,b){
 if(!supported.has(a)||!supported.has(b)||a===b)throw Error("LANGUAGE_PAIR");
 preparing=true;
 try{
  stage="runtime_import";
  runtime??=await import("/translator-runtime/transformers.min.js");
  stage="runtime_configuration";
  // self.fetch already owns the offline cache, including the WASM runtime.
  // Caching a second copy through Transformers exhausts smaller browser quotas.
  runtime.env.allowLocalModels=false;runtime.env.useBrowserCache=false;
  runtime.env.backends.onnx.wasm.numThreads=1;
  runtime.env.backends.onnx.wasm.proxy=false;
  runtime.env.backends.onnx.wasm.wasmPaths=self.location.origin+"/translator-runtime/";
  stage="speech_model";
  asr??=await load(id,"automatic-speech-recognition","Xenova/whisper-base");
  // Prepare the reverse direction first. The two retained sessions then serve
  // the displayed source → target pair without two redundant WASM reloads.
  const keys=directions(a,b);
  for(const key of [...models.keys()])if(!keys.includes(key)){await models.get(key).dispose();models.delete(key);}
  const warm=keys.length===4?[...keys.slice(2),...keys.slice(0,2)]:keys;
  for(const key of warm){stage="translation_model_"+key;await getTranslator(id,key);}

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
async function languageOf(features,encoder,a,b){
 // 3.8.1 generation defaults to English. Read the actual first decoder logits.
 const config=asr.model.generation_config;
 if(!config?.lang_to_id)throw Error("LANGUAGE_UNCERTAIN");
 const start=config.decoder_start_token_id??50258;
 const ids=new runtime.Tensor("int64",BigInt64Array.of(BigInt(start)),[1,1]);
 const out=await asr.model({input_features:features.input_features,encoder_outputs:encoder,decoder_input_ids:ids});
 try{
  const logits=out.logits.data;
  const ranked=Object.entries(config.lang_to_id).map(([token,id])=>({lang:token.slice(2,-2),score:Number(logits[Number(id)])})).filter(x=>Number.isFinite(x.score)).sort((x,y)=>y.score-x.score);
  return acousticLanguage(ranked,a,b);
 }finally{
  for(const tensor of Object.values(out))if(typeof tensor?.dispose==="function")tensor.dispose();
  ids.dispose?.();
 }
}
async function getTranslator(id,key){
 if(models.has(key)){const model=models.get(key);models.delete(key);models.set(key,model);return model;}
 if(models.size>=2){const oldest=models.keys().next().value;await models.get(oldest).dispose();models.delete(oldest);}
 const model=await load(id,"translation","Xenova/opus-mt-"+key);models.set(key,model);return model;
}
async function translateStep(id,text,a,b){
 const model=await getTranslator(id,pair(a,b));
 const result=await model(text,{max_new_tokens:192});
 const value=result?.[0]?.translation_text?.trim();
 if(!value)throw Error("TRANSLATION_EMPTY");
 return value;
}
async function recognize(audio,a,b,forced){
 // Short utterances can start on the very first feature frame.
 // Preserve every sample and give the encoder a short noise-floor prefix.
 const prepared=new Float32Array(audio.length+4000);
 prepared.set(audio,4000);
 const features=await asr.processor(prepared),model=asr.model;
 let encoder,output;
 try{
  // Version-pinned upstream 3.8.1 supports reuse of encoder_outputs.
  const input=features.input_features;
  const encoded=await model._prepare_encoder_decoder_kwargs_for_generation({inputs_tensor:input,model_inputs:{input_features:input},model_input_name:"input_features",generation_config:model.generation_config});
  encoder=encoded.encoder_outputs;
  stage="language_detection";
  const {source,review}=[a,b].includes(forced)?{source:forced,review:false}:await languageOf(features,encoder,a,b);
  stage="speech_recognition";
  output=await model.generate({input_features:input,encoder_outputs:encoder,language:source,task:"transcribe",return_timestamps:false,max_new_tokens:Math.min(160,24+Math.ceil(audio.length/16000)*8),do_sample:false});
  const original=asr.tokenizer.batch_decode(output,{skip_special_tokens:true})[0]?.trim();
  if(!original)throw Error("NO_SPEECH");
  if(review && !corroborated(original,source,source===a?b:a))throw Error("LANGUAGE_UNCERTAIN");
  return {source,original,review};
 }finally{output?.dispose?.();encoder?.dispose?.();features.input_features.dispose?.();}
}
// Normalize punctuation only in the translation copy of speech. Leave the displayed
// transcript and operator-corrected text alone. Do not treat "como estas fotos" as a question.
function spokenPunctuation(text,language){
 if(language==="es"){
   const question=/^(?:(hola|buen(?:os d[ií]as|as tardes|as noches))[,!.]?\s+)?¿?c[oó]mo (est[aá]s|est[aá]|est[aá]n|os va|te va|le va|se encuentra|te encuentras)[.?!]*$/iu.exec(text);
   if(question)return (question[1]?question[1]+". ":"")+"¿Cómo "+question[2]+"?";
 }
 return text;
}
async function translateText(id,text,source,target){
 // Short independent sentences occasionally disappear when fed to a pivot
 // model together. Translate each sentence in both directions in order.
 const sentences=typeof Intl.Segmenter==="function"
   ?Array.from(new Intl.Segmenter(source,{granularity:"sentence"}).segment(text),item=>item.segment.trim()).filter(Boolean):[text];
 const pieces=sentences.length>12?[text]:sentences;
 const render=async(from,to,parts)=>{
  const translated=[];
  for(const sentence of parts)translated.push(await translateStep(id,sentence,from,to));
  return translated;
 };
 const translated=source==="en"||target==="en"?await render(source,target,pieces):await render("en",target,await render(source,"en",pieces));
 return translated.join(" ");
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
  stage="speech_encoding";
  const started=performance.now();
  const {source,original,review}=await recognizeClip(audio,m.forced,clip=>recognize(clip,m.a,m.b,m.forced))
    .finally(()=>{audio.fill(0);m.audio.fill(0);});
  const target=source===m.a?m.b:m.a;
  const recognized=performance.now();
  emit(m.id,"transcript",{value:{source,target,original}});
  stage="text_translation";
  const translated=await translateText(m.id,spokenPunctuation(original,source),source,target);
  emit(m.id,"result",{value:{source,target,original,translated,review,timing:{recognitionMs:Math.round(recognized-started),translationMs:Math.round(performance.now()-recognized)}}});
 }catch(e){const code=String(e?.message||"");const safe=/^[A-Z_]{3,48}$/.test(code)?code:"LOCAL_ENGINE_FAILED";emit(m.id,"error",{code:safe,stage});
 // Only public runtime/model preparation diagnostics, never conversation values.
 if(m.type==="prepare")console.warn("Translator initialization stage:",stage,String(e?.message||"").slice(0,400));
 }
 finally{busy=false;}
};
