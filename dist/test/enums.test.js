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
    const p = (0, compiler_1.compile)(code, 'enum.mku'), ir = (0, ir_1.lower)(p);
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
const def = 'enum R { Value(f64); Missing; } ';
(0, node_test_1.test)('nominal enum, immutable aliases, nested and expression scrutinee match exactly once, payload scopes and branch effects', () => {
    const s = `enum R { Value(f64); Missing; Text(string); Flag(bool); Int(int); }
 fn make():R{print(1);return R.Value(2.5);}
 fn relay(r:R,n:int):R{if(n==0){return r;}return relay(r,n-1);}
 fn score(r:R):int{
  match(r){
    R.Text(s){print(s);return 3;}
    R.Flag(b){print(b);return 4;}
    R.Int(i){print(i);return i;}
    R.Missing(){return 2;}
    R.Value(x){print(x);return to_int(x);}
  }
 }
 fn main():int {
  let a=make();let b=a;a=R.Missing();print(score(relay(b,4)));print(score(a));
  match(R.Text("Hi "+"🌍")) {
    R.Text(x){match(R.Flag(true)){
      R.Flag(x){print(x);}R.Text(t){print(t);}R.Value(v){print(v);}R.Missing(){print(0);}R.Int(i){print(i);}
    } print(x);}
    R.Int(i){print(i);}R.Value(v){print(v);}R.Missing(){print(9);}R.Flag(f){print(f);}
  }
  print(score(R.Int(7)));return 0;
 }`;
    node_assert_1.strict.deepEqual(same(s), { value: 0, output: '1\n2.5\n2\n2\ntrue\nHi 🌍\n7\n7\n' });
    node_assert_1.strict.deepEqual(same('fn match(x:int):int{return x+1;}fn enum():int{return 2;}fn main():int{match(7);return match(enum());}'), { value: 3, output: '' });
});
(0, node_test_1.test)('match is statically exhaustive, exactly one arm per nominal variant with correct payload binder', () => {
    const bad = [
        def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}}}',
        def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}R.Missing(){return 1;}R.Value(x){return 2;}}}',
        def + 'enum S{Value(f64);Missing;}fn main():int{match(R.Missing()){S.Missing(){return 0;}R.Value(x){return 2;}}}',
        def + 'fn main():int{match(R.Missing()){R.Missing(x){return 0;}R.Value(x){return 2;}}}',
        def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}R.Value(){return 2;}}}',
        def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}R.Oops(){return 2;}}}',
        def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}R.Value(x){print(x);}}}',
        def + 'fn main():int{match(R.Value(2.0)){R.Value(v){print(v);}R.Missing(){print(0);}}return to_int(v);}',
        def + 'fn main():int{match(1){R.Missing(){return 0;}R.Value(x){return 2;}}}',
        def + 'fn main():int{let a=R.Missing();print(a==a);return 0;}',
        def + 'enum S{Value(f64);Missing;}fn f(x:R):int{return 0;}fn main():int{return f(S.Missing());}',
        def + 'fn main():int{let a=R.Value(1);return 0;}',
        def + 'fn main():int{let a=R.Missing(1);return 0;}',
        def + 'fn main():int{let a=R.Value();return 0;}',
        def + 'fn main():int{let a=R.Oops();return 0;}',
        'enum R{A;A;}fn main():int{return 0;}',
        'enum R{}fn main():int{return 0;}',
        'enum R{' + Array.from({ length: 33 }, (_, i) => 'V' + i + ';').join('') + '}fn main():int{return 0;}',
        'enum R{A(int_array);}fn main():int{return 0;}',
        'enum R{A(R);}fn main():int{return 0;}',
        'struct P{x:int;}enum R{A(Unknown);}fn main():int{return 0;}',
        'enum R{A;}struct R{x:int;}fn main():int{return 0;}',
        'enum f64{A;}fn main():int{return 0;}',
        'enum R{A;}fn R():int{return 1;}fn main():int{return R();}',
    ];
    for (const s of bad)
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(s), s);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)(def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}}}'), /Non-exhaustive match; missing R.Value/);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)(def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}R.Value(x){print(x);}}}'), /may end without return/);
});
(0, node_test_1.test)('enum logical allocation and first argument side effects, aliases not charged again, exact match fuel/cancellation', () => {
    const source = def + 'fn main():int{let r=R.Value(print(1.5));let q=r;match(q){R.Missing(){return 0;}R.Value(x){print(x);return to_int(x);}}}';
    for (const n of [0, 23, 24, 25, 48]) {
        const r = same(source, { maxAllocationBytes: n });
        if (n < 24) {
            node_assert_1.strict.match(r.error, /Execution allocation limit exceeded/);
            node_assert_1.strict.equal(r.output, '1.5\n');
        }
        else
            node_assert_1.strict.deepEqual(r, { value: 1, output: '1.5\n1.5\n' });
    }
    const unit = def + 'fn main():int{let r=R.Missing();match(r){R.Value(x){return 1;}R.Missing(){return 0;}}}';
    node_assert_1.strict.match(same(unit, { maxAllocationBytes: 15 }).error, /Execution allocation limit exceeded/);
    node_assert_1.strict.deepEqual(same(unit, { maxAllocationBytes: 16 }), { value: 0, output: '' });
    for (let n = 0; n < 12; n++) {
        same(source, { maxSteps: n });
        same(source, { maxOutputBytes: n });
    }
    same(source, { signal: AbortSignal.abort() });
    same(source, { timeoutMs: 0 });
    node_assert_1.strict.deepEqual(same(def + 'fn main():int{match(R.Value(-0.0)){R.Value(x){print(1.0/x);return 0;}R.Missing(){return 1;}}}'), { value: 0, output: '-Infinity\n' });
});
(0, node_test_1.test)('enum across exact-path imports and duplicate declarations', () => {
    const files = { 'main.mku': 'import "option.mku";fn main():int{match(make()){Option.None(){return 0;}Option.Some(x){return x;}}}', 'option.mku': 'enum Option{None;Some(int);} fn make():Option{return Option.Some(8);}' };
    const p = (0, compiler_1.compileProject)('main.mku', f => files[f], (_from, f) => f);
    node_assert_1.strict.equal((0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(() => { })), 8);
    node_assert_1.strict.equal((0, ir_runtime_1.runIR)((0, ir_1.lower)(p), (0, stdlib_1.standardLibrary)(() => { })), 8);
    node_assert_1.strict.equal((0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { }).runMain(), 8);
    files['main.mku'] = 'import "option.mku";enum Option{Oops;}fn main():int{return 0;}';
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('main.mku', f => files[f], (_from, f) => f), /Duplicate or reserved enum name/);
});
(0, node_test_1.test)('32 variant cap, nondeclaration arm order and single-variant match', () => {
    const decl = 'enum E{' + Array.from({ length: 32 }, (_, i) => 'V' + i + ';').join('') + '}';
    const code = decl + 'fn main():int{match(E.V0()){' + Array.from({ length: 32 }, (_, i) => 'E.V' + (31 - i) + '(){return ' + (31 - i) + ';}').join('') + '}}';
    node_assert_1.strict.deepEqual(same(code), { value: 0, output: '' });
    node_assert_1.strict.deepEqual(same('enum E{Only(int);}fn main():int{match(E.Only(12)){E.Only(v){return v;}}}'), { value: 12, output: '' });
});
(0, node_test_1.test)('enum handles not exposed through numeric or array host API; repeated calls, traps, cancellation and reentry', () => {
    const s = 'enum E{V(int);None;}fn make(i:int):E{return E.V(i);}fn use(e:E):int{match(e){E.V(n){if(n==0){return 1/0;}return n;}E.None(){return 0;}}}fn work(x:int):int{return use(make(x));}fn main():int{return 0;}';
    const p = (0, ir_1.lower)((0, compiler_1.compile)(s)), a = (0, wasm_1.buildWasm)(p), rt = (0, wasm_1.createWasmRuntime)(a, () => { }, undefined, { maxAllocationBytes: 24 });
    node_assert_1.strict.throws(() => rt.callInt('make', [2]), /No exported int/);
    node_assert_1.strict.throws(() => rt.callNumeric('make', [2]), /No exported numeric/);
    node_assert_1.strict.throws(() => rt.callInt('use', [0]), /No exported int/);
    node_assert_1.strict.throws(() => rt.callNumeric('use', [0]), /No exported numeric/);
    node_assert_1.strict.throws(() => rt.callF64Array('use', new Float64Array(1)), /No exported f64_array/);
    for (let i = 0; i < 10000; i++) {
        if (i % 500 === 0)
            node_assert_1.strict.throws(() => rt.callInt('work', [0]), /Division by zero/);
        node_assert_1.strict.equal(rt.callInt('work', [i + 1]), i + 1);
    }
    node_assert_1.strict.equal(rt.runMain(), 0);
    const flag = new Int32Array(new SharedArrayBuffer(4)), x = (0, wasm_1.createWasmRuntime)(a, () => { }, undefined, { cancelFlag: flag });
    Atomics.store(flag, 0, 1);
    node_assert_1.strict.throws(() => x.callInt('work', [1]), /cancel/i);
    Atomics.store(flag, 0, 0);
    node_assert_1.strict.equal(x.callInt('work', [1]), 1);
    let cb = () => { };
    const nested = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)('enum E{V(int);}fn work():int{match(E.V(1)){E.V(n){print(n);return n;}}}fn main():int{return 0;}'))), () => cb());
    cb = () => { nested.callInt('work', []); };
    node_assert_1.strict.throws(() => nested.callInt('work', []), /Reentrant/);
    cb = () => { };
    node_assert_1.strict.equal(nested.callInt('work', []), 1);
});
(0, node_test_1.test)('ROI nominal Result and Option-like ratio: match independent valid/invalid oracle including nonfinite inputs', () => {
    const code = (0, node_fs_1.readFileSync)('examples/enum-roi.mku', 'utf8'), p = (0, compiler_1.compile)(code), rt = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    let seed = 5;
    const n = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed % 2001 - 1000) / 8; };
    const fixtures = [[0.25, 0.5, 3.5, 2], [0.25, 0, 0, 1], [0, 0, -1, 1], [NaN, 0, 1, 1], [0, 0, Infinity, 1], [1e308, 1, 1e308, 1], [0, 0, 1e308, 1e308], [0, 0, 5e-324, 5e-324]];
    for (let i = 0; i < 2048; i++)
        fixtures.push([n(), n(), n(), n()]);
    for (const a of fixtures) {
        const [x, y, w, h] = a;
        let status;
        if (!a.every(Number.isFinite))
            status = -2;
        else if (w < 0 || h < 0)
            status = -1;
        else if (w === 0 || h === 0)
            status = 0;
        else if (!Number.isFinite(w * h) || !Number.isFinite(x + w) || !Number.isFinite(y + h))
            status = -2;
        else if (w * h === 0)
            status = 0;
        else
            status = 1;
        node_assert_1.strict.equal(rt.callNumeric('status', a), status);
        node_assert_1.strict.equal(rt.callNumeric('area_or_zero', a), status === 1 ? w * h : 0);
    }
    for (const v of [[3.5, 2, -1], [3.5, 0, -1], [NaN, 1, -1], [Infinity, 0, 9], [1e308, 5e-324, 9]]) {
        const [n, d, f] = v;
        const expected = Number.isFinite(n) && Number.isFinite(d) && d !== 0 && Number.isFinite(n / d) ? n / d : f;
        node_assert_1.strict.equal(rt.callNumeric('ratio_or', v), expected);
    }
    node_assert_1.strict.deepEqual(same(code), { value: -1, output: '7\n1.75\n-1\n' });
});
(0, node_test_1.test)('native enum graph explicitly unsupported; old int/f64 graph unchanged', () => {
    const p = (0, ir_1.lower)((0, compiler_1.compile)(def + 'fn make():R{return R.Missing();}fn work():int{match(make()){R.Missing(){return 0;}R.Value(v){return to_int(v);}}}fn safe():int{return to_int(3.5);}fn main():int{return 0;}'));
    for (const f of ['make', 'work'])
        node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(p, f), /enums are not supported by native AOT yet/);
    node_assert_1.strict.match((0, native_1.emitNativeC)(p, 'safe'), /VSlot/);
});
(0, node_test_1.test)('enum CLI check/run/wasm, independent portable package and native rejection', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-enums-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/enum-roi.mku'), dest = (0, node_path_1.join)(root, 'pack');
    const cmd = (...args) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 8000 });
    try {
        const c = cmd('check', '--json', src);
        node_assert_1.strict.equal(c.status, 0, c.stderr);
        node_assert_1.strict.deepEqual(JSON.parse(c.stdout), { schemaVersion: 1, ok: true, diagnostics: [] });
        for (const mode of ['run', 'wasm']) {
            const r = cmd(mode, src);
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, '7\n1.75\n-1\n');
        }
        const b = cmd('build-wasm', src, dest);
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        const a = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(a.status, 0, a.stderr);
        node_assert_1.strict.equal(a.stdout, '7\n1.75\n-1\n');
        const native = (0, node_path_1.join)(root, 'native'), r = cmd('build-native', src, 'main', native);
        node_assert_1.strict.equal(r.status, 1);
        node_assert_1.strict.match(r.stderr, /enums are not supported by native AOT yet/);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(native), false);
        const bad = (0, node_path_1.join)(root, 'bad.mku');
        (0, node_fs_1.writeFileSync)(bad, def + 'fn main():int{match(R.Missing()){R.Missing(){return 0;}}}');
        const invalid = cmd('check', '--json', bad);
        node_assert_1.strict.equal(invalid.status, 1);
        node_assert_1.strict.equal(JSON.parse(invalid.stdout).diagnostics[0].code, 'MK_TYPE');
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
