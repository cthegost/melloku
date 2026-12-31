import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,rmSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { buildWasm,createWasmRuntime,wasmBuildOptionsFromEnv } from '../src/wasm';
import { WIDE_LINEAR_MEMORY_BYTES,WIDE_LINEAR_INPUT_CAPACITY,WIDE_LINEAR_OUTPUT_CAPACITY,WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE,LINEAR_BUFFER_ACTIVE } from '../src/wasm/linear-buffer';
import type { ExecutionOptions } from '../src/runtime/limits';

const code=`
fn copy(a:f64_array):f64_array{let n=f64_array_length(a);let out=f64_array_new(n);let i=0;while(i<n){f64_array_set(out,i,f64_array_get(a,i));i=i+1;}return out;}
fn second(a:f64_array):f64_array{
 let out=f64_array_new(3);let other=f64_array_new(3);let alias=out;
 f64_array_set(out,0,-0.0);f64_array_set(other,0,9.0);
 f64_array_set(alias,1,f64_array_get(other,0));f64_array_set(a,0,44.0);
 f64_array_set(out,2,f64_array_get(a,0));return alias;
}
fn capacity(a:f64_array):f64_array{
 let n=to_int(f64_array_get(a,0));let out=f64_array_new(n);
 if(n>0){f64_array_set(out,n-1,-1.25);}return out;
}
fn input_last(a:f64_array):f64_array{f64_array_set(a,f64_array_length(a)-1,-9.5);return a;}
fn trap(a:f64_array):f64_array{let out=f64_array_new(2);f64_array_set(out,0,81.0);f64_array_set(out,2,4.0);return out;}
fn read_trap(a:f64_array):f64_array{let out=f64_array_new(1);f64_array_set(out,0,55.0);f64_array_get(out,-1);return out;}
fn huge_trap(a:f64_array):f64_array{let out=f64_array_new(1);f64_array_set(out,9007199254740991,1.0);return out;}
fn text(a:f64_array):f64_array{let out=copy(a);print(5);return out;}
fn numeric(a:f64_array):int{let out=f64_array_new(1);f64_array_set(out,0,12.0);return to_int(f64_array_get(out,0));}
fn write_value(a:f64_array):f64{let out=f64_array_new(1);return f64_array_set(out,0,-0.0);}
fn main():int {let out=f64_array_new(2);f64_array_set(out,0,3.0);return to_int(f64_array_get(out,0));}`;
const ir=lower(compile(code,'wide.mku'));
const settings={controlFlow:'structured',meter:'inline',depth:'inline',loop:'proved'}as const;
function capture(opts:ExecutionOptions={},callback:(text:string)=>void=()=>{},mode:'host'|'linear'|'linear-wide'='linear-wide'){
 const artifact=buildWasm(ir,{...settings,buffer:mode}),native=WebAssembly.Instance;
 let memory:WebAssembly.Memory|undefined;
 const counts:Record<string,number>={};let inputActive=0,outputActive=0;
 WebAssembly.Instance=new Proxy(native,{construct(target,[module,imports]){
  const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([k,fn])=>[k,(...args:number[])=>{
   counts[k]=(counts[k]??0)+1;
   const result=(fn as (...args:number[])=>number)(...args);
   if(memory){const header=new DataView(memory.buffer);inputActive=Math.max(inputActive,header.getUint32(LINEAR_BUFFER_ACTIVE,true));outputActive=Math.max(outputActive,header.getUint32(WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE,true));}
   return result;
  }]));
  const i=new target(module,{...imports,vibe});memory=i.exports.vibe_buffer as WebAssembly.Memory;
  return i;
 }});
 let vm:ReturnType<typeof createWasmRuntime>;try{vm=createWasmRuntime(artifact,callback,undefined,opts);}finally{WebAssembly.Instance=native;}
 if(mode==='linear-wide'){
  assert.equal(memory!.buffer.byteLength,WIDE_LINEAR_MEMORY_BYTES);assert.throws(()=>memory!.grow(1),RangeError);
 }
 return {vm,artifact,counts,memory,active:()=>[inputActive,outputActive],wipe:()=>assert.ok(new Uint8Array(memory!.buffer).every(b=>b===0))};
}
test('wide private slots retain aliases, independent arrays, IEEE values and guest allocation zeroing in all lowering modes',()=>{
 const input=Float64Array.of(99,-0,NaN,Infinity,-Infinity,Number.MIN_VALUE,Number.MAX_VALUE,100).subarray(1,7);
 for(const controlFlow of ['dispatch','structured']as const)for(const meter of ['host','inline']as const)for(const depth of ['host','inline']as const){
  const vm=createWasmRuntime(buildWasm(ir,{controlFlow,meter,depth,buffer:'linear-wide',loop:'proved'}),()=>{});
  assert.deepEqual(vm.callF64ArrayResult('copy',input),input);
  assert.ok(Object.is(vm.callF64Array('write_value',input),-0));
  const result=vm.callF64ArrayResult('second',input);assert.deepEqual(result,Float64Array.of(-0,9,44));
  result[1]=0;assert.deepEqual(vm.callF64ArrayResult('second',input),Float64Array.of(-0,9,44));
  assert.ok(Object.is(input[0],-0));assert.equal(input[2],Infinity);
  assert.equal(vm.callF64Array('numeric',input),12);assert.equal(vm.runMain(),3);
  assert.deepEqual(vm.callF64ArrayResult('capacity',Float64Array.of(3)),Float64Array.of(0,0,-1.25));
 }
});
test('bounded slots, exact host fallback and fixed memory at both capacity boundaries',()=>{
 for(const size of [0,1,8188,8189,40956,WIDE_LINEAR_INPUT_CAPACITY+1,1_000_000]){
  const r=capture({maxOutputBytes:size*8}),a=new Float64Array(size);if(size)a[size-1]=13;
  if(size){
   const b=r.vm.callF64ArrayResult('input_last',a);
   assert.equal(b.length,a.length);assert.equal(b[b.length-1],-9.5);assert.equal(a[a.length-1],13);
   assert.equal(r.counts.f64_array_set??0,size<=WIDE_LINEAR_INPUT_CAPACITY?0:1);
  }else assert.throws(()=>r.vm.callF64ArrayResult('input_last',a),/out of bounds \(length 0\)/);
  r.wipe();
 }
 for(const size of [0,1,8191,WIDE_LINEAR_OUTPUT_CAPACITY,WIDE_LINEAR_OUTPUT_CAPACITY+1,1_000_000]){
  const r=capture({maxOutputBytes:size*8}),v=r.vm.callF64ArrayResult('capacity',Float64Array.of(size));
  assert.equal(v.length,size);
  if(size)assert.equal(v[size-1],-1.25);
  assert.ok(v.subarray(0,Math.max(0,size-1)).every(x=>x===0));
  assert.equal(r.counts.f64_array_set??0,size>WIDE_LINEAR_OUTPUT_CAPACITY?1:0);
  assert.deepEqual(r.active(),[1,size<=WIDE_LINEAR_OUTPUT_CAPACITY?size+1:0]);r.wipe();
 }
});
test('exact source errors, allocation/copy-out/fuel/output limits and error cleanup',()=>{
 const input=Float64Array.of(1.25,2.5);
 function result(opt:ExecutionOptions,fn:string,mode:'host'|'linear-wide'){
  let output='';const r=capture(opt,s=>output+=s,mode);
  try{return {value:r.vm.callF64ArrayResult(fn,input),output};}
  catch(e){return {error:(e as Error).message,output};}
  finally{if(mode==='linear-wide')r.wipe();}
 }
 for(const n of [0,31,32,63,64,95,96,97,128])assert.deepEqual(result({maxAllocationBytes:n},'copy','linear-wide'),result({maxAllocationBytes:n},'copy','host'));
 for(const n of [0,15,16,17,18])assert.deepEqual(result({maxOutputBytes:n},'text','linear-wide'),result({maxOutputBytes:n},'text','host'));
 for(let n=0;n<23;n++)assert.deepEqual(result({maxSteps:n},'copy','linear-wide'),result({maxSteps:n},'copy','host'));
 for(const fn of ['trap','read_trap','huge_trap']){
  const r=result({},fn,'linear-wide');assert.match(r.error!,/wide\.mku:.*out of bounds/);assert.deepEqual(r,result({},fn,'host'));
 }
 assert.deepEqual(result({maxAllocationBytes:96,maxOutputBytes:16},'copy','linear-wide').value,input);
 assert.match(result({maxAllocationBytes:95},'copy','linear-wide').error!,/allocation limit/);
 assert.match(result({maxOutputBytes:15},'copy','linear-wide').error!,/output limit/);
});
test('no host get/set in quiet copy, active and unusual inputs fall back; unrelated handles remain host-side',()=>{
 const a=Float64Array.from({length:40960},(_,i)=>i/8);
 // Output capacity is independent of input capacity: choose 8192 here.
 const small=a.subarray(0,8192);
 for(const options of [{},{signal:new AbortController().signal},{timeoutMs:10000},{cancelFlag:new Int32Array(new SharedArrayBuffer(4))}]){
  const r=capture(options),active=Object.keys(options).length>0;
  assert.deepEqual(r.vm.callF64ArrayResult('copy',small),small);
  assert.equal(r.counts.f64_array_get??0,active?small.length:0);
  assert.equal(r.counts.f64_array_set??0,active?small.length:0);
  assert.equal(r.counts.step_v1??0,active?small.length*3+5:0);
  assert.deepEqual(r.active(),active?[0,0]:[1,8193]);r.wipe();
 }
 const r=capture();assert.deepEqual(r.vm.callF64ArrayResult('second',Float64Array.of(1)),Float64Array.of(-0,9,44));
 assert.equal(r.counts.f64_array_set,1);assert.equal(r.counts.f64_array_get,1);r.wipe();
 const fallback=capture();class Sub extends Float64Array{}
 assert.deepEqual(fallback.vm.callF64ArrayResult('copy',new Sub([1.5,2.5])),Float64Array.of(1.5,2.5));
 assert.equal(fallback.counts.f64_array_get,2);assert.equal(fallback.counts.f64_array_set,2);
 assert.throws(()=>fallback.vm.callF64ArrayResult('copy',new Float64Array(new SharedArrayBuffer(8))),/shared memory/);
 const dead=Float64Array.of(1);structuredClone(dead.buffer,{transfer:[dead.buffer]});assert.throws(()=>fallback.vm.callF64ArrayResult('copy',dead),TypeError);fallback.wipe();
});
test('private slots scrub on reuse, copy-out failure, callback error and reentry; active cancellation remains',()=>{
 let cb=()=>{};const r=capture({},()=>cb());
 for(let i=0;i<200;i++){
  const a=Float64Array.of(i+.5,2.5);if(i%10===0)assert.throws(()=>r.vm.callF64ArrayResult('trap',a),/out of bounds/);
  const old=r.vm.callF64ArrayResult('copy',a);assert.deepEqual(old,a);r.wipe();
  old[0]=0;assert.equal(a[0],i+.5);
 }
 cb=()=>r.vm.callF64ArrayResult('copy',Float64Array.of(1));assert.throws(()=>r.vm.callF64ArrayResult('text',Float64Array.of(1)),/Reentrant/);r.wipe();cb=()=>{};
 assert.deepEqual(r.vm.callF64ArrayResult('copy',Float64Array.of(7)),Float64Array.of(7));r.wipe();
 const limited=capture({maxOutputBytes:15});assert.throws(()=>limited.vm.callF64ArrayResult('copy',Float64Array.of(1,2)),/output limit/);limited.wipe();
 assert.equal(limited.vm.callF64Array('numeric',Float64Array.of(1)),12);limited.wipe();
 const c=new AbortController(),active=capture({signal:c.signal},()=>c.abort());
 assert.throws(()=>active.vm.callF64ArrayResult('text',Float64Array.of(2)),/Execution cancelled/);active.wipe();
 assert.throws(()=>capture({timeoutMs:0}).vm.callF64ArrayResult('copy',Float64Array.of(1)),/deadline exceeded/);
});
test('live worker cancellation in a guest output-writing loop with wide artifact',async()=>{
 const code='fn hold(a:f64_array):f64_array{let out=f64_array_new(1);print(1);while(true){f64_array_set(out,0,1.0);}return out;}fn main():int{return 0;}';
 const flag=new Int32Array(new SharedArrayBuffer(4));
 const script=`const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear-wide',depth:'inline',loop:'proved'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64ArrayResult('hold',Float64Array.of(7));parentPort.postMessage('returned');}
 catch(e){parentPort.postMessage(e.message);}`;
 const worker=new Worker(script,{eval:true,workerData:{root:resolve('dist/src'),code,flag:flag.buffer}});
 try{await new Promise<void>((ok,fail)=>{
   let started=false;const timer=setTimeout(()=>fail(new Error('worker timeout')),8000);
   worker.on('error',e=>{clearTimeout(timer);fail(e);});
   worker.on('message',m=>{if(m==='started'){started=true;setTimeout(()=>Atomics.store(flag,0,1),10);}
    else{clearTimeout(timer);try{assert.ok(started);assert.match(m,/Execution cancelled/);ok();}catch(e){fail(e);}}});
 });}finally{await worker.terminate();}
});
test('opt-in CLI, portable typed bulk, no-array default unchanged, mismatched layout rejected',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-wide-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/roi-overlap-batch.mku'),dest=join(root,'pack');
 try{
  assert.deepEqual(wasmBuildOptionsFromEnv({MELLOKU_WASM_BUFFER:'linear-wide'}),{buffer:'linear-wide'});
  assert.throws(()=>wasmBuildOptionsFromEnv({MELLOKU_WASM_BUFFER:'linear-wide',VIBE_WASM_BUFFER:'linear'}),/Conflicting/);
  const c=spawnSync(process.execPath,[cli,'build-wasm',src,dest],{encoding:'utf8',timeout:15000,env:{...process.env,MELLOKU_WASM_BUFFER:'linear-wide',MELLOKU_WASM_METER:'inline',MELLOKU_WASM_DEPTH:'inline',MELLOKU_WASM_CONTROL_FLOW:'structured'}});assert.equal(c.status,0,c.stderr);
  const meta=JSON.parse(readFileSync(join(dest,'program.json'),'utf8'));assert.equal(meta.wideLinearBuffer,true);
  const run=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);
  const bulk=spawnSync(process.execPath,['-e',`const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64ArrayResult('roi_overlap_batch',Float64Array.of(0,0,2,2,0,0,1,1))[0])`],{cwd:dest,encoding:'utf8'});assert.equal(bulk.status,0,bulk.stderr);assert.equal(bulk.stdout,'0.25\n');
  const empty=lower(compile('fn main():int{return 1;}'));assert.deepEqual(buildWasm(empty),buildWasm(empty,{buffer:'linear-wide'}));
  const a=buildWasm(ir,{buffer:'linear-wide'});assert.throws(()=>createWasmRuntime({...a,wideLinearBuffer:undefined},()=>{}),/private buffer memory/);
  assert.throws(()=>createWasmRuntime({...a,linearBuffer:undefined},()=>{}),/wide buffer layout/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('previous pure read-only proof extends only to the actual bound, exact fuel and IEEE order',()=>{
 const prog=lower(compile(readFileSync('examples/f64-array-rms.mku','utf8'),'wide-rms.mku'));
 const a=buildWasm(prog,{...settings,buffer:'linear-wide',countHot:true});
 assert.equal(a.provenLoops?.length,1);
 for(const len of [0,8188,8189,40956,40957]){
  const input=new Float64Array(len).fill(.25),counts:Record<string,number>={};let memory:WebAssembly.Memory|undefined;
  const native=WebAssembly.Instance;
  WebAssembly.Instance=new Proxy(native,{construct(target,[module,imports]){
   const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([k,fn])=>[k,(...args:number[])=>{
    const key=k==='hot_probe'?'hot_'+args[0]:k;counts[key]=(counts[key]??0)+1;return (fn as (...args:number[])=>number)(...args);
   }]));
   const i=new target(module,{...imports,vibe});memory=i.exports.vibe_buffer as WebAssembly.Memory;return i;
  }});
  let vm:ReturnType<typeof createWasmRuntime>;try{vm=createWasmRuntime(a,()=>{});}finally{WebAssembly.Instance=native;}
  const val=vm.callF64Array('rms',input);
  assert.ok(Object.is(val,len>0 ? .25 : 0));assert.equal(counts.hot_6??0,len>0&&len<=WIDE_LINEAR_INPUT_CAPACITY?1:0);
  assert.ok(new Uint8Array(memory!.buffer).every(b=>b===0));
  for(const steps of [Math.max(0,len*5+4),len*5+5,len*5+6]){
   const run=(loop:'checked'|'proved')=>{
    const vm=createWasmRuntime(buildWasm(prog,{...settings,loop,buffer:'linear-wide'}),()=>{},undefined,{maxSteps:steps});
    try{return {v:vm.callF64Array('rms',input)};}catch(e){return {err:(e as Error).message};}
   };
   assert.deepEqual(run('proved'),run('checked'));
  }
 }
});
