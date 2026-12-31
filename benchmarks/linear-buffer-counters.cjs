'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const {LINEAR_BUFFER_ACTIVE,LINEAR_BUFFER_LENGTH,LINEAR_BUFFER_CAPACITY}=require('../dist/src/wasm/linear-buffer');
const p=path.join(__dirname,'../examples/f64-array-rms.mku'),ir=lower(compile(fs.readFileSync(p,'utf8'),p));
const mode=process.argv[2]||'lab04-quiet',linear=mode.startsWith('lab05-'),active=mode.endsWith('active');
const data=Float64Array.from({length:mode==='lab05-oversized'?LINEAR_BUFFER_CAPACITY+1:4096},(_,i)=>(i%513-256)/256);
const options={maxSteps:100000,...(active?{signal:new AbortController().signal}:{})};
const art=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:linear?'linear':'host'}),counts={};
let memory,flagAtSqrt=null,lenAtSqrt=null,fuelAtSqrt=null;
const Instance=WebAssembly.Instance;
WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
 const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([name,fn])=>[name,(...args)=>{
 counts[name]=(counts[name]||0)+1;
 if(name==='f64_sqrt'&&memory){const v=new DataView(memory.buffer);flagAtSqrt=v.getUint32(LINEAR_BUFFER_ACTIVE,true);lenAtSqrt=v.getUint32(LINEAR_BUFFER_LENGTH,true);fuelAtSqrt=String(v.getBigUint64(8,true));}
 return fn(...args);}]));
 const instance=new target(module,{...imports,vibe});memory=instance.exports.vibe_meter;return instance;
}});
let vm;try{vm=createWasmRuntime(art,()=>{},undefined,options);}finally{WebAssembly.Instance=Instance;}
const value=vm.callF64Array('rms',data);let sum=0;for(const x of data)sum+=x*x;
assert.equal(value,Math.sqrt(sum/data.length));
const fast=linear&&!active&&data.length<=LINEAR_BUFFER_CAPACITY,steps=data.length*5+6;
assert.equal(counts.f64_array_get??0,fast?0:data.length);assert.equal(counts.f64_array_length??0,fast?0:1);
assert.equal(counts.step_v1??0,active?steps:0);assert.equal(fuelAtSqrt,active?'0':String(options.maxSteps-steps));
assert.equal(flagAtSqrt,Number(fast));assert.equal(lenAtSqrt,fast?data.length:0);
assert.equal(counts.enter,data.length);assert.equal(counts.exit,data.length);
const scrubbed=new Uint8Array(memory.buffer).every(x=>x===0);assert.ok(scrubbed);
console.log(JSON.stringify({mode,count:data.length,value,counts,logicalSourceSteps:steps,maxSteps:options.maxSteps,flagAtSqrt,lenAtSqrt,fuelAtSqrt,scrubbed,wasmBytes:art.bytes.length,fixedMemoryBytes:memory.buffer.byteLength},null,2));
