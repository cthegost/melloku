'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const {INLINE_DEPTH_OFFSET,LINEAR_BUFFER_ACTIVE}=require('../dist/src/wasm/linear-buffer');
const p=path.join(__dirname,'../examples/f64-array-rms.mku'),ir=lower(compile(fs.readFileSync(p,'utf8'),p));
const mode=process.argv[2]||'lab05-quiet',inline=mode.startsWith('lab06-'),active=mode.endsWith('active');
const data=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256),options={maxSteps:30000,...(active?{signal:new AbortController().signal}:{})};
const art=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear',depth:inline?'inline':'host'}),counts={};
let memory,depthAtSqrt=null,depthMaxAtStep=0,flagAtSqrt=null,fuelAtSqrt=null;
const Instance=WebAssembly.Instance;
WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
 const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([name,fn])=>[name,(...args)=>{
 counts[name]=(counts[name]||0)+1;
 const v=memory?new DataView(memory.buffer):null;
 if(name==='f64_sqrt'&&v){depthAtSqrt=v.getUint32(INLINE_DEPTH_OFFSET,true);flagAtSqrt=v.getUint32(LINEAR_BUFFER_ACTIVE,true);fuelAtSqrt=String(v.getBigUint64(8,true));}
 if(name==='step_v1'&&v)depthMaxAtStep=Math.max(depthMaxAtStep,v.getUint32(INLINE_DEPTH_OFFSET,true));
 return fn(...args);}]));
 const instance=new target(module,{...imports,vibe});memory=instance.exports.vibe_meter;return instance;
}});
let vm;try{vm=createWasmRuntime(art,()=>{},undefined,options);}finally{WebAssembly.Instance=Instance;}
const value=vm.callF64Array('rms',data);let sum=0;for(const x of data)sum+=x*x;
assert.equal(value,Math.sqrt(sum/data.length));
assert.equal(counts.f64_array_get??0,active?4096:0);assert.equal(counts.f64_array_length??0,active?1:0);
assert.equal(counts.step_v1??0,active?20486:0);assert.equal(fuelAtSqrt,active?'0':'9514');
assert.equal(counts.enter??0,inline?0:4096);assert.equal(counts.exit??0,inline?0:4096);
assert.equal(depthAtSqrt,inline?1:0);if(active&&inline)assert.equal(depthMaxAtStep,2);
assert.equal(flagAtSqrt,active?0:1);assert.ok(new Uint8Array(memory.buffer).every(x=>x===0));
console.log(JSON.stringify({mode,count:data.length,value,counts,logicalSourceSteps:20486,depthAtSqrt,depthMaxAtStep,flagAtSqrt,fuelAtSqrt,scrubbed:true,wasmBytes:art.bytes.length,fixedMemoryBytes:memory.buffer.byteLength},null,2));
