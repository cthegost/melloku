import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync } from 'node:fs';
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
import { buildWasm,createWasmRuntime,wasmBuildOptionsFromEnv } from '../src/wasm';
import { structuredRegions } from '../src/wasm/structure';

function compare(code:string,options:ExecutionOptions={}){
 const p=compile(code,'structured.mku'),ir=lower(p);
 function captured(fn:(write:(s:string)=>void)=>unknown){let out='';try{return {value:fn(s=>out+=s),output:out};}catch(e){return {error:(e as Error).message,output:out};}}
 const ref=captured(w=>run(p,standardLibrary(w),options));assert.deepEqual(captured(w=>runIR(ir,standardLibrary(w),options)),ref);
 for(const integerArithmetic of ['inline','host']as const)for(const controlFlow of ['dispatch','structured']as const){
  const art=buildWasm(ir,{integerArithmetic,controlFlow});assert.ok(WebAssembly.validate(art.bytes as Uint8Array<ArrayBuffer>));
  assert.deepEqual(captured(w=>createWasmRuntime(art,w,undefined,options).runMain()),ref,integerArithmetic+'/'+controlFlow);
 }
 return ref;
}
const nested='fn effect(x:int):bool{print(x);return x%2==0;} fn main():int {let i=0;let total=0;while(i<5&&i<7){let j=0;while(j<i){if(effect(i+j)||j==2){total=total+i*j;}else{total=total-j;}j=j+1;}i=i+1;}return total;}';
test('canonical nested while/if/short-circuit and return regions compiled without dispatch, exact effects',()=>{
 const ir=lower(compile(nested));const a=buildWasm(ir,{controlFlow:'structured'});assert.deepEqual(a.controlFlow,{structured:['effect','main'],fallback:[]});
 assert.ok(a.bytes.length<buildWasm(ir).bytes.length);compare(nested);
 compare('fn f(x:int):int{if(x==0){return 1;}else{return x;} print(7);return 9;}fn main():int{return f(2);}');
 compare('fn f(x:int):int{if(x<=0){return 0;}else{if(x==1){return 1;}return f(x-1)+1;}}fn main():int{return f(7);}');
 compare('fn main():int{if(false){print(1);}if(true){}else{}while(false){}return 3;}');
});
test('structured path retains checked safe integer overflow and error priority',()=>{
 const vals=[-9007199254740991,-94906266,-1,0,1,94906266,9007199254740991];
 for(const a of vals)for(const b of vals)for(const op of ['+','-','*','/','%']){
  const lit=(v:number)=>v<0?'(0-'+String(-v)+')':String(v);
  compare('fn main():int{if(true){print(4);return '+lit(a)+op+lit(b)+';}else{return 8;}}');
 }
 compare('fn f(x:int):int{print(x);return x;}fn main():int{if(true){return f(9007199254740991)+f(1)+f(7);}return 0;}');
 compare('fn main():int{if(false&&(1/0)==0){return 5;}if(true||(9007199254740991+1)==0){return 2;}return 0;}');
});
test('structured code has exact step/output/allocation and pre-cancel/deadline errors, array handles recover',()=>{
 const s='fn f(a:int):int{let x=int_array_new(1);int_array_set(x,0,a+1);let t=to_string(a)+"x";print(t);return int_array_get(x,0);}fn main():int{let i=0;while(i<4){i=f(i);}return i;}';
 for(let n=0;n<45;n++)compare(s,{maxSteps:n});
 for(const n of [0,23,24,39,40,47,48,79,80,150,500])compare(s,{maxAllocationBytes:n});
 for(let n=0;n<16;n++)compare(s,{maxOutputBytes:n});
 compare(s,{signal:AbortSignal.abort()});compare(s,{timeoutMs:0});
});
test('deterministic bounded generated nested control paths including float/arrays/strings',()=>{
 let seed=5;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%7+1;};
 for(let k=0;k<36;k++){
  const a=n(),b=n(),c=n(),d=n();
  compare(`fn f(x:int):int{if(x%${a}==0){return x+${b};}else{return x-${c};}}
  fn main():int{let i=0;let total=0;let arr=int_array_new(2);let z=0.25;
  while(i<${d}){let j=0;while(j<i&&j<7){if((i+j)%2==0||j==${a}){total=total+f(j);z=z+0.125;}else{total=total-j;z=z-0.25;}
  j=j+1;}int_array_set(arr,0,total);i=i+1;}print(z);print(to_string(int_array_get(arr,0))+"x");return total;}`);
 }
});
test('record/enum/array integration, unsupported shared label match falls back per function, not silently incorrect',()=>{
 const code=readFileSync('examples/enum-roi.mku','utf8'),ir=lower(compile(code)),a=buildWasm(ir,{controlFlow:'structured'});
 assert.ok(a.controlFlow?.fallback.includes('status'));assert.ok(a.controlFlow?.fallback.includes('ratio_or'));assert.ok(a.controlFlow?.structured.includes('validate_roi'));compare(code);
 compare(readFileSync('examples/record-roi.mku','utf8'));compare(readFileSync('examples/f64-array-rms.mku','utf8'));
 const f=lower(compile('fn main():int{return 0;}')).functions[0]!;
 // A typed checked backend is not an arbitrary IR verifier. The region parser
 // refuses a multiple-incoming-edge shape and cannot turn it into structured.
 const malformed={...f,code:[{op:'jump' as const,label:1,loc:f.loc},{op:'jump' as const,label:1,loc:f.loc},{op:'label' as const,label:1,loc:f.loc},...f.code],steps:[]};
 assert.equal(structuredRegions(malformed),undefined);
});
test('structured f64_array RMS bulk output, host errors, exact budgets, metadata reports actual structured paths',()=>{
 const code=readFileSync('examples/f64-array-rms.mku','utf8'),ir=lower(compile(code)),a=buildWasm(ir,{controlFlow:'structured'}),b=buildWasm(ir,{controlFlow:'dispatch'});
 assert.deepEqual(a.controlFlow,{structured:['square','rms','main'],fallback:[]});
 assert.ok(!WebAssembly.Module.imports(new WebAssembly.Module(a.bytes as Uint8Array<ArrayBuffer>)).some(i=>i.name==='dispatch_probe'));
 const samples=Float64Array.from({length:4096},(_,i)=>(i%513-256)/256);
 function result(art:typeof a,opt:ExecutionOptions){try{return {n:createWasmRuntime(art,()=>{},undefined,opt).callF64Array('rms',samples)};}catch(e){return {error:(e as Error).message};}}
 for(const opt of [{},{maxSteps:0},{maxSteps:20485},{maxSteps:20486},{maxSteps:20487},{maxAllocationBytes:32783},{maxAllocationBytes:32784},{timeoutMs:0},{signal:AbortSignal.abort()}])assert.deepEqual(result(a,opt),result(b,opt));
 assert.equal(result(a,{}).n,0.57739826868975);
});
test('active cross-worker cancellation still interrupts a structured loop after execution starts',async()=>{
 const code='fn main():int{print(1);let i=0;while(true){i=i+1;}return i;}';
 const flag=new Int32Array(new SharedArrayBuffer(4));
 const script=`const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).runMain();parentPort.postMessage('unexpected return');}
 catch(e){parentPort.postMessage(e.message);}`;
 const worker=new Worker(script,{eval:true,workerData:{root:resolve('dist/src'),code,flag:flag.buffer}});
 try{
  await new Promise<void>((ok,fail)=>{
    let started=false;const timer=setTimeout(()=>fail(new Error('worker timeout')),8000);
    worker.on('error',e=>{clearTimeout(timer);fail(e);});
    worker.on('message',m=>{if(m==='started'){started=true;setTimeout(()=>Atomics.store(flag,0,1),10);}
     else {clearTimeout(timer);try{assert.ok(started);assert.match(m,/Execution cancelled/);ok();}catch(e){fail(e);}}});
  });
 }finally{await worker.terminate();}
});
test('structured CLI option and portable package across old arithmetic/env compatibility',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-structured-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/f64-array-rms.mku'),dest=join(root,'pack');
 const cmd=(args:string[],flow:string)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:10000,env:{...process.env,MELLOKU_WASM_CONTROL_FLOW:flow}});
 try{
 assert.deepEqual(wasmBuildOptionsFromEnv({}),{});
 assert.deepEqual(wasmBuildOptionsFromEnv({MELLOKU_WASM_CONTROL_FLOW:'structured',VIBE_WASM_ARITHMETIC:'host'}),{integerArithmetic:'host',controlFlow:'structured'});
 assert.throws(()=>wasmBuildOptionsFromEnv({MELLOKU_WASM_CONTROL_FLOW:'structured',VIBE_WASM_CONTROL_FLOW:'dispatch'}),/Conflicting environment/);
 const plain=cmd(['wasm',src],'structured');assert.equal(plain.status,0,plain.stderr);assert.equal(plain.stdout,'0.5\n');
 const b=cmd(['build-wasm',src,dest],'structured');assert.equal(b.status,0,b.stderr);
 assert.deepEqual(JSON.parse(readFileSync(join(dest,'program.json'),'utf8')).controlFlow,{structured:['square','rms','main'],fallback:[]});
 const r=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'0.5\n');
 const bad=join(root,'bad');assert.equal(cmd(['build-wasm',src,bad],'invalid').status,1);assert.equal(existsSync(bad),false);
 }finally{rmSync(root,{recursive:true,force:true});}
});
