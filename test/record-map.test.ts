import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { ExecutionBudget,ExecutionOptions } from '../src/runtime/limits';
import { Location } from '../src/compiler/diagnostics';
import { VibeRecordMap,MAX_RECORD_MAP_ENTRIES,MAX_RECORD_MAP_KEY_UNITS,RECORD_MAP_HEADER_BYTES,RECORD_MAP_ENTRY_BYTES } from '../src/runtime/record-map';
import { spawnSync } from 'node:child_process';
import { mkdtempSync,rmSync,readFileSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';

function same(code:string,opts:ExecutionOptions={},all=false){
 const p=compile(code,'map.mku'),ir=lower(p);
 function capture(fn:(write:(t:string)=>void)=>unknown){let out='';try{return {value:fn(x=>out+=x),out};}catch(e){return {error:(e as Error).message,out};}}
 const ref=capture(w=>run(p,standardLibrary(w),opts));assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w),opts)),ref);
 for(const integerArithmetic of ['host','inline'] as const)for(const controlFlow of ['structured','dispatch']as const){
  const a=buildWasm(ir,{integerArithmetic,controlFlow,...(all?{meter:'inline',depth:'inline',loop:'proved'}:{})});
  assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,opts).runMain()),ref);
 }
 return ref;
}
const point='struct P{x:int;}';
test('typed map: exact keys, stable first-seen slot, get/set/key/has/index, immutable old record, alias and safe mixed vector',()=>{
 const code=point+`fn map():int{return 8;}
 fn edit(a:map<P>):map<P>{map::set(a,"яблоко",P(7));map::set(a,"",P(2));return a;}
 fn main():int{let a=map::new<P>();let b=map::new<P>();let p=P(5);map::set(a,"😀",p);map::set(b,"😀",p);
 let old=map::get(a,"😀");let alias=edit(a);let i=map::index(alias,"😀");map::set_at(alias,i,P(9));
 let v=vec::new<P>();vec::push(v,map::get_at(alias,1));
 print(map::key_at(a,0));print(map::key_at(a,1));print(map::key_at(a,2));print(map::has(a,""));print(map::index(a,"absent"));
 print(old.x);print(map::get(b,"😀").x);print(vec::get(v,0).x);print(map::len(a));
 return map::get(a,"😀").x+map();}
 `;
 assert.deepEqual(same(code,{},true),{value:17,out:'😀\nяблоко\n\ntrue\n-1\n5\n5\n7\n3\n'});
});
test('case-sensitive exact Unicode and overwrite keeps first slot/key',()=>{
 const s=point+'fn main():int{let m=map::new<P>();map::set(m,"é",P(1));map::set(m,"é",P(2));map::set(m,"É",P(3));map::set(m,"😀a",P(4));map::set(m,"😀b",P(5));map::set(m,"é",P(8));print(map::len(m));print(map::key_at(m,0));print(map::key_at(m,1));return map::get_at(m,0).x+map::get(m,"é").x+map::get(m,"😀b").x;}';
 assert.deepEqual(same(s,{},true),{value:15,out:'5\né\né\n'});
});
test('static nominal and mutability constraints',()=>{
 const bad=[
  point+'struct Q{x:int;}fn main():int{let m=map::new<P>();map::set(m,"x",Q(2));return 0;}',
  point+'struct Q{x:int;}fn f(m:map<Q>):int{return 0;}fn main():int{return f(map::new<P>());}',
  point+'struct Q{m:map<P>;}fn main():int{return 0;}',
  point+'enum Q{P(map<P>);}fn main():int{return 0;}',
  point+'fn main():int{let m=map::new<P>();if(m==m){return 1;}return 0;}',
  point+'fn main():int{return map::len(vec::new<P>());}',
  'fn main():int{let m=map::new<Missing>();return 0;}',
  'enum E{A;}fn main():int{let m=map::new<E>();return 0;}',
  point+'fn main():int{let m=map::new<P>(1);return 0;}',
  point+'fn main():int{let m=map::new<P>();map::get(m,0);return 0;}',
  point+'fn main():int{let m=map::new<P>();map::get_at(m,"x");return 0;}',
  point+'fn f(m:map<Missing>):int{return 0;}fn main():int{return 0;}',
 ];
 for(const s of bad)assert.throws(()=>compile(s),s);
});
test('errors and exact limits, source fuel and active cancellation agree across backends',()=>{
 const examples=[
 ['let m=map::new<P>();map::get(m,"missing");',/Map key not found/],
 ['let m=map::new<P>();map::get_at(m,0);',/Map index 0/],
 ['let m=map::new<P>();map::set(m,"x",P(1));map::set_at(m,-1,P(2));',/Map index -1/],
 ['let m=map::new<P>();map::has(m,"'+'a'.repeat(4097)+'");',/4096 UTF-16 units/],
 ]as const;
 for(const [body,re] of examples)assert.match(same(point+'fn main():int{'+body+'return 0;}').error!,re);
 const s=point+'fn main():int{let m=map::new<P>();let p=P(print(1));map::set(m,"x",p);map::set(m,"x",p);map::set_at(m,0,p);return map::get(m,"x").x;}';
 assert.match(same(s,{maxAllocationBytes:111}).error!,/allocation limit/);
 assert.deepEqual(same(s,{maxAllocationBytes:112}),{value:1,out:'1\n'});
 for(let steps=0;steps<10;steps++)same(s,{maxSteps:steps},true);
 const ac=new AbortController();ac.abort();assert.match(same(s,{signal:ac.signal},true).error!,/cancelled/);
 const k='😀'.repeat(MAX_RECORD_MAP_KEY_UNITS/2),p=point+'fn main():int{let a=map::new<P>();map::set(a,"'+k+'",P(7));return map::get(a,"'+k+'").x;}';assert.deepEqual(same(p),{value:7,out:''});
});
test('WASM handles remain private and reset after traps and successes',()=>{
 const p=compile(point+'fn hidden():map<P>{return map::new<P>();}fn kernel(n:int):int{let a=map::new<P>();map::set(a,"k",P(n));return map::get_at(a,n).x;}fn main():int{return kernel(0);}');
 const vm=createWasmRuntime(buildWasm(lower(p)),()=>{});
 assert.throws(()=>vm.callInt('hidden',[]));assert.throws(()=>vm.callNumeric('hidden',[]));assert.throws(()=>vm.callInt('kernel',[-1]),/Map index -1/);
 for(let i=0;i<20;i++)assert.equal(vm.callInt('kernel',[0]),0);
});
test('AVL structurally balanced at cap under sorted, reverse and shuffled common-prefix insertion; slots stable',()=>{
 const loc={file:'host',line:1,column:1};
 type DebugNode={key:string;token:number;value:number;height:number;left:number;right:number};
 for(const order of ['asc','desc','random']){
  const b=new ExecutionBudget(),m=new VibeRecordMap<number,number>('P',loc,b);
  const keys=Array.from({length:MAX_RECORD_MAP_ENTRIES},(_,i)=>'common-prefix-'+String(i).padStart(6,'0'));
  if(order==='desc')keys.reverse();
  if(order==='random'){let s=3;for(let i=keys.length-1;i>0;i--){s=(Math.imul(s,1664525)+1013904223)>>>0;const j=s%(i+1);[keys[i],keys[j]]=[keys[j]!,keys[i]!];}}
  keys.forEach((s,i)=>m.set(s,i,i,loc,b));
  const raw=m as unknown as {nodes:DebugNode[];root:number},seen=new Set<number>();
  function inspect(i:number,min?:string,max?:string):number{
   if(i<0)return 0;assert.ok(!seen.has(i));seen.add(i);const n=raw.nodes[i]!;
   assert.ok((min===undefined||n.key>min)&&(max===undefined||n.key<max));const l=inspect(n.left,min,n.key),r=inspect(n.right,n.key,max);
   assert.equal(n.height,Math.max(l,r)+1);assert.ok(Math.abs(l-r)<=1);return n.height;
  }
  assert.ok(inspect(raw.root)<=23);assert.equal(seen.size,MAX_RECORD_MAP_ENTRIES);
  keys.forEach((k,i)=>{assert.equal(m.index(k,loc,b),i);assert.equal(m.keyAt(i,loc,b),i);assert.equal(m.getAt(i,loc,b),i);});
  assert.throws(()=>m.set('absent',0,0,loc,b),/entry limit/);
  assert.equal(m.set(keys[0]!,123,-1,loc,b),-1);assert.equal(m.keyAt(0,loc,b),0);assert.equal(m.length(loc,b),MAX_RECORD_MAP_ENTRIES);
 }
});
test('long same-prefix keys, failed allocation and in-search cancellation leave slots intact',()=>{
 const loc={file:'host',line:1,column:1};
 class Counting extends ExecutionBudget{bytes=0;reserve(n:number,l:Location){super.reserve(n,l);this.bytes+=n;}}
 const b=new Counting({maxAllocationBytes:RECORD_MAP_HEADER_BYTES+RECORD_MAP_ENTRY_BYTES*256});
 const m=new VibeRecordMap<string,string>('P',loc,b),prefix='x'.repeat(MAX_RECORD_MAP_KEY_UNITS-4);
 for(let i=0;i<256;i++){const k=prefix+String(i).padStart(4,'0');m.set(k,k,k,loc,b);}
 assert.equal(b.bytes,RECORD_MAP_HEADER_BYTES+RECORD_MAP_ENTRY_BYTES*256);
 assert.throws(()=>m.set(prefix+'9999','bad','bad',loc,b),/allocation limit/);
 assert.equal(m.length(loc,b),256);assert.equal(m.index(prefix+'9999',loc,b),-1);
 assert.equal(m.set(prefix+'0010','new','updated',loc,b),'updated');assert.equal(m.keyAt(10,loc,b),prefix+'0010');
 class Trip extends ExecutionBudget{n=0;override check(l:Location){if(++this.n===4)throw new Error('test cancellation');super.check(l);}}
 assert.throws(()=>m.set(prefix+'9998','bad','bad',loc,new Trip()),/test cancellation/);
 assert.equal(m.length(loc,b),256);assert.equal(m.index(prefix+'9998',loc,b),-1);
 for(let i=0;i<256;i++){const k=prefix+String(i).padStart(4,'0');assert.equal(m.get(k,loc,b),i===10?'updated':k);}
 const fresh=new ExecutionBudget(),extra=new VibeRecordMap<string,string>('P',loc,fresh);
 for(const k of ['\0','__proto__','constructor','é','é','😀','']){extra.set(k,k,k,loc,fresh);assert.equal(extra.get(k,loc,fresh),k);}
 assert.equal(extra.length(loc,fresh),7);
});
test('old/new CLI, independent package, different cardinality and malformed rows produce identical complete report',t=>{
 const dir=mkdtempSync(join(tmpdir(),'melloku-map-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const root=resolve('examples/indexed-frame-report'),cli=resolve('dist/src/cli.js'),entry=join(root,'main.mku'),linear=resolve('examples/grouped-frame-report/main.mku'),data=join(root,'frames.tsv'),pkg=join(dir,'pkg'),expected=readFileSync(join(root,'expected.txt'),'utf8');
 function call(args:string[]){return spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:20000});}
 assert.equal(JSON.parse(call([cli,'check','--json',entry]).stdout).ok,true);
 for(const mode of ['run','wasm'])for(const src of [entry,linear]){const r=call([cli,mode,src,'--input',data]);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,expected);}
 const b=call([cli,'build-wasm',entry,pkg]);assert.equal(b.status,0,b.stderr);
 assert.equal(call([join(pkg,'run.cjs'),'--input',data]).stdout,expected);
 const many=join(dir,'many');const rows=Array.from({length:300},(_,i)=>'🎥clip'+i+'\t12');writeFileSync(many,rows.reverse().join('\r\n')+'\r\n🎥clip5\t23\r\ninvalid');
 const a=call([cli,'run',linear,'--input',many]),c=call([join(pkg,'run.cjs'),'--input',many]);
 assert.equal(a.status,0,a.stderr);assert.equal(c.status,0,c.stderr);assert.equal(a.stdout,c.stdout);assert.match(c.stdout,/🎥clip5\t2\t1\t35/);assert.match(c.stdout,/rejected=1\n$/);
 const n=call([cli,'build-native',entry,'main',join(dir,'native')]);assert.notEqual(n.status,0);assert.match(n.stderr,/native|AOT/i);
});
