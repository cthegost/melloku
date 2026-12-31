import {test, type TestContext} from 'node:test';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {compile} from '../src/compiler';
import {lower} from '../src/ir';
import {assertNativeBinaryHeader,buildNative,nativePackageOptionsFromEnv,nativeCompilerCommand,resolveNativeTarget,type NativeTarget} from '../src/native/package';

const supported=(process.platform==='darwin'&&(process.arch==='arm64'||process.arch==='x64'))||
  (process.platform==='linux'&&process.arch==='x64');
const compiler=process.platform==='linux'?'/usr/bin/gcc':'/usr/bin/clang';
const skip=!supported?'Unsupported native host':!existsSync(compiler)?'System native compiler unavailable':false;
const program=lower(compile('fn work(n:int):int { return n*2+1; } fn main():int{return 0;}','target.vibe'));
const cli=resolve(__dirname,'../src/cli.js');
function temp(t:TestContext){const root=mkdtempSync(join(tmpdir(),'vibe-target-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
function sha(buffer:Buffer){return createHash('sha256').update(buffer).digest('hex');}
function exec(path:string,args:string[],cwd:string,env:NodeJS.ProcessEnv=process.env){
  const r=spawnSync(path,args,{cwd,env,encoding:'utf8',timeout:20000,maxBuffer:1024*1024,shell:false});
  assert.ifError(r.error);assert.equal(r.signal,null);return r;
}

test('Native targets choose only fixed supported hosts and reject arbitrary/cross-OS targets',()=>{
  assert.equal(resolveNativeTarget(undefined,'darwin','arm64'),'darwin-arm64');
  assert.equal(resolveNativeTarget(undefined,'darwin','x64'),'darwin-x64');
  assert.equal(resolveNativeTarget(undefined,'linux','x64'),'linux-x64');
  assert.equal(resolveNativeTarget('darwin-x64','darwin','arm64'),'darwin-x64');
  assert.equal(resolveNativeTarget('darwin-arm64','darwin','x64'),'darwin-arm64');
  for(const [platform,arch] of [['win32','x64'],['linux','arm64'],['linux','ia32'],['darwin','ia32']] as const)
    assert.throws(()=>resolveNativeTarget(undefined,platform,arch),/unsupported host/i);
  assert.throws(()=>resolveNativeTarget('linux-x64','darwin','arm64'),/cross-OS/i);
  assert.throws(()=>resolveNativeTarget('darwin-x64','linux','x64'),/cross-OS/i);
  for(const value of ['','win32-x64','linux-arm64','darwin-x86_64','-arch arm64','__proto__','x64; echo no',null,7]){
    assert.throws(()=>resolveNativeTarget(value,'linux','x64'),/VIBE_NATIVE_TARGET/);
  }
  assert.deepEqual(nativePackageOptionsFromEnv({}),{});
  assert.deepEqual(nativePackageOptionsFromEnv({VIBE_NATIVE_OPTIMIZATION:'s1',VIBE_NATIVE_TARGET:'linux-x64'}),{optimization:'s1',target:'linux-x64'});
  assert.throws(()=>nativePackageOptionsFromEnv({VIBE_NATIVE_TARGET:'unsupported'}),/VIBE_NATIVE_TARGET/);
});

test('Executable header check rejects wrong magic, bitness, endianness, architecture and type',()=>{
  const mach=(cpu:number)=>{const b=Buffer.alloc(64);b.writeUInt32LE(0xfeedfacf,0);b.writeUInt32LE(cpu,4);b.writeUInt32LE(2,12);return b;};
  const arm=mach(0x0100000c),intel=mach(0x01000007);
  assert.doesNotThrow(()=>assertNativeBinaryHeader(arm,'darwin-arm64'));
  assert.doesNotThrow(()=>assertNativeBinaryHeader(intel,'darwin-x64'));
  assert.throws(()=>assertNativeBinaryHeader(intel,'darwin-arm64'),/Mach-O/);
  assert.throws(()=>assertNativeBinaryHeader(arm,'darwin-x64'),/Mach-O/);
  assert.throws(()=>assertNativeBinaryHeader(arm.subarray(0,20),'darwin-arm64'),/Mach-O/);
  const object=Buffer.from(arm);object.writeUInt32LE(1,12);
  assert.throws(()=>assertNativeBinaryHeader(object,'darwin-arm64'),/Mach-O/);
  const elf=Buffer.alloc(64);elf.writeUInt32BE(0x7f454c46,0);elf[4]=2;elf[5]=1;elf[6]=1;
  elf.writeUInt16LE(3,16);elf.writeUInt16LE(62,18);elf.writeUInt32LE(1,20);elf.writeUInt16LE(64,52);
  assert.doesNotThrow(()=>assertNativeBinaryHeader(elf,'linux-x64'));
  const regular=Buffer.from(elf);regular.writeUInt16LE(2,16);
  assert.doesNotThrow(()=>assertNativeBinaryHeader(regular,'linux-x64'));
  for(const [offset,value] of [[0,0],[4,1],[5,2],[6,0],[16,1],[18,183],[20,0],[52,0]]){
    const bad=Buffer.from(elf);bad[offset!]=value!;
    assert.throws(()=>assertNativeBinaryHeader(bad,'linux-x64'),/ELF/);
  }
  assert.throws(()=>assertNativeBinaryHeader(elf.subarray(0,32),'linux-x64'),/ELF/);
  assert.throws(()=>assertNativeBinaryHeader(arm,'linux-x64'),/ELF/);
  assert.throws(()=>assertNativeBinaryHeader(elf,'darwin-x64'),/Mach-O/);
});

test('Native default and explicit host packages use actual verified architecture and exact metadata', {skip,timeout:60000},t=>{
  const root=temp(t),target=resolveNativeTarget();
  for(const optimization of ['stock','s1'] as const){
    const dest=join(root,optimization);
    buildNative(program,'work',dest,optimization==='stock'?{}:{target,optimization});
    const binary=readFileSync(join(dest,'program'));
    assertNativeBinaryHeader(binary.subarray(0,64),target);
    const meta=JSON.parse(readFileSync(join(dest,'target.json'),'utf8'));
    assert.equal(meta.formatVersion,1);assert.equal(meta.target,target);assert.equal(meta.optimization,optimization);
    assert.equal(meta.compiler.path,compiler);assert.deepEqual(meta.compiler.launcher,nativeCompilerCommand(target));assert.equal(typeof meta.compiler.version,'string');assert.ok(meta.compiler.version.length>0);
    assert.equal(meta.binary.format,process.platform==='darwin'?'mach-o':'elf');
    assert.equal(meta.binary.bytes,binary.length);assert.equal(meta.binary.sha256,sha(binary));
    for(const n of ['program.c','runtime.h','runner.h'])assert.equal(meta.inputs[n],sha(readFileSync(join(dest,n))));
    assert.deepEqual(readdirSync(dest).sort(),['MELLOKU-LICENSE.txt','program','program.c','runner.h','runtime.h','target.json']);
    if(target==='linux-x64')assert.equal(meta.compiler.argv.at(-1),'-lm');
    else assert.ok(meta.compiler.argv.includes(target==='darwin-arm64'?'arm64':'x86_64'));
    const r=exec(join(dest,'program'),['run','20'],dest);assert.equal(r.status,0);assert.equal(r.stdout,'RESULT 41\n');
  }
});

test('Native target CLI ignores caller compiler and include/loader overrides, invalid target leaves no destination', {skip,timeout:60000},t=>{
  const root=temp(t),src=join(root,'hello.vibe'),dest=join(root,'actual');
  writeFileSync(src,'fn work(n:int):int{return n*2+1;} fn main():int{return 0;}');
  const target=resolveNativeTarget();
  const env={...process.env,VIBE_NATIVE_TARGET:target,VIBE_NATIVE_OPTIMIZATION:'s1',CC:'/nonexistent/compiler',
    CFLAGS:'-DBROKEN',CPPFLAGS:'-include /nonexistent/file',C_INCLUDE_PATH:'/nonexistent/path',CPATH:'/nonexistent/path',COMPILER_PATH:'/nonexistent/path',
    LIBRARY_PATH:'/nonexistent/path',GCC_EXEC_PREFIX:'/nonexistent/path/',SDKROOT:'/nonexistent/sdk',PATH:'/nonexistent/path'};
  const r=exec(process.execPath,[cli,'build-native',src,'work',dest],root,env);
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dest,'target.json'),'utf8')).target,target);
  assert.equal(exec(join(dest,'program'),['run','20'],dest).stdout,'RESULT 41\n');
  const invalidOut=join(root,'invalid');
  const bad=exec(process.execPath,[cli,'build-native',src,'work',invalidOut],root,{...env,VIBE_NATIVE_TARGET:'../../bin/sh'});
  assert.equal(bad.status,1);assert.match(bad.stderr,/VIBE_NATIVE_TARGET/);assert.equal(existsSync(invalidOut),false);
  const foreign=process.platform==='linux'?'darwin-x64':'linux-x64';
  assert.throws(()=>buildNative(program,'work',invalidOut,{target:foreign}),/cross-OS/i);
  assert.equal(existsSync(invalidOut),false);
});

test('Native Mac explicit other 64-bit target creates correctly typed thin binary', {
  skip:process.platform!=='darwin' || !supported || !existsSync('/usr/bin/clang')?'macOS compiler only':false,
  timeout:60000
},t=>{
  // Do not launch an unsupported architecture/install Rosetta. Other-arch runtime
  // is tested separately by running the same test suite under an actual x64 Node.
  const root=temp(t),target:NativeTarget=process.arch==='arm64'?'darwin-x64':'darwin-arm64';
  const dest=join(root,'other');
  buildNative(program,'work',dest,{target,optimization:'s1'});
  const binary=readFileSync(join(dest,'program'));
  assertNativeBinaryHeader(binary.subarray(0,64),target);
  assert.equal(JSON.parse(readFileSync(join(dest,'target.json'),'utf8')).target,target);
});
