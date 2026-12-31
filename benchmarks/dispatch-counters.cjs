'use strict';
// Exact import call counters, not a timing run. The optional probe changes the
// measured artifact on purpose; never benchmark with it enabled.
const fs=require('node:fs'),path=require('node:path');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const p=path.join(__dirname,'../examples/f64-array-rms.mku'),ir=lower(compile(fs.readFileSync(p,'utf8'),p));
const mode=process.argv[2]||'dispatch',art=buildWasm(ir,{controlFlow:mode,countDispatch:true}),counts={};
const Instance=WebAssembly.Instance;
WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
 const wrapped={...imports,vibe:Object.fromEntries(Object.entries(imports.vibe).map(([name,fn])=>[name,(...args)=>{counts[name]=(counts[name]||0)+1;return fn(...args);}]))};
 return new target(module,wrapped);
}});
let vm;try{vm=createWasmRuntime(art,()=>{});}finally{WebAssembly.Instance=Instance;}
const data=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
const value=vm.callF64Array('rms',data);
let sum=0;for(const x of data)sum+=x*x;
require('node:assert/strict').equal(value,Math.sqrt(sum/data.length));
console.log(JSON.stringify({mode,workload:'one 4096-sample RMS via callF64Array with private snapshot; instrumented, no timing',value,counts,functions:ir.functions.map(f=>({name:f.name,instructions:f.code.length,locals:f.locals.length})),wasmBytesWithProbe:art.bytes.length},null,2));
