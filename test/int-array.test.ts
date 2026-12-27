import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { lower } from '../src/ir';
import { buildWasm, runWasm } from '../src/wasm';
import { standardLibrary } from '../src/stdlib';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
function engines(source:string):{run:()=>unknown;ir:()=>unknown;wasm:()=>unknown;output:string[]} {
 const program=compile(source,'array.vibe'),ir=lower(program),output=['','',''];
 return {run:()=>run(program,standardLibrary(s=>{output[0]+=s;})),ir:()=>runIR(ir,standardLibrary(s=>{output[1]+=s;})),wasm:()=>runWasm(buildWasm(ir),s=>{output[2]+=s;}),output};
}
test('arrays are zero initialized, mutable, shared across calls and returned from functions',()=>{
 const e=engines(`fn make(n:int):int_array {return int_array_new(n);} fn update(a:int_array):int_array {int_array_set(a,1,42); return a;} fn main():int {let a=make(3); let b=update(a); print(int_array_length(a)); print(int_array_get(a,0)); print(int_array_get(b,1)); int_array_set(b,2,-8); print(int_array_get(a,2)); return 0;}`);
 e.run();e.ir();e.wasm();assert.deepEqual(e.output,['3\n0\n42\n-8\n','3\n0\n42\n-8\n','3\n0\n42\n-8\n']);
});
test('invalid sizes and indexes produce matching locations and errors',()=>{
 for(const source of ['fn main():int {let a=int_array_new(-1); return 0;}','fn main():int {let a=int_array_new(1000001); return 0;}','fn main():int {let a=int_array_new(0); return int_array_get(a,0);}','fn main():int {let a=int_array_new(2); return int_array_set(a,-1,5);}']){
  const e=engines(source);const messages=[e.run,e.ir,e.wasm].map(f=>{try{f();assert.fail('expected error');}catch(error){assert.ok(error instanceof Error);return error.message;}});assert.equal(messages[0],messages[1]);assert.equal(messages[1],messages[2]);assert.match(messages[0]!,/array\.vibe:1:\d+:/);
 }
});
test('compiler rejects incorrect element types, signatures, printing and array equality',()=>{
 for(const source of ['fn main():int {let a=int_array_new(true); return 0;}','fn main():int {let a=int_array_new(1); int_array_set(a,0,true); return 0;}','fn main():int {let a=int_array_new(1); print(a); return 0;}','fn main():int {let a=int_array_new(1); if(a==a){return 1;} return 0;}'])assert.throws(()=>compile(source));
});
test('packaged WASM retains array functions',()=>{
 const dir=mkdtempSync(join(tmpdir(),'vibe-array-'));try{const file=join(dir,'main.vibe'),out=join(dir,'app');writeFileSync(file,'fn main():int {let a=int_array_new(1); int_array_set(a,0,123); print(int_array_get(a,0)); return 0;}');const built=spawnSync(process.execPath,[resolve('dist/src/cli.js'),'build-wasm',file,out],{encoding:'utf8'});assert.equal(built.status,0,built.stderr);const result=spawnSync(process.execPath,[join(out,'run.cjs')],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'123\n');}finally{rmSync(dir,{recursive:true,force:true});}
});
test('sorting example runs identically on all engines',()=>{
 const file=resolve('examples/array-sort.vibe');
 for(const mode of ['run','wasm']){const result=spawnSync(process.execPath,[resolve('dist/src/cli.js'),mode,file],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'-3\n0\n12\n18\n27\n');}
});
test('array arguments evaluate left to right and mutation is visible immediately',()=>{
 const e=engines('fn main():int {let a=int_array_new(1); print(int_array_set(a,0,int_array_set(a,0,9)+1)); print(int_array_get(a,0)); return 0;}');e.run();e.ir();e.wasm();assert.deepEqual(e.output,['10\n10\n','10\n10\n','10\n10\n']);
});
