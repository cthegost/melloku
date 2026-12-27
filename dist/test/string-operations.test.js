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
function execute(source) {
    const program = (0, compiler_1.compile)(source, 'strings.vibe');
    const ir = (0, ir_1.lower)(program);
    const output = ['', '', ''];
    (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(text => { output[0] += text; }));
    (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(text => { output[1] += text; }));
    (0, wasm_1.runWasm)((0, wasm_1.buildWasm)(ir), text => { output[2] += text; });
    return output;
}
(0, node_test_1.test)('Unicode scalar length and slicing agree across all engines', () => {
    const result = execute('fn main():int { let s="A😀е́"; print(string_length(s)); print(string_slice(s,1,3)); print(string_slice(s,4,4)); return 0; }');
    node_assert_1.strict.deepEqual(result, ['4\n😀е\n\n', '4\n😀е\n\n', '4\n😀е\n\n']);
});
(0, node_test_1.test)('slice rejects out of bounds consistently with source locations', () => {
    for (const range of ['-1,0', '2,1', '0,3']) {
        const program = (0, compiler_1.compile)(`fn main():int { print(string_slice("😀a",${range})); return 0; }`, 'slice.vibe');
        const ir = (0, ir_1.lower)(program);
        for (const runner of [() => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(() => { })), () => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(() => { })), () => (0, wasm_1.runWasm)((0, wasm_1.buildWasm)(ir), () => { })])
            node_assert_1.strict.throws(runner, /slice\.vibe:1:23: String slice indices out of bounds/);
    }
});
(0, node_test_1.test)('string builtins validate signatures and survive packaged WASM execution', () => {
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main():int { return string_length(1); }'), /No matching signature/);
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-strings-'));
    try {
        const source = (0, node_path_1.join)(dir, 'main.vibe'), output = (0, node_path_1.join)(dir, 'package');
        (0, node_fs_1.writeFileSync)(source, 'fn main():int { print(string_slice("a😀z",1,2)); print(string_length("😀")); return 0; }');
        const cli = (0, node_path_1.resolve)('dist/src/cli.js');
        const build = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'build-wasm', source, output], { encoding: 'utf8' });
        node_assert_1.strict.equal(build.status, 0, build.stderr);
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(output, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(result.status, 0, result.stderr);
        node_assert_1.strict.equal(result.stdout, '😀\n1\n');
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
