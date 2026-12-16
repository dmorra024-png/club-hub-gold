/** Local-only translator protocol. No SNOOP API, account or voice-agent dependency. */
export const languages={es:"Español",en:"English",de:"Deutsch",it:"Italiano",fr:"Français"} as const;
export type Language=keyof typeof languages;
export const supported=(v:unknown):v is Language=>typeof v==="string"&&Object.hasOwn(languages,v);
export function directions(a:Language,b:Language):string[]{
 if(a===b)throw Error("SAME_LANGUAGE");
 return a==="en"||b==="en"?[a+"-"+b,b+"-"+a]:[a+"-en","en-"+b,b+"-en","en-"+a];
}
export type Transcript={source:Language;target:Language;original:string};
export type Translation=Transcript&{translated:string;review?:boolean;timing?:{recognitionMs:number;translationMs:number}};
export type LocalEngine={
 prepare(a:Language,b:Language,onProgress:(value:string)=>void):Promise<void>;
 translate(audio:Float32Array,a:Language,b:Language,forced?:Language,onTranscript?:(value:Transcript)=>void):Promise<Translation>;
 translateText(text:string,a:Language,b:Language,source:Language):Promise<Translation>;
 dispose():void;
};
export function localVoice(voices:readonly SpeechSynthesisVoice[],language:Language){
 return voices.find(v=>v.localService===true&&v.lang.toLowerCase().split(/[-_]/)[0]===language)??null;
}
export function otherLanguage(source:Language,a:Language,b:Language){
 if(source===a&&a!==b)return b;
 if(source===b&&a!==b)return a;
 throw Error("LANGUAGE_UNCERTAIN");
}
export function resample16k(audio:Float32Array,rate:number){
 if(!Number.isFinite(rate)||rate<16000||rate>192000)throw Error("AUDIO_RATE");
 if(rate===16000)return audio;
 const step=rate/16000,out=new Float32Array(Math.floor(audio.length/step));
 for(let i=0;i<out.length;i++){
   const start=Math.floor(i*step),end=Math.min(audio.length,Math.floor((i+1)*step));
   let sum=0;for(let j=start;j<end;j++)sum+=audio[j];
   out[i]=sum/Math.max(1,end-start);
 }
 return out;
}
