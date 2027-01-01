import {test, type TestContext} from 'node:test';
import {strict as assert} from 'node:assert';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync,openSync,closeSync,truncateSync,readSync} from 'node:fs';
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
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'melloku-cli-stream-v1-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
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
  const pkg=join(root,name),b=invoke(process.execPath,[cli,'build-native',file,'main',pkg],root,{MELLOKU_NATIVE_ABI:'cli-stream-v1'});
  assert.equal(b.status,0,b.stderr);
  const meta=JSON.parse(readFileSync(join(pkg,'target.json'),'utf8'));
  assert.equal(meta.entryABI,'cli-stream-v1');assert.equal(meta.optimization,'stock');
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

test('Native cli-stream: blank records, CRLF, BOM, NUL, Unicode and repeated lookahead', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'echo','fn main():int {while(io::has_line()){if(!io::has_line()){return 17;}print(read_line());}print(io::has_line());print(io::has_line());return 0;}');
 for(const [input,output] of [['','false\nfalse\n'],['\n','\nfalse\nfalse\n'],['abc','abc\nfalse\nfalse\n'],['a\r\n\n\ufeff𐍈м\nlast\r','a\n\n\ufeff𐍈м\nlast\r\nfalse\nfalse\n'],['\n\r','\n\r\nfalse\nfalse\n'],['A\0👩🏻‍💻éא\n','A\0👩🏻‍💻éא\nfalse\nfalse\n']] as const)assert.deepEqual(f.differential(input),{output,error:null});
});
test('Native cli-stream: split multibyte and CRLF across buffer boundaries; exact 1MiB raw line limit', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'boundary','fn main():int{while(io::has_line()){let text=read_line();print(string_length(text));print(string_slice(text,string_length(text)-1,string_length(text)));}return 0;}');
 for(const prefix of [16381,16382,16383,16384,32765,32766,32767,32768,32769,65535,65536])assert.deepEqual(f.differential('x'.repeat(prefix)+'😀\r\n'),{output:`${prefix+1}\n😀\n`,error:null});
 const cap=1024*1024;
 assert.deepEqual(f.differential('a'.repeat(cap)+'\n'),{output:`${cap}\na\n`,error:null});
 assert.deepEqual(f.differential('a'.repeat(cap-1)+'\r\n'),{output:`${cap-1}\na\n`,error:null});
 assert.deepEqual(f.differential('a'.repeat(cap)),{output:`${cap}\na\n`,error:null});
 for(const input of ['a'.repeat(cap+1),'a'.repeat(cap)+'\r\n']){const observed=f.differential(input);assert.equal(observed.output,'');assert.match(observed.error!,/Input line byte limit exceeded/);}
});
test('Native cli-stream: invalid UTF8 and EOF are errors at source location, after prior effects only', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'read-two','fn main():int{print(read_line());print(io::has_line());print(read_line());return 0;}');
 const prefix=Buffer.from('first\n');
 assert.match(f.differential('first\n').error!,/End of input$/);
 for(const malformed of [[0x80],[0xc0,0x80],[0xed,0xa0,0x80],[0xf4,0x90,0x80,0x80],[0xf0,0x9f],[0xe2,0x82,0x0a]]){const observed=f.differential(Buffer.concat([prefix,Buffer.from(malformed)]));assert.equal(observed.output,'first\ntrue\n');assert.match(observed.error!,/Invalid UTF-8 input$/);}
 const noPeek=fixture(root,'no-peek','fn main():int{print(read_line());return 0;}');
 assert.match(noPeek.differential('').error!,/End of input$/);
 assert.match(noPeek.differential(undefined).error!,/Input is unavailable$/);
 const peek=fixture(root,'peek','fn main():int{print(io::has_line());return 0;}');
 assert.match(peek.differential(undefined).error!,/Input lookahead unavailable$/);
});
test('Native cli-stream: logical budget, output bytes, fuel and pre-cancel exactly match portable engines', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'budget','fn main():int{if(io::has_line()){let a=read_line();let b=read_line();print(a);print(b);}return 0;}');
 const input='😀א\n\n';
 assert.deepEqual(f.differential(input,[],{maxAllocationBytes:38,maxOutputBytes:8}),{output:'😀א\n\n',error:null});
 assert.match(f.differential(input,[],{maxAllocationBytes:37}).error!,/allocation limit exceeded/i);
 assert.match(f.differential(input,[],{maxOutputBytes:7}).error!,/output limit exceeded/i);
 for(const options of [{maxSteps:0},{maxSteps:1},{maxSteps:2},{cancel:true},{timeoutMs:0}]){const r=f.differential(input,[],options);assert.equal(r.output,'');assert.ok(r.error);}
});
test('Native cli-stream: immutable older file-line handles and nested slices survive many buffer refills', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'retain','fn main():int{let first=read_line();let left=string_slice(first,0,2);let right=string_slice(first,2,string_length(first));let last="";let count=0;while(io::has_line()){last=read_line();count=count+1;}print(count);print(first);print(left+right);print(last+io::arg(0));return 0;}');
 const line='Я😀a'.repeat(100),input='я😀𐍈é\n'+(line+'\r\n').repeat(4000)+'tail\n';
 assert.deepEqual(f.differential(input,['!']),{output:'4001\nя😀𐍈é\nя😀𐍈é\ntail!\n',error:null});
});
test('Native cli-stream: host-only file capability, regular file and size checks, no guest side effects on invalid grant', {skip,timeout:60000},t=>{
 const root=temp(t),f=fixture(root,'host','fn main():int{print("entered");print(io::arg_count());if(io::has_line()){print(read_line());}return 0;}');
 const input=join(root,'file');writeFileSync(input,'ok\n');
 const run=(args:string[])=>invoke(f.bin,args,root);
 const mustRefuse=(args:string[])=>{const r=run(args);assert.notEqual(r.status,0);assert.equal(r.stdout,'');assert.ok(r.stderr);};
 assert.equal(run(command(input,['--input','foo'])).stdout,'entered\n2\nok\n');
 mustRefuse(['run','--input',input,'--input',input,'--']);
 mustRefuse(['run','--input']);mustRefuse(command(join(root,'missing'),[]));mustRefuse(command(root,[]));
 const fifo=join(root,'fifo');const made=spawnSync('/usr/bin/mkfifo',[fifo]);assert.equal(made.status,0,made.stderr?.toString());
 mustRefuse(command(fifo,[]));
 const cap=64*1024*1024;const big=join(root,'large');writeFileSync(big,'ok\n');truncateSync(big,cap+1);mustRefuse(command(big,[]));
 truncateSync(big,cap);assert.equal(run(command(big,[])).stdout,'entered\n0\nok\n');assert.equal(readFileSync(input,'utf8'),'ok\n');
});
test('Native cli-stream: old modes reject input calls before package creation, new mode remains stock-only', {skip,timeout:60000},t=>{
 const root=temp(t),src=join(root,'src.mku');writeFileSync(src,'fn main():int{if(io::has_line()){print(read_line());}return 0;}');
 for(const [name,env] of [['default',{}],['v1',{MELLOKU_NATIVE_ABI:'cli-text-v1'}],['v2',{MELLOKU_NATIVE_ABI:'cli-text-v2'}],['s1',{MELLOKU_NATIVE_ABI:'cli-stream-v1',MELLOKU_NATIVE_OPTIMIZATION:'s1'}]] as const){
  const dest=join(root,name),r=invoke(process.execPath,[cli,'build-native',src,'main',dest],root,env);
  assert.notEqual(r.status,0);assert.ok(r.stderr);assert.ok(!existsSync(dest));
 }
});
