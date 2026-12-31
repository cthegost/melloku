import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,rmSync,existsSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm,createWasmRuntime,wasmBuildOptionsFromEnv } from '../src/wasm';
import { MAX_CALL_DEPTH, type ExecutionOptions } from '../src/runtime/limits';
import { INLINE_DEPTH_OFFSET,LINEAR_BUFFER_ACTIVE } from '../src/wasm/linear-buffer';

function compareMain(source:string,options:ExecutionOptions={}){
 const p=compile(source,'depth.mku'),ir=lower(p);
 function capture(fn:(w:(s:string)=>void)=>unknown){let out='';try{return {value:fn(s=>out+=s),output:out};}catch(e){return {error:(e as Error).message,output:out};}}
 const baseline=capture(w=>run(p,standardLibrary(w),options));assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w),options)),baseline);
 for(const controlFlow of ['dispatch','structured']as const)for(const meter of ['host','inline']as const)for(const depth of ['host','inline']as const){
  const a=buildWasm(ir,{controlFlow,meter,depth,buffer:'linear'});
  assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));
  assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,options).runMain()),baseline);
 }
 return baseline;
}
const rec='fn f(n:int):int{if(n==0){return 1;}return f(n-1);}';
test('exact recursion limit including root, same error location and direct host entry',()=>{
 assert.equal(MAX_CALL_DEPTH,256);
 assert.deepEqual(compareMain(rec+'fn main():int{return f(254);}'),{value:1,output:''});
 assert.match(compareMain(rec+'fn main():int{return f(255);}').error??'',/depth\.mku:.*Call depth limit exceeded/);
 const ir=lower(compile(rec+'fn main():int{return 0;}','entry.mku'));
 for(const controlFlow of ['dispatch','structured']as const)for(const meter of ['host','inline']as const){
  const a=buildWasm(ir,{controlFlow,meter,depth:'inline'}),b=buildWasm(ir,{controlFlow,meter,depth:'host'});
  const rt=createWasmRuntime(a,()=>{}),old=createWasmRuntime(b,()=>{});
  assert.equal(rt.callInt('f',[255]),1);
  function message(f:()=>unknown){try{f();assert.fail('expected error');}catch(e){return (e as Error).message;}}
  assert.equal(message(()=>rt.callInt('f',[256])),message(()=>old.callInt('f',[256])));
  assert.match(message(()=>rt.callInt('f',[256])),/entry\.mku:.*Call depth limit exceeded/);
  assert.equal(rt.callInt('f',[255]),1);
 }
});
test('mutual recursion, return balancing, nested leaf in boundary, and checked source failures',()=>{
 const code='fn even(n:int):int{if(n==0){return 1;}return odd(n-1);}fn odd(n:int):int{if(n==0){return 0;}return even(n-1);}';
 for(const n of [0,1,22,253,254,255])compareMain(code+'fn main():int{return even('+n+');}');
 const leaf='fn leaf():int{return 2;}fn f(n:int):int{if(n==0){return leaf();}return f(n-1);}';
 assert.equal(compareMain(leaf+'fn main():int{return f(253);}').value,2);
 assert.match(compareMain(leaf+'fn main():int{return f(254);}').error??'',/Call depth limit exceeded/);
 const nested='fn a():int{return 3;}fn b():int{return a()+a();}fn main():int{let i=0;let sum=0;while(i<1000){sum=sum+b();i=i+1;}return sum;}';
 assert.equal(compareMain(nested).value,6000);
 const overflow='fn sub(x:int):int{return x+1;}fn main():int{return sub(9007199254740991);}';
 assert.match(compareMain(overflow).error??'',/Integer overflow/);
 const div='fn sub(x:int):int{return 1/x;}fn main():int{return sub(0);}';
 assert.match(compareMain(div).error??'',/Division by zero/);
});
test('identical source fuel, allocation, output, error order and enum fallback',()=>{
 const code='enum E{Val(int);None;}fn leaf(n:int):int{print(n);let a=int_array_new(1);return int_array_get(a,0)+n;}fn pick(e:E):int{match(e){E.Val(x){return leaf(x);}E.None(){return 0;}}}fn main():int{return pick(E.Val(2));}';
 for(let n=0;n<16;n++){compareMain(code,{maxSteps:n});compareMain(code,{maxOutputBytes:n});}
 for(const n of [0,23,24,31,32,47,48,100,200])compareMain(code,{maxAllocationBytes:n});
 for(const n of [0,1,700,765,766,767,768,769,10000])compareMain(rec+'fn main():int{return f(255);}',{maxSteps:n});
 compareMain(code,{signal:AbortSignal.abort()});compareMain(code,{timeoutMs:0});
 const flag=new Int32Array(new SharedArrayBuffer(4));Atomics.store(flag,0,1);compareMain(code,{cancelFlag:flag});
});
test('recursive traps and reentry do not leak inline depth, fresh invocation and balanced siblings',()=>{
 const source=rec+'fn trap(n:int):int{print(n);return 1/0;}fn main():int{return f(254)+f(254);}';
 const a=buildWasm(lower(compile(source,'reuse.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline'});
 let cb=()=>{},count=0;const rt=createWasmRuntime(a,()=>{count++;cb();});
 for(let i=0;i<1000;i++){
  if(i%20===0){assert.throws(()=>rt.callInt('f',[256]),/Call depth limit exceeded/);assert.throws(()=>rt.callInt('trap',[1]),/Division by zero/);}
  assert.equal(rt.callInt('f',[i%50]),1);
 }
 assert.equal(rt.runMain(),2);
 cb=()=>rt.callInt('f',[1]);assert.throws(()=>rt.callInt('trap',[2]),/Reentrant/);cb=()=>{};
 assert.equal(rt.callInt('f',[255]),1);assert.equal(count,51);
});
test('actual RMS enter/exit host imports gone in quiet and active, unchanged fuel/array checks, depth reset on success/error',()=>{
 const ir=lower(compile(readFileSync('examples/f64-array-rms.mku','utf8'),'real-rms.mku')),data=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
 for(const options of [{},{signal:new AbortController().signal},{cancelFlag:new Int32Array(new SharedArrayBuffer(4))},{timeoutMs:10000},{maxSteps:20485}]){
  const a=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline'}),native=WebAssembly.Instance;
  let memory:WebAssembly.Memory|undefined,atSqrt=-1,stepDepth=-1;const counts:Record<string,number>={};
  WebAssembly.Instance=new Proxy(native,{construct(target,[module,imports]){
    const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([k,fn])=>[k,(...args:number[])=>{
      counts[k]=(counts[k]??0)+1;
      if(k==='f64_sqrt')atSqrt=new DataView(memory!.buffer).getUint32(INLINE_DEPTH_OFFSET,true);
      if(k==='step_v1')stepDepth=Math.max(stepDepth,new DataView(memory!.buffer).getUint32(INLINE_DEPTH_OFFSET,true));
      return (fn as (...args:number[])=>number)(...args);
    }]));
    const i=new target(module,{...imports,vibe});memory=i.exports.vibe_depth as WebAssembly.Memory;
    assert.equal(memory,i.exports.vibe_meter);assert.equal(memory,i.exports.vibe_buffer);return i;
  }});
  let rt:ReturnType<typeof createWasmRuntime>;
  try{rt=createWasmRuntime(a,()=>{},undefined,options);}finally{WebAssembly.Instance=native;}
  if(options.maxSteps!==undefined)assert.throws(()=>rt.callF64Array('rms',data),/Execution step limit exceeded/);
  else{
   assert.equal(rt.callF64Array('rms',data),0.57739826868975);
   const active=!!(options.signal||options.cancelFlag||options.timeoutMs);
   assert.equal(counts.step_v1??0,active?20486:0);assert.equal(counts.f64_array_get??0,active?4096:0);
   assert.equal(atSqrt,1);if(active)assert.equal(stepDepth,2);
  }
  assert.equal(counts.enter??0,0);assert.equal(counts.exit??0,0);
  assert.ok(new Uint8Array(memory!.buffer).every(x=>x===0));
 }
});
test('live active cancellation still interrupts same source steps and checked array access',async()=>{
 const code='fn read(a:f64_array):f64{return f64_array_get(a,0);}fn spin(a:f64_array):int{print(1);let i=0;while(true){let x=read(a);i=i+1;}return i;}fn main():int{return 0;}';
 const flag=new Int32Array(new SharedArrayBuffer(4));
 const script=`const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64Array('spin',Float64Array.of(7));parentPort.postMessage('returned');}
 catch(e){parentPort.postMessage(e.message);}`;
 const worker=new Worker(script,{eval:true,workerData:{root:resolve('dist/src'),code,flag:flag.buffer}});
 try{await new Promise<void>((ok,fail)=>{
   let started=false;const timer=setTimeout(()=>fail(new Error('worker timeout')),8000);
   worker.on('error',e=>{clearTimeout(timer);fail(e);});
   worker.on('message',m=>{if(m==='started'){started=true;setTimeout(()=>Atomics.store(flag,0,1),10);}
    else{clearTimeout(timer);try{assert.ok(started);assert.match(m,/Execution cancelled/);ok();}catch(e){fail(e);}}});
 });}finally{await worker.terminate();}
});
test('depth opt-in CLI/package and default artifact compatibility',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-depth-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/f64-array-rms.mku'),dest=join(root,'pack');
 const cmd=(args:string[],mode:string)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:10000,env:{...process.env,MELLOKU_WASM_METER:'inline',MELLOKU_WASM_CONTROL_FLOW:'structured',MELLOKU_WASM_BUFFER:'linear',MELLOKU_WASM_DEPTH:mode}});
 try{
  assert.deepEqual(wasmBuildOptionsFromEnv({}),{});
  assert.deepEqual(wasmBuildOptionsFromEnv({MELLOKU_WASM_DEPTH:'inline'}),{depth:'inline'});
  assert.throws(()=>wasmBuildOptionsFromEnv({MELLOKU_WASM_DEPTH:'inline',VIBE_WASM_DEPTH:'host'}),/Conflicting environment/);
  const a=cmd(['wasm',src],'inline');assert.equal(a.status,0,a.stderr);assert.equal(a.stdout,'0.5\n');
  const b=cmd(['build-wasm',src,dest],'inline');assert.equal(b.status,0,b.stderr);
  assert.equal(JSON.parse(readFileSync(join(dest,'program.json'),'utf8')).inlineDepth,true);
  const run=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);assert.equal(run.stdout,'0.5\n');
  const bad=join(root,'bad');assert.equal(cmd(['build-wasm',src,bad],'invalid').status,1);assert.equal(existsSync(bad),false);
  const plain=buildWasm(lower(compile(rec+'fn main():int{return f(2);}'))),m=new WebAssembly.Module(plain.bytes as Uint8Array<ArrayBuffer>);
  assert.equal(plain.inlineDepth,undefined);assert.ok(!WebAssembly.Module.exports(m).some(e=>e.kind==='memory'));assert.ok(!WebAssembly.Module.imports(m).some(i=>i.name==='depth_exhausted_v1'));
 }finally{rmSync(root,{recursive:true,force:true});}
});
