'use strict';
// Diagnostic mode only. Each probe is emitted immediately before its hot
// instruction group in actual WASM. Timing runs disable all probes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const p=path.join(__dirname,'../examples/f64-array-rms.mku'),ir=lower(compile(fs.readFileSync(p,'utf8'),p));
const mode=process.argv[2]||'lab06-quiet',active=mode.endsWith('active'),fast=mode.startsWith('lab07-')&&!active;
const input=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
const opts={maxSteps:30000,...(active?{signal:new AbortController().signal}:{})};
const art=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:mode.startsWith('lab07-')?'proved':'checked',countHot:true});
const counts={},categories=['source-step group','checked-int inline arithmetic guard','linear f64-array get guard','inline depth enter/exit pair','f64 arithmetic','linear length guard','proven fast-loop taken','proof direct linear load','proof inlined leaf'];
const Instance=WebAssembly.Instance;let mem,fuel=null;
WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
 const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([name,fn])=>[name,(...args)=>{
 const key=name==='hot_probe'?categories[args[0]]:name;counts[key]=(counts[key]??0)+1;
 if(name==='f64_sqrt')fuel=String(new DataView(mem.buffer).getBigUint64(8,true));
 return fn(...args);}]));
 const instance=new target(module,{...imports,vibe});mem=instance.exports.vibe_meter;return instance;
}});
let vm;try{vm=createWasmRuntime(art,()=>{},undefined,opts);}finally{WebAssembly.Instance=Instance;}
const value=vm.callF64Array('rms',input);assert.equal(value,0.57739826868975);
assert.equal(counts['source-step group'],fast?5:20486);assert.equal(counts['checked-int inline arithmetic guard']??0,fast?0:4096);assert.equal(counts['linear f64-array get guard']??0,fast?0:4096);assert.equal(counts['inline depth enter/exit pair']??0,fast?0:4096);assert.equal(counts['proven fast-loop taken']??0,fast?1:0);assert.equal(counts['proof direct linear load']??0,fast?4096:0);assert.equal(counts['proof inlined leaf']??0,fast?4096:0);assert.equal(counts['f64 arithmetic'],8193);
assert.equal(fuel,active?'0':'9514');assert.ok(new Uint8Array(mem.buffer).every(x=>x===0));
console.log(JSON.stringify({mode,count:4096,value,counts,logicalFuelDebits:20486,fuelAtSqrt:fuel,scope:'Instrumented actual WASM instruction-group counts, no elapsed-time claims; quiet checked path source step flag load plus 2 i64 loads + i64 store; proved loop debits exact 20481 at guarded entry then only 5 source steps outside; direct loads/leaf f64 operations and exact value unchanged. Hot profiles separate from benchmark.'},null,2));
