import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { buildWasm, createWasmRuntime } from '../src/wasm';
import { applyTowerHit, CombatEnemy } from '../examples/tower-defense/combat';
function setup(){const src=readFileSync('examples/tower-defense/game.vibe','utf8');const vm=createWasmRuntime(buildWasm(lower(compile(src,'tower-defense/game.vibe'))),()=>{});return (name:string,...args:number[])=>vm.callInt(name,args);}
function enemy(x:number,z:number,health=100):CombatEnemy{return {x,z,health,slowTicks:0};}
test('ballista damages only its target',()=>{const rules=setup(),a=enemy(0,0),b=enemy(30,0);assert.deepEqual(applyTowerHit(1,1,a,[a,b],rules),[a]);assert.equal(a.health,76);assert.equal(b.health,100);assert.equal(a.slowTicks,0);});
test('catapult splash damages nearby living enemies with VIBE radius and excludes distant or dead enemies',()=>{const rules=setup(),a=enemy(0,0),b=enemy(100,0),c=enemy(101,0),d=enemy(20,0,0);const hit=applyTowerHit(2,1,a,[a,b,c,d],rules);assert.deepEqual(hit,[a,b]);assert.equal(a.health,54);assert.equal(b.health,77);assert.equal(c.health,100);assert.equal(d.health,0);});
test('magic slows only its target and refreshes rather than stacks its duration',()=>{const rules=setup(),a=enemy(0,0),b=enemy(10,0);applyTowerHit(3,1,a,[a,b],rules);assert.equal(a.health,81);assert.equal(a.slowTicks,75);assert.equal(b.slowTicks,0);a.slowTicks=20;applyTowerHit(3,1,a,[a,b],rules);assert.equal(a.slowTicks,75);assert.equal(rules('slowed_speed',5),3);assert.equal(rules('slowed_speed',1),1);});
test('dead targets cannot be hit again',()=>{const rules=setup(),a=enemy(0,0,0),b=enemy(10,0);assert.deepEqual(applyTowerHit(2,1,a,[a,b],rules),[]);assert.equal(b.health,100);});
