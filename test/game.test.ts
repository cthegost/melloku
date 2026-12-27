import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { buildWasm, createWasmRuntime } from '../src/wasm';

test('game movement and collection use VIBE with bounded coordinates',()=>{
  const source=readFileSync('examples/crystal-runner/game.vibe','utf8');
  const vm=createWasmRuntime(buildWasm(lower(compile(source,'game.vibe'))),()=>{});
  assert.equal(vm.callInt('move',[0,1]),7); assert.equal(vm.callInt('move',[449,1]),450); assert.equal(vm.callInt('move',[-449,-1]),-450);
  assert.equal(vm.callInt('near',[0,0,0,0]),1); assert.equal(vm.callInt('near',[0,0,70,0]),0); assert.equal(vm.callInt('near',[0,0,69,0]),1);
  assert.equal(vm.runMain(),0);
});
test('external calls respect recursion depth and do not poison subsequent calls',()=>{
  const source='fn recurse(n: int): int {if(n==0){return 0;} return recurse(n-1);} fn main(): int {return 0;}';
  const vm=createWasmRuntime(buildWasm(lower(compile(source,'game.vibe'))),()=>{});
  assert.equal(vm.callInt('recurse',[255]),0); assert.throws(()=>vm.callInt('recurse',[256]),/game\.vibe:1:\d+: Call depth limit exceeded/); assert.equal(vm.callInt('recurse',[1]),0);
});
