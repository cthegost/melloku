import { test, type TestContext } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compile } from '../src/compiler';
import { lower, type IRProgram } from '../src/ir';
import { emitNativeC } from '../src/native';
import { buildNative, nativeCompilerCommand, resolveNativeTarget } from '../src/native/package';
import { type ExecutionOptions } from '../src/runtime/limits';
import { buildWasm, createWasmRuntime } from '../src/wasm';

// Keep the new optimization separately selectable and the stock regression
// suite unchanged. Native execution tests run on the supported host targets.
const supportedNative=(process.platform==='darwin' && (process.arch==='arm64'||process.arch==='x64')) ||
  (process.platform==='linux' && process.arch==='x64');
const nativeCompiler=process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang';
const nativeLinkFlags=process.platform==='linux'?['-lm']:['-arch',process.arch==='x64'?'x86_64':'arm64'];
const nativeInvocation=supportedNative?nativeCompilerCommand(resolveNativeTarget()):{path:nativeCompiler,prefix:[]};
const skipNative=!supportedNative?'Native execution target is unsupported':
  !existsSync(nativeCompiler)?'System native compiler is unavailable':false;
const cli = resolve(__dirname, '../src/cli.js');
const M = Number.MAX_SAFE_INTEGER;
const main = '\nfn main():int{return 0;}\n';
const ir = (source:string,file:string):IRProgram => lower(compile(source+main,file));
function temp(t:TestContext):string {
  const root=mkdtempSync(join(tmpdir(),'vibe-native-s1-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
function exec(path:string,args:string[],cwd:string,env:NodeJS.ProcessEnv=process.env) {
  const result=spawnSync(path,args,{cwd,env,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});
  assert.ifError(result.error);
  assert.equal(result.signal,null,`${path} ${args.join(' ')} terminated by ${result.signal}`);
  return result;
}
function ok(result:ReturnType<typeof exec>):string {
  assert.equal(result.status,0,result.stderr);
  return result.stdout;
}
function build(root:string,name:string,source:string) {
  const program=ir(source,name+'.vibe'),dir=join(root,name);
  buildNative(program,'work',dir,{optimization:'s1'});
  return {program,dir,bin:join(dir,'program')};
}

type Options=ExecutionOptions & {cancel?:boolean};
type Case={args:number[];opts:Options};
type Observation={value:number|null;output:string;error:string|null};
const c=(args:number[],opts:Options={}):Case=>({args,opts});
const flags:Partial<Record<keyof Options,string>>={maxSteps:'--fuel',maxAllocationBytes:'--allocation',maxOutputBytes:'--output',timeoutMs:'--timeout-ms'};
function argv({args,opts}:Case):string[] {
  const out=['run'];
  for(const key of Object.keys(opts) as (keyof Options)[]) {
    if(key==='cancel') {if(opts.cancel) out.push('--cancel');}
    else {assert.ok(flags[key],`Unknown option: ${key}`);out.push(flags[key]!,String(opts[key]));}
  }
  return [...out,'--',...args.map(String)];
}
function expected(program:IRProgram,cases:Case[]):Observation[] {
  const wasm=buildWasm(program);
  return cases.map(({args,opts})=>{
    const {cancel,...options}=opts;
    let output='';
    const vm=createWasmRuntime(wasm,s=>{output+=s;},undefined,{...options,...(cancel?{signal:AbortSignal.abort()}:{})});
    try{return {value:vm.callInt('work',args),output,error:null};}
    catch(e:unknown){return {value:null,output,error:e instanceof Error?e.message:String(e)};}
  });
}
function observed(bin:string,dir:string,testCase:Case):Observation {
  const r=exec(bin,argv(testCase),dir);
  if(r.status===0) {
    assert.equal(r.stderr,'');
    const idx=r.stdout.lastIndexOf('RESULT ');
    const match=/^RESULT (-?\d+)\n$/.exec(r.stdout.slice(idx));
    assert.ok(idx>=0&&match,`Missing native return value: ${r.stdout}`);
    const value=Number(match[1]);
    assert.ok(Number.isSafeInteger(value));
    return {value,output:r.stdout.slice(0,idx),error:null};
  }
  assert.equal(r.status,1,r.stderr);
  assert.ok(r.stderr.endsWith('\n'));
  return {value:null,output:r.stdout,error:r.stderr.slice(0,-1)};
}
function compare(bin:string,dir:string,program:IRProgram,cases:Case[]):void {
  const want=expected(program,cases);
  for(let i=0;i<cases.length;i++)assert.deepEqual(observed(bin,dir,cases[i]!),want[i],JSON.stringify(cases[i]));
}

const affine='fn helper(s:int):int{return s%1000003;} fn work(s:int):int{return helper(s*17+13);}';
const guardedLoop=`fn work(s:int):int {
  print(7);
  let x=s;
  let i=0;
  while(i<2){
    x=x*17+13;
    x=x%1000003;
    i=i+1;
  }
  return x;
}`;

test('Native S1 is opt-in; guarded clones reuse the same checked source and support graph',()=>{
  const program=ir(affine,'s1-emission.vibe');
  const stock=emitNativeC(program,'work',{optimization:'stock'});
  assert.equal(emitNativeC(program,'work'),stock);
  assert.doesNotMatch(stock,/v_step_quiet\(c,/);
  assert.doesNotMatch(stock,/fn_\d+_(?:q|rq)\(/);
  const optimized=emitNativeC(program,'work',{optimization:'s1'});
  assert.equal(emitNativeC(program,'work',{optimization:'s1'}),optimized);
  assert.notEqual(optimized,stock);
  assert.match(optimized,/v_step_quiet\(c,/);
  assert.match(optimized,/static vi fn_\d+_q\(/);
  assert.match(optimized,/static vi fn_\d+_rq\(/);
  assert.match(optimized,/v_step\(c,/);
  assert.match(optimized,/c->options_valid/);
  assert.match(optimized,/!\s*c->cancel_flag/);
  assert.match(optimized,/!\s*c->has_deadline/);
  assert.match(optimized,/2147483648/);
  assert.match(optimized,/2147483647/);
  // An actually proved multiply and add occur in the range root. The
  // original checked variants still emit both checked operators.
  assert.match(optimized,/s_\d+\s*=\s*s_\d+\s*\*\s*s_\d+;/);
  assert.match(optimized,/s_\d+\s*=\s*s_\d+\s*\+\s*s_\d+;/);
  assert.match(optimized,/v_mul\(c,/);
  assert.match(optimized,/v_add\(c,/);
  const overflow=emitNativeC(ir('fn work(s:int):int{return s+9007199254740991;}','unsafe.vibe'),'work',{optimization:'s1'});
  assert.doesNotMatch(overflow,/s_\d+\s*=\s*s_\d+\s*\+\s*s_\d+;/);
  assert.match(overflow,/v_add\(c,/);
  assert.throws(()=>emitNativeC(ir('fn work(s:int):int{return parse_int(read_line());}','s1-io.vibe'),'work',{optimization:'s1'}),/AOT unsupported/i);
});

test('Native S1 guarded range and exact fuel are equivalent across int32 and safe-int extremes', {skip:skipNative,timeout:60000},t=>{
  const built=build(temp(t),'s1-guarded-fuel',guardedLoop);
  const seeds=[-M,-2147483649,-2147483648,-1,0,1,2147483647,2147483648,M];
  const cases=[...seeds.map(s=>c([s])),
    ...[-2147483649,2147483647,M].flatMap(s=>Array.from({length:15},(_,maxSteps)=>c([s],{maxSteps}))),
    c([2147483647],{maxOutputBytes:1}),c([2147483647],{maxOutputBytes:2}),
    c([M],{cancel:true,maxSteps:0}),c([M],{timeoutMs:0,maxSteps:0})];
  compare(built.bin,built.dir,built.program,cases);
  assert.equal(observed(built.bin,built.dir,c([1],{maxSteps:12})).error,'s1-guarded-fuel.vibe:10:3: Execution step limit exceeded');
  assert.equal(observed(built.bin,built.dir,c([1],{maxSteps:13})).error,null);
  assert.equal(observed(built.bin,built.dir,c([M],{maxSteps:4})).error,'s1-guarded-fuel.vibe:6:5: Execution step limit exceeded');
  assert.equal(observed(built.bin,built.dir,c([M],{maxSteps:5})).error,'s1-guarded-fuel.vibe:6:8: Integer overflow');
});

test('Native S1 keeps nested caller/callee fuel and array effects, uncertain joins and depth checks', {skip:skipNative,timeout:60000},t=>{
  const root=temp(t);
  const fixtures:[string,string,Case[]][]=[
    ['nested','fn helper(n:int,a:int_array):int{if(n==0){return int_array_get(a,0);}int_array_set(a,0,int_array_get(a,0)+1);return helper(n-1,a);} fn work(n:int):int{let a=int_array_new(1);return helper(n,a);}',[...Array.from({length:15},(_,maxSteps)=>c([3],{maxSteps})),c([2],{maxAllocationBytes:23}),c([2],{maxAllocationBytes:24}),c([254]),c([255])]],
    ['join','fn work(s:int):int{let x=9007199254740991;if(s==0){x=1;}return x+1;}',[c([0]),c([1]),c([M]),c([-M])]],
    ['alias','fn work(s:int):int{let a=int_array_new(1);let b=a;int_array_set(b,0,9007199254740991);return int_array_get(a,0)+1;}',[c([0]),c([2147483648]),c([0],{maxSteps:3})]],
  ];
  for(const [name,source,cases] of fixtures){const built=build(root,name,source);compare(built.bin,built.dir,built.program,cases);}
});

test('Native S1 CLI selects only the requested build mode and rejects invalid environment modes', {skip:skipNative,timeout:30000},t=>{
  const root=temp(t),source=join(root,'source.vibe');
  writeFileSync(source,affine+main);
  for(const mode of ['stock','s1'] as const){
    const out=join(root,mode);
    ok(exec(process.execPath,[cli,'build-native',source,'work',out],root,{...process.env,VIBE_NATIVE_OPTIMIZATION:mode}));
    const generated=readFileSync(join(out,'program.c'),'utf8');
    assert.equal(generated.includes('v_step_quiet(c,'),mode==='s1');
    const value=((3*17+13)%1000003);
    assert.equal(ok(exec(join(out,'program'),['run','--','3'],root)),`RESULT ${value}\n`);
  }
  const badout=join(root,'bad');
  const invalid=exec(process.execPath,[cli,'build-native',source,'work',badout],root,{...process.env,VIBE_NATIVE_OPTIMIZATION:'unchecked'});
  assert.equal(invalid.status,1);assert.match(invalid.stderr,/optimization|VIBE_NATIVE_OPTIMIZATION/i);assert.equal(existsSync(badout),false);
});

test('Native S1 uses the polled clone for a positive deadline and live cross-thread cancellation, then resets cleanly', {skip:skipNative,timeout:30000},t=>{
  const source=`fn spin(n:int):int {
  let i=0;
  while(i<n){
    i=i+1;
  }
  return i;
}
fn work(n:int):int {
  print(1);
  return spin(n);
}`;
  const built=build(temp(t),'s1-interrupt',source);
  const checks=/^s1-interrupt\.vibe:(2:3|3:3|4:5|9:3|10:3): Execution (deadline exceeded|cancelled)\n$/;
  const deadline=exec(built.bin,['run','--fuel','5000000000','--timeout-ms','250','--','1000000000'],built.dir);
  assert.equal(deadline.status,1);assert.equal(deadline.stdout,'1\n');
  assert.match(deadline.stderr,checks);assert.match(deadline.stderr,/deadline exceeded/);
  const thread=join(built.dir,'thread.c'),binary=join(built.dir,'thread-test');
  writeFileSync(thread,`#define main compiled_main
#include "program.c"
#undef main
#include <pthread.h>
#include <unistd.h>
static int pipe_read;
static void *flip(void *arg) {
  char first;
  if (read(pipe_read,&first,1)!=1 || first!='1') return (void *)1;
  atomic_store_explicit((_Atomic int32_t *)arg,1,memory_order_seq_cst);
  return NULL;
}
int main(void) {
  int fd[2]; if (pipe(fd)!=0) return 2;
  const int original=dup(STDOUT_FILENO);
  if (original<0 || dup2(fd[1],STDOUT_FILENO)<0) return 3;
  close(fd[1]); pipe_read=fd[0];
  _Atomic int32_t flag=0; pthread_t worker;
  if (pthread_create(&worker,NULL,flip,&flag)!=0) return 4;
  const vi large=1000000000;
  const Limits lim={INT64_C(5000000000),67108864,1048576,-1,&flag};
  const Run r=invoke(&large,lim);
  if (fflush(stdout)==EOF || dup2(original,STDOUT_FILENO)<0) return 5;
  close(original); void *thread_result=NULL;
  if (pthread_join(worker,&thread_result)!=0 || thread_result!=NULL || r.ok) return 6;
  char lf; if (read(fd[0],&lf,1)!=1 || lf!='\\n') return 7;
  close(fd[0]);
  fputs("1\\n",stdout);
  const vi small=2;const Limits reset={50,67108864,1048576,-1,NULL};
  const Run again=invoke(&small,reset);
  return again.ok&&again.value==2?0:8;
}
`);
  ok(exec(nativeInvocation.path,[...nativeInvocation.prefix,'-std=c17','-D_POSIX_C_SOURCE=200809L','-O2','-pthread',thread,'-o',binary,...nativeLinkFlags],built.dir));
  const cancelled=exec(binary,[],built.dir);
  assert.equal(ok(cancelled),'1\n1\n');
  assert.match(cancelled.stderr,checks);assert.match(cancelled.stderr,/cancelled/);
});

test('Native S1 proof, wide fallback, unproved overflow and division/bounds remain UBSan-clean', {skip:skipNative,timeout:30000},t=>{
  const root=temp(t);
  const fixtures:[string,string,Case[]][]=[
    ['san-guard',guardedLoop,[-2147483649,-2147483648,2147483647,2147483648,M,-M].map(s=>c([s]))],
    ['san-mul','fn work(a:int,b:int):int{return a*b;}',[c([2147483647,2147483647]),c([4294967296,4294967296]),c([M,-1])]],
    ['san-div','fn work(a:int,b:int):int{return a/b;}',[c([-M,-1]),c([1,0])]],
    ['san-array','fn work(a:int):int{let x=int_array_new(a);return int_array_get(x,a);}',[c([2]),c([0])]],
  ];
  for(const [name,source,cases] of fixtures){
    const built=build(root,name,source),binary=join(built.dir,'sanitized');
    ok(exec(nativeInvocation.path,[...nativeInvocation.prefix,'-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-fsanitize=undefined','-fno-sanitize-recover=all',join(built.dir,'program.c'),'-o',binary,...nativeLinkFlags],built.dir));
    compare(binary,built.dir,built.program,cases);
  }
});
