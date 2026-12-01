// Install only the pinned prebuilt browser distribution, not a new app dependency.
// npm registry verifies package integrity during pack. No install scripts.
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,cpSync,readdirSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
const temp=mkdtempSync(join(tmpdir(),"snoop-translator-"));
const output=resolve("public/translator-runtime");
try{
 const archive=execFileSync("npm",["pack","@huggingface/transformers@3.8.1","--ignore-scripts","--silent"],{cwd:temp,encoding:"utf8"}).trim().split("\n").at(-1);
 execFileSync("tar",["-xzf",archive],{cwd:temp});
 const dist=join(temp,"package","dist");
 mkdirSync(output,{recursive:true});
 for(const name of readdirSync(dist))if(/\.(?:js|mjs|wasm)$/.test(name))cpSync(join(dist,name),join(output,name));
 for(const name of ["LICENSE","LICENSE.txt","NOTICE"])if(existsSync(join(temp,"package",name)))cpSync(join(temp,"package",name),join(output,name));
 if(!existsSync(join(output,"transformers.min.js")))throw Error("Pinned self-contained browser bundle missing");
 if(!readdirSync(output).some(n=>n.endsWith(".wasm")))throw Error("Pinned WASM distribution missing");
 console.log("Prepared pinned local translator browser runtime.");
}finally{rmSync(temp,{recursive:true,force:true});}
