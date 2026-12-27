import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { projectilePath } from '../examples/tower-defense/projectile';
const start={x:1,y:2,z:3},end={x:5,y:1,z:-1};
test('projectile follows the endpoints and its tangent tracks the arc',()=>{
 const first=projectilePath(start,end,.4,0),middle=projectilePath(start,end,.4,.5),last=projectilePath(start,end,.4,1);
 assert.deepEqual(first.position,start);assert.deepEqual(last.position,end);
 assert.equal(middle.position.y,1.9);assert.equal(middle.direction.y,-1);
 assert.ok(first.direction.y>middle.direction.y);assert.ok(last.direction.y<middle.direction.y);
 assert.equal(first.direction.x,4);assert.equal(first.direction.z,-4);
 assert.deepEqual(projectilePath(start,end,.4,-1),first);assert.deepEqual(projectilePath(start,end,.4,2),last);
});
