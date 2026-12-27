import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Checkpoint, parseCheckpoint, parseStatistics, readStorage, writeStorage } from '../examples/tower-defense/save';
const checkpoint:Checkpoint={version:1,gold:150,lives:19,wave:2,mineLevel:2,fortLevel:1,incomeTimer:25,towers:[{kind:1,level:2,x:1,z:2,spent:113}]};
test('checkpoint round trips tower and economy state',()=>{assert.deepEqual(parseCheckpoint(JSON.stringify(checkpoint)),checkpoint);});
test('bad, unsupported and malformed checkpoints cannot be loaded',()=>{
  assert.equal(parseCheckpoint('{'),null);assert.equal(parseCheckpoint(null),null);
  assert.equal(parseCheckpoint(JSON.stringify({...checkpoint,version:2})),null);
  assert.equal(parseCheckpoint(JSON.stringify({...checkpoint,wave:8})),null);
  assert.equal(parseCheckpoint(JSON.stringify({...checkpoint,towers:[{...checkpoint.towers[0],x:100}]})),null);
  assert.equal(parseCheckpoint(JSON.stringify({...checkpoint,towers:[{...checkpoint.towers[0],level:10}]})),null);
});
test('statistics tolerate damaged data without inventing results',()=>{
  assert.deepEqual(parseStatistics('broken'),{started:0,won:0,lost:0,kills:0,bestWave:0});
  assert.deepEqual(parseStatistics('{"started":2,"won":1,"lost":1,"kills":25,"bestWave":8}'),{started:2,won:1,lost:1,kills:25,bestWave:8});
});
test('unavailable storage is reported without crashing the game',()=>{
  assert.equal(readStorage({getItem(){throw Error('disabled');}},'x'),null);
  assert.equal(writeStorage({setItem(){throw Error('full');}},'x','value'),false);
});
