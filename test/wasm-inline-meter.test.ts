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
import type { ExecutionOptions } from '../src/runtime/limits';
import { ExecutionBudget,DEFAULT_EXECUTION_LIMITS } from '../src/runtime/limits';
import { buildWasm,createWasmRuntime,wasmBuildOptionsFromEnv } from '../src/wasm';

function compare(code:string,options:ExecutionOptions={}){
 const p=compile(code,'meter.mku'),ir=lower(p);
 function captured(fn:(write:(s:string)=>void)=>unknown){let out='';try{return {value:fn(s=>out+=s),output:out};}catch(e){return {error:(e as Error).message,output:out};}}
 const ref=captured(w=>run(p,standardLibrary(w),options));assert.deepEqual(captured(w=>runIR(ir,standardLibrary(w),options)),ref);
 for(const controlFlow of ['dispatch','structured']as const)for(const meter of ['host','inline']as const){
 const a=buildWasm(ir,{controlFlow,meter});assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));
 assert.deepEqual(captured(w=>createWasmRuntime(a,w,undefined,options).runMain()),ref,controlFlow+'/'+meter);
 }
 return ref;
}
test('quiet fuel transfer consumes host remainder and is never offered to interactive runs',()=>{
 const loc={file:'x',line:1,column:1},b=new ExecutionBudget({maxSteps:9});
 b.step(loc);assert.equal(b.takeQuietFuel(),8);assert.throws(()=>b.step(loc),/Execution step limit exceeded/);assert.equal(b.takeQuietFuel(),0);
 assert.equal(new ExecutionBudget().takeQuietFuel(),DEFAULT_EXECUTION_LIMITS.maxSteps);
 for(const opt of [{signal:new AbortController().signal},{timeoutMs:1000},{cancelFlag:new Int32Array(new SharedArrayBuffer(4))}])assert.equal(new ExecutionBudget({...opt,maxSteps:8}).takeQuietFuel(),undefined);
});
test('inline exact source-step fuel and first effects/errors across nested calls, branches, arrays and enum fallback',()=>{
 const code=`enum E{V(int);None;}fn mk(i:int):E{return E.V(i);}
 fn f(e:E):int{match(e){E.V(n){let a=int_array_new(1);int_array_set(a,0,n);print(n);return int_array_get(a,0)+1;}E.None(){return 0;}}}
 fn main():int {let i=0;while(i<4){i=f(mk(i));}return i;}`;
 for(let n=0;n<65;n++)compare(code,{maxSteps:n});
 for(const n of [0,23,24,47,48,95,96,191,192,500])compare(code,{maxAllocationBytes:n});
 for(let n=0;n<12;n++)compare(code,{maxOutputBytes:n});
 compare(code,{maxSteps:Number.MAX_SAFE_INTEGER});
 compare('fn main():int{print(1);return 9007199254740991+1;}',{maxSteps:2});
 compare('fn main():int{print(1);return 1/0;}',{maxSteps:1});
 compare('fn f(x:int):int{return f(x);}fn main():int{return f(1);}',{maxSteps:1000});
});
test('inline meter boundary 20485/20486 on real bulk RMS and exact failure locations',()=>{
 const p=lower(compile(readFileSync('examples/f64-array-rms.mku','utf8'),'real-rms.mku')),arr=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
 const a=buildWasm(p,{controlFlow:'structured',meter:'host'}),b=buildWasm(p,{controlFlow:'structured',meter:'inline'});
 function result(art:typeof a,opt:ExecutionOptions){try{return {n:createWasmRuntime(art,()=>{},undefined,opt).callF64Array('rms',arr)};}catch(e){return {error:(e as Error).message};}}
 for(const opt of [{},{maxSteps:0},{maxSteps:20484},{maxSteps:20485},{maxSteps:20486},{maxSteps:20487},{maxSteps:Number.MAX_SAFE_INTEGER},{maxAllocationBytes:32783},{maxAllocationBytes:32784},{timeoutMs:0},{signal:AbortSignal.abort()}])assert.deepEqual(result(a,opt),result(b,opt));
 assert.equal(result(b,{maxSteps:20486}).n,0.57739826868975);
 assert.match(result(b,{maxSteps:20485}).error??'',/real-rms\.mku:.*Execution step limit exceeded/);
});
test('validated fuel read exactly once, fresh budget per host call, checked errors and reentry recovery',()=>{
 const p=lower(compile('fn f(n:int):int{let a=int_array_new(1);if(n==0){return 1/0;}print(n);return n;}fn main():int{return 0;}','reuse.mku'));
 const a=buildWasm(p,{meter:'inline',controlFlow:'structured'});let cb=()=>{},reads=0;
 const options={get maxSteps(){reads++;return 5;}};
 const rt=createWasmRuntime(a,()=>cb(),undefined,options);
 for(let i=0;i<1000;i++){if(i%50===0)assert.throws(()=>rt.callInt('f',[0]),/Division by zero/);assert.equal(rt.callInt('f',[i+1]),i+1);}
 assert.equal(reads,1020);
 cb=()=>{rt.callInt('f',[2]);};assert.throws(()=>rt.callInt('f',[1]),/Reentrant/);cb=()=>{};assert.equal(rt.callInt('f',[1]),1);
 for(const bad of [-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
  const other=createWasmRuntime(a,()=>{assert.fail('unexpected output');},undefined,{maxSteps:bad});
  assert.throws(()=>other.callInt('f',[1]),/must be a non-negative safe integer/);
 }
});
test('instrumented inline quiet debits exact i64 fuel and resets; any active signal or deadline keeps host steps',()=>{
 const source=readFileSync('examples/f64-array-rms.mku','utf8'),ir=lower(compile(source,'count.mku')),data=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
 for(const mode of ['quiet','signal','flag','deadline']as const){
  const art=buildWasm(ir,{controlFlow:'structured',meter:'inline'}),Instance=WebAssembly.Instance;
  let memory:WebAssembly.Memory|undefined,steps=0,flag=-1,remaining=-1n;
  // Trusted test-only instrumentation around the constructor; public host API
  // never returns the meter memory.
  WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
   const vibe={...imports.vibe,step_v1:(...a:number[])=>{steps++;return imports.vibe.step_v1(...a);},
    f64_sqrt:(...a:number[])=>{const v=new DataView(memory!.buffer);flag=v.getUint32(0,true);remaining=v.getBigUint64(8,true);return imports.vibe.f64_sqrt(...a);}};
   const inst=new target(module,{...imports,vibe});memory=inst.exports.vibe_meter as WebAssembly.Memory;return inst;
  }});
  let rt:ReturnType<typeof createWasmRuntime>;
  try{rt=createWasmRuntime(art,()=>{},undefined,{maxSteps:30000,...(mode==='signal'?{signal:new AbortController().signal}:mode==='flag'?{cancelFlag:new Int32Array(new SharedArrayBuffer(4))}:mode==='deadline'?{timeoutMs:10000}:{})});}
  finally{WebAssembly.Instance=Instance;}
  assert.equal(rt.callF64Array('rms',data),0.57739826868975);
  assert.equal(steps,mode==='quiet'?0:20486);assert.equal(flag,mode==='quiet'?1:0);assert.equal(remaining,mode==='quiet'?9514n:0n);
  const v=new DataView(memory!.buffer);assert.equal(v.getUint32(0,true),0);assert.equal(v.getBigUint64(8,true),0n);
 }
});
test('activated worker cancellation in inline-meter artifact falls back to original polling',async()=>{
 const code='fn main():int{print(1);let i=0;while(true){i=i+1;}return i;}';
 const flag=new Int32Array(new SharedArrayBuffer(4));
 const script=`const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).runMain();parentPort.postMessage('unexpected return');}
 catch(e){parentPort.postMessage(e.message);}`;
 const worker=new Worker(script,{eval:true,workerData:{root:resolve('dist/src'),code,flag:flag.buffer}});
 try{await new Promise<void>((ok,fail)=>{
   let started=false;const timer=setTimeout(()=>fail(new Error('worker timeout')),8000);
   worker.on('error',e=>{clearTimeout(timer);fail(e);});
   worker.on('message',m=>{if(m==='started'){started=true;setTimeout(()=>Atomics.store(flag,0,1),10);}
    else{clearTimeout(timer);try{assert.ok(started);assert.match(m,/Execution cancelled/);ok();}catch(e){fail(e);}}});
 });}finally{await worker.terminate();}
});
test('inline-meter CLI opt-in and portable metadata, default has no memory or extra import',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-meter-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/f64-array-rms.mku'),dest=join(root,'pack');
 const cmd=(args:string[],mode:string)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:10000,env:{...process.env,MELLOKU_WASM_METER:mode,MELLOKU_WASM_CONTROL_FLOW:'structured'}});
 try{
 assert.deepEqual(wasmBuildOptionsFromEnv({}),{});
 assert.deepEqual(wasmBuildOptionsFromEnv({MELLOKU_WASM_METER:'inline'}),{meter:'inline'});
 assert.throws(()=>wasmBuildOptionsFromEnv({MELLOKU_WASM_METER:'inline',VIBE_WASM_METER:'host'}),/Conflicting environment/);
 const plain=cmd(['wasm',src],'inline');assert.equal(plain.status,0,plain.stderr);assert.equal(plain.stdout,'0.5\n');
 const b=cmd(['build-wasm',src,dest],'inline');assert.equal(b.status,0,b.stderr);
 assert.equal(JSON.parse(readFileSync(join(dest,'program.json'),'utf8')).inlineMeter,true);
 const r=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'0.5\n');
 const exhausted=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8',env:{...process.env,MELLOKU_MAX_STEPS:'0'}});assert.equal(exhausted.status,1);assert.match(exhausted.stderr,/Execution step limit exceeded/);
 const bad=join(root,'bad');assert.equal(cmd(['build-wasm',src,bad],'invalid').status,1);assert.equal(existsSync(bad),false);
 const a=buildWasm(lower(compile('fn main():int{return 1;}'))),m=new WebAssembly.Module(a.bytes as Uint8Array<ArrayBuffer>);
 assert.equal(a.inlineMeter,undefined);assert.ok(!WebAssembly.Module.exports(m).some(e=>e.kind==='memory'));assert.ok(!WebAssembly.Module.imports(m).some(i=>i.name==='step_exhausted_v1'));
 }finally{rmSync(root,{recursive:true,force:true});}
});
