"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const save_1 = require("../examples/tower-defense/save");
const checkpoint = { version: 1, gold: 150, lives: 19, wave: 2, mineLevel: 2, fortLevel: 1, incomeTimer: 25, towers: [{ kind: 1, level: 2, x: 1, z: 2, spent: 113 }] };
(0, node_test_1.test)('checkpoint round trips tower and economy state', () => { node_assert_1.strict.deepEqual((0, save_1.parseCheckpoint)(JSON.stringify(checkpoint)), checkpoint); });
(0, node_test_1.test)('bad, unsupported and malformed checkpoints cannot be loaded', () => {
    node_assert_1.strict.equal((0, save_1.parseCheckpoint)('{'), null);
    node_assert_1.strict.equal((0, save_1.parseCheckpoint)(null), null);
    node_assert_1.strict.equal((0, save_1.parseCheckpoint)(JSON.stringify({ ...checkpoint, version: 2 })), null);
    node_assert_1.strict.equal((0, save_1.parseCheckpoint)(JSON.stringify({ ...checkpoint, wave: 8 })), null);
    node_assert_1.strict.equal((0, save_1.parseCheckpoint)(JSON.stringify({ ...checkpoint, towers: [{ ...checkpoint.towers[0], x: 100 }] })), null);
    node_assert_1.strict.equal((0, save_1.parseCheckpoint)(JSON.stringify({ ...checkpoint, towers: [{ ...checkpoint.towers[0], level: 10 }] })), null);
});
(0, node_test_1.test)('statistics tolerate damaged data without inventing results', () => {
    node_assert_1.strict.deepEqual((0, save_1.parseStatistics)('broken'), { started: 0, won: 0, lost: 0, kills: 0, bestWave: 0 });
    node_assert_1.strict.deepEqual((0, save_1.parseStatistics)('{"started":2,"won":1,"lost":1,"kills":25,"bestWave":8}'), { started: 2, won: 1, lost: 1, kills: 25, bestWave: 8 });
});
(0, node_test_1.test)('unavailable storage is reported without crashing the game', () => {
    node_assert_1.strict.equal((0, save_1.readStorage)({ getItem() { throw Error('disabled'); } }, 'x'), null);
    node_assert_1.strict.equal((0, save_1.writeStorage)({ setItem() { throw Error('full'); } }, 'x', 'value'), false);
});
