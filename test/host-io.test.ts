import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { ExecutionBudget,ExecutionOptions } from '../src/runtime/limits';
import { GuestArguments,snapshotGuestArgs,MAX_GUEST_ARGS,MAX_GUEST_ARG_BYTES } from '../src/runtime/guest-args';
import { parseRunOptions } from '../src/run-options';
import { makeBufferedOutput,withOutput } from '../src/output';
import { spawnSync } from 'node:child_process';
import { mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,lstatSync,symlinkSync,readdirSync,openSync,closeSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';

function same(code:string,args:readonly string[],opts:ExecutionOptions={},all=false){
 const p=compile(code,'args.mku'),ir=lower(p);
 function capture(fn:(write:(t:string)=>void)=>unknown){let out='';try{return {value:fn(x=>out+=x),out};}catch(e){return {error:(e as Error).message,out};}}
 const ref=capture(w=>run(p,standardLibrary(w,undefined,args),opts));assert.deepEqual(capture(w=>runIR(ir,standardLibrary(w,undefined,args),opts)),ref);
 for(const integerArithmetic of ['host','inline'] as const)for(const controlFlow of ['structured','dispatch']as const){
  const a=buildWasm(ir,{integerArithmetic,controlFlow,...(all?{meter:'inline',depth:'inline',loop:'proved'}:{})});
  assert.ok(WebAssembly.validate(a.bytes as Uint8Array<ArrayBuffer>));assert.deepEqual(capture(w=>createWasmRuntime(a,w,undefined,opts,args).runMain()),ref);
 }
 return ref;
}
function temp(t:{after:(f:()=>void)=>void}){const d=mkdtempSync(join(tmpdir(),'melloku-host-io-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d;}
function noTemps(dir:string){assert.ok(!readdirSync(dir).some(f=>f.startsWith('.melloku-output-')));}
test('strict host argument count and UTF-8 bytes, snapshot not alias, empty/emoji values, no ambient args',()=>{
 const loc={file:'host',line:1,column:1},b=new ExecutionBudget();
 const args=['','😀','--output','é'],copy=new GuestArguments(args);args[0]='changed';
 assert.equal(copy.count(loc,b),4);assert.equal(copy.get(0,loc,b),'');assert.equal(copy.get(1,loc,b),'😀');
 assert.equal(new GuestArguments().count(loc,b),0);
 assert.equal(snapshotGuestArgs(Array(MAX_GUEST_ARGS).fill('')).length,MAX_GUEST_ARGS);
 assert.throws(()=>snapshotGuestArgs(Array(MAX_GUEST_ARGS+1).fill('')),/count/);
 const large='😀'.repeat(MAX_GUEST_ARG_BYTES/4);
 assert.equal(snapshotGuestArgs([large])[0],large);assert.throws(()=>snapshotGuestArgs([large,'x']),/byte limit/);
 assert.equal(snapshotGuestArgs(['a'.repeat(MAX_GUEST_ARG_BYTES)])[0]!.length,MAX_GUEST_ARG_BYTES);
 assert.throws(()=>snapshotGuestArgs(['\ud800']),/Invalid Unicode/);assert.throws(()=>snapshotGuestArgs(['\udc00']),/Invalid Unicode/);
});
test('host arguments only after delimiter: duplicate/missing flags rejected, literal option strings preserved',()=>{
 assert.deepEqual(parseRunOptions(['--output','result','--input','input','--','--output','other','','😀']),{input:'input',output:'result',guestArgs:['--output','other','','😀']});
 assert.deepEqual(parseRunOptions(['--','--','--input']),{input:undefined,output:undefined,guestArgs:['--','--input']});
 for(const a of [['--input'],['--output','--'],['--output','--input'],['--input','--output'],['--input','a','--input','b'],['--output','a','--output','b'],['other']])assert.throws(()=>parseRunOptions(a));
});
test('argument lookup AST/IR/WASM parity, exact allocation/output budgets, source errors and mixed map ABI',()=>{
 const s='fn main():int {print(io::arg(0));print(io::arg(1));return io::arg_count();}';
 assert.deepEqual(same(s,['😀',''],{maxAllocationBytes:36,maxOutputBytes:6},true),{value:2,out:'😀\n\n'});
 assert.match(same(s,['😀',''],{maxAllocationBytes:35}).error!,/allocation limit/);
 assert.match(same(s,['😀',''],{maxOutputBytes:5}).error!,/output limit/);
 assert.match(same(s,[]).error!,/argument index 0 out of bounds/);
 assert.match(same('fn main():int{print(io::arg(-1));return 0;}',['x']).error!,/argument index -1/);
 assert.deepEqual(same('fn main():int{return io::arg_count();}',[]),{value:0,out:''});
 assert.throws(()=>compile('fn main():int{print(io::arg("x"));return 0;}'));
 const p='struct P{x:int;}fn main():int{let a=map::new<P>();map::set(a,io::arg(0),P(4));let b=vec::new<P>();vec::push(b,map::get(a,io::arg(0)));return vec::get(b,0).x;}';
 assert.deepEqual(same(p,['🎥'],{},true),{value:4,out:''});
});
test('bounded UTF-8 writer completes across exact multibyte boundaries; preserves standard encoding',t=>{
 const dir=temp(t),p=join(dir,'direct'),fd=openSync(p,'wx',0o600),s='a'.repeat(32767)+'😀'+'ё'.repeat(20000)+'\ud800'+'a'.repeat(65539)+'🎥\n';
 try{const writer=makeBufferedOutput(fd);writer.write(s);writer.write('');writer.write(s);writer.flush();}finally{closeSync(fd);}
 assert.deepEqual(readFileSync(p),Buffer.from(s+s,'utf8'));
});
test('output transaction does not overwrite existing or concurrent destination; no leftovers on traps, timeout and active cancel',t=>{
 const dir=temp(t),dest=join(dir,'done'),text='😀'.repeat(12000)+'\n';
 let retained:((s:string)=>void)|undefined;withOutput(dest,undefined,w=>{retained=w;w(text);});assert.equal(readFileSync(dest,'utf8'),text);
 assert.throws(()=>retained!('late'),/Output writer closed/);if(process.platform!=='win32')assert.equal(lstatSync(dest).mode&0o077,0);
 assert.throws(()=>withOutput(dest,undefined,w=>w('bad')),/already exists/);assert.equal(readFileSync(dest,'utf8'),text);
 const missing=join(dir,'never');
 assert.throws(()=>withOutput(missing,undefined,w=>{w(text);throw Error('trap');}),/trap/);assert.ok(!existsSync(missing));noTemps(dir);
 assert.throws(()=>withOutput(missing,{timeoutMs:0},w=>w('x')),/deadline/);assert.ok(!existsSync(missing));
 const ac=new AbortController();assert.throws(()=>withOutput(missing,{signal:ac.signal},w=>{w(text);ac.abort();}),/cancelled/);assert.ok(!existsSync(missing));
 const flag=new Int32Array(new SharedArrayBuffer(4));assert.throws(()=>withOutput(missing,{cancelFlag:flag},w=>{w(text);Atomics.store(flag,0,1);}),/cancelled/);assert.ok(!existsSync(missing));noTemps(dir);
 assert.throws(()=>withOutput(missing,undefined,w=>{w(text);writeFileSync(missing,'competitor',{flag:'wx'});}),/already exists/);
 assert.equal(readFileSync(missing,'utf8'),'competitor');noTemps(dir);
});
test('existing and newly created dangling/existing symlinks are never followed or overwritten at destination',t=>{
 const dir=temp(t),source=join(dir,'source'),link=join(dir,'link'),other=join(dir,'other'),race=join(dir,'race');writeFileSync(source,'original');
 try{symlinkSync(source,link);}catch(e){if(process.platform==='win32'){t.skip('symlink permission unavailable');return;}throw e;}
 assert.throws(()=>withOutput(link,undefined,w=>w('bad')),/already exists/);assert.equal(readFileSync(source,'utf8'),'original');assert.ok(lstatSync(link).isSymbolicLink());
 symlinkSync(other,race);assert.throws(()=>withOutput(race,undefined,w=>w('bad')),/already exists/);assert.ok(!existsSync(other));assert.ok(lstatSync(race).isSymbolicLink());
 const competing=join(dir,'new-link');assert.throws(()=>withOutput(competing,undefined,w=>{w('bad');symlinkSync(other,competing);}),/already exists/);assert.ok(!existsSync(other));assert.ok(lstatSync(competing).isSymbolicLink());noTemps(dir);
});
test('real two-module filtered report: old stdout route, both flag orders, standalone package, existing output protected',t=>{
 const dir=temp(t),cli=resolve('dist/src/cli.js'),root=resolve('examples/options-frame-report'),entry=join(root,'main.mku'),data=join(root,'frames.tsv'),pkg=join(dir,'pkg'),expected=readFileSync(join(root,'expected.txt'),'utf8');
 const invoke=(args:string[],extra:Record<string,string>={})=>spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:20000,env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_'))),...extra}});
 assert.equal(JSON.parse(invoke([cli,'check','--json',entry]).stdout).ok,true);
 for(const mode of ['run','wasm']){
   const plain=invoke([cli,mode,entry,'--input',data,'--','20','🎥 тест']);assert.equal(plain.status,0,plain.stderr);assert.equal(plain.stdout,expected);
   const p=join(dir,mode),r=invoke([cli,mode,entry,'--output',p,'--input',data,'--','20','🎥 тест']);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'');assert.equal(r.stderr,'');assert.equal(readFileSync(p,'utf8'),expected);
   const retry=invoke([cli,mode,entry,'--input',data,'--output',p]);assert.notEqual(retry.status,0);assert.match(retry.stderr,/already exists/);assert.equal(readFileSync(p,'utf8'),expected);
 }
 const b=invoke([cli,'build-wasm',entry,pkg]);assert.equal(b.status,0,b.stderr);
 const file=join(dir,'packaged');const r=invoke([join(pkg,'run.cjs'),'--input',data,'--output',file,'--','20','🎥 тест']);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'');assert.equal(readFileSync(file,'utf8'),expected);
 assert.equal(invoke([join(pkg,'run.cjs'),'--input',data,'--','20','🎥 тест']).stdout,expected);
 const before=readFileSync(data);assert.notEqual(invoke([cli,'run',entry,'--input',data,'--output',data]).status,0);assert.deepEqual(readFileSync(data),before);noTemps(dir);
});
test('CLI argument separator grants no path, caps checked before execution, and output traps/limits do not commit',t=>{
 const dir=temp(t),cli=resolve('dist/src/cli.js'),src=join(dir,'main.mku'),pkg=join(dir,'pkg');
 const invoke=(args:string[],extra:Record<string,string>={})=>spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:20000,env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_'))),...extra}});
 writeFileSync(src,'fn main():int{print(io::arg_count());print(io::arg(0));print(io::arg(1));return 0;}');
 const notFile=join(dir,'not-authorized');
 let r=invoke([cli,'run',src,'--','--output',notFile]);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'2\n--output\n'+notFile+'\n');assert.ok(!existsSync(notFile));
 r=invoke([cli,'run',src,'--output',notFile,'--',...Array(MAX_GUEST_ARGS+1).fill('')]);assert.equal(r.status,2);assert.match(r.stderr,/argument count/);assert.ok(!existsSync(notFile));
 r=invoke([cli,'wasm',src,'--output',notFile,'--','a'.repeat(MAX_GUEST_ARG_BYTES+1)]);assert.equal(r.status,2);assert.match(r.stderr,/byte limit/);assert.ok(!existsSync(notFile));
 writeFileSync(src,'fn main():int{print(io::arg(0));return 0;}');
 let b=invoke([cli,'build-wasm',src,pkg]);assert.equal(b.status,0,b.stderr);
 for(const [name,args] of [['ast',[cli,'run',src]],['wasm',[cli,'wasm',src]],['packaged',[join(pkg,'run.cjs')]]]as [string,string[]][]){
  const dest=join(dir,name);
  const e=invoke([...args,'--output',dest,'--','😀'],{MELLOKU_MAX_OUTPUT_BYTES:'4'});assert.notEqual(e.status,0);assert.match(e.stderr,/output limit/);assert.equal(e.stdout,'');assert.ok(!existsSync(dest));
  const m=invoke([...args,'--output',dest,'--','😀'],{MELLOKU_MAX_ALLOCATION_BYTES:'19'});assert.notEqual(m.status,0);assert.match(m.stderr,/allocation limit/);assert.ok(!existsSync(dest));
  const ok=invoke([...args,'--output',dest,'--','😀'],{MELLOKU_MAX_OUTPUT_BYTES:'5',MELLOKU_MAX_ALLOCATION_BYTES:'20'});assert.equal(ok.status,0,ok.stderr);assert.equal(ok.stdout,'');assert.deepEqual(readFileSync(dest),Buffer.from('😀\n'));
  const timeout=join(dir,name+'-timeout'),tr=invoke([...args,'--output',timeout,'--','x'],{MELLOKU_TIMEOUT_MS:'0'});assert.notEqual(tr.status,0);assert.match(tr.stderr,/deadline/);assert.ok(!existsSync(timeout));
 }
 writeFileSync(src,'fn main():int{print("one");return 1/0;}');
 const trapPkg=join(dir,'trap-package');b=invoke([cli,'build-wasm',src,trapPkg]);assert.equal(b.status,0,b.stderr);
 for(const [name,args] of [['ast',[cli,'run',src]],['wasm',[cli,'wasm',src]],['packaged',[join(trapPkg,'run.cjs')]]]as [string,string[]][]){
   const dest=join(dir,name+'-trap'),e=invoke([...args,'--output',dest]);assert.notEqual(e.status,0);assert.match(e.stderr,/Division by zero/);assert.equal(e.stdout,'');assert.ok(!existsSync(dest));
   const legacy=invoke(args);assert.notEqual(legacy.status,0);assert.equal(legacy.stdout,'one\n');assert.match(legacy.stderr,/Division by zero/);
   const fuel=invoke([...args,'--output',dest],{MELLOKU_MAX_STEPS:'1'});assert.notEqual(fuel.status,0);assert.match(fuel.stderr,/step limit/);assert.ok(!existsSync(dest));
 }
 noTemps(dir);
});
test('host flags are never guest args; bad UTF-8 cannot commit, native guest-argument ABI stays explicitly unsupported',t=>{
 const dir=temp(t),cli=resolve('dist/src/cli.js'),src=join(dir,'main.mku'),bad=join(dir,'bad'),dest=join(dir,'never'),pkg=join(dir,'pkg');
 const call=(args:string[])=>spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:20000});
 writeFileSync(src,'fn main():int{print(io::arg_count());while(io::has_line()){print(read_line());}return 0;}');
 const empty=join(dir,'empty');writeFileSync(empty,'');
 const defaultRun=call([cli,'run',src,'--input',empty]);assert.equal(defaultRun.status,0,defaultRun.stderr);assert.equal(defaultRun.stdout,'0\n');
 writeFileSync(bad,Buffer.from([97,10,0xff,10]));
 for(const mode of ['run','wasm']){
   const fail=call([cli,mode,src,'--input',bad,'--output',dest]);assert.notEqual(fail.status,0);assert.match(fail.stderr,/Invalid UTF-8 input/);assert.equal(fail.stdout,'');assert.ok(!existsSync(dest));noTemps(dir);
 }
 const b=call([cli,'build-wasm',src,pkg]);assert.equal(b.status,0,b.stderr);
 const fail=call([join(pkg,'run.cjs'),'--input',bad,'--output',dest]);assert.notEqual(fail.status,0);assert.match(fail.stderr,/Invalid UTF-8 input/);assert.ok(!existsSync(dest));noTemps(dir);
 const cap=call([join(pkg,'run.cjs'),'--output',dest,'--',...Array(MAX_GUEST_ARGS+1).fill('')]);assert.notEqual(cap.status,0);assert.match(cap.stderr,/argument count/);assert.ok(!existsSync(dest));
 writeFileSync(src,'fn main():int{return io::arg_count();}');
 const native=join(dir,'native'),r=call([cli,'build-native',src,'main',native]);assert.notEqual(r.status,0);assert.match(r.stderr,/guest arguments.*native AOT/);assert.ok(!existsSync(native));
});
