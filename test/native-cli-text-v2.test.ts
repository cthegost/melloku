import {test, type TestContext} from 'node:test';
import {strict as assert} from 'node:assert';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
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

const supported=(process.platform==='darwin'&&(process.arch==='arm64'||process.arch==='x64'))||
  (process.platform==='linux'&&process.arch==='x64');
const skip=!supported?'Unsupported native host':!existsSync(process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang')?'System native compiler unavailable':false;
const cli=resolve(__dirname,'../src/cli.js');
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'melloku-cli-text-v2-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
function invoke(path:string,args:string[],cwd:string,extra:NodeJS.ProcessEnv={}){
  const r=spawnSync(path,args,{cwd,env:{...cleanEnv,...extra},encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024,shell:false});
  assert.ifError(r.error);assert.equal(r.signal,null);return r;
}
type Options=ExecutionOptions&{cancel?:boolean};
type Observation={output:string;error:string|null};
function command(args:readonly string[],options:Options={}){
  const flags:string[]=[];
  for(const [key,flag] of [['maxSteps','--fuel'],['maxAllocationBytes','--allocation'],['maxOutputBytes','--output'],['timeoutMs','--timeout-ms']] as const){
    if(options[key]!==undefined)flags.push(flag,String(options[key]));
  }
  if(options.cancel)flags.push('--cancel');
  return ['run',...flags,'--',...args];
}
function fixture(root:string,name:string,source:string,file=join(root,name+'.mku')){
  writeFileSync(file,source);
  const pkg=join(root,name),b=invoke(process.execPath,[cli,'build-native',file,'main',pkg],root,{MELLOKU_NATIVE_ABI:'cli-text-v2'});
  assert.equal(b.status,0,b.stderr);
  const meta=JSON.parse(readFileSync(join(pkg,'target.json'),'utf8'));
  assert.equal(meta.entryABI,'cli-text-v2');assert.equal(meta.optimization,'stock');
  const program=compile(source,file),ir=lower(program);
  const wasm=[...(['host','inline'] as const)].flatMap(integerArithmetic=>
    (['structured','dispatch'] as const).map(controlFlow=>buildWasm(ir,{integerArithmetic,controlFlow})));
  const bin=join(pkg,'program');
  function differential(args:string[],options:Options={}):Observation {
    const {cancel,...limits}=options,opts={...limits,...(cancel?{signal:AbortSignal.abort()}:{})};
    function capture(f:(write:(t:string)=>void)=>unknown):Observation{
      let output='';try{f(x=>output+=x);return {output,error:null};}catch(e){return {output,error:(e as Error).message};}
    }
    const expected=capture(w=>run(program,standardLibrary(w,undefined,args),opts));
    assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w,undefined,args),opts)),expected);
    for(const a of wasm)assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,opts,args).runMain()),expected);
    const r=invoke(bin,command(args,options),root);
    assert.deepEqual({output:r.stdout,error:r.status===0?null:r.stderr.trimEnd()},expected,`${name} (args: ${args.map(s=>s.slice(0,40)).join(',')}, limits: ${JSON.stringify(options)})`);
    if(expected.error)assert.equal(r.status,1);else{assert.equal(r.status,0);assert.equal(r.stderr,'');}
    return expected;
  }
  return {bin,differential};
}

test('Native cli-text-v2: scalar-indexed slices, search, concatenation and conversions match all portable engines', {skip,timeout:60000}, t=>{
  const root=temp(t);
  const f=fixture(root,'strings-v2',`
fn decorate(s:string):string {return "«"+s+"»";}
fn join(a:string,b:string):string {return a+b;}
fn main():int {
  let a=io::arg(0);
  let b=io::arg(1);
  let all=join(a,b);
  print(decorate(all));
  print(string_length(all));
  print(text::find(a,b));
  print(text::find(all,b));
  print(text::find(all,""));
  print(string_slice(all,0,string_length(a)));
  print(string_slice(all,string_length(a),string_length(all)));
  print(string_slice(all,string_length(all),string_length(all)));
  print(string_slice(all,0,string_length(a))==a);
  print(string_slice(all,string_length(a),string_length(all))==b);
  print("A\0"+b+"😀");
  print(text::find("A\0B😀", "\0B"));
  print(text::find("яя😀конец", "😀"));
  print(text::find("é", "é"));
  print(to_string(-9007199254740991));
  print(to_string(9007199254740991));
  print(to_string(true)+":"+to_string(false)+":"+to_string(-0));
  return 0;
}`);
  for(const [a,b] of [['😀abc','abc'],['', ''],['é','é'],['é','é'],['abababab','abab'],['abc','z'],['אֵב','é'],['%s\n\t','%'],['あいう','う']] as const){
    const r=f.differential([a,b]);
    assert.equal(r.error,null);
    assert.ok(r.output.endsWith('1\n2\n-1\n-9007199254740991\n9007199254740991\ntrue:false:0\n'));
  }
  assert.ok(f.differential(['😀','b']).output.startsWith('«😀b»\n2\n-1\n1\n0\n😀\nb\n\ntrue\ntrue\n'));
});

test('Native cli-text-v2: exact scalar boundaries, syntax/range traps, and retained immutable aliases', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'slice-v2',`
fn keep(s:string):string {return s;}
fn main():int {
  let a=io::arg(0);
  let x=keep(a+"😀");
  let y=string_slice(x,parse_int(io::arg(1)),parse_int(io::arg(2)));
  let z=x+"tail";
  print(y);
  print(x);
  print(z);
  print(string_length(y));
  print(text::find(z,y));
  return 0;
}`);
  const valid=[['0','0'],['0','3'],['1','2'],['2','3'],['3','3']] as const;
  for(const [begin,end] of valid)assert.equal(f.differential(['é😄',begin,end]).error,null);
  for(const [begin,end] of [['-1','1'],['2','1'],['0','4'],['4','4'],['0','9007199254740991']] as const){
    assert.match(f.differential(['é😄',begin,end]).error!,/String slice indices out of bounds/);
  }
  assert.deepEqual(f.differential(['é😄','1','2']),{output:'😄\né😄😀\né😄😀tail\n1\n1\n',error:null});
});

test('Native cli-text-v2: allocation costs for concat, slice, conversion and empty strings, output/fuel and interruption', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'budget-v2',`
fn main():int {
  let a="A\0"+"😀";
  print(a);
  print(string_slice(a,2,3));
  print(to_string(-42));
  print(to_string(true));
  print(string_slice(a,3,3));
  print(text::find(a,"😀"));
  return 0;
}`);
  // 24 concat, 20 slice, 22 int, 24 bool, 16 empty slice. find does not allocate.
  const points=[[23,''],[24,'A\0😀\n'],[43,'A\0😀\n'],[44,'A\0😀\n😀\n'],
    [65,'A\0😀\n😀\n'],[66,'A\0😀\n😀\n-42\n'],
    [89,'A\0😀\n😀\n-42\n'],[90,'A\0😀\n😀\n-42\ntrue\n'],
    [105,'A\0😀\n😀\n-42\ntrue\n'],[106,'A\0😀\n😀\n-42\ntrue\n\n2\n']] as const;
  for(const [maxAllocationBytes,output] of points)assert.equal(f.differential([],{maxAllocationBytes}).output,output);
  assert.deepEqual(f.differential([],{maxAllocationBytes:106}),{output:points[points.length-1]![1],error:null});
  for(const maxOutputBytes of [0,6,7,9,12,16,21,22,23,24])f.differential([],{maxOutputBytes});
  for(const maxSteps of [0,1,2,3,4,5,6,7,8,12,20,50,100])f.differential([],{maxSteps});
  assert.match(f.differential([],{cancel:true}).error!,/cancelled/);
  assert.match(f.differential([],{timeoutMs:0}).error!,/deadline/);
  const empty=fixture(root,'empty-v2','fn main():int {print(""+"");return 0;}');
  assert.match(empty.differential([],{maxAllocationBytes:15}).error!,/allocation limit/);
  assert.deepEqual(empty.differential([],{maxAllocationBytes:16}),{output:'\n',error:null});
});

test('Native cli-text-v2: large repetitive unmatched needles, late scalar matches, and no allocation for find', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'search-v2',`
fn main():int {
  let a=io::arg(0);
  let b=io::arg(1);
  print(text::find(a,b));
  return 0;
}`);
  // Close to 64 KiB argument cap; quadratic matching is particularly visible
  // with highly overlapping needles. The output must match every backend.
  for(const [a,b,result] of [
    ['a'.repeat(48000)+'b','a'.repeat(16000)+'c','-1\n'],
    ['a'.repeat(48000)+'b','a'.repeat(16000)+'b','32000\n'],
    ['😀'.repeat(12000)+'b','😀'.repeat(4000)+'b','8000\n'],
    ['','', '0\n']
  ] as const){
    const maxAllocationBytes=32+2*(a.length+b.length);
    assert.deepEqual(f.differential([a,b],{maxAllocationBytes}),{output:result,error:null});
  }
});

test('Native cli-text-v2: opt-in capability only, default and cli-text-v1 reject new string operations', {skip,timeout:60000},t=>{
  const root=temp(t),src=join(root,'source.mku');
  function reject(source:string,name:string,env:NodeJS.ProcessEnv,entry='main'){
    writeFileSync(src,source);const dest=join(root,name),r=invoke(process.execPath,[cli,'build-native',src,entry,dest],root,env);
    assert.notEqual(r.status,0,r.stdout);assert.ok(r.stderr);assert.ok(!existsSync(dest));
  }
  const sources=[
    'fn main():int{print("a"+"b");return 0;}',
    'fn main():int{print(string_slice("ab",0,1));return 0;}',
    'fn main():int{return text::find("ab","b");}',
    'fn main():int{print(to_string(true));return 0;}',
    'fn main():int{print(to_string(42));return 0;}'
  ];
  for(const [i,source] of sources.entries()){
    reject(source,'default-'+i,{});
    reject(source,'v1-'+i,{MELLOKU_NATIVE_ABI:'cli-text-v1'});
  }
  const env={MELLOKU_NATIVE_ABI:'cli-text-v2'};
  reject(sources[0]!, 's1',{...env,MELLOKU_NATIVE_OPTIMIZATION:'s1'});
  reject(sources[0]!, 'conflict',{...env,VIBE_NATIVE_ABI:'cli-text-v1'});
  reject('fn main():int{print(read_line());return 0;}','read',env);
  reject('fn main():int{if(io::has_line()){return 1;}return 0;}','lookahead',env);
  reject('struct R{x:int;}fn main():int{let a=R(5);return a.x;}','record',env);
  reject('fn main():int{print(to_string(1.25));return 0;}','float-conversion',env);
});
test('Native cli-text-v2: arena growth cannot invalidate earlier owned strings or slice aliases', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'ownership-v2',`
fn main():int {
  let original=io::arg(0)+"😀é";
  let retained=string_slice(original,1,3);
  let current=original;
  let i=0;
  while(i<4000){
    current=to_string(i)+original;
    let suffix=string_slice(current,string_length(to_string(i)),string_length(current));
    if(suffix!=original){return 1;}
    i=i+1;
  }
  print(original);
  print(retained);
  print(current);
  return 0;
}`);
  assert.deepEqual(f.differential(['A']),{output:'A😀é\n😀é\n3999A😀é\n',error:null});
  assert.match(f.differential(['A'],{maxAllocationBytes:100000}).error!,/allocation limit/);
});
