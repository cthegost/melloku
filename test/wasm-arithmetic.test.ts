import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import type { ExecutionOptions } from '../src/runtime/limits';
import { buildWasm, createWasmRuntime, wasmBuildOptionsFromEnv } from '../src/wasm';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

type Result = {value:number; output:string} | {error:string; output:string};
function compare(source:string,options:ExecutionOptions={}):Result {
  const p=compile(source,'arithmetic.vibe'), ir=lower(p);
  function capture(fn:(write:(s:string)=>void)=>unknown):Result {
    let output='';
    try {const value=fn(s=>{output+=s;});assert.equal(typeof value,'number');if(typeof value!=='number')throw new Error('Unexpected main result');return {value,output};}
    catch(e:unknown){return {error:e instanceof Error?e.message:String(e),output};}
  }
  const ast=capture(write=>run(p,standardLibrary(write),options));
  assert.deepEqual(capture(write=>runIR(ir,standardLibrary(write),options)),ast);
  for(const mode of ['inline','host'] as const){
    const artifact=buildWasm(ir,{integerArithmetic:mode});
    assert.ok(WebAssembly.validate(artifact.bytes as Uint8Array<ArrayBuffer>));
    assert.deepEqual(capture(write=>createWasmRuntime(artifact,write,undefined,options).runMain()),ast, mode+': '+source);
  }
  return ast;
}
test('WASM inline arithmetic matches both interpreters on full safe int boundaries and first error',()=>{
  const vals=[-Number.MAX_SAFE_INTEGER,-9007199254740990,-4503599627370496,-94906266,-2147483648,-2,-1,0,1,2,2147483647,94906265,94906266,4503599627370496,9007199254740990,Number.MAX_SAFE_INTEGER];
  const lit=(v:number)=>v<0?'(0-'+String(-v)+')':String(v);
  for(const a of vals)for(const b of vals)for(const op of ['+','-','*']){
    const source='fn main():int {print(7);return '+lit(a)+op+lit(b)+';}';
    const result=compare(source);
    // Exact integer oracle independent of f64.
    const x=BigInt(a),y=BigInt(b),expected=op==='+'?x+y:op==='-'?x-y:x*y;
    if(expected<BigInt(-Number.MAX_SAFE_INTEGER)||expected>BigInt(Number.MAX_SAFE_INTEGER)){
      assert.ok('error' in result && result.error.endsWith('Integer overflow'));
    }else assert.deepEqual(result,{value:Number(expected),output:'7\n'});
  }
});
test('WASM inline arithmetic preserves left-to-right effects, trap priority and short circuit',()=>{
  compare('fn f(x:int):int {print(x);return x;} fn main():int {return f(9007199254740991)+f(1)*f(1); }');
  compare('fn main():int {print(3);return (9007199254740991 + 1)+print(4); }');
  compare('fn main():int {print(false && (9007199254740991+1)==0); print(true || (9007199254740991*2)==0); return -7%3 + -7/3;}');
  compare('fn main():int {print("a"+"🌍");return string_length("x"+"y")+2;}');
});
test('WASM inline arithmetic uses the same exact fuel, allocation and output limits',()=>{
  const source='fn next(i:int):int {let a=int_array_new(1); int_array_set(a,0,2*i); return int_array_get(a,0)+1;} fn main():int{let i=0;while(i<3){print(next(i));i=i+1;}return i;}';
  for(let f=0;f<=32;f++)compare(source,{maxSteps:f});
  for(const f of [0,23,24,71,72,73])compare(source,{maxAllocationBytes:f});
  for(const f of [0,1,2,5,6,7])compare(source,{maxOutputBytes:f});
  compare('fn main():int {let i=2;return i*7;}',{signal:AbortSignal.abort()});
  compare('fn main():int {let i=2;return i*7;}',{timeoutMs:0});
});
test('WASM inline arithmetic handles zero signs and reuses the VM safely after arithmetic errors',()=>{
  const program=lower(compile('fn add(a:int,b:int):int{return a+b;} fn sub(a:int,b:int):int{return a-b;} fn mul(a:int,b:int):int{return a*b;} fn nested(a:int):int{print(a);return mul(a,2);} fn main():int{return 3*4;}','reuse.vibe'));
  for(const mode of ['inline','host'] as const){
    const lines:string[]=[];
    const vm=createWasmRuntime(buildWasm(program,{integerArithmetic:mode}),s=>lines.push(s));
    assert.equal(Object.is(vm.callInt('mul',[-4,0]),-0),false);
    assert.equal(Object.is(vm.callInt('mul',[-0,1]),-0),false);
    assert.equal(Object.is(vm.callInt('add',[-0,-0]),-0),false);
    assert.equal(Object.is(vm.callInt('sub',[-0,0]),-0),false);
    assert.throws(()=>vm.callInt('nested',[Number.MAX_SAFE_INTEGER]),/reuse\.vibe:1:\d+: Integer overflow/);
    assert.deepEqual(lines,[String(Number.MAX_SAFE_INTEGER)+'\n']);
    for(let i=0;i<10;i++){assert.equal(vm.callInt('nested',[i]),i*2);assert.equal(vm.runMain(),12);}
  }
});
test('WASM arithmetic switch selects different bytecode, same imports and default inline',()=>{
  const p=lower(compile('fn main():int {return 6*7+1-1;}','switch.vibe'));
  const packed=buildWasm(p),slow=buildWasm(p,{integerArithmetic:'host'}),fast=buildWasm(p,{integerArithmetic:'inline'});
  assert.deepEqual(packed,fast);assert.notDeepEqual(fast.bytes,slow.bytes);
  const imports=(b:Uint8Array)=>WebAssembly.Module.imports(new WebAssembly.Module(b as Uint8Array<ArrayBuffer>));
  assert.deepEqual(imports(fast.bytes),imports(slow.bytes));
  assert.deepEqual(wasmBuildOptionsFromEnv({}),{});
  assert.deepEqual(wasmBuildOptionsFromEnv({VIBE_WASM_ARITHMETIC:'host'}),{integerArithmetic:'host'});
  assert.throws(()=>wasmBuildOptionsFromEnv({VIBE_WASM_ARITHMETIC:'off'}),/must be inline or host/);
});
test('WASM CLI and standalone old/new packages agree; invalid build switch is rejected',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-p1-')),filename=join(dir,'p.vibe'),cli=resolve('dist/src/cli.js');
  const execute=(args:string[],mode:string)=>spawnSync(process.execPath,args,{encoding:'utf8',timeout:8000,env:{...process.env,VIBE_WASM_ARITHMETIC:mode}});
  try{
    writeFileSync(filename,'fn main():int { print(2*21); return 7+4-1; }');
    const artifacts:Buffer[]=[];
    for(const mode of ['host','inline']){
      const res=execute([cli,'wasm',filename],mode);assert.equal(res.status,0,res.stderr);assert.equal(res.stdout,'42\n');
      const dest=join(dir,mode);const built=execute([cli,'build-wasm',filename,dest],mode);assert.equal(built.status,0,built.stderr);
      artifacts.push(readFileSync(join(dest,'program.wasm')));
      const packaged=execute([join(dest,'run.cjs')],'host');assert.equal(packaged.status,0,packaged.stderr);assert.equal(packaged.stdout,'42\n');
    }
    assert.notDeepEqual(artifacts[0],artifacts[1]);
    const bad=execute([cli,'wasm',filename],'off');assert.equal(bad.status,1,bad.stderr);assert.match(bad.stderr,/must be inline or host/);
    const ast=execute([cli,'run',filename],'off');assert.equal(ast.status,0,ast.stderr);assert.equal(ast.stdout,'42\n');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
