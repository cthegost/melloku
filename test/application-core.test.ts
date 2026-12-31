import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync,rmSync,openSync,closeSync,writeFileSync,readFileSync,readSync,existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeLineReader } from '../src/input';
import { compile } from '../src/compiler';
import { run } from '../src/runtime';
import { lower } from '../src/ir';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm,createWasmRuntime } from '../src/wasm';
import { ExecutionBudget } from '../src/runtime/limits';
import { stringFind } from '../src/runtime/strings';

function temp(t:{after:(f:()=>void)=>void}){const d=mkdtempSync(join(tmpdir(),'melloku-application-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d;}
test('bounded file input: exact blank/CRLF/UTF-8/BOM/unterminated records at every chunk boundary; lookahead is idempotent',t=>{
 const d=temp(t),p=join(d,'input');
 for(const chunk of [1,2,3,7,32768])for(const [data,expect] of [['',[]],['\n',['']],['\r\n\n\uFEFF𐍈м\nlast\r',['','','\uFEFF𐍈м','last\r']],['abc',['abc']],['\n\r',['','\r']]]as [string,string[]][]){
  writeFileSync(p,data);const fd=openSync(p,'r');try{const read=makeLineReader(fd,chunk);const seen=[];while(read.hasLine()){assert.ok(read.hasLine());seen.push(read());}assert.equal(read.hasLine(),false);assert.throws(read,/End of input/);assert.deepEqual(seen,expect);}finally{closeSync(fd);}
 }
});
test('input errors are not mistaken for EOF: strict UTF-8, max bytes, CR before LF, closed fd',t=>{
 const p=join(temp(t),'input');for(const [bytes,limit,expected] of [[Buffer.from('abc\n'),3,'abc'],[Buffer.from('a\r\n'),1,/limit exceeded/],[Buffer.from([0xf0,0x9f]),4,/Invalid UTF-8/],[Buffer.from('abc'),2,/limit exceeded/],[Buffer.from('\n'),0,'']] as [Buffer,number,string|RegExp][]){
  for(const size of [1,4]){writeFileSync(p,bytes);const fd=openSync(p,'r');try{const read=makeLineReader(fd,size,limit);assert.ok(read.hasLine());if(typeof expected==='string')assert.equal(read(),expected);else assert.throws(read,expected);}finally{closeSync(fd);}}
 }
 writeFileSync(p,'x');const fd=openSync(p,'r'),r=makeLineReader(fd,8);closeSync(fd);assert.throws(r.hasLine,/EBADF/);
});
test('namespaced find uses scalar indices, not UTF-16 offsets; old user function names remain usable',()=>{
 const code='fn has_line():int{return 4;}fn main():int{return has_line()+text::find("🎥ё\\t","\\t");}';
 const p=compile(code),ir=lower(p);assert.equal(run(p,standardLibrary(()=>{})),6);assert.equal(runIR(ir,standardLibrary(()=>{})),6);
 assert.equal(createWasmRuntime(buildWasm(ir),()=>{}).runMain(),6);
 for(const [text,needle,result] of [['abc','',0],['','x',-1],['A😀a😀','😀',1],['😃tu','x',-1],['🎥е́🎥','е́',1],['é','é',-1]] as const)assert.equal(stringFind(text,needle),result);
 assert.throws(()=>compile('fn main():int{return text::find(1,"a");}'));assert.throws(()=>compile('fn main():int{return text::missing();}'));
});
test('acyclic nested records and enum payloads: same nominal identity, non-primitive result survives all runtimes',()=>{
 const p=compile('struct Envelope{item:Payload;}enum Payload{Some(Frame);Empty;}struct Frame{n:int;}fn unwrap(e:Envelope):int{match(e.item){Payload.Some(f){return f.n;}Payload.Empty(){return 0;}}}fn main():int{let a=Envelope(Payload.Some(Frame(7)));let b=a;return unwrap(b)+unwrap(a);}'),ir=lower(p);
 assert.equal(run(p,standardLibrary(()=>{})),14);assert.equal(runIR(ir,standardLibrary(()=>{})),14);
 for(const controlFlow of ['structured','dispatch']as const)for(const integerArithmetic of ['inline','host']as const)assert.equal(createWasmRuntime(buildWasm(ir,{controlFlow,integerArithmetic}),()=>{}).runMain(),14);
 for(const s of ['struct A{x:B;}struct B{a:A;}','enum A{X(B);}struct B{a:A;}','enum A{X(B);}enum B{X(A);}','struct A{x:int_array;}','struct A{x:Missing;}','enum A{X(f64_array);}'])assert.throws(()=>compile(s+'fn main():int{return 0;}'));
 assert.throws(()=>compile('struct A{x:int;}struct B{x:int;}enum E{Y(A);}fn main():int{let e=E.Y(B(1));return 0;}'));
});
test('lookahead checks runtime contract and cancellation; an input failure is never reported as EOF',()=>{
 const l={file:'caller',line:1,column:1};const b=new ExecutionBudget();assert.throws(()=>b.inputAvailable(()=>'',l),/lookahead unavailable/i);
 const boom=Object.assign(()=>'',{hasLine:()=>{throw new Error('device gone');}});assert.throws(()=>b.inputAvailable(boom,l),/device gone/);
 const ac=new AbortController();let calls=0;const r=Object.assign(()=>'',{hasLine:()=>{calls++;ac.abort();return true;}});
 assert.throws(()=>new ExecutionBudget({signal:ac.signal}).inputAvailable(r,l),/cancel/i);assert.equal(calls,1);
 assert.throws(()=>new ExecutionBudget({signal:ac.signal}).inputAvailable(r,l),/cancel/i);assert.equal(calls,1);
 const p=compile('fn main():int{if(io::has_line()){return 1;}return 0;}'),ir=lower(p);
 assert.throws(()=>run(p,standardLibrary(()=>{},boom)),/device gone/);assert.throws(()=>runIR(ir,standardLibrary(()=>{},boom)),/device gone/);
 assert.throws(()=>createWasmRuntime(buildWasm(ir),()=>{},boom).runMain(),/device gone/);
});
test('real two-module frame report: CLI check, interpreter, wasm, independent portable package, native limitation, invalid input',t=>{
 const d=temp(t),cli=resolve('dist/src/cli.js'),ex=resolve('examples/frame-report'),p=join(ex,'main.mku'),file=join(ex,'frames.tsv'),empty=join(d,'empty');writeFileSync(empty,'');
 const invoke=(args:string[],cwd=d)=>spawnSync(process.execPath,args,{encoding:'utf8',cwd,timeout:10000});
 assert.equal(JSON.parse(invoke([cli,'check','--json',p]).stdout).ok,true);
 const ok=readFileSync(join(ex,'expected.txt'),'utf8');
 for(const mode of ['run','wasm']){
  const r=invoke([cli,mode,p,'--input',file]);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,ok);
  assert.match(invoke([cli,mode,p,'--input',empty]).stdout,/frames=0 rejected=0 slow=0 total_ms=0/);
  const non=invoke([cli,mode,p,'--input',d]);assert.notEqual(non.status,0);assert.match(non.stderr,/regular file/);
  const missing=invoke([cli,mode,p,'--input',join(d,'missing')]);assert.notEqual(missing.status,0);assert.ok(!existsSync(join(d,'missing')));
 }
 const pkg=join(d,'portable');const built=invoke([cli,'build-wasm',p,pkg]);assert.equal(built.status,0,built.stderr);
 const packaged=invoke([join(pkg,'run.cjs'),'--input',file]);assert.equal(packaged.status,0,packaged.stderr);assert.equal(packaged.stdout,ok);
 const bad=join(d,'bad');writeFileSync(bad,Buffer.from([0xff,10]));const invalid=invoke([join(pkg,'run.cjs'),'--input',bad]);assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/Invalid UTF-8 input/);assert.equal(invalid.stdout,'');
 const native=invoke([cli,'build-native',p,'main',join(d,'native')]);assert.notEqual(native.status,0);assert.match(native.stderr,/native|AOT/i);
});
test('default stdin never prefetches the next command: plain old reader and new peek, even when stdin is redirected',t=>{
 const d=temp(t),cli=resolve('dist/src/cli.js'),p=join(d,'p.mku'),file=join(d,'shared');
 for(const peek of [false,true])for(const mode of ['run','wasm']){
  writeFileSync(p,'fn main():int{'+(peek?'if(!io::has_line()){return 0;}':'')+'print(read_line());return 0;}');writeFileSync(file,'first\nkeep\n');const fd=openSync(file,'r');
  try{const r=spawnSync(process.execPath,[cli,mode,p],{encoding:'utf8',stdio:[fd,'pipe','pipe']});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'first\n');const out=Buffer.alloc(10);assert.equal(out.subarray(0,readSync(fd,out)).toString(),'keep\n');}finally{closeSync(fd);}
 }
});
test('nested values charge each allocation once; error location/budget and side effects match all three engines',()=>{
 const source='struct Inner{n:int;}enum Outer{Ok(Inner);}fn main():int{let a=Outer.Ok(Inner(print(3)));let b=a;match(b){Outer.Ok(i){return i.n;}}}';
 const p=compile(source,'nested-budget.mku'),ir=lower(p);
 for(const maxAllocationBytes of [23,47,48]){
  let reference:unknown;for(const impl of ['AST','IR','WASM']){
   let out='',result:unknown;const w=(x:string)=>{out+=x;},o={maxAllocationBytes};
   try{result=impl==='AST'?run(p,standardLibrary(w),o):impl==='IR'?runIR(ir,standardLibrary(w),o):createWasmRuntime(buildWasm(ir),w,undefined,o).runMain();}
   catch(e){result=(e as Error).message;}
   if(impl==='AST')reference=result;else assert.equal(result,reference);
   assert.equal(out,'3\n');if(maxAllocationBytes===48)assert.equal(result,3);else assert.match(String(result),/nested-budget\.mku:1:.*allocation/i);
  }
 }
});
test('schema resolution is iterative for a long forward-declared record chain; cycle has a source location',()=>{
 const n=900;let text='';for(let i=0;i<n;i++)text+='struct R'+i+'{v:'+(i===n-1?'int':'R'+(i+1))+';}\n';
 assert.doesNotThrow(()=>compile(text+'fn main():int{return 0;}','long.mku'));
 assert.throws(()=>compile(text.replace('v:int','v:R0')+'fn main():int{return 0;}','cycle.mku'),/cycle\.mku:900:.*Recursive value declaration/);
});
