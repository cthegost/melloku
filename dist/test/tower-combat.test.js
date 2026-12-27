"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const wasm_1 = require("../src/wasm");
const combat_1 = require("../examples/tower-defense/combat");
function setup() { const src = (0, node_fs_1.readFileSync)('examples/tower-defense/game.vibe', 'utf8'); const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(src, 'tower-defense/game.vibe'))), () => { }); return (name, ...args) => vm.callInt(name, args); }
function enemy(x, z, health = 100) { return { x, z, health, slowTicks: 0 }; }
(0, node_test_1.test)('ballista damages only its target', () => { const rules = setup(), a = enemy(0, 0), b = enemy(30, 0); node_assert_1.strict.deepEqual((0, combat_1.applyTowerHit)(1, 1, a, [a, b], rules), [a]); node_assert_1.strict.equal(a.health, 76); node_assert_1.strict.equal(b.health, 100); node_assert_1.strict.equal(a.slowTicks, 0); });
(0, node_test_1.test)('catapult splash damages nearby living enemies with VIBE radius and excludes distant or dead enemies', () => { const rules = setup(), a = enemy(0, 0), b = enemy(100, 0), c = enemy(101, 0), d = enemy(20, 0, 0); const hit = (0, combat_1.applyTowerHit)(2, 1, a, [a, b, c, d], rules); node_assert_1.strict.deepEqual(hit, [a, b]); node_assert_1.strict.equal(a.health, 54); node_assert_1.strict.equal(b.health, 77); node_assert_1.strict.equal(c.health, 100); node_assert_1.strict.equal(d.health, 0); });
(0, node_test_1.test)('magic slows only its target and refreshes rather than stacks its duration', () => { const rules = setup(), a = enemy(0, 0), b = enemy(10, 0); (0, combat_1.applyTowerHit)(3, 1, a, [a, b], rules); node_assert_1.strict.equal(a.health, 81); node_assert_1.strict.equal(a.slowTicks, 75); node_assert_1.strict.equal(b.slowTicks, 0); a.slowTicks = 20; (0, combat_1.applyTowerHit)(3, 1, a, [a, b], rules); node_assert_1.strict.equal(a.slowTicks, 75); node_assert_1.strict.equal(rules('slowed_speed', 5), 3); node_assert_1.strict.equal(rules('slowed_speed', 1), 1); });
(0, node_test_1.test)('dead targets cannot be hit again', () => { const rules = setup(), a = enemy(0, 0, 0), b = enemy(10, 0); node_assert_1.strict.deepEqual((0, combat_1.applyTowerHit)(2, 1, a, [a, b], rules), []); node_assert_1.strict.equal(b.health, 100); });
