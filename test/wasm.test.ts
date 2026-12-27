import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm, createWasmRuntime, runWasm } from '../src/wasm';
function artifact(source:string) { return buildWasm(lower(compile(source,'wasm.vibe'))); }
function compare(source:string):void {
  const program=compile(source,'wasm.vibe'); const wasm=buildWasm(lower(program)); assert.ok(WebAssembly.validate(wasm.bytes as Uint8Array<ArrayBuffer>));
  function execute(engine:'ast'|'ir'|'wasm') { let output=''; let value:unknown; let error:string|undefined; try { value=engine==='ast' ? run(program,standardLibrary(s=>{output+=s;})) : engine==='ir' ? runIR(lower(program),standardLibrary(s=>{output+=s;})) : runWasm(wasm,s=>{output+=s;}); } catch (e:unknown) { error=e instanceof Error ? e.message : String(e); } return {value,output,error}; }
  assert.deepEqual(execute('wasm'),execute('ast')); assert.deepEqual(execute('ir'),execute('ast'));
}
test('WASM executes checked arithmetic, locals and output',()=>{
  compare('fn main(): int { let x=7; let y=-3; print(x+y); x=x*y; print(x / 2); print(x % 4); return x; }');
  compare('fn main(): int { print(9007199254740991); return -9007199254740991; }');
});
test('WASM preserves arithmetic errors and side effects',()=>{
  for (const expression of ['1/0','1%0','9007199254740991+1','-9007199254740991-1','9007199254740991*2']) compare(`fn main(): int { print(42); return ${expression}; }`);
});
test('WASM handles source position indices beyond signed LEB boundaries',()=>{
  compare(`fn main(): int { ${'print(1);'.repeat(140)} return 1/0; }`);
});
test('WASM example runs as a real module',async()=>{
  const {readFileSync}=await import('node:fs');
  const a=artifact(readFileSync('examples/wasm_math.vibe','utf8')); let output='';
  assert.equal(runWasm(a,text=>{output+=text;}),96); assert.equal(output,'96\n');
});

test('WASM executes loops, branches, booleans and short circuit',()=>{
  compare('fn main(): int { let n=0; let sum=0; while(n<10){ if(n%2 == 0){sum=sum+n;} n=n+1; } print(sum); print(!(sum != 20)); return sum; }');
  compare('fn main(): int { print(false && 1/0 == 0); print(true || 1/0 == 0); if(false){print(1);} else {print(2);} return 0; }');
  compare('fn main(): int { let a=true; let b=false; print(a == (b || true)); print(a != b); return 0; }');
  compare('fn main(): int { let i=0; while(i<4){i=i+1; if(i==3){return 42;}} return 0; }');
});

test('WASM loop example matches AST and IR',async()=>{
  const {readFileSync}=await import('node:fs'); compare(readFileSync('examples/fibonacci.vibe','utf8'));
  const a=artifact(readFileSync('examples/fibonacci.vibe','utf8')); let output=''; assert.equal(runWasm(a,s=>{output+=s;}),0); assert.equal(output,'0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n');
});
test('WASM matches interpreters on generated bounded control flow',()=>{
  let seed=0x9e3779b9; const random=(bound:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/0x100000000*bound);};
  for(let i=0;i<120;i++) {
    const count=random(12), pivot=random(12), divisor=random(4)+1, initial=random(30)-15;
    const source=`fn main(): int { let x=${initial}; let i=0; let flag=false; while(i<${count}) { if(i%${divisor} == 0 || (flag && i > ${pivot})) { x=x+i; flag=!flag; } else { x=x-1; } i=i+1; } print(flag); print(x); return x; }`;
    try { compare(source); } catch(error:unknown) { throw new Error(`Generated WASM case ${i}, seed 0x9e3779b9: ${source}`,{cause:error}); }
  }
});

test('WASM supports functions, recursion and string operations',()=>{
  compare('fn f(n: int): int { if(n<=1){return 1;} return n*f(n-1); } fn main(): int { let x="Привет"; print(x+", мир"); print(x == "Привет"); print(x != "мир"); return f(6); }');
  compare('fn a(s: string): string {return s+"!";} fn b(x: int,y: int): int { return x-y; } fn main(): int {print(a("hi")); return b(print(9),print(3));}');
});
test('WASM preserves recursion limit and input errors',()=>{
  compare('fn f(n: int): int { if(n==0){return 0;} return f(n-1); } fn main(): int {return f(255);}');
  compare('fn main(): int {print(read_line()); return 0;}');
});
test('WASM reads injected input and handles empty strings',()=>{
  const a=artifact('fn main(): int {let s=read_line(); print("Hello "+s); print(s==""); return 0;}'); let out='';
  assert.equal(runWasm(a,s=>{out+=s;},()=>''),0); assert.equal(out,'Hello \ntrue\n');
});
test('host can repeatedly call typed VIBE functions with validation and preserved diagnostics',()=>{
  const source='fn add(a: int,b: int): int {return a+b;} fn bad(x: bool): int {return 1;} fn div(a: int,b: int): int {return a/b;} fn main(): int {return 7;}';
  const engine=createWasmRuntime(artifact(source),()=>{});
  assert.equal(engine.runMain(),7); assert.equal(engine.callInt('add',[4,5]),9); assert.equal(engine.callInt('add',[-4,2]),-2);
  assert.throws(()=>engine.callInt('bad',[1]),/No exported int function/);
  assert.throws(()=>engine.callInt('missing',[]),/No exported int function/);
  assert.throws(()=>engine.callInt('add',[1]),/expects 2 arguments/);
  assert.throws(()=>engine.callInt('add',[1,1.5]),/safe integer/);
  assert.throws(()=>engine.callInt('div',[1,0]),/wasm\.vibe:1:\d+: Division by zero/);
  assert.equal(engine.callInt('add',[1,2]),3);
});
