"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const stdlib_1 = require("../src/stdlib");
const wasm_1 = require("../src/wasm");
const native_1 = require("../src/native");
function same(code, opts = {}) {
    const p = (0, compiler_1.compile)(code, 'float.mku'), ir = (0, ir_1.lower)(p);
    function capture(fn) {
        let out = '';
        try {
            return { value: fn(s => out += s), output: out };
        }
        catch (e) {
            return { error: e.message, output: out };
        }
    }
    const ast = capture(w => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w), opts));
    node_assert_1.strict.deepEqual(capture(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w), opts)), ast);
    for (const mode of ['inline', 'host']) {
        const art = (0, wasm_1.buildWasm)(ir, { integerArithmetic: mode });
        node_assert_1.strict.ok(WebAssembly.validate(art.bytes));
        node_assert_1.strict.deepEqual(capture(w => (0, wasm_1.createWasmRuntime)(art, w, undefined, opts).runMain()), ast, mode);
    }
    return ast;
}
(0, node_test_1.test)('f64 remains a valid legacy identifier outside type positions', () => {
    node_assert_1.strict.deepEqual(same('fn f64():int{return 5;} fn main():int{let x=f64();return x;}'), { value: 5, output: '' });
    node_assert_1.strict.deepEqual(same('fn main():int{let f64=1.5;return to_int(f64);}'), { value: 1, output: '' });
});
(0, node_test_1.test)('f64 syntax, inference, locals/calls/recursion, arithmetic, conversions, print and to_string', () => {
    const r = same(`fn sum(x:f64,n:int):f64 {
  if(n==0){return x;}return sum(x+0.125,n-1);}
 fn main():int{
  let f=0.25;let i=0;
  while(i<2){f=f+1.5;i=i+1;}
  print(f);print(sum(1.0,4));print(2.5e-1+1E0);print(7.5%2.0);
  print(sqrt(2.25));print(to_int(-3.9));print(to_f64(9007199254740991));
  print("a"+to_string(1.25));print(f>=3.0 && f<4.0);return -7/3;}`);
    node_assert_1.strict.deepEqual(r, { value: -2, output: '3.25\n1.5\n1.25\n1.5\n1.5\n-3\n9007199254740991\na1.25\ntrue\n' });
});
(0, node_test_1.test)('f64 IEEE-754: infinities, NaN comparison, signed zero, subnormal and rounding', () => {
    const r = same(`fn main():int {
   let inf=1.0/0.0;let nan=0.0/0.0;
   print(inf);print(-inf);print(nan);print(nan==nan);print(nan!=nan);print(nan<=0.0);print(is_finite(inf));print(is_finite(1e-300));print(1.0/-0.0);print(sqrt(-1.0));print(1.0/sqrt(-0.0));
   print(5e-324);print(1e-400);print(1e308*10.0);print(inf%1.0);print(0.1+0.2);return 0;
 }`);
    node_assert_1.strict.deepEqual(r, { value: 0, output: 'Infinity\n-Infinity\nNaN\nfalse\ntrue\nfalse\nfalse\ntrue\n-Infinity\nNaN\n-Infinity\n5e-324\n0\nInfinity\nNaN\n0.30000000000000004\n' });
});
(0, node_test_1.test)('f64 rejects silent mixing, invalid exponent, out-of-range literals and forbidden narrowing', () => {
    for (const bad of ['1+1.0', '1.0+1', '1==1.0', 'to_f64(1.5)', 'to_int(1)', 'sqrt(4)', 'is_finite(1)', 'int_array_new(1.0)', '1e+', '1e400', '9007199254740992', '1.'])
        node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main():int{let a=' + bad + ';return 0;}'));
    for (const expression of ['0.0/0.0', '1.0/0.0', '-1.0/0.0', '9007199254740992.0', '-9007199254740992.0']) {
        const r = same('fn main():int{print(1);return to_int(' + expression + ');}');
        node_assert_1.strict.match(r.error, /f64 to int out of range/);
        node_assert_1.strict.equal(r.output, '1\n');
    }
    node_assert_1.strict.deepEqual(same('fn main():int{return to_int(-0.75);}'), { value: 0, output: '' });
    node_assert_1.strict.deepEqual(same('fn main():int{return to_int(9007199254740991.0);}'), { value: 9007199254740991, output: '' });
    node_assert_1.strict.match(same('fn main():int{return to_int(1.0)+9007199254740991;}').error, /Integer overflow/);
    node_assert_1.strict.match(same('fn main():int{let x=to_f64(4);return 1/0;}').error, /Division by zero/);
});
(0, node_test_1.test)('f64 shares exact fuel, output/allocation limits, cancellation and call depth with int', () => {
    const s = 'fn f(a:f64):f64{let b=to_string(a);print(b);return sqrt(a);} fn main():int{let i=0;while(i<3){let x=f(to_f64(i));i=i+1;}return i;}';
    for (let i = 0; i < 32; i++)
        same(s, { maxSteps: i });
    for (const cap of [0, 1, 18, 19, 53, 54, 55])
        same(s, { maxAllocationBytes: cap });
    for (const cap of [0, 1, 2, 5, 6, 7])
        same(s, { maxOutputBytes: cap });
    same(s, { timeoutMs: 0 });
    same(s, { signal: AbortSignal.abort() });
    same('fn f(x:f64):f64{return f(x);} fn main():int{let z=f(0.0);return 0;}');
});
(0, node_test_1.test)('typed numeric WASM host: mixed parameters, IEEE return, exact int return, failure/recovery', () => {
    const p = (0, compiler_1.compile)('fn ratio(a:int,b:f64):f64{return to_f64(a)/b;} fn floor(a:f64):int{return to_int(a);} fn neg(a:f64):f64{return -a;} fn id(a:f64):f64{return a;} fn boolf(a:bool):int{return 0;} fn main():int{return 2;}', 'host.mku');
    const rt = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    node_assert_1.strict.equal(rt.callNumeric('ratio', [3, 2.0]), 1.5);
    node_assert_1.strict.equal(rt.callNumeric('ratio', [1, 0]), Infinity);
    node_assert_1.strict.ok(Number.isNaN(rt.callNumeric('id', [NaN])));
    node_assert_1.strict.ok(Object.is(rt.callNumeric('neg', [0]), -0));
    node_assert_1.strict.ok(Object.is(rt.callNumeric('id', [-0]), -0));
    for (const args of [[1.5, 0], [NaN, 0], [1], [1, 0, 2]])
        node_assert_1.strict.throws(() => rt.callNumeric('ratio', args));
    node_assert_1.strict.throws(() => rt.callNumeric('id', ['not a number']));
    node_assert_1.strict.throws(() => rt.callNumeric('floor', [Infinity]), /f64 to int out of range/);
    node_assert_1.strict.throws(() => rt.callNumeric('boolf', [1]));
    node_assert_1.strict.throws(() => rt.callInt('ratio', [1, 1]), /No exported int/);
    node_assert_1.strict.equal(rt.callNumeric('floor', [3.5]), 3);
    node_assert_1.strict.equal(rt.runMain(), 2);
    const flag = new Int32Array(new SharedArrayBuffer(4)), x = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { }, undefined, { cancelFlag: flag });
    Atomics.store(flag, 0, 1);
    node_assert_1.strict.throws(() => x.callNumeric('id', [1.5]), /cancel/i);
    Atomics.store(flag, 0, 0);
    node_assert_1.strict.equal(x.callNumeric('id', [1.5]), 1.5);
});
(0, node_test_1.test)('f64 ROI: real fractional rectangle intersection, asymmetric coverage, random bounded inputs', () => {
    const code = (0, node_fs_1.readFileSync)('examples/roi-overlap.mku', 'utf8'), p = (0, compiler_1.compile)(code), rt = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    let seed = 5;
    const n = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % 10000 / 8; };
    const fixtures = [[0.25, 0.5, 3.5, 2, 0.5, 1, 2.25, 1], [0.25, 0.5, 3.5, 2, 3.75, 0.5, 1, 1], [0.25, 0.5, 3.5, 2, -1, -1, 50, 50]];
    for (let i = 0; i < 1024; i++)
        fixtures.push([n(), n(), n() + 0.125, n() + 0.125, n(), n(), n() + 0.125, n() + 0.125]);
    for (const a of fixtures) {
        const [x, y, w, h, bx, by, bw, bh] = a;
        const dx = Math.max(0, Math.min(x + w, bx + bw) - Math.max(x, bx)), dy = Math.max(0, Math.min(y + h, by + bh) - Math.max(y, by));
        node_assert_1.strict.equal(rt.callNumeric('roi_overlap', a), dx * dy / (w * h));
    }
    node_assert_1.strict.equal(rt.callNumeric('roi_overlap', fixtures[0]), 2.25 / 7);
    node_assert_1.strict.equal(rt.callNumeric('roi_overlap', fixtures[1]), 0);
    node_assert_1.strict.equal(rt.callNumeric('roi_overlap', fixtures[2]), 1);
});
(0, node_test_1.test)('native float print and public float ABI fail explicitly even for unselected branch; internal floats allowed', () => {
    const ir = (0, ir_1.lower)((0, compiler_1.compile)('fn main():int{if(false){print(1.5);}return 0;} fn integer():int{return 2;}'));
    for (const mode of ['stock', 's1']) {
        node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir, 'main', { optimization: mode }), /f64 print formatting is not supported by native AOT yet/);
        node_assert_1.strict.match((0, native_1.emitNativeC)(ir, 'integer', { optimization: mode }), /vibe_entry/);
    }
    const p = (0, ir_1.lower)((0, compiler_1.compile)('fn calc():f64{return 1.0;} fn main():int{return to_int(calc());}'));
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(p, 'calc'), /native public entry still requires int/);
    node_assert_1.strict.match((0, native_1.emitNativeC)(p, 'main'), /VSlot/);
});
(0, node_test_1.test)('f64 CLI check, run, wasm, portable runner, and native diagnostic', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-f64-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/roi-overlap.mku'), dest = (0, node_path_1.join)(root, 'pack');
    const cmd = (...args) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 8000 });
    try {
        const c = cmd('check', '--json', src);
        node_assert_1.strict.equal(c.status, 0, c.stderr);
        node_assert_1.strict.deepEqual(JSON.parse(c.stdout), { schemaVersion: 1, ok: true, diagnostics: [] });
        for (const mode of ['run', 'wasm']) {
            const r = cmd(mode, src);
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, String(2.25 / 7) + '\n');
        }
        const b = cmd('build-wasm', src, dest);
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        const a = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(a.status, 0, a.stderr);
        node_assert_1.strict.equal(a.stdout, String(2.25 / 7) + '\n');
        const native = (0, node_path_1.join)(root, 'native'), r = cmd('build-native', src, 'main', native);
        node_assert_1.strict.equal(r.status, 1);
        node_assert_1.strict.match(r.stderr, /f64 print formatting is not supported by native AOT yet/);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(native), false);
        const bad = (0, node_path_1.join)(root, 'bad.mku');
        (0, node_fs_1.writeFileSync)(bad, 'fn main():int{return 1.5;}');
        const invalid = cmd('check', '--json', bad);
        node_assert_1.strict.equal(invalid.status, 1);
        node_assert_1.strict.equal(JSON.parse(invalid.stdout).diagnostics[0].code, 'MK_TYPE');
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
