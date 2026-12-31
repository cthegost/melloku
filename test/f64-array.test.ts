import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { emitNativeC } from '../src/native';
import { standardLibrary } from '../src/stdlib';
import type { ExecutionOptions } from '../src/runtime/limits';

function same(code:string,opts:ExecutionOptions={}){
 const p=compile(code,'arrays.mku'),ir=lower(p);
 function capture(fn:(write:(s:string)=>void)=>unknown){let out='';try{return {value:fn(s=>out+=s),output:out};}catch(e){return {error:(e as Error).message,output:out};}}
 const ref=capture(w=>run(p,standardLibrary(w),opts));
 assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w),opts)),ref);
 for(const mode of ['inline','host']as const){const a=buildWasm(ir,{integerArithmetic:mode});assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,opts).runMain()),ref);}
 return ref;
}
test('f64_array has dense zero initialization, shared mutable guest aliases, typed returns and IEEE values',()=>{
 const s=`fn create():f64_array{return f64_array_new(4);}
 fn update(a:f64_array):f64_array{f64_array_set(a,0,-0.0);f64_array_set(a,1,1.0/0.0);f64_array_set(a,2,0.0/0.0);return a;}
 fn main():int{
  let a=create();let b=a;let c=update(b);
  print(f64_array_length(a));print(1.0/f64_array_get(a,0));
  print(f64_array_get(b,1));let nan=f64_array_get(c,2);print(nan!=nan);
  print(f64_array_get(a,3));print(f64_array_set(c,3,2.25));print(f64_array_get(a,3));
  return 0;
 }`;
 assert.deepEqual(same(s),{value:0,output:'4\n-Infinity\nInfinity\ntrue\n0\n2.25\n2.25\n'});
 assert.deepEqual(same('fn f64_array():int{return 7;}fn main():int{return f64_array();}'),{value:7,output:''});
});
test('f64_array type distinctions, immutable record field restrictions and bounds',()=>{
 for(const bad of [
 'let a=f64_array_new(1.0);','let a=f64_array_new(1); f64_array_set(a,0,1);','let a=int_array_new(1); f64_array_get(a,0);',
 'let a=f64_array_new(1); int_array_get(a,0);','let a=f64_array_new(1); let b=f64_array_new(1);print(a==b);','print(f64_array_new(0));',
 ])assert.throws(()=>compile('fn main():int{'+bad+'return 0;}'));
 assert.throws(()=>compile('struct P{x:f64_array;}fn main():int{return 0;}'),/Record fields must be/);
 for(const n of [-1,1000001])assert.match((same('fn main():int{let a=f64_array_new('+n+');return 0;}')as {error:string}).error,/length must be between/);
 for(const i of [-1,1,9007199254740991])assert.match((same('fn main():int{let a=f64_array_new(1);print(f64_array_get(a,'+i+'));return 0;}')as {error:string}).error,/out of bounds/);
 assert.deepEqual(same('fn main():int{return f64_array_length(f64_array_new(0));}'),{value:0,output:''});
 assert.deepEqual(same('fn main():int{return f64_array_length(f64_array_new(1000000));}',{maxAllocationBytes:8000016}),{value:1000000,output:''});
});
test('f64_array exact allocation, fuel, output and cancellation budgets',()=>{
 const s='fn main():int{let a=f64_array_new(2);print(f64_array_set(a,1,2.5));return to_int(f64_array_get(a,1));}';
 for(const n of [0,31,32,33,64]){const r=same(s,{maxAllocationBytes:n});if(n<32){assert.match((r as {error:string}).error,/Execution allocation limit exceeded/);assert.equal(r.output,'');}else assert.deepEqual(r,{value:2,output:'2.5\n'});}
 for(let n=0;n<10;n++){same(s,{maxSteps:n});same(s,{maxOutputBytes:n});}
 same(s,{timeoutMs:0});same(s,{signal:AbortSignal.abort()});
});
const code=`fn first(a:f64_array):f64{return f64_array_get(a,0);}
 fn mutate(a:f64_array):f64{let old=f64_array_get(a,0);print(7);f64_array_set(a,0,9.0);return old+f64_array_get(a,1);}
 fn length(a:f64_array):int{return f64_array_length(a);}
 fn return_array(a:f64_array):f64_array{return a;}
 fn trap(a:f64_array):f64{f64_array_set(a,0,4.0);return f64_array_get(a,10);}
 fn main():int{return 0;}`;
const art=buildWasm(lower(compile(code,'array-api.mku')));
test('bulk host signature, private snapshot includes only view window, mutation and shared buffer restrictions',()=>{
 let input=Float64Array.of(99,1.5,2.5,100).subarray(1,3);
 const rt=createWasmRuntime(art,()=>{input[1]=12;});
 assert.equal(rt.callF64Array('mutate',input),4);assert.deepEqual([...input],[1.5,12]);
 assert.ok(Object.is(rt.callF64Array('first',Float64Array.of(-0)),-0));
 assert.ok(Number.isNaN(rt.callF64Array('first',Float64Array.of(NaN))));
 assert.equal(rt.callF64Array('length',new Float64Array()),0);
 assert.throws(()=>rt.callF64Array('return_array',input),/No exported f64_array/);
 assert.throws(()=>rt.callF64Array('main',input),/No exported f64_array/);
 assert.throws(()=>rt.callInt('length',[0]),/No exported int/);assert.throws(()=>rt.callNumeric('length',[0]),/No exported numeric/);
 assert.throws(()=>rt.callF64Array('first',new Float32Array(2)as unknown as Float64Array),/requires Float64Array/);
 assert.throws(()=>rt.callF64Array('first',new Float64Array(1000001)),/requires Float64Array/);
 assert.throws(()=>rt.callF64Array('first',new Float64Array(new SharedArrayBuffer(8))),/shared memory/);
});
test('bulk host includes input allocation, preserves budgets/traps and reentry guards; reusable after failure',()=>{
 const input=Float64Array.of(1.5,2.5),rt=createWasmRuntime(art,()=>{},undefined,{maxAllocationBytes:32});
 const smaller=createWasmRuntime(art,()=>{},undefined,{maxAllocationBytes:31});
 assert.throws(()=>smaller.callF64Array('first',input),/array-api\.mku:1:1: Execution allocation limit exceeded/);
 assert.equal(rt.callF64Array('first',input),1.5);
 for(let i=0;i<10000;i++){if(i%500===0)assert.throws(()=>rt.callF64Array('trap',input),/out of bounds/);assert.equal(rt.callF64Array('first',input),1.5);}
 assert.deepEqual([...input],[1.5,2.5]);assert.equal(rt.runMain(),0);
 const zero=createWasmRuntime(art,()=>{},undefined,{maxSteps:0});assert.throws(()=>zero.callF64Array('first',input),/Execution step limit exceeded/);
 const flag=new Int32Array(new SharedArrayBuffer(4)),x=createWasmRuntime(art,()=>{},undefined,{cancelFlag:flag});
 Atomics.store(flag,0,1);assert.throws(()=>x.callF64Array('first',input),/cancel/i);
 Atomics.store(flag,0,0);assert.equal(x.callF64Array('first',input),1.5);
 let callback=()=>{};const nested=createWasmRuntime(art,()=>callback());
 callback=()=>{nested.callF64Array('first',input);};assert.throws(()=>nested.callF64Array('mutate',input),/Reentrant/);
 callback=()=>{};assert.equal(nested.callF64Array('mutate',input),4);assert.equal(input[0],1.5);
});
test('real f64 digital sample RMS matches independent bounded JS, variable length and signed-zero/NaN',()=>{
 const source=readFileSync('examples/f64-array-rms.mku','utf8'),p=compile(source),rt=createWasmRuntime(buildWasm(lower(p)),()=>{});
 let seed=5;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%2049-1024)/1024;};
 for(const size of [0,1,16,24,256,1024,4096])for(let i=0;i<6;i++){
  const data=Float64Array.from({length:size},()=>n());let sum=0;for(const x of data)sum+=x*x;
  assert.equal(rt.callF64Array('rms',data),size?Math.sqrt(sum/size):0);
 }
 assert.ok(Number.isNaN(rt.callF64Array('rms',Float64Array.of(NaN))));
 assert.equal(rt.callF64Array('rms',Float64Array.of(Infinity)),Infinity);
 assert.equal(rt.callF64Array('rms',Float64Array.of(0.5,-0.5)),0.5);
 assert.deepEqual(same(source),{value:0,output:'0.5\n'});
});
test('native f64_array explicitly unsupported only for selected graph; previous int/f64 graph unchanged',()=>{
 const p=lower(compile('fn work():int{return f64_array_length(f64_array_new(3));} fn safe():int{return to_int(3.5);} fn main():int{return 0;}'));
 assert.throws(()=>emitNativeC(p,'work'),/f64_array is not supported by native AOT yet/);assert.match(emitNativeC(p,'safe'),/VSlot/);
});
test('f64_array CLI check/run/wasm, portable package and native rejection',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-arrays-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/f64-array-rms.mku'),dest=join(root,'pack');
 const cmd=(...args:string[])=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:8000});
 try{
 const c=cmd('check','--json',src);assert.equal(c.status,0,c.stderr);assert.deepEqual(JSON.parse(c.stdout),{schemaVersion:1,ok:true,diagnostics:[]});
 for(const mode of ['run','wasm']){const r=cmd(mode,src);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'0.5\n');}
 const b=cmd('build-wasm',src,dest);assert.equal(b.status,0,b.stderr);
 const a=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(a.status,0,a.stderr);assert.equal(a.stdout,'0.5\n');
 const native=join(root,'native'),r=cmd('build-native',src,'main',native);assert.equal(r.status,1);assert.match(r.stderr,/f64_array is not supported by native AOT yet/);assert.equal(existsSync(native),false);
 const bad=join(root,'bad.mku');writeFileSync(bad,'fn main():int{let a=f64_array_new(1); f64_array_set(a,0,1);return 0;}');const invalid=cmd('check','--json',bad);assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stdout).diagnostics[0].code,'MK_TYPE');
 }finally{rmSync(root,{recursive:true,force:true});}
});
