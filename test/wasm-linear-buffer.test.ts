import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,rmSync,existsSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { buildWasm,createWasmRuntime,wasmBuildOptionsFromEnv } from '../src/wasm';
import { LINEAR_BUFFER_ACTIVE,LINEAR_BUFFER_LENGTH,LINEAR_BUFFER_CAPACITY } from '../src/wasm/linear-buffer';
import type { ExecutionOptions } from '../src/runtime/limits';

const code=`
fn read(a:f64_array,i:int):f64{return f64_array_get(a,i);}
fn first(a:f64_array):f64{return read(a,0);}
fn length(a:f64_array):int{return f64_array_length(a);}
fn last(a:f64_array):f64{return read(a,f64_array_length(a)-1);}
fn negative(a:f64_array):f64{return read(a,-1);}
fn outside(a:f64_array):f64{return read(a,f64_array_length(a));}
fn huge(a:f64_array):f64{return read(a,9007199254740991);}
fn mutate(a:f64_array):f64 {
 let alias=a; let independent=f64_array_new(2);
 f64_array_set(independent,0,8.0);f64_array_set(independent,1,-0.0);
 print(f64_array_get(a,0));f64_array_set(alias,0,9.25);
 print(f64_array_get(a,0));print(f64_array_get(independent,0));
 print(1.0/f64_array_get(independent,1));print(f64_array_get(a,1));
 alias=independent;print(f64_array_length(alias));print(f64_array_get(alias,0));
 return read(a,0)+read(a,1);
}
fn trap(a:f64_array):f64{f64_array_set(a,0,333.0);return read(a,-1);}
fn main():int {let a=f64_array_new(1);f64_array_set(a,0,3.0);return to_int(read(a,0));}`;
const ir=lower(compile(code,'buffer.mku'));
function compare(name:string,input:Float64Array,options:ExecutionOptions={}){
 function run(buffer:'host'|'linear',controlFlow:'dispatch'|'structured',meter:'host'|'inline'){
   let output='';const vm=createWasmRuntime(buildWasm(ir,{buffer,controlFlow,meter}),s=>output+=s,undefined,options);
   try{return {value:vm.callF64Array(name,input),output};}
   catch(e){return {error:(e as Error).message,output};}
 }
 const ref=run('host','dispatch','host');
 for(const controlFlow of ['dispatch','structured']as const)
  for(const meter of ['host','inline']as const)assert.deepEqual(run('linear',controlFlow,meter),ref,name+'/'+controlFlow+'/'+meter);
 return ref;
}
test('private view preserves aliases, unrelated handles, callback mutation of original input and runMain fallback',()=>{
 const input=Float64Array.of(99,1.5,2.5,100).subarray(1,3);
 assert.deepEqual(compare('mutate',input),{value:11.75,output:'1.5\n9.25\n8\n-Infinity\n2.5\n2\n8\n'});
 assert.deepEqual([...input],[1.5,2.5]);
 const art=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear'});
 const vm=createWasmRuntime(art,()=>{input[1]=1000;});
 assert.equal(vm.callF64Array('mutate',input),11.75);assert.equal(input[0],1.5);assert.equal(input[1],1000);
 assert.equal(vm.runMain(),3);assert.equal(vm.callF64Array('first',Float64Array.of(2.5)),2.5);
});
test('IEEE semantics and exact source-located checked bounds, empty and capacity fallback',()=>{
 for(const value of [-0,0,NaN,Infinity,-Infinity,Number.MIN_VALUE,Number.MAX_VALUE,-2.5])
   assert.ok(Object.is(compare('first',Float64Array.of(value)).value,value));
 for(const size of [0,1,2,256,4096,LINEAR_BUFFER_CAPACITY,LINEAR_BUFFER_CAPACITY+1,1000000]){
  const input=new Float64Array(size);if(size)input[size-1]=-2.75;
  assert.equal(compare('length',input).value,size);
  if(size)assert.equal(compare('last',input).value,-2.75);
  for(const name of ['negative','outside','huge'])assert.match(compare(name,input).error??'',/buffer\.mku:.*out of bounds \(length /);
 }
 assert.match(compare('first',new Float64Array(0)).error??'',/out of bounds \(length 0\)/);
});
test('identical fuel, allocation, output and interrupt errors; fresh snapshots after traps and reentry',()=>{
 const a=Float64Array.of(1.5,2.5);
 for(const n of [0,15,16,31,32,63,64,65])compare('mutate',a,{maxAllocationBytes:n});
 for(let n=0;n<27;n++){compare('mutate',a,{maxSteps:n});compare('mutate',a,{maxOutputBytes:n});}
 for(const opts of [{timeoutMs:0},{signal:AbortSignal.abort()},{cancelFlag:new Int32Array(new SharedArrayBuffer(4))},{maxSteps:Number.MAX_SAFE_INTEGER}]){
  if(opts.cancelFlag)Atomics.store(opts.cancelFlag,0,1);compare('mutate',a,opts);
 }
 assert.match(compare('trap',a).error??'',/out of bounds/);
 const artifact=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear'});
 let cb=()=>{};const vm=createWasmRuntime(artifact,()=>cb());
 for(let i=0;i<1000;i++){
  if(i%20===0)assert.throws(()=>vm.callF64Array('trap',a),/out of bounds/);
  assert.equal(vm.callF64Array('first',a),1.5);assert.equal(vm.runMain(),3);
 }
 cb=()=>vm.callF64Array('first',a);assert.throws(()=>vm.callF64Array('mutate',a),/Reentrant/);cb=()=>{};
 assert.equal(vm.callF64Array('mutate',a),11.75);assert.deepEqual([...a],[1.5,2.5]);
});
type Seen={header:DataView; counts:Record<string,number>; getFlag:()=>number|null;getLength:()=>number|null;vm:ReturnType<typeof createWasmRuntime>};
function instrument(options:ExecutionOptions={},meter:'host'|'inline'='inline'):Seen{
 const prog=lower(compile(readFileSync('examples/f64-array-rms.mku','utf8'),'real-rms.mku'));
 const artifact=buildWasm(prog,{controlFlow:'structured',meter,buffer:'linear'}),native=WebAssembly.Instance;
 let header:DataView|undefined,atFlag:number|null=null,atLength:number|null=null;const counts:Record<string,number>={};
 WebAssembly.Instance=new Proxy(native,{construct(target,[module,imports]){
  const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([k,fn])=>[k,(...args:number[])=>{
   counts[k]=(counts[k]??0)+1;
   if(k==='f64_sqrt'){atFlag=header!.getUint32(LINEAR_BUFFER_ACTIVE,true);atLength=header!.getUint32(LINEAR_BUFFER_LENGTH,true);}
   return (fn as (...args:number[])=>number)(...args);
  }]));
  const instance=new target(module,{...imports,vibe}),memory=instance.exports.vibe_buffer as WebAssembly.Memory;
  assert.ok(memory instanceof WebAssembly.Memory);assert.equal(memory.buffer.byteLength,65536);
  // Fixed maximum. Avoid grow(0), which could detach a non-shared view.
  assert.throws(()=>memory.grow(1),RangeError);if(meter==='inline')assert.equal(memory,instance.exports.vibe_meter);
  header=new DataView(memory.buffer);return instance;
 }});
 let vm:ReturnType<typeof createWasmRuntime>;
 try{vm=createWasmRuntime(artifact,()=>{},undefined,options);}finally{WebAssembly.Instance=native;}
 return {header:header!,counts,getFlag:()=>atFlag,getLength:()=>atLength,vm};
}
test('quiet get/length imports eliminated; interruptible, oversized fallback; memory scrubbed even after traps',()=>{
 const a=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
 for(const meter of ['host','inline']as const)for(const mode of ['quiet','signal','flag','timeout','oversized']as const){
  const opts=mode==='signal'?{signal:new AbortController().signal}:mode==='flag'?{cancelFlag:new Int32Array(new SharedArrayBuffer(4))}:mode==='timeout'?{timeoutMs:10000}:{};
  const ob=instrument({...opts,maxSteps:100000},meter),input=mode==='oversized'?new Float64Array(LINEAR_BUFFER_CAPACITY+1).fill(.25):a;
  assert.equal(ob.vm.callF64Array('rms',input),mode==='oversized'?.25:0.57739826868975);
  assert.equal(ob.counts.f64_array_get??0,mode==='quiet'?0:input.length);
  assert.equal(ob.counts.f64_array_length??0,mode==='quiet'?0:1);
  assert.equal(ob.counts.enter,input.length);assert.equal(ob.counts.exit,input.length);
  assert.equal(ob.counts.step_v1??0,meter==='inline'&&(mode==='quiet'||mode==='oversized')?0:input.length*5+6);
  assert.equal(ob.getFlag(),mode==='quiet'?1:0);assert.equal(ob.getLength(),mode==='quiet'?input.length:0);
  assert.ok(new Uint8Array(ob.header.buffer).every(x=>x===0),'meter and payload scrubbed');
 }
 const tooSmall=instrument({maxSteps:20485});assert.throws(()=>tooSmall.vm.callF64Array('rms',a),/Execution step limit exceeded/);
 assert.ok(new Uint8Array(tooSmall.header.buffer).every(x=>x===0));
 const noAlloc=instrument({maxAllocationBytes:32783});assert.throws(()=>noAlloc.vm.callF64Array('rms',a),/Execution allocation limit exceeded/);
 assert.ok(new Uint8Array(noAlloc.header.buffer).every(x=>x===0));
});
test('nonstandard inputs fall back; shared input is still rejected, resizable and detached values handled',()=>{
 const vm=createWasmRuntime(buildWasm(ir,{buffer:'linear'}),()=>{});
 class SubArray extends Float64Array {}
 assert.equal(vm.callF64Array('first',new SubArray([3.5])),3.5);
 const decorated=Float64Array.of(7.5);Object.defineProperty(decorated,'length',{value:1});assert.equal(vm.callF64Array('first',decorated),7.5);
 assert.throws(()=>vm.callF64Array('first',new Float64Array(new SharedArrayBuffer(8))),/shared memory/);
 assert.throws(()=>vm.callF64Array('first',new Float32Array(2)as unknown as Float64Array),/requires Float64Array/);
 assert.throws(()=>vm.callF64Array('first',new Float64Array(1000001)),/requires Float64Array/);
 const resizable=Reflect.construct(ArrayBuffer,[16,{maxByteLength:32}]) as ArrayBuffer,view=new Float64Array(resizable);view[0]=-0;
 assert.ok(Object.is(vm.callF64Array('first',view),-0));
 const detach=Float64Array.of(4);structuredClone(detach.buffer,{transfer:[detach.buffer]});
 assert.throws(()=>vm.callF64Array('first',detach),TypeError);
});
test('live worker cancellation in linear artifact keeps old access and polling',async()=>{
 const code='fn hold(a:f64_array):int{print(1);let i=0;while(true){let x=f64_array_get(a,0);i=i+1;}return i;}fn main():int{return 0;}';
 const flag=new Int32Array(new SharedArrayBuffer(4));
 const script=`const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64Array('hold',Float64Array.of(7));parentPort.postMessage('returned');}
 catch(e){parentPort.postMessage(e.message);}`;
 const worker=new Worker(script,{eval:true,workerData:{root:resolve('dist/src'),code,flag:flag.buffer}});
 try{await new Promise<void>((ok,fail)=>{
   let started=false;const timer=setTimeout(()=>fail(new Error('worker timeout')),8000);
   worker.on('error',e=>{clearTimeout(timer);fail(e);});
   worker.on('message',m=>{if(m==='started'){started=true;setTimeout(()=>Atomics.store(flag,0,1),10);}
    else{clearTimeout(timer);try{assert.ok(started);assert.match(m,/Execution cancelled/);ok();}catch(e){fail(e);}}});
 });}finally{await worker.terminate();}
});
test('linear opt-in CLI and package, default artifact no extra memory/metadata, no-array program unchanged',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-buffer-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/f64-array-rms.mku'),dest=join(root,'pack');
 const cmd=(args:string[],mode:string)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:10000,env:{...process.env,MELLOKU_WASM_METER:'inline',MELLOKU_WASM_CONTROL_FLOW:'structured',MELLOKU_WASM_BUFFER:mode}});
 try{
  assert.deepEqual(wasmBuildOptionsFromEnv({}),{});
  assert.deepEqual(wasmBuildOptionsFromEnv({MELLOKU_WASM_BUFFER:'linear'}),{buffer:'linear'});
  assert.throws(()=>wasmBuildOptionsFromEnv({MELLOKU_WASM_BUFFER:'linear',VIBE_WASM_BUFFER:'host'}),/Conflicting environment/);
  const a=cmd(['wasm',src],'linear');assert.equal(a.status,0,a.stderr);assert.equal(a.stdout,'0.5\n');
  const b=cmd(['build-wasm',src,dest],'linear');assert.equal(b.status,0,b.stderr);
  assert.equal(JSON.parse(readFileSync(join(dest,'program.json'),'utf8')).linearBuffer,true);
  const run=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);assert.equal(run.stdout,'0.5\n');
  const bulk=spawnSync(process.execPath,['-e',`const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64Array('rms',Float64Array.of(.25,-.25)))`],{cwd:dest,encoding:'utf8'});
  assert.equal(bulk.status,0,bulk.stderr);assert.equal(bulk.stdout,'0.25\n');
  const bad=join(root,'bad');assert.equal(cmd(['build-wasm',src,bad],'invalid').status,1);assert.equal(existsSync(bad),false);
  const plain=buildWasm(ir),m=new WebAssembly.Module(plain.bytes as Uint8Array<ArrayBuffer>);
  assert.equal(plain.linearBuffer,undefined);assert.ok(!WebAssembly.Module.exports(m).some(e=>e.kind==='memory'));
  const empty=lower(compile('fn main():int{return 1;}'));assert.deepEqual(buildWasm(empty),buildWasm(empty,{buffer:'linear'}));
 }finally{rmSync(root,{recursive:true,force:true});}
});
