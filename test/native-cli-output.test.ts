import {test, type TestContext} from 'node:test';
import {strict as assert} from 'node:assert';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync,openSync,closeSync,readSync,readdirSync,lstatSync,symlinkSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {compile} from '../src/compiler';
import {lower} from '../src/ir';
import {run} from '../src/runtime';
import {runIR} from '../src/ir-runtime';
import {standardLibrary} from '../src/stdlib';
import {buildWasm,createWasmRuntime} from '../src/wasm';
import {makeLineReader} from '../src/input';

const supported=(process.platform==='darwin'&&(process.arch==='arm64'||process.arch==='x64'))||
  (process.platform==='linux'&&process.arch==='x64');
const skip=!supported?'Unsupported native host':!existsSync(process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang')?'System native compiler unavailable':false;
const linuxSkip=skip||process.platform!=='linux';
const cli=resolve(__dirname,'../src/cli.js');
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'melloku-cli-output-v1-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
function invoke(path:string,args:string[],cwd:string,extra:NodeJS.ProcessEnv={}){
  const sentinel=Buffer.from('unguarded stdin\n'),input=join(cwd,'unused-stdin.txt');
  writeFileSync(input,sentinel);
  const fd=openSync(input,'r');
  try{
    const r=spawnSync(path,args,{cwd,env:{...cleanEnv,...extra},encoding:'utf8',timeout:20000,maxBuffer:4*1024*1024,shell:false,stdio:[fd,'pipe','pipe']});
    assert.ifError(r.error);assert.equal(r.signal,null);
    const rest=Buffer.alloc(sentinel.length);
    assert.equal(readSync(fd,rest),sentinel.length);
    assert.deepEqual(rest,sentinel);
    return r;
  }finally{closeSync(fd);}
}
function fixture(root:string,name:string,source:string,abi='cli-output-v1'){
  const file=join(root,name+'.mku'),pkg=join(root,name);writeFileSync(file,source);
  const b=invoke(process.execPath,[cli,'build-native',file,'main',pkg],root,{MELLOKU_NATIVE_ABI:abi});
  assert.equal(b.status,0,b.stderr);
  const meta=JSON.parse(readFileSync(join(pkg,'target.json'),'utf8'));
  assert.equal(meta.entryABI,abi);assert.equal(meta.optimization,'stock');
  return {pkg,bin:join(pkg,'program'),program:compile(source,file)};
}
function invokeNative(bin:string,root:string,flags:string[]=[],args:readonly string[]=[],mode='run'){
  return invoke(bin,[mode,...flags,'--',...args],root);
}
function entries(root:string){return readdirSync(root).sort();}
function ok(result:ReturnType<typeof invoke>,stdout=''){
  assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');assert.equal(result.stdout,stdout);
}
function failed(result:ReturnType<typeof invoke>,pattern?:RegExp){
  assert.notEqual(result.status,0);assert.equal(result.stdout,'');assert.ok(result.stderr);
  if(pattern)assert.match(result.stderr,pattern);
}

test('Native output: exact UTF-8 bytes vs AST/IR/four WASM modes across the 32KiB stage boundary; nonzero main result commits', {skip,timeout:60000},t=>{
  const root=temp(t);
  const f=fixture(root,'print',`
    struct R{text:string;count:int;flag:bool;}
    fn main():int {print("");print("a\u0000b😀");print(-9007199254740991);
      print(false);print(true);print(io::arg(0));
      while(io::has_line()){let row=R(read_line(),4,true);print(row.text);print(row.count);print(row.flag);}
      return -73;}
  `);
  const data=join(root,'input.txt');
  const raw='a'.repeat(32767)+'😀\u0000Ж\n'+'漢😀'.repeat(11000)+'\n'+'tail';
  writeFileSync(data,raw);
  const ir=lower(f.program),args=['שלום😀'];
  function capture(fn:(write:(s:string)=>void,rd:ReturnType<typeof makeLineReader>)=>unknown){
    let out='';const fd=openSync(data,'r');
    try{const value=fn(s=>out+=s,makeLineReader(fd,32768));return {value,out};}
    finally{closeSync(fd);}
  }
  const ref=capture((w,r)=>run(f.program,standardLibrary(w,r,args)));
  assert.equal(ref.value,-73);
  assert.deepEqual(capture((w,r)=>runIR(ir,standardLibrary(w,r,args))),ref);
  for(const integerArithmetic of ['host','inline'] as const)for(const controlFlow of ['structured','dispatch'] as const){
    const artifact=buildWasm(ir,{integerArithmetic,controlFlow});
    assert.deepEqual(capture((w,r)=>createWasmRuntime(artifact,w,r,undefined,args).runMain()),ref);
  }
  const expected=Buffer.from(ref.out,'utf8');
  const target=join(root,'saved ü 😀.txt'),before=entries(root);
  ok(invokeNative(f.bin,root,['--input',data,'--output-file',target,'--output',String(expected.length)],args));
  assert.deepEqual(readFileSync(target),expected);
  assert.equal(lstatSync(target).mode&0o777,0o600);
  assert.deepEqual(entries(root),[...before,'saved ü 😀.txt'].sort());
  ok(invokeNative(f.bin,root,['--input',data],args),ref.out);
  const caseRun=invokeNative(f.bin,root,['--input',data],args,'case');
  assert.equal(caseRun.status,0,caseRun.stderr);assert.equal(caseRun.stdout,ref.out);assert.equal(caseRun.stderr,'RESULT -73\n');
  failed(invokeNative(f.bin,root,['--input',data,'--output-file',target],args,'case'));
  assert.deepEqual(readFileSync(target),expected);
});

test('Native output: empty result commits under zero-byte budget; exact printed byte budget and rejection with no partial output', {skip,timeout:60000},t=>{
  const root=temp(t),empty=fixture(root,'empty','fn main():int{return 21;}');
  const target=join(root,'empty.txt'),before=entries(root);
  ok(invokeNative(empty.bin,root,['--output-file',target,'--output','0']));
  assert.equal(readFileSync(target).length,0);assert.equal(lstatSync(target).mode&0o777,0o600);
  assert.deepEqual(entries(root),[...before,'empty.txt'].sort());
  const f=fixture(root,'boundary','fn main():int{print(io::arg(0));return 0;}');
  const file=join(root,'boundary.txt'),th=entries(root);
  for(const [flags,pattern] of [
    [['--output','4'],/output limit/i],
    [['--allocation','19'],/allocation limit/i],
    [['--fuel','0'],/step limit/i],
    [['--timeout-ms','0'],/deadline/i],
    [['--cancel'],/cancel/i],
  ] as [string[],RegExp][]){
    failed(invokeNative(f.bin,root,['--output-file',file,...flags],['😀']),pattern);
    assert.ok(!existsSync(file));assert.deepEqual(entries(root),th);
  }
  ok(invokeNative(f.bin,root,['--output-file',file,'--output','5','--allocation','20'],['😀']));
  assert.deepEqual(readFileSync(file),Buffer.from('😀\n'));
  assert.deepEqual(entries(root),[...th,'boundary.txt'].sort());
});

test('Native output: late checked trap and invalid UTF-8 after flushed chunks never publish, stdout still streams without a grant', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'late','fn main():int{while(io::has_line()){print(read_line());}return 1/0;}');
  const data=join(root,'input.txt'),target=join(root,'no-output.txt'),text='Ж'.repeat(40000)+'😀\n';
  writeFileSync(data,text);const before=entries(root);
  failed(invokeNative(f.bin,root,['--input',data,'--output-file',target]),/Division by zero/);
  assert.ok(!existsSync(target));assert.deepEqual(entries(root),before);
  const noGrant=invokeNative(f.bin,root,['--input',data]);
  assert.notEqual(noGrant.status,0);assert.equal(noGrant.stdout,text);assert.match(noGrant.stderr,/Division by zero/);
  writeFileSync(data,Buffer.concat([Buffer.from(text),Buffer.from([0xff,10])]));
  failed(invokeNative(f.bin,root,['--input',data,'--output-file',target]),/Invalid UTF-8 input/);
  assert.ok(!existsSync(target));assert.deepEqual(entries(root),before);
});

test('Native output: invalid grants, existing/dangling symlink/directory protections, host capabilities separate from guest arguments', {skip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'protect','fn main():int{print("begin");print(io::arg_count());if(io::arg_count()>0){print(io::arg(0));print(io::arg(1));}return 0;}');
  const existing=join(root,'exists'),link=join(root,'link'),dangling=join(root,'dangling'),missing=join(root,'missing'),dir=join(root,'dir');
  writeFileSync(existing,'original');symlinkSync(existing,link);symlinkSync(missing,dangling);mkdirSync(dir);
  const before=entries(root);
  for(const flags of [
    ['--output-file',existing],['--output-file',link],['--output-file',dangling],
    ['--output-file',dir],['--output-file',join(root,'missing-parent','x')],
    ['--output-file',root+'/'],['--output-file','.'],['--output-file','..'],
    ['--output-file',''],['--output-file',missing,'--output-file',join(root,'other')],
  ]){
    failed(invokeNative(f.bin,root,flags));assert.deepEqual(entries(root),before);
  }
  assert.equal(readFileSync(existing,'utf8'),'original');assert.ok(lstatSync(link).isSymbolicLink());
  assert.ok(lstatSync(dangling).isSymbolicLink());assert.ok(!existsSync(missing));
  ok(invokeNative(f.bin,root,[],['--output-file',missing]),'begin\n2\n--output-file\n'+missing+'\n');
  assert.ok(!existsSync(missing));assert.deepEqual(entries(root),before);
  failed(invoke(f.bin,['run','--output-file'],root));
  assert.deepEqual(entries(root),before);
  const old=fixture(root,'older','fn main():int{print("old");return 0;}','cli-collections-v1');
  failed(invokeNative(old.bin,root,['--output-file',missing]));assert.ok(!existsSync(missing));
  // Existing --output remains the byte budget, not an output path.
  failed(invokeNative(f.bin,root,['--output',missing]));assert.ok(!existsSync(missing));
});

test('Native output: race at actual linkat commit never overwrites a file or dangling symlink created by another writer', {skip:linuxSkip,timeout:60000},t=>{
  const root=temp(t),f=fixture(root,'race','fn main():int{print("guest data");return 0;}');
  const wrapper=join(root,'race.c'),exe=join(root,'raced');
  // GNU ld interposes only the generated program's publication syscall. The
  // competing writer acts immediately before the real linkat, independently
  // of process timing or filesystem event delivery.
  writeFileSync(wrapper,`#define _POSIX_C_SOURCE 200809L
#include <fcntl.h>
#include <unistd.h>
#include <stdlib.h>
#include <string.h>
int __real_linkat(int,const char*,int,const char*,int);
int __wrap_linkat(int src,const char* old,int dst,const char* target,int flags){
  if(getenv("MKU_RACE_SYMLINK")){
    if(symlinkat("race-missing",dst,target)!=0)_exit(91);
  }else{
    int fd=openat(dst,target,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600);
    if(fd<0)_exit(92);
    const char competitor[]="winner";
    if(write(fd,competitor,sizeof competitor-1)!=(ssize_t)(sizeof competitor-1)||close(fd)!=0)_exit(93);
  }
  return __real_linkat(src,old,dst,target,flags);
}
`);
  const build=invoke('/usr/bin/gcc',['-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-ffp-contract=off',join(f.pkg,'program.c'),wrapper,'-Wl,--wrap=linkat','-lm','-o',exe],root);
  assert.equal(build.status,0,build.stderr);
  const before=entries(root),winner=join(root,'winner'),link=join(root,'winner-link');
  let r=invoke(exe,['run','--output-file',winner,'--'],root);
  failed(r,/exists|publish|commit|link/i);assert.equal(readFileSync(winner,'utf8'),'winner');
  assert.deepEqual(entries(root),[...before,'winner'].sort());
  r=invoke(exe,['run','--output-file',link,'--'],root,{MKU_RACE_SYMLINK:'1'});
  failed(r,/exists|publish|commit|link/i);assert.ok(lstatSync(link).isSymbolicLink());assert.ok(!existsSync(join(root,'race-missing')));
  assert.deepEqual(entries(root),[...before,'winner','winner-link'].sort());
});
