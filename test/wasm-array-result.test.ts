import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,rmSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { ExecutionBudget } from '../src/runtime/limits';
import type { Location } from '../src/compiler/diagnostics';

const code=`
fn pass(a:f64_array):f64_array{return a;}
fn mutate(a:f64_array):f64_array{f64_array_set(a,0,-0.0);f64_array_set(a,1,1.0/0.0);f64_array_set(a,2,0.0/0.0);return a;}
fn copy_guest(a:f64_array):f64_array{let n=f64_array_length(a);let out=f64_array_new(n);let i=0;while(i<n){f64_array_set(out,i,f64_array_get(a,i));i=i+1;}return out;}
fn text(a:f64_array):f64_array{print(5);return a;}
fn length(a:f64_array):int{return f64_array_length(a);}
fn trap(a:f64_array):f64_array{f64_array_get(a,-1);return a;}
fn main():int{return 0;}`;
const ir=lower(compile(code,'bulk-result.mku'));
const settings={controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:'proved'}as const;
test('typed copy-out is independent for returned input aliases and guest-created arrays in every prior mode',()=>{
 for(const controlFlow of ['dispatch','structured']as const)for(const meter of ['host','inline']as const)for(const buffer of ['host','linear']as const)for(const depth of ['host','inline']as const){
  const art=buildWasm(ir,{controlFlow,meter,buffer,depth,loop:'proved'}),vm=createWasmRuntime(art,()=>{});
  const input=Float64Array.of(99,1,2,3,100).subarray(1,4),res=vm.callF64ArrayResult('mutate',input);
  assert.ok(res instanceof Float64Array);assert.ok(Object.is(res[0],-0));assert.equal(res[1],Infinity);assert.ok(Number.isNaN(res[2]));assert.deepEqual([...input],[1,2,3]);
  assert.notEqual(res.buffer,input.buffer);res[0]=91;
  const again=vm.callF64ArrayResult('pass',input);assert.deepEqual([...again],[1,2,3]);
  const out=vm.callF64ArrayResult('copy_guest',Float64Array.of(-0,NaN,Infinity,-Infinity,Number.MIN_VALUE,Number.MAX_VALUE));
  assert.ok(Object.is(out[0],-0));assert.ok(Number.isNaN(out[1]));assert.equal(out[2],Infinity);assert.equal(out[3],-Infinity);assert.equal(out[4],Number.MIN_VALUE);assert.equal(out[5],Number.MAX_VALUE);
  assert.equal(again[0],1);assert.equal(vm.runMain(),0);assert.equal(vm.callF64Array('length',input),3);
 }
});
test('exact copy-out allocation, raw binary output in same output budget, source fuel unchanged',()=>{
 const art=buildWasm(ir,settings),a=Float64Array.of(1.5,2.5);
 const rt=(opts:{maxAllocationBytes?:number;maxOutputBytes?:number;maxSteps?:number})=>createWasmRuntime(art,()=>{},undefined,opts);
 assert.throws(()=>rt({maxAllocationBytes:63}).callF64ArrayResult('pass',a),/bulk-result\.mku:.*Execution allocation limit exceeded/);
 assert.deepEqual(rt({maxAllocationBytes:64,maxOutputBytes:16,maxSteps:1}).callF64ArrayResult('pass',a),a);
 assert.throws(()=>rt({maxAllocationBytes:95}).callF64ArrayResult('copy_guest',a),/Execution allocation limit exceeded/);
 assert.deepEqual(rt({maxAllocationBytes:96,maxOutputBytes:16}).callF64ArrayResult('copy_guest',a),a);
 assert.throws(()=>rt({maxOutputBytes:15}).callF64ArrayResult('pass',a),/bulk-result\.mku:.*Execution output limit exceeded/);
 assert.throws(()=>rt({maxSteps:0}).callF64ArrayResult('pass',a),/Execution step limit exceeded/);
 assert.deepEqual(rt({maxAllocationBytes:32,maxOutputBytes:0}).callF64ArrayResult('pass',new Float64Array(0)),new Float64Array(0));
 let printed='';let vm=createWasmRuntime(art,s=>printed+=s,undefined,{maxOutputBytes:17});
 assert.throws(()=>vm.callF64ArrayResult('text',a),/Execution output limit exceeded/);assert.equal(printed,'5\n');
 printed='';vm=createWasmRuntime(art,s=>printed+=s,undefined,{maxOutputBytes:18});
 assert.deepEqual(vm.callF64ArrayResult('text',a),a);assert.equal(printed,'5\n');
});
test('fresh snapshots and memory wipe after return/trap, rejected handles and reentry',()=>{
 const art=buildWasm(ir,settings),orig=WebAssembly.Instance;let mem:WebAssembly.Memory|undefined;
 WebAssembly.Instance=new Proxy(orig,{construct(target,[module,imports]){
  const i=new target(module,imports);mem=i.exports.vibe_buffer as WebAssembly.Memory;return i;
 }});
 let callback=()=>{},vm:ReturnType<typeof createWasmRuntime>;
 try{vm=createWasmRuntime(art,()=>callback());}finally{WebAssembly.Instance=orig;}
 for(let i=0;i<1000;i++){
  const a=Float64Array.of(i+.5,2.5);
  if(i%20===0)assert.throws(()=>vm.callF64ArrayResult('trap',a),/out of bounds/);
  const out=vm.callF64ArrayResult('pass',a);assert.deepEqual(out,a);
  assert.ok(new Uint8Array(mem!.buffer).every(x=>x===0));out[0]=-1;assert.equal(a[0],i+.5);
 }
 callback=()=>vm.callF64ArrayResult('pass',Float64Array.of(1));assert.throws(()=>vm.callF64ArrayResult('text',Float64Array.of(1)),/Reentrant/);callback=()=>{};
 assert.deepEqual(vm.callF64ArrayResult('pass',Float64Array.of(1.25)),Float64Array.of(1.25));
 assert.ok(new Uint8Array(mem!.buffer).every(x=>x===0));
 const lie=buildWasm(lower(compile('fn fake(a:f64_array):int{return 999;}fn main():int{return 0;}','bad-handle.mku')));
 const forged={...lie,functions:lie.functions!.map(f=>f.name==='fake'?{...f,result:'f64_array'}:f)};
 assert.throws(()=>createWasmRuntime(forged,()=>{}).callF64ArrayResult('fake',new Float64Array(1)),/bad-handle\.mku:.*Invalid WASM f64_array result/);
});
test('typed signature and input validation, old numeric APIs still reject array returns',()=>{
 const vm=createWasmRuntime(buildWasm(ir,settings),()=>{}),a=Float64Array.of(1);
 assert.throws(()=>vm.callF64ArrayResult('length',a),/No exported f64_array -> f64_array/);
 assert.throws(()=>vm.callF64Array('pass',a),/No exported f64_array -> numeric/);
 assert.throws(()=>vm.callNumeric('pass',[0]),/No exported numeric/);
 assert.throws(()=>vm.callInt('pass',[0]),/No exported int/);
 assert.throws(()=>vm.callF64ArrayResult('pass',new Float32Array(2)as unknown as Float64Array),/requires Float64Array/);
 assert.throws(()=>vm.callF64ArrayResult('pass',new Float64Array(new SharedArrayBuffer(8))),/shared memory/);
 assert.throws(()=>vm.callF64ArrayResult('pass',new Float64Array(1000001)),/requires Float64Array/);
 const dead=Float64Array.of(1);structuredClone(dead.buffer,{transfer:[dead.buffer]});assert.throws(()=>vm.callF64ArrayResult('pass',dead),TypeError);
 assert.equal(vm.callF64Array('length',a),1);
});
test('active signal and output-copy cancellation preserve checks; worker cancellation during guest loop',async()=>{
 const art=buildWasm(ir,settings),a=Float64Array.of(1,2);
 for(const opts of [{signal:AbortSignal.abort()},{timeoutMs:0},{cancelFlag:new Int32Array(new SharedArrayBuffer(4))}]){
  if(opts.cancelFlag)Atomics.store(opts.cancelFlag,0,1);
  assert.throws(()=>createWasmRuntime(art,()=>{},undefined,opts).callF64ArrayResult('pass',a),/Execution (cancelled|deadline exceeded)/);
 }
 const controller=new AbortController(),vm=createWasmRuntime(art,()=>controller.abort(),undefined,{signal:controller.signal});
 assert.throws(()=>vm.callF64ArrayResult('text',a),/Execution cancelled/);
 const code='fn hold(a:f64_array):f64_array{print(1);let i=0;while(true){i=i+1;}return a;}fn main():int{return 0;}';
 const flag=new Int32Array(new SharedArrayBuffer(4));
 const script=`const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:'proved'});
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
test('public fractional ROI geometry batch returns full exact per-rectangle values and rejects invalid schema',()=>{
 const original=readFileSync('examples/roi-overlap.mku','utf8'),batch=readFileSync('examples/roi-overlap-batch.mku','utf8');
 assert.ok(batch.includes(original.slice(0,original.indexOf('\nfn main():int'))));
 const {createRoiBatchRuntime,scoreJs}=require(resolve('examples/roi-batch-host.cjs'))as {
  createRoiBatchRuntime:()=>{score(a:Float64Array):Float64Array;scoreScalar(a:Float64Array):Float64Array;proof:unknown[]};
  scoreJs:(a:Float64Array,c?:boolean)=>Float64Array
 };
 const vm=createRoiBatchRuntime();
 const a=Float64Array.of(.25,.5,3.5,2,.5,1,2.25,1,0,0,4,4,4,0,2,2,0,0,1,1,-1,-1,3,3,0,0,1,1,2,2,3,3);
 assert.deepEqual([...vm.score(a)],[.32142857142857145,0,1,0]);assert.deepEqual(vm.score(a),vm.scoreScalar(a));assert.deepEqual(vm.score(a),scoreJs(a,true));assert.deepEqual(vm.proof,[]);
 for(const n of [0,1,256,512,1023,1024]){
  const input=Float64Array.from({length:n*8},(_,i)=>(i%8===2||i%8===3||i%8===6||i%8===7)?((i%31)+1)/8:(i%173)/8);
  assert.deepEqual(vm.score(input),vm.scoreScalar(input));assert.deepEqual(vm.score(input),scoreJs(input));
 }
 const input=Float64Array.of(0,0,2,2,0,0,1,1);const out=vm.score(input);out[0]=-.5;assert.equal(vm.score(input)[0],.25);
 for(const bad of [Float64Array.of(1),Float64Array.of(NaN,0,1,1,0,0,1,1),Float64Array.of(0,0,0,1,0,0,1,1),Float64Array.of(0,0,1,1,0,0,Infinity,1)])
  assert.throws(()=>vm.score(bad),RangeError);
 const raw=createWasmRuntime(buildWasm(lower(compile(batch,'roi-overlap-batch.mku')),settings),()=>{});
 assert.throws(()=>raw.callF64ArrayResult('roi_overlap_batch',Float64Array.of(1)),/roi-overlap-batch\.mku:.*out of bounds/);
});
test('portable package exposes typed result API without exposing memory or changing previous main',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-result-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/roi-overlap-batch.mku'),dest=join(root,'pack');
 try{
  const c=spawnSync(process.execPath,[cli,'build-wasm',src,dest],{encoding:'utf8',timeout:12000});
  assert.equal(c.status,0,c.stderr);
  const run=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);
  const bulk=spawnSync(process.execPath,['-e',`const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64ArrayResult('roi_overlap_batch',Float64Array.of(0,0,2,2,0,0,1,1))[0])`],{cwd:dest,encoding:'utf8'});
  assert.equal(bulk.status,0,bulk.stderr);assert.equal(bulk.stdout,'0.25\n');
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('copy-out rechecks a cancellation flag after reservation; output-budget trap scrubs quiet input',()=>{
 const art=buildWasm(ir,settings),input=Float64Array.of(42.5,17.25);
 const flag=new Int32Array(new SharedArrayBuffer(4)),active=createWasmRuntime(art,()=>{},undefined,{cancelFlag:flag});
 // Deterministic test hook at the boundary, not a production callback:
 // simulate another worker setting cancel immediately after output preflight.
 const original=ExecutionBudget.prototype.reserveBinaryOutput;
 ExecutionBudget.prototype.reserveBinaryOutput=function(bytes:number,loc:Location){
  original.call(this,bytes,loc);Atomics.store(flag,0,1);
 };
 try{assert.throws(()=>active.callF64ArrayResult('pass',input),/bulk-result\.mku:.*Execution cancelled/);}
 finally{ExecutionBudget.prototype.reserveBinaryOutput=original;Atomics.store(flag,0,0);}
 assert.deepEqual(active.callF64ArrayResult('pass',input),input);
 const Instance=WebAssembly.Instance;let privatePage:WebAssembly.Memory|undefined;
 WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
  const i=new target(module,imports);privatePage=i.exports.vibe_buffer as WebAssembly.Memory;return i;
 }});
 let limited:ReturnType<typeof createWasmRuntime>;
 try{limited=createWasmRuntime(art,()=>{},undefined,{maxOutputBytes:15});}finally{WebAssembly.Instance=Instance;}
 assert.throws(()=>limited.callF64ArrayResult('pass',input),/Execution output limit exceeded/);
 assert.ok(new Uint8Array(privatePage!.buffer).every(b=>b===0));
 assert.equal(limited.callF64Array('length',input),2);
});
