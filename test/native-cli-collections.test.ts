import {test, type TestContext} from 'node:test';
import {strict as assert} from 'node:assert';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync,openSync,closeSync,readSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {compile} from '../src/compiler';
import {lower} from '../src/ir';
import {run} from '../src/runtime';
import {runIR} from '../src/ir-runtime';
import {standardLibrary} from '../src/stdlib';
import {buildWasm,createWasmRuntime} from '../src/wasm';
import {type ExecutionOptions} from '../src/runtime/limits';

import {makeLineReader} from '../src/input';

const supported=(process.platform==='darwin'&&(process.arch==='arm64'||process.arch==='x64'))||
  (process.platform==='linux'&&process.arch==='x64');
const skip=!supported?'Unsupported native host':!existsSync(process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang')?'System native compiler unavailable':false;
const cli=resolve(__dirname,'../src/cli.js');
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'melloku-cli-collections-v1-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
function invoke(path:string,args:string[],cwd:string,extra:NodeJS.ProcessEnv={}){
  // Pass a real descriptor so a fast child that intentionally ignores stdin
  // cannot race Node's write to an input pipe (EPIPE). Verify the shared
  // file offset did not move: the native CLI must not read ambient stdin.
  const sentinel=Buffer.from('unguarded stdin\n'),input=join(cwd,'unused-stdin.txt');
  writeFileSync(input,sentinel);
  const fd=openSync(input,'r');
  try{
    const r=spawnSync(path,args,{cwd,env:{...cleanEnv,...extra},encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024,shell:false,stdio:[fd,'pipe','pipe']});
    assert.ifError(r.error);assert.equal(r.signal,null);
    const rest=Buffer.alloc(sentinel.length);
    assert.equal(readSync(fd,rest),sentinel.length);
    assert.deepEqual(rest,sentinel);
    return r;
  }finally{closeSync(fd);}
}
type Options=ExecutionOptions&{cancel?:boolean};
type Observation={output:string;error:string|null};
function command(file:string|undefined,args:readonly string[],options:Options={}){
  const flags:string[]=[];
  for(const [key,flag] of [['maxSteps','--fuel'],['maxAllocationBytes','--allocation'],['maxOutputBytes','--output'],['timeoutMs','--timeout-ms']] as const){
    if(options[key]!==undefined)flags.push(flag,String(options[key]));
  }
  if(options.cancel)flags.push('--cancel');
  if(file!==undefined)flags.push('--input',file);
  return ['run',...flags,'--',...args];
}
function fixture(root:string,name:string,source:string,file=join(root,name+'.mku')){
  writeFileSync(file,source);
  const pkg=join(root,name),b=invoke(process.execPath,[cli,'build-native',file,'main',pkg],root,{MELLOKU_NATIVE_ABI:'cli-collections-v1'});
  assert.equal(b.status,0,b.stderr);
  const meta=JSON.parse(readFileSync(join(pkg,'target.json'),'utf8'));
  assert.equal(meta.entryABI,'cli-collections-v1');assert.equal(meta.optimization,'stock');
  const program=compile(source,file),ir=lower(program);
  const wasm=[...(['host','inline'] as const)].flatMap(integerArithmetic=>
    (['structured','dispatch'] as const).map(controlFlow=>buildWasm(ir,{integerArithmetic,controlFlow})));
  const bin=join(pkg,'program');
  function differential(input:string|Buffer|undefined,args:string[]=[],options:Options={}):Observation {
    const inputPath=input===undefined?undefined:join(root,'input');
    if(inputPath!==undefined)writeFileSync(inputPath,input!);
    const {cancel,...limits}=options,opts={...limits,...(cancel?{signal:AbortSignal.abort()}:{})};
    function capture(f:(write:(t:string)=>void,read:ReturnType<typeof makeLineReader>|undefined)=>unknown):Observation{
      let output='';const fd=inputPath===undefined?undefined:openSync(inputPath,'r');
      try{f(x=>output+=x,fd===undefined?undefined:makeLineReader(fd,32768));return {output,error:null};}
      catch(e){return {output,error:(e as Error).message};}
      finally{if(fd!==undefined)closeSync(fd);}
    }
    const expected=capture((w,r)=>run(program,standardLibrary(w,r,args),opts));
    assert.deepEqual(capture((w,r)=>runIR(ir,standardLibrary(w,r,args),opts)),expected);
    for(const a of wasm)assert.deepEqual(capture((w,r)=>createWasmRuntime(a,w,r,opts,args).runMain()),expected);
    const r=invoke(bin,command(inputPath,args,options),root);
    assert.deepEqual({output:r.stdout,error:r.status===0?null:r.stderr.trimEnd()},expected,name);
    if(expected.error)assert.equal(r.status,1);else{assert.equal(r.status,0);assert.equal(r.stderr,'');}
    return expected;
  }
  return {bin,differential};
}

const point='struct P{x:int;}';

test('Native collections: aliased mutable vectors and maps, independent slots, nested immutable payloads across calls', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'nested',`
 enum Kind { Real(f64); Text(string); Empty; }
 struct Meta { kind:Kind; label:string; ok:bool; }
 struct Row { id:int; meta:Meta; }
 fn alias(v:vec<Row>,m:map<Row>,r:Row):vec<Row>{
  vec::push(v,r);map::set(m,"new",r);return v;
 }
 fn map_alias(m:map<Row>):map<Row>{return m;}
 fn show(r:Row):int {
  print(r.id);print(r.meta.label);print(r.meta.ok);
  match(r.meta.kind){
    Kind.Real(x){print(to_int(x*2.0));}
    Kind.Text(s){print(s);}
    Kind.Empty(){print("empty");}
  }return 0;
 }
 fn main():int{
  let a=vec::new<Row>();let b=vec::new<Row>(3);
  let m=map::new<Row>();let n=map::new<Row>();
  let old=Row(10,Meta(Kind.Real(2.5),"first",true));
  let replacement=Row(20,Meta(Kind.Text("😀"),"next",false));
  print(vec::push(a,old));vec::push(b,old);
  map::set(m,"same",old);map::set(n,"same",old);
  let av=alias(a,m,replacement);let am=map_alias(m);
  let saved=vec::get(av,0);
  show(vec::set(av,0,replacement));
  show(vec::pop(a));print(vec::len(a));show(vec::get(b,0));show(saved);
  show(map::set_at(am,map::index(am,"same"),replacement));
  print(map::len(m));print(map::key_at(m,0));print(map::key_at(m,1));
  print(map::has(m,"new"));print(map::has(m,"absent"));print(map::index(m,"absent"));
  show(map::get(m,"same"));show(map::get_at(m,1));show(map::get(n,"same"));
  return 0;
 }`);
 const expected=['1','20','next','false','😀','20','next','false','😀','1','10','first','true','5','10','first','true','5',
 '20','next','false','😀','2','same','new','true','false','-1','20','next','false','😀','20','next','false','😀','10','first','true','5'].join('\n')+'\n';
 assert.deepEqual(f.differential(undefined),{output:expected,error:null});
});

test('Native collections: exact cumulative vector growth, reuse pop capacity and exact map insertion charges', {skip,timeout:60000},t=>{
 const root=temp(t);
 const v=fixture(root,'vector-budget',point+`fn main():int{
  let a=vec::new<P>();let p=P(print(1));let i=0;
  while(i<9){vec::push(a,p);i=i+1;}
  print(vec::len(a));print(vec::pop(a).x);
  print(vec::push(a,p));print(vec::get(a,8).x);return 0;
 }`);
 // Header 16, immutable record 24, 4/8/16 slots (32+64+128).
 for(const budget of [0,15,16,39,40,71,72,135,136,263])
  assert.match(v.differential(undefined,[],{maxAllocationBytes:budget}).error!,/allocation limit/i);
 assert.deepEqual(v.differential(undefined,[],{maxAllocationBytes:264}),{output:'1\n9\n1\n9\n1\n',error:null});
 const m=fixture(root,'map-budget',point+`fn main():int{
  let a=map::new<P>();let p=P(print(1));map::set(a,"k",p);map::set(a,"k",p);map::set_at(a,0,p);
  print(map::get(a,"k").x);print(map::len(a));map::set(a,"y",p);
  print(map::key_at(a,1));return 0;
 }`);
 // Header 24, one record 24, two distinct entries 64 each.
 for(const budget of [0,23,24,47,48,111,112,175])
  assert.match(m.differential(undefined,[],{maxAllocationBytes:budget}).error!,/allocation limit/i);
 assert.deepEqual(m.differential(undefined,[],{maxAllocationBytes:176}),{output:'1\n1\n1\ny\n',error:null});
 for(const step of [0,1,2,3,4,5,6,7,8,9,10,11,12])m.differential(undefined,[],{maxSteps:step});
 assert.match(m.differential(undefined,[],{cancel:true}).error!,/cancelled/i);
});

test('Native collections: preserve Unicode exact comparison and first insertion slots across AVL rotations', {skip,timeout:60000},t=>{
 const root=temp(t);
 const keys=['','😀','\uE000','\uD7FF','𐀀','a\0b','a','a\0','é','é','É','😀a','😀b','\uFFFF','𝄞',
  ...Array.from({length:85},(_,i)=>'common-'+String(i).padStart(3,'0')+'😀')];
 const rows=[...keys,...keys.slice().reverse()].map((k,i)=>'k'+k+'|'+i).join('\n')+'\n';
 const f=fixture(root,'unicode',point+`fn main():int{
  let m=map::new<P>();let n=0;while(io::has_line()){
    let row=read_line();let i=text::find(row,"|");let key=string_slice(row,1,i);
    map::set(m,key,P(parse_int(string_slice(row,i+1,string_length(row)))));n=n+1;
  }
  print(map::len(m));let i=0;
  while(i<map::len(m)){let k=map::key_at(m,i);print(k);print(map::index(m,k));print(map::get(m,k).x);i=i+1;}
  print(map::index(m,"missing"));return 0;
 }`);
 const expected=[String(keys.length),...keys.flatMap((k,i)=>[k,String(i),String(2*keys.length-1-i)]),'-1'].join('\n')+'\n';
 assert.deepEqual(f.differential(rows),{output:expected,error:null});
});

test('Native collections: whole capacity, index and UTF-16 key error boundaries with source locations', {skip,timeout:60000},t=>{
 const root=temp(t);
 const cases=[
  ['let v=vec::new<P>(-1);',/Vector capacity/],
  ['let v=vec::new<P>(1000001);',/Vector capacity/],
  ['let v=vec::new<P>();vec::get(v,0);',/Vector index 0/],
  ['let v=vec::new<P>();vec::pop(v);',/empty vector/],
  ['let v=vec::new<P>();vec::push(v,P(1));vec::set(v,-1,P(print(2)));',/Vector index -1/],
  ['let m=map::new<P>();map::get(m,"missing");',/Map key not found/],
  ['let m=map::new<P>();map::get_at(m,0);',/Map index 0/],
  ['let m=map::new<P>();map::key_at(m,-1);',/Map index -1/],
  ['let m=map::new<P>();map::set(m,"x",P(1));map::set_at(m,1,P(print(2)));',/Map index 1/],
  ['let m=map::new<P>();map::has(m,"'+'a'.repeat(4097)+'");',/4096 UTF-16 units/],
  ['let m=map::new<P>();map::set(m,"'+'😀'.repeat(2048)+'x",P(print(2)));',/4096 UTF-16 units/]
 ] as const;
 for(const [i,[body,re]] of cases.entries()){
   const f=fixture(root,'bounds-'+i,point+'fn main():int{'+body+'return 0;}');
   const r=f.differential(undefined);assert.match(r.error!,re);
   if(body.includes('print(2)'))assert.equal(r.output,'2\n');
 }
 const k='😀'.repeat(2048);
 const f=fixture(root,'max-key',point+'fn main():int{let m=map::new<P>();map::set(m,"'+k+'",P(8));print(map::get(m,"'+k+'").x);print(string_length(map::key_at(m,0)));return 0;}');
 assert.deepEqual(f.differential(undefined),{output:'8\n2048\n',error:null});
});

test('Native collections: native-only hard length/entry ceilings, independent fixed expected results', {skip,timeout:60000},t=>{
 const root=temp(t),v=fixture(root,'length-cap',point+`fn main():int{
 let a=vec::new<P>(1000000);let p=P(1);let i=0;while(i<1000000){vec::push(a,p);i=i+1;}
 print(vec::len(a));vec::push(a,p);return 0;}`);
 const vr=invoke(v.bin,command(undefined,[],{maxSteps:5000000}),root);
 assert.equal(vr.status,1);assert.equal(vr.stdout,'1000000\n');assert.match(vr.stderr,/Vector length limit exceeded/);
 const m=fixture(root,'map-cap',point+`fn main():int{
 let a=map::new<P>();let p=P(1);let i=0;while(i<65536){map::set(a,to_string(i),p);i=i+1;}
 print(map::len(a));print(map::index(a,"65535"));map::set(a,"0",p);
 map::set(a,"extra",p);return 0;}`);
 const mr=invoke(m.bin,command(undefined,[]),root);
 assert.equal(mr.status,1);assert.equal(mr.stdout,'65536\n65535\n');assert.match(mr.stderr,/Map entry limit exceeded/);
});

test('Native collections: reject mismatched nominal/invalid collections and prior ABI without package creation', {skip,timeout:60000},t=>{
 const root=temp(t),src=join(root,'src.mku');
 const malformed=[
  point+'struct Q{x:int;}fn main():int{let v=vec::new<P>();vec::push(v,Q(2));return 0;}',
  point+'struct Q{x:int;}fn main():int{let m=map::new<P>();map::set(m,"x",Q(2));return 0;}',
  point+'struct Q{x:int;}fn f(m:map<Q>):int{return 0;}fn main():int{return f(map::new<P>());}',
  point+'struct Q{m:map<P>;}fn main():int{return 0;}',
  point+'enum Q{P(vec<P>);}fn main():int{return 0;}',
  point+'fn main():int{let v=vec::new<P>();if(v==v){return 1;}return 0;}',
  point+'fn main():int{return map::len(vec::new<P>());}'
 ];
 for(const [i,s] of malformed.entries()){
  assert.throws(()=>compile(s));writeFileSync(src,s);const dest=join(root,'bad-'+i);
  const r=invoke(process.execPath,[cli,'build-native',src,'main',dest],root,{MELLOKU_NATIVE_ABI:'cli-collections-v1'});
  assert.notEqual(r.status,0);assert.ok(r.stderr);assert.ok(!existsSync(dest));
 }
 for(const [i,s] of [point+'fn main():int{return vec::len(vec::new<P>());}',point+'fn main():int{return map::len(map::new<P>());}'].entries()){
  assert.doesNotThrow(()=>compile(s));writeFileSync(src,s);const dest=join(root,'prior-'+i);
  const r=invoke(process.execPath,[cli,'build-native',src,'main',dest],root,{MELLOKU_NATIVE_ABI:'cli-data-v1'});
  assert.notEqual(r.status,0);assert.ok(r.stderr);assert.ok(!existsSync(dest));
 }
});
