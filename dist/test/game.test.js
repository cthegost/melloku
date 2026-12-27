"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const wasm_1 = require("../src/wasm");
(0, node_test_1.test)('game movement and collection use VIBE with bounded coordinates', () => {
    const source = (0, node_fs_1.readFileSync)('examples/crystal-runner/game.vibe', 'utf8');
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(source, 'game.vibe'))), () => { });
    node_assert_1.strict.equal(vm.callInt('move', [0, 1]), 7);
    node_assert_1.strict.equal(vm.callInt('move', [449, 1]), 450);
    node_assert_1.strict.equal(vm.callInt('move', [-449, -1]), -450);
    node_assert_1.strict.equal(vm.callInt('near', [0, 0, 0, 0]), 1);
    node_assert_1.strict.equal(vm.callInt('near', [0, 0, 70, 0]), 0);
    node_assert_1.strict.equal(vm.callInt('near', [0, 0, 69, 0]), 1);
    node_assert_1.strict.equal(vm.runMain(), 0);
});
(0, node_test_1.test)('external calls respect recursion depth and do not poison subsequent calls', () => {
    const source = 'fn recurse(n: int): int {if(n==0){return 0;} return recurse(n-1);} fn main(): int {return 0;}';
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(source, 'game.vibe'))), () => { });
    node_assert_1.strict.equal(vm.callInt('recurse', [255]), 0);
    node_assert_1.strict.throws(() => vm.callInt('recurse', [256]), /game\.vibe:1:\d+: Call depth limit exceeded/);
    node_assert_1.strict.equal(vm.callInt('recurse', [1]), 0);
});
