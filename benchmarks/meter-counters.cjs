'use strict';
// Exact import counts plus inspection of the private counter just before sqrt.
// This is an instrumented diagnostic, never a timing run.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const p=path.join(__dirname,'../examples/f64-array-rms.mku'),ir=lower(compile(fs.readFileSync(p,'utf8'),p)),data=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
const mode=process.argv[2]||'host',meter=mode==='host'?'host':'inline',active=mode==='inline-active',options={maxSteps:30000,...(active?{signal:new AbortController().signal}:{})};
const art=buildWasm(ir,{controlFlow:'structured',meter}),counts={};let memory,sqrtFlag=null,sqrtFuel=null;
const Instance=WebAssembly.Instance;
WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
 const wrapped={...imports,vibe:Object.fromEntries(Object.entries(imports.vibe).map(([name,fn])=>[name,(...args)=>{
 counts[name]=(counts[name]||0)+1;
 if(name==='f64_sqrt'&&memory){const v=new DataView(memory.buffer);sqrtFlag=v.getUint32(0,true);sqrtFuel=String(v.getBigUint64(8,true));}
 return fn(...args);}]))};
 const instance=new target(module,wrapped);memory=instance.exports.vibe_meter;return instance;
}});
let vm;try{vm=createWasmRuntime(art,()=>{},undefined,options);}finally{WebAssembly.Instance=Instance;}
const value=vm.callF64Array('rms',data);let sum=0;for(const x of data)sum+=x*x;
assert.equal(value,Math.sqrt(sum/data.length));
if(mode==='inline-quiet'){assert.equal(sqrtFlag,1);assert.equal(sqrtFuel,String(30000-20486));assert.equal(counts.step_v1??0,0);}
else {assert.equal(counts.step_v1,20486);if(active){assert.equal(sqrtFlag,0);assert.equal(sqrtFuel,'0');}}
const after=memory?new DataView(memory.buffer):null;if(after){assert.equal(after.getUint32(0,true),0);assert.equal(after.getBigUint64(8,true),0n);}
console.log(JSON.stringify({mode,workload:'exact one RMS batch of 4096 samples; instrumented, no timing',value,counts,maxSteps:30000,sqrtFlag,sqrtFuel,remainingAtSqrt:mode==='inline-quiet'?Number(sqrtFuel):null,resetAfter:after?{flag:after.getUint32(0,true),fuel:String(after.getBigUint64(8,true))}:null,wasmBytes:art.bytes.length},null,2));
