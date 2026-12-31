import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { compile,compileProject } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { emitNativeC } from '../src/native';
import { standardLibrary } from '../src/stdlib';
import type { ExecutionOptions } from '../src/runtime/limits';

function same(code:string,opts:ExecutionOptions={}){
 const p=compile(code,'records.mku'),ir=lower(p);
 function capture(fn:(write:(s:string)=>void)=>unknown){let out='';try{return {value:fn(s=>out+=s),output:out};}catch(e){return {error:(e as Error).message,output:out};}}
 const ref=capture(w=>run(p,standardLibrary(w),opts));
 assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w),opts)),ref);
 for(const mode of ['inline','host']as const){const a=buildWasm(ir,{integerArithmetic:mode});assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,opts).runMain()),ref);}
 return ref;
}
const pdef='struct P { x:f64; y:f64; } ';
test('nominal records: constructor, fields, mixed primitives, function return, local reassignment independent aliases',()=>{
 const source=`struct Node { n:int; coord:f64; active:bool; title:string; }
 fn with_title(p:Node,title:string):Node{return Node(p.n,p.coord,p.active,title);}
 fn relay(p:Node,depth:int):Node{if(depth==0){return p;}return relay(p,depth-1);}
 fn main():int{
  let a=Node(5,2.5,true,"旧");let b=a;
  a=with_title(a,"new"+" 🌍");let c=relay(b,4);
  print(a.title);print(c.title);print(b.coord);print(-b.coord);print(c.active);
  print(with_title(c,"x").title);print((a).title);return c.n;
 }`;
 assert.deepEqual(same(source),{value:5,output:'new 🌍\n旧\n2.5\n-2.5\ntrue\nx\nnew 🌍\n'});
 assert.deepEqual(same('fn struct():int{return 8;}fn main():int{return struct();}'),{value:8,output:''});
});
test('nominal records: reject foreign same-layout type, mutation, bad fields, bad constructors, mutable fields, reserved collisions',()=>{
 const invalid=[
   pdef+'struct Q{x:f64;y:f64;} fn f(p:P):f64{return p.x;} fn main():int{return to_int(f(Q(1.0,2.0)));}',
   pdef+'fn main():int{let p=P(1.0,2.0);p.x=3.0;return 0;}',
   pdef+'fn main():int{let p=P(1.0,2.0);return to_int(p.z);}',
   pdef+'fn main():int{return to_int(P(1,2.0).x);}',
   pdef+'fn main():int{return to_int(P(1.0).x);}',
   pdef+'fn main():int{let a=P(1.0,1.0);print(a==a);return 0;}',
   pdef+'fn main():int{print(P(1.0,1.0));return 0;}',
   'struct P {a:int; a:bool;} fn main():int{return 0;}',
   'struct A {a:int_array;} fn main():int{return 0;}',
   'struct P {p:P;} fn main():int{return 0;}',
   'struct A {x:int;} struct B {a:Missing;} fn main():int{return 0;}',
   'struct P {} fn main():int{return 0;}',
   'struct P { '+Array.from({length:33},(_,i)=>'f'+i+':int;').join(' ')+' } fn main():int{return 0;}',
   'struct f64 {x:int;} fn main():int{return 0;}',
   'struct print {x:int;} fn main():int{return 0;}',
   'struct Point {x:int;} fn Point():int{return 1;} fn main():int{return 0;}',
   'fn bad(x:Unknown):int{return 0;} fn main():int{return 0;}',
   'fn main():int{let x=2;return x.foo;}',
   'fn main():int {return 1.0;}',
 ];
 for(const s of invalid)assert.throws(()=>compile(s),s);
 assert.throws(()=>compile(pdef+'struct Q{x:f64;y:f64;} fn f(x:P):int{return 0;} fn main():int{return f(Q(0.0,0.0));}'),/No matching signature for 'f\(Q\)'.*f\(P\)/);
});
test('record allocation is charged after argument effects; read/immutable alias no new allocation; fuel and cancel shared',()=>{
 const code='struct Pair { x:int; y:int; } fn echo(p:Pair):Pair{return p;} fn main():int{let p=Pair(print(1),print(2));let q=echo(p);print(q.y);return p.x;}';
 for(const cap of [0,31,32,33,64]){const r=same(code,{maxAllocationBytes:cap});if(cap<32){assert.match((r as {error:string}).error,/Execution allocation limit exceeded/);assert.equal(r.output,'1\n2\n');}else assert.deepEqual(r,{value:1,output:'1\n2\n2\n'});}
 for(let cap=0;cap<12;cap++)same(code,{maxSteps:cap});
 for(let cap=0;cap<9;cap++)same(code,{maxOutputBytes:cap});
 same(code,{signal:AbortSignal.abort()});same(code,{timeoutMs:0});
 assert.deepEqual(same(pdef+'fn main():int{let p=P(1.0/-0.0,0.0/0.0);print(p.x);print(p.y!=p.y);return 0;}'),{value:0,output:'-Infinity\ntrue\n'});
});
test('record declarations resolve across exact-path project imports and duplicate declarations fail',()=>{
 const files:Record<string,string>={'main.mku':'import "shape.mku";fn main():int{return make().x;}','shape.mku':'struct Point {x:int;y:int;} fn make():Point{return Point(9,3);}'};
 const p=compileProject('main.mku',f=>files[f]!,(_from,f)=>f);
 assert.equal(run(p,standardLibrary(()=>{})),9);assert.equal(runIR(lower(p),standardLibrary(()=>{})),9);
 assert.equal(createWasmRuntime(buildWasm(lower(p)),()=>{}).runMain(),9);
 files['main.mku']='import "shape.mku";struct Point {z:int;} fn main():int{return 0;}';
 assert.throws(()=>compileProject('main.mku',f=>files[f]!,(_from,f)=>f),/Duplicate or reserved record name/);
});
test('record maximum 32 fields and multiple constructor arities preserve order and types',()=>{
 const n=32,decl='struct Large{'+Array.from({length:n},(_,i)=>'f'+i+':int;').join('')+'}';
 const code=decl+'struct One{a:int;} fn main():int{let p=Large('+Array.from({length:n},(_,i)=>String(i)).join(',')+');let q=One(p.f31);return p.f1+q.a;}';
 assert.deepEqual(same(code),{value:32,output:''});
});
test('record handles cannot cross numeric host ABI; calls/traps clear lifetimes and retain original budgets',()=>{
 const code='struct P{x:int;y:int;} fn make(v:int):P{return P(v,1);} fn use(p:P):int{return p.x;} fn work(x:int):int{let p=make(x);if(x==0){return 1/0;}return use(p);}fn main():int{return 0;}';
 const p=lower(compile(code)),a=buildWasm(p),rt=createWasmRuntime(a,()=>{},undefined,{maxAllocationBytes:32});
 assert.throws(()=>rt.callInt('make',[2]),/No exported int/);assert.throws(()=>rt.callNumeric('make',[2]),/No exported numeric/);
 assert.throws(()=>rt.callInt('use',[0]),/No exported int/);assert.throws(()=>rt.callNumeric('use',[0]),/No exported numeric/);
 for(let i=0;i<10000;i++){if(i%500===0)assert.throws(()=>rt.callInt('work',[0]),/Division by zero/);assert.equal(rt.callInt('work',[i+1]),i+1);}
 assert.equal(rt.runMain(),0);
 let callback=()=>{};const nested=createWasmRuntime(buildWasm(lower(compile('struct P{x:int;} fn work():int{let p=P(1);print(p.x);return p.x;}fn main():int{return 0;}'))),()=>callback());
 callback=()=>{nested.callInt('work',[]);};assert.throws(()=>nested.callInt('work',[]),/Reentrant/);callback=()=>{};assert.equal(nested.callInt('work',[]),1);
});
test('flat Rect ROI matches independent fractional geometry, including overlap, disjoint, containment and random',()=>{
 const code=readFileSync('examples/record-roi.mku','utf8'),p=compile(code),rt=createWasmRuntime(buildWasm(lower(p)),()=>{});
 let seed=5;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%10000/8;};
 const fixtures=[[0.25,0.5,3.5,2,0.5,1,2.25,1],[0.25,0.5,3.5,2,3.75,0.5,1,1],[0.25,0.5,3.5,2,-1,-1,50,50]];
 for(let i=0;i<1024;i++)fixtures.push([n(),n(),n()+0.125,n()+0.125,n(),n(),n()+0.125,n()+0.125]);
 for(const v of fixtures){const [x,y,w,h,bx,by,bw,bh]=v as [number,number,number,number,number,number,number,number];
  const dx=Math.max(0,Math.min(x+w,bx+bw)-Math.max(x,bx)),dy=Math.max(0,Math.min(y+h,by+bh)-Math.max(y,by));
  assert.equal(rt.callNumeric('classify',v),dx*dy/(w*h));
 }
 assert.deepEqual(same(code),{value:0,output:String(2.25/7)+'\n'});
});
test('native records explicitly rejected in selected graph; unrelated int export still native',()=>{
 const ir=lower(compile('struct P{x:int;} fn f():P{return P(1);}fn work():int{return f().x;}fn intonly():int{return 2;}fn main():int{if(false){print(P(1).x);}return 0;}'));
 for(const name of ['f','work','main'])assert.throws(()=>emitNativeC(ir,name),/records are not supported by native AOT yet/);
 assert.match(emitNativeC(ir,'intonly'),/vibe_entry/);
});
test('record CLI check, source AST/WASM, portable package, native rejection without destination',()=>{
 const root=mkdtempSync(join(tmpdir(),'melloku-records-')),cli=resolve('dist/src/cli.js'),src=resolve('examples/record-roi.mku'),dest=join(root,'pack');
 const cmd=(...args:string[])=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:8000});
 try{
 const c=cmd('check','--json',src);assert.equal(c.status,0,c.stderr);assert.deepEqual(JSON.parse(c.stdout),{schemaVersion:1,ok:true,diagnostics:[]});
 for(const mode of ['run','wasm']){const r=cmd(mode,src);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,String(2.25/7)+'\n');}
 const b=cmd('build-wasm',src,dest);assert.equal(b.status,0,b.stderr);
 const a=spawnSync(process.execPath,[join(dest,'run.cjs')],{encoding:'utf8'});assert.equal(a.status,0,a.stderr);assert.equal(a.stdout,String(2.25/7)+'\n');
 const native=join(root,'native'),r=cmd('build-native',src,'main',native);assert.equal(r.status,1);assert.match(r.stderr,/records are not supported by native AOT yet/);assert.equal(existsSync(native),false);
 const bad=join(root,'bad.mku');writeFileSync(bad,'struct P{x:int;} fn main():int{return P(1).y;}');const invalid=cmd('check','--json',bad);assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stdout).diagnostics[0].code,'MK_TYPE');
 }finally{rmSync(root,{recursive:true,force:true});}
});
