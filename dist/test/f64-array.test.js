"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
const node_child_process_1 = require("node:child_process");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const wasm_1 = require("../src/wasm");
const native_1 = require("../src/native");
const stdlib_1 = require("../src/stdlib");
function same(code, opts = {}) {
    const p = (0, compiler_1.compile)(code, 'arrays.mku'), ir = (0, ir_1.lower)(p);
    function capture(fn) { let out = ''; try {
        return { value: fn(s => out += s), output: out };
    }
    catch (e) {
        return { error: e.message, output: out };
    } }
    const ref = capture(w => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w), opts));
    node_assert_1.strict.deepEqual(capture(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w), opts)), ref);
    for (const mode of ['inline', 'host']) {
        const a = (0, wasm_1.buildWasm)(ir, { integerArithmetic: mode });
        node_assert_1.strict.ok(WebAssembly.validate(a.bytes));
        node_assert_1.strict.deepEqual(capture(w => (0, wasm_1.createWasmRuntime)(a, w, undefined, opts).runMain()), ref);
    }
    return ref;
}
(0, node_test_1.test)('f64_array has dense zero initialization, shared mutable guest aliases, typed returns and IEEE values', () => {
    const s = `fn create():f64_array{return f64_array_new(4);}
 fn update(a:f64_array):f64_array{f64_array_set(a,0,-0.0);f64_array_set(a,1,1.0/0.0);f64_array_set(a,2,0.0/0.0);return a;}
 fn main():int{
  let a=create();let b=a;let c=update(b);
  print(f64_array_length(a));print(1.0/f64_array_get(a,0));
  print(f64_array_get(b,1));let nan=f64_array_get(c,2);print(nan!=nan);
  print(f64_array_get(a,3));print(f64_array_set(c,3,2.25));print(f64_array_get(a,3));
  return 0;
 }`;
    node_assert_1.strict.deepEqual(same(s), { value: 0, output: '4\n-Infinity\nInfinity\ntrue\n0\n2.25\n2.25\n' });
    node_assert_1.strict.deepEqual(same('fn f64_array():int{return 7;}fn main():int{return f64_array();}'), { value: 7, output: '' });
});
(0, node_test_1.test)('f64_array type distinctions, immutable record field restrictions and bounds', () => {
    for (const bad of [
        'let a=f64_array_new(1.0);', 'let a=f64_array_new(1); f64_array_set(a,0,1);', 'let a=int_array_new(1); f64_array_get(a,0);',
        'let a=f64_array_new(1); int_array_get(a,0);', 'let a=f64_array_new(1); let b=f64_array_new(1);print(a==b);', 'print(f64_array_new(0));',
    ])
        node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main():int{' + bad + 'return 0;}'));
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('struct P{x:f64_array;}fn main():int{return 0;}'), /Record fields must be/);
    for (const n of [-1, 1000001])
        node_assert_1.strict.match(same('fn main():int{let a=f64_array_new(' + n + ');return 0;}').error, /length must be between/);
    for (const i of [-1, 1, 9007199254740991])
        node_assert_1.strict.match(same('fn main():int{let a=f64_array_new(1);print(f64_array_get(a,' + i + '));return 0;}').error, /out of bounds/);
    node_assert_1.strict.deepEqual(same('fn main():int{return f64_array_length(f64_array_new(0));}'), { value: 0, output: '' });
    node_assert_1.strict.deepEqual(same('fn main():int{return f64_array_length(f64_array_new(1000000));}', { maxAllocationBytes: 8000016 }), { value: 1000000, output: '' });
});
(0, node_test_1.test)('f64_array exact allocation, fuel, output and cancellation budgets', () => {
    const s = 'fn main():int{let a=f64_array_new(2);print(f64_array_set(a,1,2.5));return to_int(f64_array_get(a,1));}';
    for (const n of [0, 31, 32, 33, 64]) {
        const r = same(s, { maxAllocationBytes: n });
        if (n < 32) {
            node_assert_1.strict.match(r.error, /Execution allocation limit exceeded/);
            node_assert_1.strict.equal(r.output, '');
        }
        else
            node_assert_1.strict.deepEqual(r, { value: 2, output: '2.5\n' });
    }
    for (let n = 0; n < 10; n++) {
        same(s, { maxSteps: n });
        same(s, { maxOutputBytes: n });
    }
    same(s, { timeoutMs: 0 });
    same(s, { signal: AbortSignal.abort() });
});
const code = `fn first(a:f64_array):f64{return f64_array_get(a,0);}
 fn mutate(a:f64_array):f64{let old=f64_array_get(a,0);print(7);f64_array_set(a,0,9.0);return old+f64_array_get(a,1);}
 fn length(a:f64_array):int{return f64_array_length(a);}
 fn return_array(a:f64_array):f64_array{return a;}
 fn trap(a:f64_array):f64{f64_array_set(a,0,4.0);return f64_array_get(a,10);}
 fn main():int{return 0;}`;
const art = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(code, 'array-api.mku')));
(0, node_test_1.test)('bulk host signature, private snapshot includes only view window, mutation and shared buffer restrictions', () => {
    let input = Float64Array.of(99, 1.5, 2.5, 100).subarray(1, 3);
    const rt = (0, wasm_1.createWasmRuntime)(art, () => { input[1] = 12; });
    node_assert_1.strict.equal(rt.callF64Array('mutate', input), 4);
    node_assert_1.strict.deepEqual([...input], [1.5, 12]);
    node_assert_1.strict.ok(Object.is(rt.callF64Array('first', Float64Array.of(-0)), -0));
    node_assert_1.strict.ok(Number.isNaN(rt.callF64Array('first', Float64Array.of(NaN))));
    node_assert_1.strict.equal(rt.callF64Array('length', new Float64Array()), 0);
    node_assert_1.strict.throws(() => rt.callF64Array('return_array', input), /No exported f64_array/);
    node_assert_1.strict.throws(() => rt.callF64Array('main', input), /No exported f64_array/);
    node_assert_1.strict.throws(() => rt.callInt('length', [0]), /No exported int/);
    node_assert_1.strict.throws(() => rt.callNumeric('length', [0]), /No exported numeric/);
    node_assert_1.strict.throws(() => rt.callF64Array('first', new Float32Array(2)), /requires Float64Array/);
    node_assert_1.strict.throws(() => rt.callF64Array('first', new Float64Array(1000001)), /requires Float64Array/);
    node_assert_1.strict.throws(() => rt.callF64Array('first', new Float64Array(new SharedArrayBuffer(8))), /shared memory/);
});
(0, node_test_1.test)('bulk host includes input allocation, preserves budgets/traps and reentry guards; reusable after failure', () => {
    const input = Float64Array.of(1.5, 2.5), rt = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { maxAllocationBytes: 32 });
    const smaller = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { maxAllocationBytes: 31 });
    node_assert_1.strict.throws(() => smaller.callF64Array('first', input), /array-api\.mku:1:1: Execution allocation limit exceeded/);
    node_assert_1.strict.equal(rt.callF64Array('first', input), 1.5);
    for (let i = 0; i < 10000; i++) {
        if (i % 500 === 0)
            node_assert_1.strict.throws(() => rt.callF64Array('trap', input), /out of bounds/);
        node_assert_1.strict.equal(rt.callF64Array('first', input), 1.5);
    }
    node_assert_1.strict.deepEqual([...input], [1.5, 2.5]);
    node_assert_1.strict.equal(rt.runMain(), 0);
    const zero = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { maxSteps: 0 });
    node_assert_1.strict.throws(() => zero.callF64Array('first', input), /Execution step limit exceeded/);
    const flag = new Int32Array(new SharedArrayBuffer(4)), x = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { cancelFlag: flag });
    Atomics.store(flag, 0, 1);
    node_assert_1.strict.throws(() => x.callF64Array('first', input), /cancel/i);
    Atomics.store(flag, 0, 0);
    node_assert_1.strict.equal(x.callF64Array('first', input), 1.5);
    let callback = () => { };
    const nested = (0, wasm_1.createWasmRuntime)(art, () => callback());
    callback = () => { nested.callF64Array('first', input); };
    node_assert_1.strict.throws(() => nested.callF64Array('mutate', input), /Reentrant/);
    callback = () => { };
    node_assert_1.strict.equal(nested.callF64Array('mutate', input), 4);
    node_assert_1.strict.equal(input[0], 1.5);
});
(0, node_test_1.test)('real f64 digital sample RMS matches independent bounded JS, variable length and signed-zero/NaN', () => {
    const source = (0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8'), p = (0, compiler_1.compile)(source), rt = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    let seed = 5;
    const n = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed % 2049 - 1024) / 1024; };
    for (const size of [0, 1, 16, 24, 256, 1024, 4096])
        for (let i = 0; i < 6; i++) {
            const data = Float64Array.from({ length: size }, () => n());
            let sum = 0;
            for (const x of data)
                sum += x * x;
            node_assert_1.strict.equal(rt.callF64Array('rms', data), size ? Math.sqrt(sum / size) : 0);
        }
    node_assert_1.strict.ok(Number.isNaN(rt.callF64Array('rms', Float64Array.of(NaN))));
    node_assert_1.strict.equal(rt.callF64Array('rms', Float64Array.of(Infinity)), Infinity);
    node_assert_1.strict.equal(rt.callF64Array('rms', Float64Array.of(0.5, -0.5)), 0.5);
    node_assert_1.strict.deepEqual(same(source), { value: 0, output: '0.5\n' });
});
(0, node_test_1.test)('native f64_array explicitly unsupported only for selected graph; previous int/f64 graph unchanged', () => {
    const p = (0, ir_1.lower)((0, compiler_1.compile)('fn work():int{return f64_array_length(f64_array_new(3));} fn safe():int{return to_int(3.5);} fn main():int{return 0;}'));
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(p, 'work'), /f64_array is not supported by native AOT yet/);
    node_assert_1.strict.match((0, native_1.emitNativeC)(p, 'safe'), /VSlot/);
});
(0, node_test_1.test)('f64_array CLI check/run/wasm, portable package and native rejection', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-arrays-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/f64-array-rms.mku'), dest = (0, node_path_1.join)(root, 'pack');
    const cmd = (...args) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 8000 });
    try {
        const c = cmd('check', '--json', src);
        node_assert_1.strict.equal(c.status, 0, c.stderr);
        node_assert_1.strict.deepEqual(JSON.parse(c.stdout), { schemaVersion: 1, ok: true, diagnostics: [] });
        for (const mode of ['run', 'wasm']) {
            const r = cmd(mode, src);
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, '0.5\n');
        }
        const b = cmd('build-wasm', src, dest);
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        const a = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(a.status, 0, a.stderr);
        node_assert_1.strict.equal(a.stdout, '0.5\n');
        const native = (0, node_path_1.join)(root, 'native'), r = cmd('build-native', src, 'main', native);
        node_assert_1.strict.equal(r.status, 1);
        node_assert_1.strict.match(r.stderr, /f64_array is not supported by native AOT yet/);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(native), false);
        const bad = (0, node_path_1.join)(root, 'bad.mku');
        (0, node_fs_1.writeFileSync)(bad, 'fn main():int{let a=f64_array_new(1); f64_array_set(a,0,1);return 0;}');
        const invalid = cmd('check', '--json', bad);
        node_assert_1.strict.equal(invalid.status, 1);
        node_assert_1.strict.equal(JSON.parse(invalid.stdout).diagnostics[0].code, 'MK_TYPE');
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
