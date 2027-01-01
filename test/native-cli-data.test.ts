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
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'melloku-cli-data-v1-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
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
  const pkg=join(root,name),b=invoke(process.execPath,[cli,'build-native',file,'main',pkg],root,{MELLOKU_NATIVE_ABI:'cli-data-v1'});
  assert.equal(b.status,0,b.stderr);
  const meta=JSON.parse(readFileSync(join(pkg,'target.json'),'utf8'));
  assert.equal(meta.entryABI,'cli-data-v1');assert.equal(meta.optimization,'stock');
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

test('Native cli-data: typed immutable records, nested enum/record payloads and recursion', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'nested',`
 enum Value { Int(int); Float(f64); Text(string); Flag(bool); Empty; }
 struct Packet { id:int; item:Value; title:string; enabled:bool; }
 enum Result { Ok(Packet); Absent; }
 struct Envelope { result:Result; marker:f64; }
 fn relay(e:Envelope,n:int):Envelope{if(n==0){return e;}return relay(e,n-1);}
 fn render(v:Value):int{
  match(v){
    Value.Text(s){print(s);return 1;}
    Value.Flag(b){print(b);return 2;}
    Value.Float(x){print(to_int(x*2.0));return 3;}
    Value.Int(i){print(i);return 4;}
    Value.Empty(){print("empty");return 5;}
  }
 }
 fn show(e:Envelope):int{
  match(e.result){
    Result.Absent(){print("absent");return 0;}
    Result.Ok(p){print(p.title);print(p.enabled);print(p.id);return render(p.item);}
  }
 }
 fn main():int{
  let original=Envelope(Result.Ok(Packet(7,Value.Text("旧🌍"),"title",true)),3.5);
  let old=original;
  original=Envelope(Result.Absent(),0.0);
  print(show(relay(old,4)));print(show(original));print(to_int(old.marker*2.0));
  print(render(Value.Float(1.25)));print(render(Value.Flag(false)));
  print(render(Value.Int(-17)));print(render(Value.Empty()));
  return 0;
 }`);
 assert.deepEqual(f.differential(undefined),{output:'title\ntrue\n7\n旧🌍\n1\nabsent\n0\n7\n2\n3\nfalse\n2\n-17\n4\nempty\n5\n',error:null});
});

test('Native cli-data: f64 field and variant payload preserve IEEE values including negative zero, NaN and infinity', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'float-values',`
 struct Sample { n:f64; }
 enum Measurement { Value(Sample); Direct(f64); Missing; }
 fn test_value(v:f64):int{
  print(v!=v);print(is_finite(v));print(1.0/v<0.0);return 0;
 }
 fn inspect(m:Measurement):int{
   match(m){Measurement.Value(s){return test_value(s.n);}Measurement.Direct(v){return test_value(v);}Measurement.Missing(){return 0;}}
 }
 fn main():int {
  inspect(Measurement.Value(Sample(-0.0)));inspect(Measurement.Direct(0.0));
  inspect(Measurement.Value(Sample(0.0/0.0)));inspect(Measurement.Direct(1.0/0.0));
  inspect(Measurement.Direct(-1.0/0.0));return 0;
 }`);
 assert.deepEqual(f.differential(undefined),{output:'false\ntrue\ntrue\nfalse\ntrue\nfalse\ntrue\nfalse\nfalse\nfalse\nfalse\nfalse\nfalse\nfalse\nfalse\n',error:null});
});

test('Native cli-data: exact cumulative record/enum allocations and left-to-right constructor effects', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'alloc',`
 struct Pair { x:int; y:int; }
 enum Payload { Some(Pair); Empty; }
 struct Outer { value:Payload; }
 fn relay(a:Outer):Outer{return a;}
 fn main():int{
  let a=Outer(Payload.Some(Pair(print(1),print(2))));
  let alias=relay(a);
  match(alias.value){Payload.Some(p){print(p.y);}Payload.Empty(){print(0);}}
  let e=Payload.Empty();
  match(e){Payload.Empty(){print("empty");}Payload.Some(p){print(p.x);}}
  return 0;
 }`);
 // Pair=32, Some=24, Outer=24, Empty=16: 96 logical bytes.
 for(const cap of [0,31,32,55,56,79,80,95])assert.match(f.differential(undefined,[],{maxAllocationBytes:cap}).error!,/allocation limit exceeded/i);
 assert.deepEqual(f.differential(undefined,[],{maxAllocationBytes:31}).output,'1\n2\n');
 assert.deepEqual(f.differential(undefined,[],{maxAllocationBytes:95}).output,'1\n2\n2\n');
 for(const cap of [96,97,128])assert.deepEqual(f.differential(undefined,[],{maxAllocationBytes:cap}),{output:'1\n2\n2\nempty\n',error:null});
 for(let fuel=0;fuel<15;fuel++)f.differential(undefined,[],{maxSteps:fuel});
 for(let output=0;output<13;output++)f.differential(undefined,[],{maxOutputBytes:output});
 assert.match(f.differential(undefined,[],{cancel:true}).error!,/cancel/i);
 assert.match(f.differential(undefined,[],{timeoutMs:0}).error!,/deadline/i);
});

test('Native cli-data: aggregate lifetime remains stable across thousands of file-backed values and arena growth', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'retain-data',`
 struct Text { label:string; index:int; }
 enum Cell { Hit(Text); Miss; }
 struct Stored { cell:Cell; ratio:f64; }
 fn wrap(label:string,i:int):Stored{return Stored(Cell.Hit(Text(label,i)),to_f64(i)/2.0);}
 fn show(v:Stored):int{match(v.cell){Cell.Hit(s){print(s.label);print(s.index);print(to_int(v.ratio));return s.index;}Cell.Miss(){return 0;}}}
 fn main():int{
  let first=wrap(read_line(),7);let keep=first;
  let latest=first;let i=0;
  while(io::has_line()){i=i+1;latest=wrap(read_line(),i);}
  print(i);show(keep);show(latest);return 0;
 }`);
 const input='🌍old\n'+('я😀'+ 'x'.repeat(48)+'\r\n').repeat(4000)+'tail\n';
 assert.deepEqual(f.differential(input),{output:'4001\n🌍old\n7\n3\ntail\n4001\n2000\n',error:null});
});

test('Native cli-data: maximum record fields and enum variants with exact logical allocation', {skip,timeout:60000},t=>{
 const decl='struct Large{'+Array.from({length:32},(_,i)=>'f'+i+':int;').join('')+'}';
 const variants='enum Choice{'+Array.from({length:32},(_,i)=>'V'+i+';').join('')+'}';
 const arms=Array.from({length:32},(_,i)=>'Choice.V'+i+'(){print('+i+');}').reverse().join('');
 const root=temp(t),f=fixture(root,'max-fields',decl+variants+'fn main():int{let x=Large('+Array.from({length:32},(_,i)=>String(i)).join(',')+');print(x.f0);print(x.f31);match(Choice.V31()){'+arms+'}return 0;}');
 assert.match(f.differential(undefined,[],{maxAllocationBytes:287}).error!,/allocation limit exceeded/i);
 assert.deepEqual(f.differential(undefined,[],{maxAllocationBytes:288}),{output:'0\n31\n31\n',error:null});
});

test('Native cli-data: older native ABIs still reject aggregate operations before writing packages, new ABI remains stock only', {skip,timeout:60000},t=>{
 const root=temp(t),src=join(root,'src.mku');
 writeFileSync(src,'struct Pair{x:int;y:int;}enum Result{Some(Pair);Empty;}fn main():int{match(Result.Some(Pair(1,2))){Result.Some(p){print(p.y);}Result.Empty(){print(0);}}return 0;}');
 for(const [name,env] of [['default',{}],['v1',{MELLOKU_NATIVE_ABI:'cli-text-v1'}],['v2',{MELLOKU_NATIVE_ABI:'cli-text-v2'}],['stream',{MELLOKU_NATIVE_ABI:'cli-stream-v1'}],['s1',{MELLOKU_NATIVE_ABI:'cli-data-v1',MELLOKU_NATIVE_OPTIMIZATION:'s1'}]] as const){
  const dest=join(root,name),r=invoke(process.execPath,[cli,'build-native',src,'main',dest],root,env);
  assert.notEqual(r.status,0);assert.ok(r.stderr);assert.ok(!existsSync(dest));
 }
});

test('Native cli-data: invalid nominal types, non-exhaustive match and unsupported operations fail closed', {skip,timeout:60000},t=>{
 const root=temp(t),src=join(root,'src.mku');
 const malformed=[
  'struct A{x:int;}struct B{x:int;}fn use(p:A):int{return p.x;}fn main():int{return use(B(1));}',
  'enum E{Some(int);None;}enum F{Some(int);None;}fn main():int{match(E.None()){F.None(){return 0;}E.Some(i){return i;}}}',
  'enum E{Some(int);None;}fn main():int{match(E.None()){E.None(){return 0;}}}',
  'struct A{x:int;}fn main():int{let a=A(1);a.x=2;return 0;}',
  'struct A{x:A;}fn main():int{return 0;}',
  'struct A{x:int_array;}fn main():int{return 0;}',
  'enum E{Some(f64_array);}fn main():int{return 0;}',
  'struct A{x:int;}fn main():int{let a=A(1);print(a==a);return 0;}'
 ];
 const unsupported=[
   'struct A{n:f64;}fn main():int{print(A(1.0).n);return 0;}',
   'enum E{Value(f64);}fn main():int{match(E.Value(1.0)){E.Value(v){print(to_string(v));}}return 0;}'
 ];
 for(const [i,s] of [...malformed,...unsupported].entries()){
  if(i<malformed.length)assert.throws(()=>compile(s));
  else assert.doesNotThrow(()=>compile(s));
  writeFileSync(src,s);const dest=join(root,'reject-'+i),r=invoke(process.execPath,[cli,'build-native',src,'main',dest],root,{MELLOKU_NATIVE_ABI:'cli-data-v1'});
  assert.notEqual(r.status,0,s);assert.ok(r.stderr);assert.ok(!existsSync(dest));
 }
});

test('Native cli-data: recursive aggregate calls retain exact call depth and trapping source location', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'depth-data',`
 struct Point { n:int; }
 enum Result { Value(Point); }
 fn descend(r:Result,n:int):Result{
  if(n==0){return r;}return descend(r,n-1);
 }
 fn main():int{
  let r=descend(Result.Value(Point(9)),parse_int(io::arg(0)));
  match(r){Result.Value(p){print(p.n);}}return 0;
 }`);
 assert.deepEqual(f.differential(undefined,['0']),{output:'9\n',error:null});
 assert.deepEqual(f.differential(undefined,['254']),{output:'9\n',error:null});
 assert.match(f.differential(undefined,['255']).error!,/depth limit exceeded/i);
});
