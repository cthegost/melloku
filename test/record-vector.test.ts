import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { ExecutionBudget,ExecutionOptions } from '../src/runtime/limits';
import { VibeRecordVector,MAX_RECORD_VECTOR_LENGTH } from '../src/runtime/record-vector';
import { VibeRecord } from '../src/runtime/record';
import { spawnSync } from 'node:child_process';
import { mkdtempSync,rmSync,readFileSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';

function same(code:string,opts:ExecutionOptions={},all=false){
 const p=compile(code,'vector.mku'),ir=lower(p);
 function capture(fn:(write:(t:string)=>void)=>unknown){let out='';try{return {value:fn(x=>out+=x),out};}catch(e){return {error:(e as Error).message,out};}}
 const ref=capture(w=>run(p,standardLibrary(w),opts));assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w),opts)),ref);
 for(const integerArithmetic of ['host','inline'] as const)for(const controlFlow of ['structured','dispatch']as const){
  const a=buildWasm(ir,{integerArithmetic,controlFlow,...(all?{meter:'inline',depth:'inline',loop:'proved'}:{})});
  assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,opts).runMain()),ref);
 }
 return ref;
}
const point='struct P{x:int;}';
test('typed growable collection: aliases across function boundary, independent vectors, immutable value reuse, return types and old names',()=>{
 const code=point+`fn vec():int{return 8;}
 fn edit(a:vec<P>):vec<P>{vec::push(a,P(2));vec::set(a,0,P(7));return a;}
 fn main():int{let a=vec::new<P>();let b=vec::new<P>(3);let p=P(5);vec::push(a,p);vec::push(b,p);
 let alias=edit(a);let n=vec::pop(alias);print(n.x);print(vec::get(b,0).x);print(vec::len(a));
 return vec::get(a,0).x+vec();}
 `;
 assert.deepEqual(same(code,{},true),{value:15,out:'2\n5\n1\n'});
});
test('more than four logical slots, repeated growth, pop and reinsert agree on all backends',()=>{
 const code=point+'fn main():int{let a=vec::new<P>();let i=0;while(i<129){vec::push(a,P(i));i=i+1;}let s=0;while(vec::len(a)>0){s=s+vec::pop(a).x;}vec::push(a,P(7));return s+vec::get(a,0).x;}';
 assert.deepEqual(same(code,{},true),{value:8263,out:''});
});
test('vector element types are nominal; reject arrays/nested mutable members, unknown types, equality, generic misuse and bad arity',()=>{
 const bad=[
  point+'struct Q{x:int;}fn main():int{let a=vec::new<P>();vec::push(a,Q(2));return 0;}',
  point+'struct Q{x:int;}fn f(v:vec<Q>):int{return 2;}fn main():int{return f(vec::new<P>());}',
  point+'struct Q{p:vec<P>;}fn main():int{return 0;}',
  point+'enum Q{P(vec<P>);}fn main():int{return 0;}',
  point+'fn main():int{let v=vec::new<P>();if(v==v){return 1;}return 0;}',
  point+'fn main():int{return vec::len(P(2));}',
  'fn main():int{let v=vec::new<Missing>();return 0;}',
  'enum E{A;}fn main():int{let v=vec::new<E>();return 0;}',
  point+'fn main():int{let v=vec::new<P>(true);return 0;}',
  point+'fn main():int{let v=vec::new<P>();vec::get(v,0,1);return 0;}',
  point+'fn f(v:vec<Missing>):int{return 0;}fn main():int{return 0;}',
 ];
 for(const s of bad)assert.throws(()=>compile(s),s);
});
test('source-located errors: length/capacity/index bounds, empty pop, allocation and cancellation contracts',()=>{
 const examples=[
 ['let a=vec::new<P>(-1);',/Vector capacity/],
 ['let a=vec::new<P>(1000001);',/Vector capacity/],
 ['let a=vec::new<P>();vec::get(a,0);',/Vector index 0/],
 ['let a=vec::new<P>();vec::push(a,P(1));vec::set(a,-1,P(2));',/Vector index -1/],
 ['let a=vec::new<P>();vec::pop(a);',/empty vector/],
 ]as const;
 for(const [body,re] of examples)assert.match(same(point+'fn main():int{'+body+'return 0;}').error!,re);
 const s=point+'fn main():int{let a=vec::new<P>();let p=P(print(1));vec::push(a,p);return vec::get(a,0).x;}';
 // Header 16, immutable record 24, first allocation of 4 slots 32 = 72.
 assert.match(same(s,{maxAllocationBytes:71}).error!,/allocation limit/);
 assert.deepEqual(same(s,{maxAllocationBytes:72}),{value:1,out:'1\n'});
 for(let steps=0;steps<7;steps++)same(s,{maxSteps:steps},true);
 const ac=new AbortController();ac.abort();assert.match(same(s,{signal:ac.signal},true).error!,/cancelled/);
});
test('runtime vector allocation is cumulative, max bounded, failed growth never changes length, pop releases slot not cost',()=>{
 const loc={file:'host',line:1,column:1};
 class Counting extends ExecutionBudget{bytes=0;reserve(n:number,l:typeof loc){super.reserve(n,l);this.bytes+=n;}}
 const budget=new Counting({maxAllocationBytes:16+8*12}),v=new VibeRecordVector<number>('P',0,loc,budget);
 for(let i=0;i<8;i++)v.push(i,loc,budget);
 assert.equal(budget.bytes,112);assert.throws(()=>v.push(8,loc,budget),/allocation limit/);
 assert.equal(v.length(loc,budget),8);assert.equal(v.pop(loc,budget),7);assert.equal(v.push(90,loc,budget),8);assert.equal(v.get(7,loc,budget),90);
 assert.equal(budget.bytes,112);
 const large=new ExecutionBudget(),cap=new VibeRecordVector<number>('P',MAX_RECORD_VECTOR_LENGTH,loc,large);
 for(let i=0;i<MAX_RECORD_VECTOR_LENGTH;i++)cap.push(1,loc,large);
 assert.throws(()=>cap.push(1,loc,large),/length limit/);
});
test('WASM vector handles stay private across exports, repeated traps and subsequent successful calls',()=>{
 const p=compile(point+'fn hidden():vec<P>{return vec::new<P>();}fn kernel(n:int):int{let a=vec::new<P>(n);vec::push(a,P(n));return vec::pop(a).x;}fn main():int{return kernel(2);}');
 const vm=createWasmRuntime(buildWasm(lower(p)),()=>{});
 assert.throws(()=>vm.callInt('hidden',[]));assert.throws(()=>vm.callNumeric('hidden',[]));assert.throws(()=>vm.callInt('kernel',[-1]),/Vector capacity/);
 for(let i=0;i<10;i++)assert.equal(vm.callInt('kernel',[i]),i);
});
test('grouped report: exact output through source CLI, staged portable package, no empty output on unknown data',t=>{
 const dir=mkdtempSync(join(tmpdir(),'melloku-vec-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const root=resolve('examples/grouped-frame-report'),cli=resolve('dist/src/cli.js'),entry=join(root,'main.mku'),data=join(root,'frames.tsv'),pkg=join(dir,'pkg'),expected=readFileSync(join(root,'expected.txt'),'utf8');
 function call(args:string[]){return spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:20000});}
 assert.equal(JSON.parse(call([cli,'check','--json',entry]).stdout).ok,true);
 for(const mode of ['run','wasm']){const r=call([cli,mode,entry,'--input',data]);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,expected);}
 const b=call([cli,'build-wasm',entry,pkg]);assert.equal(b.status,0,b.stderr);
 assert.equal(call([join(pkg,'run.cjs'),'--input',data]).stdout,expected);
 const many=join(dir,'many');const rows=Array.from({length:140},(_,i)=>'clip'+i+'\t12');writeFileSync(many,rows.join('\n')+'\nclip5\t23');
 const m=call([join(pkg,'run.cjs'),'--input',many]);assert.equal(m.status,0,m.stderr);assert.equal(m.stdout,rows.map((_,i)=>'clip'+i+(i===5?'\t2\t1\t35':'\t1\t0\t12')).join('\n')+'\nrejected=0\n');
 const n=call([cli,'build-native',entry,'main',join(dir,'native')]);assert.notEqual(n.status,0);assert.match(n.stderr,/native|AOT/i);
});
