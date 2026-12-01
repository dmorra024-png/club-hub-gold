import {useEffect,useRef,useState} from "react";
import {ArrowLeftRight,Mic,Square,X,Volume2} from "lucide-react";
import {languages,localVoice,resample16k,type Language,type Translation,type LocalEngine} from "@/lib/translator/protocol";
import {createLocalEngine} from "@/lib/translator/local-engine";
type Status="idle"|"loading"|"ready"|"starting"|"listening"|"processing"|"speaking"|"error";
type Capture={ctx:AudioContext;stream:MediaStream;source:MediaStreamAudioSourceNode;node:ScriptProcessorNode;gain:GainNode};
export default function SnoopTranslator({onClose}:{onClose:()=>void}){
 const [a,setA]=useState<Language>("es"),[b,setB]=useState<Language>("en");
 const [status,setStatus]=useState<Status>("idle"),[info,setInfo]=useState("Descarga los modelos una vez para usar el traductor local.");
 const [result,setResult]=useState<Translation|null>(null),[consent,setConsent]=useState(false);
 const [forced,setForced]=useState<Language|undefined>();
 const forcedRef=useRef<Language|undefined>(undefined);forcedRef.current=forced;
 const engine=useRef<LocalEngine|null>(null),capture=useRef<Capture|null>(null),epoch=useRef(0),working=useRef(false),closed=useRef(false),closeButton=useRef<HTMLButtonElement>(null);
 const [voiceVersion,setVoiceVersion]=useState(0);
 useEffect(()=>{closed.current=false;closeButton.current?.focus();const changed=()=>setVoiceVersion(v=>v+1);window.speechSynthesis?.addEventListener("voiceschanged",changed);
 return()=>{closed.current=true;epoch.current++;releaseCapture();engine.current?.dispose();engine.current=null;window.speechSynthesis?.removeEventListener("voiceschanged",changed);};},[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape")onClose();};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[onClose]);
 function releaseCapture(){const c=capture.current;capture.current=null;if(c){c.node.onaudioprocess=null;c.source.disconnect();c.node.disconnect();c.gain.disconnect();c.stream.getTracks().forEach(t=>t.stop());void c.ctx.close().catch(()=>{});}if(working.current)window.speechSynthesis?.cancel();working.current=false;}
 function stop(){epoch.current++;releaseCapture();engine.current?.dispose();engine.current=null;setStatus("idle");setResult(null);setInfo("Sesión finalizada. El audio y el texto no se guardan.");}
 function changePair(){stop();setForced(undefined);}
 const voices=typeof window!=="undefined"&&window.speechSynthesis?window.speechSynthesis.getVoices():[];
 const hasVoices=!!localVoice(voices,a)&&!!localVoice(voices,b);void voiceVersion;
 async function prepare(){
  if(!consent||a===b||closed.current)return;
  const id=++epoch.current;engine.current?.dispose();setStatus("loading");setInfo("Preparando modelos locales…");
  try{const local=createLocalEngine();engine.current=local;await local.prepare(a,b,p=>{if(id===epoch.current&&!closed.current)setInfo(p)});
    if(id===epoch.current&&!closed.current){setStatus("ready");setInfo("Modelos preparados. Inicia la conversación.");}
  }catch{if(id===epoch.current&&!closed.current){setStatus("error");setInfo("No se pudieron preparar los modelos. Comprueba conexión, almacenamiento y compatibilidad.");}}
 }
 async function speak(value:Translation,id:number){
  const voice=localVoice(window.speechSynthesis?.getVoices()??[],value.target);
  if(!voice){setInfo("No hay voz local instalada para "+languages[value.target]+". Traducción disponible en texto.");return;}
  setStatus("speaking");
  await new Promise<void>(resolve=>{
    const u=new SpeechSynthesisUtterance(value.translated);u.voice=voice;u.lang=voice.lang;
    const timeout=setTimeout(()=>{window.speechSynthesis.cancel();resolve()},30000);
    u.onend=u.onerror=()=>{clearTimeout(timeout);resolve()};if(id===epoch.current)window.speechSynthesis.speak(u);else{clearTimeout(timeout);resolve();}
  });
 }
 async function start(){
  if(status!=="ready"||!engine.current||closed.current)return;
  const id=++epoch.current;setStatus("starting");setInfo("Activando micrófono…");let stream:MediaStream|undefined,ctx:AudioContext|undefined;
  try{
   if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw Error("MIC");
   ctx=new AudioContext();await ctx.resume();
   stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(id!==epoch.current||closed.current){stream.getTracks().forEach(t=>t.stop());void ctx.close();return;}
   const source=ctx.createMediaStreamSource(stream),node=ctx.createScriptProcessor(2048,1,1),gain=ctx.createGain();gain.gain.value=0;
   capture.current={ctx,stream,source,node,gain};const rate=ctx.sampleRate;
   let chunks:Float32Array[]=[],lead:Float32Array[]=[],samples=0,silence=0,voiced=0,speaking=false;
   const reset=()=>{chunks=[];lead=[];samples=0;silence=0;voiced=0;speaking=false;};
   async function finish(){
    if(working.current||!speaking)return;
    const audio=new Float32Array(samples);let offset=0;for(const c of chunks){audio.set(c,offset);offset+=c.length;}
    const valid=voiced>=rate*.24;reset();if(!valid)return;
    working.current=true;setStatus("processing");setInfo("Traduciendo en el dispositivo…");
    try{const translated=await engine.current!.translate(resample16k(audio,rate),a,b,forcedRef.current);
      if(id!==epoch.current||closed.current)return;setResult(translated);await speak(translated,id);
      if(id===epoch.current&&!closed.current)setInfo("Escuchando. Habla en cualquiera de los dos idiomas.");
    }catch(error){if(id===epoch.current&&!closed.current){
      if(error instanceof Error&&error.message==="LANGUAGE_UNCERTAIN")setInfo("Idioma no identificado. Elige quién habla y repite.");
      else setInfo("No se pudo traducir la frase. Repite o reinicia si el error continúa.");
    }}finally{if(id===epoch.current&&!closed.current){working.current=false;setStatus("listening");reset();}}
   }
   node.onaudioprocess=e=>{
    if(id!==epoch.current||working.current){reset();return;}
    const data=new Float32Array(e.inputBuffer.getChannelData(0));let energy=0;for(const v of data)energy+=v*v;const loud=Math.sqrt(energy/data.length)>.016;
    if(!speaking){lead.push(data);if(lead.length>5)lead.shift();if(!loud)return;speaking=true;chunks=[...lead];samples=chunks.reduce((n,c)=>n+c.length,0);voiced=data.length;silence=0;return;}
    chunks.push(data);samples+=data.length;if(loud){voiced+=data.length;silence=0;}else silence+=data.length;
    if(silence>=rate*.65||samples>=rate*12)void finish();
   };
   source.connect(node);node.connect(gain);gain.connect(ctx.destination);
   setStatus("listening");setInfo("Escuchando. Habla en cualquiera de los dos idiomas.");
  }catch{stream?.getTracks().forEach(t=>t.stop());void ctx?.close().catch(()=>{});if(id===epoch.current&&!closed.current){setStatus("ready");setInfo("No se pudo acceder al micrófono.");}}
 }
 const active=["starting","listening","processing","speaking"].includes(status),loading=status==="loading";
 return <div className="snoop-translator-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}>
  <section className="snoop-translator-panel" role="dialog" aria-modal="true" aria-labelledby="translator-title">
   <div className="flex items-center justify-between gap-2"><h2 id="translator-title">SNOOP · Traductor</h2><button ref={closeButton} aria-label="Cerrar traductor" onClick={onClose}><X size={20}/></button></div>
   <div className="translator-languages"><label>Colaborador<select disabled={active||loading} value={a} onChange={e=>{changePair();setA(e.target.value as Language)}}>{Object.entries(languages).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><ArrowLeftRight size={20}/><label>Socio<select disabled={active||loading} value={b} onChange={e=>{changePair();setB(e.target.value as Language)}}>{Object.entries(languages).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
   <p className="text-xs">Prueba local · Sin API de pago. La primera descarga requiere Internet. Conversación por frases, no simultánea.</p>
   <label className="flex! items-start gap-2"><input type="checkbox" checked={consent} disabled={active||loading} onChange={e=>setConsent(e.target.checked)}/> Acepto descargar los modelos públicos y usar el micrófono durante esta prueba. No se envía la conversación al servidor.</label>
   {!hasVoices&&<p className="text-xs" role="note">Una de las voces locales no está instalada. No se utilizarán voces de red; la traducción seguirá disponible en texto.</p>}
   <p role="status" aria-live="polite" className="text-sm">{info}</p>
   {active&&<label>Idioma de entrada<select value={forced??"auto"} onChange={e=>setForced(e.target.value==="auto"?undefined:e.target.value as Language)}><option value="auto">Automático (experimental)</option><option value={a}>{languages[a]}</option><option value={b}>{languages[b]}</option></select></label>}
   {result&&<div className="translator-result"><small>{languages[result.source]}</small><p>{result.original}</p><hr className="my-3 border-border"/><small>{languages[result.target]}</small><p className="text-lg">{result.translated}</p>{!active&&<button aria-label="Reproducir traducción" onClick={()=>void speak(result,epoch.current)}><Volume2 size={18}/></button>}</div>}
   {status==="ready"?<button className="translator-primary flex items-center justify-center gap-2" onClick={()=>void start()}><Mic size={20}/> Iniciar conversación</button>:active||loading?<button className="flex items-center justify-center gap-2" onClick={stop}><Square size={18}/> Finalizar</button>:<button className="translator-primary" disabled={!consent||a===b} onClick={()=>void prepare()}>Preparar idiomas</button>}
  </section>
 </div>;
}
