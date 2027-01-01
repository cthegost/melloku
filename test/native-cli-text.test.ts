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
import {MAX_GUEST_ARGS,MAX_GUEST_ARG_BYTES} from '../src/runtime/guest-args';

const supported=(process.platform==='darwin'&&(process.arch==='arm64'||process.arch==='x64'))||
  (process.platform==='linux'&&process.arch==='x64');
const skip=!supported?'Unsupported native host':!existsSync(process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang')?'System native compiler unavailable':false;
const cli=resolve(__dirname,'../src/cli.js');
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'melloku-cli-text-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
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
  const pkg=join(root,name),b=invoke(process.execPath,[cli,'build-native',file,'main',pkg],root,{MELLOKU_NATIVE_ABI:'cli-text-v1'});
  assert.equal(b.status,0,b.stderr);
  const meta=JSON.parse(readFileSync(join(pkg,'target.json'),'utf8'));
  assert.equal(meta.entryABI,'cli-text-v1');assert.equal(meta.optimization,'stock');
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

test('Native cli-text frame audit: identical actionable reports across AST, IR, WASM and packaged native', {skip,timeout:60000},t=>{
  const root=temp(t),source=readFileSync(resolve(__dirname,'../../examples/argv-frame-audit.mku'),'utf8'),f=fixture(root,'frame-audit',source);
  const report=['clip','🎬 Сцена А','threshold_ms','16','frames','4','slow','2','peak_ms','23','mean_ms','15','skipped','1','rejected','3','action','investigate slow frames',''].join('\n');
  const args=['16','🎬 Сцена А','12','23','пропуск','17','9','-1','1.5','600001'];
  assert.deepEqual(f.differential(args),{output:report,error:null});
  const run=invoke(f.bin,command(['16','--output','0','16']),root);
  assert.equal(run.status,0,run.stderr);assert.match(run.stdout,/clip\n--output\n/);assert.match(run.stdout,/within budget\n$/);assert.ok(!run.stdout.includes('RESULT '));
  assert.match(f.differential(['16','пусто','пропуск','x']).output,/collect frame samples\n$/);
  assert.match(f.differential(['0','x']).output,/invalid threshold/);
  assert.match(f.differential([]).output,/usage:/);
});
test('Native cli-text values are length-delimited: Unicode scalars, contents, NUL, percent, integer parsing and bool/int output', {skip,timeout:60000},t=>{
  const root=temp(t);
  const source='fn id(s:string):string{return s;} fn main():int {let a=id(io::arg(0));let b=io::arg(1);print(a);print(string_length(a));print(a==b);print(a!=b);print(a=="🎬");print("A\0B%");print(string_length("A\0B%"));print("A\0B"=="A");print(is_int(a));if(is_int(a)){print(parse_int(a));}return 0;}';
  const f=fixture(root,'strings',source);
  for(const args of [['🎬','🎬'],['é','é'],['é','é'],['A😀е́','A😀е́'],['',''],['--output','--output'],['%n %s','%n %s'],['\n\t','\n'],['-0','0'],['000000009007199254740991',''],['-9007199254740991',''],['9007199254740992',''],['-9007199254740992',''],['+1',''],[' 1',''],['１２',''],['-','']]){
    const result=f.differential(args);assert.equal(result.error,null);assert.ok(result.output.includes('A\0B%\n4\nfalse\n'));
  }
  assert.match(f.differential(['🎬','🎬']).output,/^🎬\n1\ntrue\nfalse\ntrue\n/);
  assert.match(f.differential(['é','é']).output,/^é\n1\nfalse\ntrue\n/);
  assert.match(f.differential(['-0','0']).output,/true\n0\n$/);
  const parser=fixture(root,'parse','fn main():int {print(parse_int(io::arg(0)));return 0;}');
  for(const [s,msg] of [['+1','Invalid integer format'],['1\n','Invalid integer format'],['9007199254740992','Integer out of range'],['-9007199254740992','Integer out of range']] as const)
    assert.ok(parser.differential([s]).error?.includes(msg));
});
test('Native cli-text per-use UTF-16 allocation, UTF-8 output and exact fuel; no partial failing line', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'limits','fn main():int {print(io::arg(0));print(io::arg(1));return 0;}');
  assert.deepEqual(f.differential(['😀',''],{maxAllocationBytes:36,maxOutputBytes:6}),{output:'😀\n\n',error:null});
  for(const [maxAllocationBytes,output] of [[19,''],[20,'😀\n'],[35,'😀\n'],[36,'😀\n\n']] as const)
    assert.equal(f.differential(['😀',''],{maxAllocationBytes}).output,output);
  for(const [maxOutputBytes,output] of [[0,''],[4,''],[5,'😀\n'],[6,'😀\n\n']] as const)
    assert.equal(f.differential(['😀',''],{maxOutputBytes}).output,output);
  for(let maxSteps=0;maxSteps<=4;maxSteps++)f.differential(['😀',''],{maxSteps});
  assert.match(f.differential(['x']).error!,/argument index 1 out of bounds/);
  assert.match(f.differential([],{}).error!,/argument index 0 out of bounds/);
  assert.match(f.differential(['x','y'],{cancel:true}).error!,/cancelled/);
  assert.match(f.differential(['x','y'],{timeoutMs:0}).error!,/deadline/);
  const repeat=fixture(root,'repeat','fn main():int {let a=io::arg(0);let b=io::arg(0);print(a==b);return 0;}');
  assert.match(repeat.differential(['😀'],{maxAllocationBytes:39}).error!,/allocation limit/);
  assert.deepEqual(repeat.differential(['😀'],{maxAllocationBytes:40}),{output:'true\n',error:null});
  const negative=fixture(root,'negative','fn main():int{return string_length(io::arg(-1));}');
  assert.match(negative.differential(['x']).error!,/argument index -1 out of bounds/);
});
test('Native cli-text guest caps apply before execution, and options are not guest arguments', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'caps','fn main():int {print(io::arg_count());if(io::arg_count()>0){print(string_length(io::arg(0)));}return 0;}');
  const bytes='😀'.repeat(MAX_GUEST_ARG_BYTES/4);
  assert.deepEqual(f.differential([bytes]),{output:'1\n16384\n',error:null});
  assert.deepEqual(f.differential(Array(MAX_GUEST_ARGS).fill('')),{output:'128\n0\n',error:null});
  assert.deepEqual(f.differential(['--allocation','--','--cancel']),{output:'3\n12\n',error:null});
  for(const [args,msg] of [[Array(MAX_GUEST_ARGS+1).fill(''),/argument count/i],[[bytes,'x'],/byte limit/i],[['a'.repeat(MAX_GUEST_ARG_BYTES+1)],/byte limit/i]] as const){
    const r=invoke(f.bin,command(args),root);
    assert.notEqual(r.status,0);assert.equal(r.stdout,'');assert.match(r.stderr,msg);
  }
  for(const flags of [['--fuel'],['--fuel','-1'],['--timeout-ms','abc'],['--bad']]){
    const r=invoke(f.bin,['run',...flags,'--'],root);assert.notEqual(r.status,0);assert.equal(r.stdout,'');
  }
});
test('Native cli-text remains opt-in and rejects unsupported capabilities before writing a package', {skip,timeout:60000},t=>{
  const root=temp(t),src=join(root,'source.mku');
  function reject(source:string,name:string,env:NodeJS.ProcessEnv={MELLOKU_NATIVE_ABI:'cli-text-v1'},entry='main'){
    writeFileSync(src,source);const dest=join(root,name),r=invoke(process.execPath,[cli,'build-native',src,entry,dest],root,env);
    assert.notEqual(r.status,0,r.stdout);assert.ok(r.stderr);assert.ok(!existsSync(dest));
  }
  reject('fn main():int{return io::arg_count();}','default',{});
  reject('fn main():int{return io::arg_count();}','s1',{MELLOKU_NATIVE_ABI:'cli-text-v1',MELLOKU_NATIVE_OPTIMIZATION:'s1'});
  reject('fn main():int{return io::arg_count();}','conflict',{MELLOKU_NATIVE_ABI:'cli-text-v1',VIBE_NATIVE_ABI:'int-v1'});
  reject('fn main():int{print("a"+"b");return 0;}','concat');
  reject('fn main():int{print(string_slice("ab",0,1));return 0;}','slice');
  reject('fn main():int{print(read_line());return 0;}','read');
  reject('fn main():int{if(io::has_line()){return 1;}return 0;}','lookahead');
  reject('struct R{x:int;}fn main():int{let a=R(5);return a.x;}','record');
  reject('fn helper(n:int):int{return n;}fn main():int{return 0;}','params',undefined,'helper');
  reject('fn helper():bool{return true;}fn main():int{return 0;}','return-type',undefined,'helper');
});

test('Native cli-text rejects malformed POSIX argv before the guest can print', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'raw','fn main():int {print("entered");print(io::arg(0));return 0;}');
  // Node encodes JS strings as UTF-8 before exec. A tiny POSIX test driver is
  // needed to exercise actual invalid bytes without relying on a shell locale.
  const driver=join(root,'raw-argv.c'),exe=join(root,'raw-argv');
  writeFileSync(driver,`#include <unistd.h>
int main(int argc,char **argv){
  const char *args[]={"\\x80","\\xc0\\x80","\\xed\\xa0\\x80","\\xf4\\x90\\x80\\x80","\\xf0\\x9f"};
  if(argc!=3||argv[2][0]<'0'||argv[2][0]>'4')return 10;
  execl(argv[1],argv[1],"run","--",args[argv[2][0]-'0'],(char *)0);
  return 11;
}`);
  const built=invoke(process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang',['-std=c17',driver,'-o',exe],root);
  assert.equal(built.status,0,built.stderr);
  for(let i=0;i<5;i++){
    const r=invoke(exe,[f.bin,String(i)],root);
    assert.equal(r.status,1);assert.equal(r.stdout,'');assert.match(r.stderr,/Invalid Unicode scalar in guest argument/);
  }
});
