import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';

test('IR assigns typed slots respecting scopes and shadowing',()=>{
  const ir=lower(compile('fn main(): int { let x=1; if(true){ let x="hi"; print(x); } x=x+1; return x; }','scope.vibe'));
  const fn=ir.functions[0]!;
  assert.deepEqual(fn.locals,['int','string']);
  assert.deepEqual(fn.code.flatMap(i=>i.op==='store' ? [i.slot] : []),[0,1,0]);
  const call=fn.code.find(i=>i.op==='call');
  assert.deepEqual(call && {args:call.argumentTypes,result:call.resultType},{args:['string'],result:'string'});
  assert.ok(fn.code.every(i=>i.loc.file === 'scope.vibe' && i.loc.line === 1));
});
test('IR preserves argument order and lowers short circuit to branches',()=>{
  const source='fn main(): int { if(false && read_line() == "x" || true) { print(1); } return 0; }';
  const code=lower(compile(source,'logic.vibe')).functions[0]!.code;
  const and=code.findIndex(i=>i.op==='jump_if_false');
  const call=code.findIndex(i=>i.op==='call' && i.name==='read_line');
  assert.ok(and>=0 && and<call);
  const jump=code[and]; assert.ok(jump?.op==='jump_if_false');
  assert.ok(code.findIndex(i=>i.op==='label' && i.label===jump.label)>call);
  assert.ok(code.some(i=>i.op==='jump_if_true'));
  const labels=code.flatMap(i=>i.op==='label' ? [i.label] : []);
  assert.equal(new Set(labels).size,labels.length);
  for (const instruction of code) if (instruction.op==='jump' || instruction.op==='jump_if_true' || instruction.op==='jump_if_false') assert.ok(labels.includes(instruction.label));
});
test('IR lowers functions, loops, arithmetic and all sample programs',()=>{
  for (const file of ['examples/fibonacci.vibe','examples/gcd.vibe','examples/primes.vibe','examples/greeting.vibe']) {
    const ir=lower(compile(readFileSync(file,'utf8'),file));
    assert.ok(ir.functions.some(fn=>fn.name==='main'));
    assert.ok(ir.functions.every(fn=>fn.code.some(i=>i.op==='return')));
  }
  const fn=lower(compile('fn add(a: int,b: int): int { return a+b; } fn main(): int { return add(1,2); }')).functions;
  assert.deepEqual(fn[0]!.locals,['int','int']);
  assert.deepEqual(fn[1]!.code.map(i=>i.op),['const','const','call','return']);
  const call=fn[1]!.code[2]; assert.ok(call?.op==='call'); assert.deepEqual(call.argumentTypes,['int','int']);
});
