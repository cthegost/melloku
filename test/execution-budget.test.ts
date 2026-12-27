import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, openSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { buildWasm, createWasmRuntime, runWasm } from '../src/wasm';
import { ExecutionOptions } from '../src/runtime/limits';
import { standardLibrary } from '../src/stdlib';
import { readLineFromFd } from '../src/input';

function engines(body:string) {
  const program=compile(body,'budget.vibe'), ir=lower(program), bytes=buildWasm(ir);
  type Execute=(options:ExecutionOptions,write?:(s:string)=>void,read?:()=>string)=>unknown;
  const cases:Record<'ast'|'ir'|'wasm',Execute>={
    ast:(o,w=()=>{},r)=>run(program,standardLibrary(w,r),o),
    ir:(o,w=()=>{},r)=>runIR(ir,standardLibrary(w,r),o),
    wasm:(o,w=()=>{},r)=>runWasm(bytes,w,r,o),
  };
  return Object.values(cases);
}

const main=(s:string)=>'fn main():int { '+s+' }';
function boundary(source:string,key:keyof Pick<ExecutionOptions,'maxSteps'|'maxAllocationBytes'|'maxOutputBytes'>,n:number,result:number,read?:()=>string) {
  for(const exec of engines(source)) {
    assert.equal(exec({[key]:n},undefined,read),result);
    assert.throws(()=>exec({[key]:n-1},undefined,read),/budget\.vibe:1:\d+: Execution (step|allocation|output) limit exceeded/);
  }
}

test('fuel counts source statements, while tests (including final false), and entered callees only',()=>{
  boundary(main('return 42;'),'maxSteps',1,42);
  boundary(main('let n=0; while(n<2){n=n+1;} return n;'),'maxSteps',7,2);
  boundary(main('if(false){print(123);} return 0;'),'maxSteps',2,0);
  boundary('fn f():bool {return true;} '+main('if(true || f()){return 7;} return 0;'),'maxSteps',2,7);
  boundary('fn f():int {return 1;} '+main('return f();'),'maxSteps',2,1);
});
test('refusing the next step precedes its effects and gives the same location across engines',()=>{
  for(const exec of engines('fn main():int {\n print(1);\n print(2);\n return 0;\n}')) {
    const lines:string[]=[];
    assert.throws(()=>exec({maxSteps:1},s=>lines.push(s)),/budget\.vibe:3:2: Execution step limit exceeded/);
    assert.deepEqual(lines,['1\n']);
  }
  for(const exec of engines(main('while(true){} return 0;')))assert.throws(()=>exec({maxSteps:2}),/budget\.vibe:1:17: Execution step limit exceeded/);
});
test('logical allocation accounting matches across builtins, empty objects and Unicode',()=>{
  boundary(main('let a=int_array_new(2); let b=int_array_new(0); return int_array_length(a);'),'maxAllocationBytes',48,2);
  boundary(main('let s="🌍"+"x"; return string_length(s);'),'maxAllocationBytes',22,2);
  boundary(main('let a=to_string(13); let b=to_string(false); return 42;'),'maxAllocationBytes',46,42);
  boundary(main('let s=string_slice("a🌍🪐z",1,3); return string_length(s);'),'maxAllocationBytes',24,2);
  boundary(main('let s=string_slice("a🌍",1,1); return string_length(s);'),'maxAllocationBytes',16,0);
  boundary(main('return string_length(read_line());'),'maxAllocationBytes',22,2,()=>'🌍a');
  for(const exec of engines(main('let a=int_array_new(-1); return 0;')))assert.throws(()=>exec({maxAllocationBytes:0}),/Array length must be between/);
  for(const exec of engines(main('let s=string_slice("🌍",2,2); return 0;')))assert.throws(()=>exec({maxAllocationBytes:0}),/String slice indices out of bounds/);
});
test('output limit is cumulative UTF-8 bytes incl LF; oversize write never reaches host',()=>{
  boundary(main('print("Ж🌍"); print(-1); return 3;'),'maxOutputBytes',10,3);
  for(const exec of engines(main('print(""); print("🌍"); return 0;'))) {
    const lines:string[]=[];
    assert.throws(()=>exec({maxOutputBytes:5},s=>lines.push(s)),/output limit exceeded/);
    assert.deepEqual(lines,['\n']);
  }
});
test('abort before entry or inside trusted callbacks and elapsed deadlines are reported with source location',()=>{
  for(const exec of engines(main('print(read_line()); return 0;'))) {
    const signal=AbortSignal.abort();
    assert.throws(()=>exec({signal}),/Execution cancelled/);
    assert.throws(()=>exec({timeoutMs:0}),/Execution deadline exceeded/);
    const ctrl=new AbortController();
    const lines:string[]=[];
    assert.throws(()=>exec({signal:ctrl.signal},v=>lines.push(v),()=>{ctrl.abort();return 'x';}),/Execution cancelled/);
    assert.deepEqual(lines,[]);
    const ctrl2=new AbortController();
    assert.throws(()=>exec({signal:ctrl2.signal},()=>ctrl2.abort(),()=>'x'),/Execution cancelled/);
  }
  for(const exec of engines(main('let n=0; while(n<9000000){n=n+1;} return n;')))assert.throws(()=>exec({timeoutMs:5}),/Execution deadline exceeded/);
});
test('invalid options are not silently disabled',()=>{
  for(const exec of engines(main('return 1;'))) {
    for(const n of [-1,0.5,Infinity,NaN]) {
      for(const key of ['maxSteps','maxOutputBytes','maxAllocationBytes','timeoutMs']) assert.throws(()=>exec({[key]:n}),RangeError);
    }
    assert.throws(()=>exec({cancelFlag:new Int32Array(1)}),/shared Int32Array/);
    assert.throws(()=>exec({cancelFlag:new Int32Array(new SharedArrayBuffer(0))}),/shared Int32Array/);
  }
});
test('an active worker can be cancelled by its host without needing a same-thread timer',async()=>{
  for(const engine of ['ast','ir','wasm']) {
    const flag=new Int32Array(new SharedArrayBuffer(4));
    const worker=new Worker(join(__dirname,'fixtures','budget-worker.js'),{workerData:{flag,engine}});
    const phases:string[]=[];
    try {
      await new Promise<void>((ok,fail)=>{
        const timeout=setTimeout(()=>fail(new Error(engine+' cancellation timed out')),5000);
        worker.on('message',(text:string)=>{
          phases.push(text);
          if(text==='running')setTimeout(()=>Atomics.store(flag,0,1),15);
        });
        worker.once('exit',code=>{clearTimeout(timeout);if(code===0)ok();else fail(new Error(engine+' worker exited '+code));});
        worker.once('error',e=>{clearTimeout(timeout);fail(e);});
      });
      assert.equal(phases[0],'running');
      assert.match(phases[1]??'',/worker\.vibe:1:\d+: Execution cancelled/);
    } finally {await worker.terminate();}
  }
});
test('WASM string lifetimes span nested VIBE calls but not host calls or exceptions',()=>{
  const artifact=buildWasm(lower(compile(
    'fn pass(s:string):string{return s+"!";} fn ok(i:int):int {let s=pass(to_string(i)); return string_length(s);} '+
    'fn bad(i:int):int {let a=int_array_new(1); let s=pass(to_string(i)); print(s); return 1/i;} '+
    main('return 7;'),'lifetime.vibe')));
  let throwWrite=false;
  const vm=createWasmRuntime(artifact,()=>{if(throwWrite)throw Error('host writer failed');},undefined,{maxAllocationBytes:68,maxSteps:8});
  for(let i=0;i<1000;i++) { assert.equal(vm.callInt('ok',[i]),String(i).length+1); }
  assert.throws(()=>vm.callInt('bad',[0]),/Division by zero/);
  throwWrite=true; assert.throws(()=>vm.callInt('bad',[0]),/host writer failed/);
  assert.throws(()=>vm.callInt('bad',[1234567890]),/allocation limit exceeded/);
  assert.equal(vm.runMain(),7);
  assert.equal(vm.callInt('ok',[3]),2);
});
test('same-runtime reentry is rejected without clearing outer handles or depth',()=>{
  const artifact=buildWasm(lower(compile(main('let a=int_array_new(1); int_array_set(a,0,19); let s="a"+"b"; print(s); return int_array_get(a,0)+string_length(s);'))));
  let attempts=0, caught=true;
  const vm=createWasmRuntime(artifact,()=>{
    attempts++;
    if(!caught)vm.runMain();
    else assert.throws(()=>vm.callInt('main',[]),/Reentrant/);
  });
  assert.equal(vm.runMain(),21);
  caught=false;assert.throws(()=>vm.runMain(),/Reentrant/);
  caught=true;assert.equal(vm.runMain(),21);assert.equal(attempts,3);
});
test('unmetered legacy artifacts are rejected before execution',()=>{
  const empty=Uint8Array.of(0,97,115,109,1,0,0,0);
  assert.throws(()=>createWasmRuntime({bytes:empty,locations:[],strings:[]},()=>{}),/rebuild this artifact/);
});
test('stdin enforces its byte limit before growing the input buffer',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-in-')),path=join(dir,'in');
  try {
    writeFileSync(path,'🌍\nabc\n');
    const fd=openSync(path,'r');
    try {assert.equal(readLineFromFd(fd,4),'🌍');assert.throws(()=>readLineFromFd(fd,2),/Input line byte limit exceeded/);}
    finally{closeSync(fd);}
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('CLI and packaged executable enforce default fuel on an empty loop',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-meter-')),file=join(dir,'loop.vibe'),pkg=join(dir,'pkg'),cli=resolve('dist/src/cli.js');
  const exec=(args:string[])=>spawnSync(process.execPath,args,{encoding:'utf8',timeout:8000});
  try {
    writeFileSync(file,main('while(true){} return 0;'));
    const built=exec([cli,'build-wasm',file,pkg]);assert.equal(built.status,0,built.stderr);
    for(const args of [[cli,'run',file],[cli,'wasm',file],[join(pkg,'run.cjs')]]) {
      const result=exec(args); assert.equal(result.status,1,[result.error,result.stderr].join(' '));
      assert.match(result.stderr,/loop\.vibe:1:17: Execution step limit exceeded/);assert.equal(result.stdout,'');
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
});


test('dynamic WASM strings do not accumulate across 250000 calls on the same VM',()=>{
  const child=spawnSync(process.execPath,['--expose-gc',resolve('benchmarks/wasm-lifetime.cjs')],{encoding:'utf8',timeout:15000});
  assert.equal(child.status,0,child.stderr);
  const measured=JSON.parse(child.stdout) as {delta:number};
  assert.ok(measured.delta<4*1024*1024,'post-GC heap grew '+measured.delta+' bytes');
});

test('CLI environment overrides apply equally to AST, WASM and packaged exports',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-exec-env-')),file=join(dir,'short.vibe'),pkg=join(dir,'pkg'),cli=resolve('dist/src/cli.js');
  const exec=(args:string[],env:NodeJS.ProcessEnv)=>spawnSync(process.execPath,args,{encoding:'utf8',env:{...process.env,...env}});
  try {
    writeFileSync(file,main('print("Ж"); return 0;'));
    assert.equal(exec([cli,'build-wasm',file,pkg],{}).status,0);
    for(const args of [[cli,'run',file],[cli,'wasm',file],[join(pkg,'run.cjs')]]) {
      const bad=exec(args,{VIBE_MAX_STEPS:'12ms'});assert.equal(bad.status,1);assert.match(bad.stderr,/decimal digits/);
      const short=exec(args,{VIBE_MAX_OUTPUT_BYTES:'2'});assert.equal(short.status,1);assert.equal(short.stdout,'');
      const exact=exec(args,{VIBE_MAX_STEPS:'2',VIBE_MAX_OUTPUT_BYTES:'3'});assert.equal(exact.status,0,exact.stderr);assert.equal(exact.stdout,'Ж\n');
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
});
