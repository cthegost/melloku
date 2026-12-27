"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const stdlib_1 = require("../src/stdlib");
const wasm_1 = require("../src/wasm");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
function compare(source, options = {}) {
    const p = (0, compiler_1.compile)(source, 'arithmetic.vibe'), ir = (0, ir_1.lower)(p);
    function capture(fn) {
        let output = '';
        try {
            const value = fn(s => { output += s; });
            node_assert_1.strict.equal(typeof value, 'number');
            if (typeof value !== 'number')
                throw new Error('Unexpected main result');
            return { value, output };
        }
        catch (e) {
            return { error: e instanceof Error ? e.message : String(e), output };
        }
    }
    const ast = capture(write => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(write), options));
    node_assert_1.strict.deepEqual(capture(write => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(write), options)), ast);
    for (const mode of ['inline', 'host']) {
        const artifact = (0, wasm_1.buildWasm)(ir, { integerArithmetic: mode });
        node_assert_1.strict.ok(WebAssembly.validate(artifact.bytes));
        node_assert_1.strict.deepEqual(capture(write => (0, wasm_1.createWasmRuntime)(artifact, write, undefined, options).runMain()), ast, mode + ': ' + source);
    }
    return ast;
}
(0, node_test_1.test)('WASM inline arithmetic matches both interpreters on full safe int boundaries and first error', () => {
    const vals = [-Number.MAX_SAFE_INTEGER, -9007199254740990, -4503599627370496, -94906266, -2147483648, -2, -1, 0, 1, 2, 2147483647, 94906265, 94906266, 4503599627370496, 9007199254740990, Number.MAX_SAFE_INTEGER];
    const lit = (v) => v < 0 ? '(0-' + String(-v) + ')' : String(v);
    for (const a of vals)
        for (const b of vals)
            for (const op of ['+', '-', '*']) {
                const source = 'fn main():int {print(7);return ' + lit(a) + op + lit(b) + ';}';
                const result = compare(source);
                // Exact integer oracle independent of f64.
                const x = BigInt(a), y = BigInt(b), expected = op === '+' ? x + y : op === '-' ? x - y : x * y;
                if (expected < BigInt(-Number.MAX_SAFE_INTEGER) || expected > BigInt(Number.MAX_SAFE_INTEGER)) {
                    node_assert_1.strict.ok('error' in result && result.error.endsWith('Integer overflow'));
                }
                else
                    node_assert_1.strict.deepEqual(result, { value: Number(expected), output: '7\n' });
            }
});
(0, node_test_1.test)('WASM inline arithmetic preserves left-to-right effects, trap priority and short circuit', () => {
    compare('fn f(x:int):int {print(x);return x;} fn main():int {return f(9007199254740991)+f(1)*f(1); }');
    compare('fn main():int {print(3);return (9007199254740991 + 1)+print(4); }');
    compare('fn main():int {print(false && (9007199254740991+1)==0); print(true || (9007199254740991*2)==0); return -7%3 + -7/3;}');
    compare('fn main():int {print("a"+"🌍");return string_length("x"+"y")+2;}');
});
(0, node_test_1.test)('WASM inline arithmetic uses the same exact fuel, allocation and output limits', () => {
    const source = 'fn next(i:int):int {let a=int_array_new(1); int_array_set(a,0,2*i); return int_array_get(a,0)+1;} fn main():int{let i=0;while(i<3){print(next(i));i=i+1;}return i;}';
    for (let f = 0; f <= 32; f++)
        compare(source, { maxSteps: f });
    for (const f of [0, 23, 24, 71, 72, 73])
        compare(source, { maxAllocationBytes: f });
    for (const f of [0, 1, 2, 5, 6, 7])
        compare(source, { maxOutputBytes: f });
    compare('fn main():int {let i=2;return i*7;}', { signal: AbortSignal.abort() });
    compare('fn main():int {let i=2;return i*7;}', { timeoutMs: 0 });
});
(0, node_test_1.test)('WASM inline arithmetic handles zero signs and reuses the VM safely after arithmetic errors', () => {
    const program = (0, ir_1.lower)((0, compiler_1.compile)('fn add(a:int,b:int):int{return a+b;} fn sub(a:int,b:int):int{return a-b;} fn mul(a:int,b:int):int{return a*b;} fn nested(a:int):int{print(a);return mul(a,2);} fn main():int{return 3*4;}', 'reuse.vibe'));
    for (const mode of ['inline', 'host']) {
        const lines = [];
        const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(program, { integerArithmetic: mode }), s => lines.push(s));
        node_assert_1.strict.equal(Object.is(vm.callInt('mul', [-4, 0]), -0), false);
        node_assert_1.strict.equal(Object.is(vm.callInt('mul', [-0, 1]), -0), false);
        node_assert_1.strict.equal(Object.is(vm.callInt('add', [-0, -0]), -0), false);
        node_assert_1.strict.equal(Object.is(vm.callInt('sub', [-0, 0]), -0), false);
        node_assert_1.strict.throws(() => vm.callInt('nested', [Number.MAX_SAFE_INTEGER]), /reuse\.vibe:1:\d+: Integer overflow/);
        node_assert_1.strict.deepEqual(lines, [String(Number.MAX_SAFE_INTEGER) + '\n']);
        for (let i = 0; i < 10; i++) {
            node_assert_1.strict.equal(vm.callInt('nested', [i]), i * 2);
            node_assert_1.strict.equal(vm.runMain(), 12);
        }
    }
});
(0, node_test_1.test)('WASM arithmetic switch selects different bytecode, same imports and default inline', () => {
    const p = (0, ir_1.lower)((0, compiler_1.compile)('fn main():int {return 6*7+1-1;}', 'switch.vibe'));
    const packed = (0, wasm_1.buildWasm)(p), slow = (0, wasm_1.buildWasm)(p, { integerArithmetic: 'host' }), fast = (0, wasm_1.buildWasm)(p, { integerArithmetic: 'inline' });
    node_assert_1.strict.deepEqual(packed, fast);
    node_assert_1.strict.notDeepEqual(fast.bytes, slow.bytes);
    const imports = (b) => WebAssembly.Module.imports(new WebAssembly.Module(b));
    node_assert_1.strict.deepEqual(imports(fast.bytes), imports(slow.bytes));
    node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({}), {});
    node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({ VIBE_WASM_ARITHMETIC: 'host' }), { integerArithmetic: 'host' });
    node_assert_1.strict.throws(() => (0, wasm_1.wasmBuildOptionsFromEnv)({ VIBE_WASM_ARITHMETIC: 'off' }), /must be inline or host/);
});
(0, node_test_1.test)('WASM CLI and standalone old/new packages agree; invalid build switch is rejected', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-p1-')), filename = (0, node_path_1.join)(dir, 'p.vibe'), cli = (0, node_path_1.resolve)('dist/src/cli.js');
    const execute = (args, mode) => (0, node_child_process_1.spawnSync)(process.execPath, args, { encoding: 'utf8', timeout: 8000, env: { ...process.env, VIBE_WASM_ARITHMETIC: mode } });
    try {
        (0, node_fs_1.writeFileSync)(filename, 'fn main():int { print(2*21); return 7+4-1; }');
        const artifacts = [];
        for (const mode of ['host', 'inline']) {
            const res = execute([cli, 'wasm', filename], mode);
            node_assert_1.strict.equal(res.status, 0, res.stderr);
            node_assert_1.strict.equal(res.stdout, '42\n');
            const dest = (0, node_path_1.join)(dir, mode);
            const built = execute([cli, 'build-wasm', filename, dest], mode);
            node_assert_1.strict.equal(built.status, 0, built.stderr);
            artifacts.push((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program.wasm')));
            const packaged = execute([(0, node_path_1.join)(dest, 'run.cjs')], 'host');
            node_assert_1.strict.equal(packaged.status, 0, packaged.stderr);
            node_assert_1.strict.equal(packaged.stdout, '42\n');
        }
        node_assert_1.strict.notDeepEqual(artifacts[0], artifacts[1]);
        const bad = execute([cli, 'wasm', filename], 'off');
        node_assert_1.strict.equal(bad.status, 1, bad.stderr);
        node_assert_1.strict.match(bad.stderr, /must be inline or host/);
        const ast = execute([cli, 'run', filename], 'off');
        node_assert_1.strict.equal(ast.status, 0, ast.stderr);
        node_assert_1.strict.equal(ast.stdout, '42\n');
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
