import { test, type TestContext } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { executionOptionsFromEnv, readMellokuEnvironment } from '../src/runtime/limits';
import { buildWasm, wasmBuildOptionsFromEnv, createWasmRuntime, type WasmArtifact } from '../src/wasm';
import { emitNativeC, nativeBuildOptionsFromEnv } from '../src/native';
import { nativePackageOptionsFromEnv } from '../src/native/package';

const cli=resolve('dist/src/cli.js');
const bench=resolve('benchmarks/run.cjs');
type Env=Readonly<Record<string,string|undefined>>;
function ownEnv(extra:Env={}):NodeJS.ProcessEnv {
  const env={...process.env};
  for(const key of Object.keys(env))if(/^(VIBE|MELLOKU)_/.test(key))delete env[key];
  return {...env,...extra};
}
function run(args:string[],env:Env={}) {return spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024,env:ownEnv(env)});}
function ok(r:ReturnType<typeof run>):string {assert.ifError(r.error);assert.equal(r.signal,null);assert.equal(r.status,0,r.stderr);return r.stdout;}
function temp(t:TestContext):string {const root=mkdtempSync(join(tmpdir(),'melloku-compat-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}

test('Melloku package uses same local CLI as legacy VIBE, with unchanged lock and old inputs',()=>{
  const pkg=JSON.parse(readFileSync('package.json','utf8')) as {name:string;private:boolean;version:string;scripts:Record<string,string>};
  const lock=JSON.parse(readFileSync('package-lock.json','utf8')) as {name:string;version:string;packages:Record<string,{name:string}>};
  assert.equal(pkg.name,'melloku');assert.equal(pkg.private,true);assert.equal(pkg.version,'0.2.1-dev.16');
  assert.equal(pkg.scripts.melloku,'node dist/src/cli.js');assert.equal(pkg.scripts.vibe,pkg.scripts.melloku);
  assert.equal(lock.name,pkg.name);assert.equal(lock.packages['']?.name,pkg.name);assert.equal(lock.version,pkg.version);
  assert.match(ok(run([cli,'help'])),/Melloku[\s\S]*Usage: melloku/);
  assert.match(ok(run([cli,'help'])),/npm run vibe/);
  for(const command of ['run','wasm'])assert.equal(ok(run([cli,command,'examples/hello.mku'])),'Hello, Melloku!\n');
  assert.equal(ok(run([cli,'examples/hello.mku'])),'Hello, Melloku!\n');
  assert.equal(ok(run([cli,'run','examples/gcd.vibe'])),'21\n');
});

test('Exact mixed-extension imports work both ways; duplicate symbols and missing exact paths are not hidden',t=>{
  const root=temp(t);const newMain=join(root,'new.mku'),oldMain=join(root,'old.vibe'),legacy=join(root,'same.vibe'),modern=join(root,'same.mku');
  writeFileSync(legacy,'import "extra.mku"; fn answer():int{return extra()+1;}');
  writeFileSync(join(root,'extra.mku'),'fn extra():int{return 41;}');
  writeFileSync(modern,'fn answer():int{return 7;}');
  writeFileSync(newMain,'import "same.vibe"; fn main():int {print(answer());return 0;}');
  writeFileSync(oldMain,'import "same.mku"; fn main():int {print(answer());return 0;}');
  for(const mode of ['run','wasm']){assert.equal(ok(run([cli,mode,newMain])),'42\n');assert.equal(ok(run([cli,mode,oldMain])),'7\n');}
  writeFileSync(newMain,'import "same.mku"; import "same.vibe"; fn main():int{return 0;}');
  const duplicate=run([cli,'check',newMain]);assert.equal(duplicate.status,1);assert.match(duplicate.stderr,/same\.vibe:1:\d+: Duplicate function 'answer'/);
  writeFileSync(join(root,'only.vibe'),'fn legacy():int{return 1;}');
  writeFileSync(newMain,'import "only.mku"; fn main():int{return 0;}');
  const missing=run([cli,'check',newMain]);assert.equal(missing.status,1);assert.match(missing.stderr,/new\.mku:1:8: Cannot read import .*only\.mku/);
  writeFileSync(oldMain,'fn main():int{return 1/0;}');const oldError=run([cli,'run',oldMain]);
  assert.equal(oldError.status,1);assert.match(oldError.stderr,/old\.vibe:1:23: Division by zero/);
});

type EnvParser=(env:Env)=>unknown;
const specs:[string,string,string,EnvParser][]=[
  ['MAX_STEPS','6','7',executionOptionsFromEnv],
  ['MAX_ALLOCATION_BYTES','16','17',executionOptionsFromEnv],
  ['MAX_OUTPUT_BYTES','3','4',executionOptionsFromEnv],
  ['TIMEOUT_MS','0','1',executionOptionsFromEnv],
  ['WASM_ARITHMETIC','host','inline',wasmBuildOptionsFromEnv],
  ['NATIVE_OPTIMIZATION','s1','stock',nativeBuildOptionsFromEnv],
  ['NATIVE_TARGET','linux-x64','darwin-x64',nativePackageOptionsFromEnv],
];
for(const [suffix,good,other,parse] of specs)test(`Melloku environment alias ${suffix} preserves old options and rejects conflicts`,()=>{
  const legacy='VIBE_'+suffix,modern='MELLOKU_'+suffix;
  const previous=parse({[legacy]:good});assert.deepEqual(parse({[modern]:good}),previous);assert.deepEqual(parse({[legacy]:good,[modern]:good}),previous);
  assert.deepEqual(parse({[legacy]:undefined,[modern]:undefined}),parse({}));
  assert.throws(()=>parse({[legacy]:good,[modern]:other}),error=>error instanceof RangeError&&error.message.includes(legacy)&&error.message.includes(modern));
  for(const name of [legacy,modern])for(const value of ['not-valid',''])assert.throws(()=>parse({[name]:value}),error=>error instanceof RangeError&&error.message.includes(name));
});

test('Benchmark aliases preserve both names and historical defaults for defined empty values',()=>{
  for(const suffix of ['BENCH_ENGINE','BENCH_SAMPLES']){
    const old=`VIBE_${suffix}` as const,modern=`MELLOKU_${suffix}`;
    for(const value of ['',suffix==='BENCH_ENGINE'?'ast':'1']){
      assert.deepEqual(readMellokuEnvironment({[old]:value},old),{name:old,value});
      assert.deepEqual(readMellokuEnvironment({[modern]:value},old),{name:modern,value});
      assert.deepEqual(readMellokuEnvironment({[old]:value,[modern]:value},old),{name:modern,value});
    }
    assert.equal(readMellokuEnvironment({},old),undefined);
    const conflict=run([bench],{[old]:'a',[modern]:'b'});assert.notEqual(conflict.status,0);assert.match(conflict.stderr,new RegExp(`${modern} and ${old}`));
  }
  for(const names of [['VIBE_BENCH_ENGINE','VIBE_BENCH_SAMPLES'],['MELLOKU_BENCH_ENGINE','MELLOKU_BENCH_SAMPLES']]){
    const [engine,count]=names as [string,string];const report=JSON.parse(ok(run([bench],{[engine]:'',[count]:'1'}))) as {engine:string;samples:number;workloads:Record<string,{expected:number}>};
    assert.equal(report.engine,'ast');assert.equal(report.samples,1);assert.equal(report.workloads.arithmetic?.expected,448872);
    for(const [name,value] of [[engine,'invalid'],[count,'0']] as const){const invalid=run([bench],{[name]:value});assert.notEqual(invalid.status,0);assert.match(invalid.stderr,new RegExp(name));}
  }
});

test('Old/new CLI limit and WASM build aliases match; new portable package runs without source and rejects conflicts',t=>{
  const root=temp(t),src=join(root,'new.mku');writeFileSync(src,'fn main():int{print(42);return 0;}');
  for(const mode of ['run','wasm']){
    const legacy=run([cli,mode,src],{VIBE_MAX_STEPS:'0'}),newer=run([cli,mode,src],{MELLOKU_MAX_STEPS:'0'});
    assert.equal(legacy.status,1);assert.equal(newer.status,legacy.status);assert.equal(newer.stdout,legacy.stdout);assert.equal(newer.stderr,legacy.stderr);assert.match(newer.stderr,/Execution step limit exceeded/);
    const conflict=run([cli,mode,src],{VIBE_MAX_STEPS:'1',MELLOKU_MAX_STEPS:'2'});assert.equal(conflict.status,1);assert.equal(conflict.stdout,'');assert.match(conflict.stderr,/MELLOKU_MAX_STEPS and VIBE_MAX_STEPS/);
  }
  const old=join(root,'old'),modern=join(root,'new'),bad=join(root,'bad');
  ok(run([cli,'build-wasm',src,old],{VIBE_WASM_ARITHMETIC:'host'}));ok(run([cli,'build-wasm',src,modern],{MELLOKU_WASM_ARITHMETIC:'host'}));
  assert.deepEqual(readFileSync(join(old,'program.wasm')),readFileSync(join(modern,'program.wasm')));assert.deepEqual(readFileSync(join(old,'program.json')),readFileSync(join(modern,'program.json')));
  const conflict=run([cli,'build-wasm',src,bad],{VIBE_WASM_ARITHMETIC:'host',MELLOKU_WASM_ARITHMETIC:'inline'});assert.equal(conflict.status,1);assert.equal(existsSync(bad),false);
  rmSync(src);
  for(const dir of [old,modern]){
    const launch=join(dir,'run.cjs');assert.equal(ok(run([launch],{MELLOKU_MAX_STEPS:'2'})),'42\n');assert.equal(ok(run([launch],{VIBE_MAX_STEPS:'2'})),'42\n');
    const collision=run([launch],{MELLOKU_MAX_OUTPUT_BYTES:'2',VIBE_MAX_OUTPUT_BYTES:'3'});assert.equal(collision.status,1);assert.equal(collision.stdout,'');assert.match(collision.stderr,/MELLOKU_MAX_OUTPUT_BYTES and VIBE_MAX_OUTPUT_BYTES/);
  }
});

type Frozen={source:string;file:string;artifact:Omit<WasmArtifact,'bytes'>&{bytes:string};nativeSHA:{stock:string;s1:string};hostFiles:Record<string,string>};
test('Frozen metered VIBE ABI v1 runs with new host, new artifact identical and runs with frozen old host',t=>{
  const frozen=JSON.parse(readFileSync('test/fixtures/melloku-legacy-v1.json','utf8')) as Frozen;
  const old:WasmArtifact={...frozen.artifact,bytes:new Uint8Array(Buffer.from(frozen.artifact.bytes,'base64'))};
  const ir=lower(compile(frozen.source,frozen.file));const current=buildWasm(ir);
  assert.deepEqual(current,old);const mod=new WebAssembly.Module(current.bytes as Uint8Array<ArrayBuffer>);
  assert.ok(WebAssembly.Module.imports(mod).every(item=>item.module==='vibe'));assert.ok(WebAssembly.Module.imports(mod).some(item=>item.name==='step_v1'));
  assert.deepEqual(WebAssembly.Module.exports(mod).map(x=>x.name),['main','vibe_work','vibe_main']);
  const root=temp(t);for(const file of ['wasm/host.js','runtime/limits.js','runtime/conversion.js','runtime/strings.js','runtime/int-array.js','compiler/diagnostics.js']){
    const value=frozen.hostFiles[file];assert.equal(typeof value,'string');const dest=join(root,file);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,value!);
  }
  const previous=require(join(root,'wasm/host.js')) as {createWasmRuntime:typeof createWasmRuntime};
  for(const [create,artifact] of [[createWasmRuntime,old],[previous.createWasmRuntime,current]] as const){
    let output='';const vm=create(artifact,s=>{output+=s;});assert.equal(vm.runMain(),0);assert.equal(output,'Привет, мир!\n42\n');assert.equal(vm.callInt('work',[2,3]),5);
    assert.throws(()=>vm.callInt('work',[9007199254740991,1]),/legacy\.vibe|legacy-abi\.vibe:1:\d+: Integer overflow/);
  }
  // Source path, IR and options identical: retain exact generated C and ABI.
  for(const optimization of ['stock','s1'] as const)assert.equal(createHash('sha256').update(emitNativeC(ir,'work',{optimization})).digest('hex'),frozen.nativeSHA[optimization]);
});

const nativeSupported=(process.platform==='darwin'&&['arm64','x64'].includes(process.arch)&&existsSync('/usr/bin/clang'))||(process.platform==='linux'&&process.arch==='x64'&&existsSync('/usr/bin/gcc'));
test('Melloku native target and S1 aliases produce the same package inputs and executable results as VIBE',{skip:nativeSupported?false:'Unverified native host/toolchain',timeout:60000},t=>{
  const root=temp(t),source=join(root,'work.mku'),target=process.platform+'-'+process.arch;writeFileSync(source,'fn work(n:int):int{return n*2+1;} fn main():int{return 0;}');
  const old=join(root,'old'),modern=join(root,'modern');
  ok(run([cli,'build-native',source,'work',old],{VIBE_NATIVE_TARGET:target,VIBE_NATIVE_OPTIMIZATION:'s1'}));
  ok(run([cli,'build-native',source,'work',modern],{MELLOKU_NATIVE_TARGET:target,MELLOKU_NATIVE_OPTIMIZATION:'s1'}));
  const metadata=(root:string)=>JSON.parse(readFileSync(join(root,'target.json'),'utf8')) as {formatVersion:number;target:string;optimization:string;inputs:Record<string,string>};
  const a=metadata(old),b=metadata(modern);assert.equal(a.formatVersion,1);assert.equal(a.target,target);assert.equal(a.optimization,'s1');assert.equal(b.target,target);assert.deepEqual(a.inputs,b.inputs);
  for(const dir of [old,modern]){const r=spawnSync(join(dir,'program'),['run','--','20'],{encoding:'utf8',timeout:5000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'RESULT 41\n');}
  const dest=join(root,'collision');const conflict=run([cli,'build-native',source,'work',dest],{VIBE_NATIVE_OPTIMIZATION:'stock',MELLOKU_NATIVE_OPTIMIZATION:'s1'});assert.equal(conflict.status,1);assert.equal(existsSync(dest),false);
});
