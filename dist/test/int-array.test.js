"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const compiler_1 = require("../src/compiler");
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const ir_1 = require("../src/ir");
const wasm_1 = require("../src/wasm");
const stdlib_1 = require("../src/stdlib");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
function engines(source) {
    const program = (0, compiler_1.compile)(source, 'array.vibe'), ir = (0, ir_1.lower)(program), output = ['', '', ''];
    return { run: () => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(s => { output[0] += s; })), ir: () => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(s => { output[1] += s; })), wasm: () => (0, wasm_1.runWasm)((0, wasm_1.buildWasm)(ir), s => { output[2] += s; }), output };
}
(0, node_test_1.test)('arrays are zero initialized, mutable, shared across calls and returned from functions', () => {
    const e = engines(`fn make(n:int):int_array {return int_array_new(n);} fn update(a:int_array):int_array {int_array_set(a,1,42); return a;} fn main():int {let a=make(3); let b=update(a); print(int_array_length(a)); print(int_array_get(a,0)); print(int_array_get(b,1)); int_array_set(b,2,-8); print(int_array_get(a,2)); return 0;}`);
    e.run();
    e.ir();
    e.wasm();
    node_assert_1.strict.deepEqual(e.output, ['3\n0\n42\n-8\n', '3\n0\n42\n-8\n', '3\n0\n42\n-8\n']);
});
(0, node_test_1.test)('invalid sizes and indexes produce matching locations and errors', () => {
    for (const source of ['fn main():int {let a=int_array_new(-1); return 0;}', 'fn main():int {let a=int_array_new(1000001); return 0;}', 'fn main():int {let a=int_array_new(0); return int_array_get(a,0);}', 'fn main():int {let a=int_array_new(2); return int_array_set(a,-1,5);}']) {
        const e = engines(source);
        const messages = [e.run, e.ir, e.wasm].map(f => { try {
            f();
            node_assert_1.strict.fail('expected error');
        }
        catch (error) {
            node_assert_1.strict.ok(error instanceof Error);
            return error.message;
        } });
        node_assert_1.strict.equal(messages[0], messages[1]);
        node_assert_1.strict.equal(messages[1], messages[2]);
        node_assert_1.strict.match(messages[0], /array\.vibe:1:\d+:/);
    }
});
(0, node_test_1.test)('compiler rejects incorrect element types, signatures, printing and array equality', () => {
    for (const source of ['fn main():int {let a=int_array_new(true); return 0;}', 'fn main():int {let a=int_array_new(1); int_array_set(a,0,true); return 0;}', 'fn main():int {let a=int_array_new(1); print(a); return 0;}', 'fn main():int {let a=int_array_new(1); if(a==a){return 1;} return 0;}'])
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(source));
});
(0, node_test_1.test)('packaged WASM retains array functions', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-array-'));
    try {
        const file = (0, node_path_1.join)(dir, 'main.vibe'), out = (0, node_path_1.join)(dir, 'app');
        (0, node_fs_1.writeFileSync)(file, 'fn main():int {let a=int_array_new(1); int_array_set(a,0,123); print(int_array_get(a,0)); return 0;}');
        const built = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.resolve)('dist/src/cli.js'), 'build-wasm', file, out], { encoding: 'utf8' });
        node_assert_1.strict.equal(built.status, 0, built.stderr);
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(out, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(result.status, 0, result.stderr);
        node_assert_1.strict.equal(result.stdout, '123\n');
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('sorting example runs identically on all engines', () => {
    const file = (0, node_path_1.resolve)('examples/array-sort.vibe');
    for (const mode of ['run', 'wasm']) {
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.resolve)('dist/src/cli.js'), mode, file], { encoding: 'utf8' });
        node_assert_1.strict.equal(result.status, 0, result.stderr);
        node_assert_1.strict.equal(result.stdout, '-3\n0\n12\n18\n27\n');
    }
});
(0, node_test_1.test)('array arguments evaluate left to right and mutation is visible immediately', () => {
    const e = engines('fn main():int {let a=int_array_new(1); print(int_array_set(a,0,int_array_set(a,0,9)+1)); print(int_array_get(a,0)); return 0;}');
    e.run();
    e.ir();
    e.wasm();
    node_assert_1.strict.deepEqual(e.output, ['10\n10\n', '10\n10\n', '10\n10\n']);
});
