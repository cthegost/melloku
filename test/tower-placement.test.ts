import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { canPlace } from '../examples/tower-defense/placement';
const route=[{x:-7,z:-2},{x:-3,z:-2},{x:-3,z:1},{x:0,z:1},{x:0,z:-2},{x:4,z:-2},{x:4,z:2},{x:7,z:2}];
test('free placement respects road, bounds, spawn, base, enemies and existing towers',()=>{
 assert.equal(canPlace({x:-5,z:0},route,[],[]),true);
 assert.equal(canPlace({x:1.75,z:3.5},route,[],[]),true);
 assert.equal(canPlace({x:-5,z:-2},route,[],[]),false);
 assert.equal(canPlace({x:7.5,z:0},route,[],[]),false);
 assert.equal(canPlace({x:6.5,z:2.5},route,[],[]),false);
 assert.equal(canPlace({x:-5,z:0},route,[{x:-4.5,z:0}],[]),false);
 assert.equal(canPlace({x:-5,z:0},route,[],[{x:-5,z:.5}]),false);
 assert.equal(canPlace({x:NaN,z:0},route,[],[]),false);
});
