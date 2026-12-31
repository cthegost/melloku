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
    const p = (0, compiler_1.compile)(code, 'records.mku'), ir = (0, ir_1.lower)(p);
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
const pdef = 'struct P { x:f64; y:f64; } ';
(0, node_test_1.test)('nominal records: constructor, fields, mixed primitives, function return, local reassignment independent aliases', () => {
    const source = `struct Node { n:int; coord:f64; active:bool; title:string; }
 fn with_title(p:Node,title:string):Node{return Node(p.n,p.coord,p.active,title);}
 fn relay(p:Node,depth:int):Node{if(depth==0){return p;}return relay(p,depth-1);}
 fn main():int{
  let a=Node(5,2.5,true,"旧");let b=a;
  a=with_title(a,"new"+" 🌍");let c=relay(b,4);
  print(a.title);print(c.title);print(b.coord);print(-b.coord);print(c.active);
  print(with_title(c,"x").title);print((a).title);return c.n;
 }`;
    node_assert_1.strict.deepEqual(same(source), { value: 5, output: 'new 🌍\n旧\n2.5\n-2.5\ntrue\nx\nnew 🌍\n' });
    node_assert_1.strict.deepEqual(same('fn struct():int{return 8;}fn main():int{return struct();}'), { value: 8, output: '' });
});
(0, node_test_1.test)('nominal records: reject foreign same-layout type, mutation, bad fields, bad constructors, mutable fields, reserved collisions', () => {
    const invalid = [
        pdef + 'struct Q{x:f64;y:f64;} fn f(p:P):f64{return p.x;} fn main():int{return to_int(f(Q(1.0,2.0)));}',
        pdef + 'fn main():int{let p=P(1.0,2.0);p.x=3.0;return 0;}',
        pdef + 'fn main():int{let p=P(1.0,2.0);return to_int(p.z);}',
        pdef + 'fn main():int{return to_int(P(1,2.0).x);}',
        pdef + 'fn main():int{return to_int(P(1.0).x);}',
        pdef + 'fn main():int{let a=P(1.0,1.0);print(a==a);return 0;}',
        pdef + 'fn main():int{print(P(1.0,1.0));return 0;}',
        'struct P {a:int; a:bool;} fn main():int{return 0;}',
        'struct A {a:int_array;} fn main():int{return 0;}',
        'struct P {p:P;} fn main():int{return 0;}',
        'struct A {x:int;} struct B {a:Missing;} fn main():int{return 0;}',
        'struct P {} fn main():int{return 0;}',
        'struct P { ' + Array.from({ length: 33 }, (_, i) => 'f' + i + ':int;').join(' ') + ' } fn main():int{return 0;}',
        'struct f64 {x:int;} fn main():int{return 0;}',
        'struct print {x:int;} fn main():int{return 0;}',
        'struct Point {x:int;} fn Point():int{return 1;} fn main():int{return 0;}',
        'fn bad(x:Unknown):int{return 0;} fn main():int{return 0;}',
        'fn main():int{let x=2;return x.foo;}',
        'fn main():int {return 1.0;}',
    ];
    for (const s of invalid)
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(s), s);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)(pdef + 'struct Q{x:f64;y:f64;} fn f(x:P):int{return 0;} fn main():int{return f(Q(0.0,0.0));}'), /No matching signature for 'f\(Q\)'.*f\(P\)/);
});
(0, node_test_1.test)('record allocation is charged after argument effects; read/immutable alias no new allocation; fuel and cancel shared', () => {
    const code = 'struct Pair { x:int; y:int; } fn echo(p:Pair):Pair{return p;} fn main():int{let p=Pair(print(1),print(2));let q=echo(p);print(q.y);return p.x;}';
    for (const cap of [0, 31, 32, 33, 64]) {
        const r = same(code, { maxAllocationBytes: cap });
        if (cap < 32) {
            node_assert_1.strict.match(r.error, /Execution allocation limit exceeded/);
            node_assert_1.strict.equal(r.output, '1\n2\n');
        }
        else
            node_assert_1.strict.deepEqual(r, { value: 1, output: '1\n2\n2\n' });
    }
    for (let cap = 0; cap < 12; cap++)
        same(code, { maxSteps: cap });
    for (let cap = 0; cap < 9; cap++)
        same(code, { maxOutputBytes: cap });
    same(code, { signal: AbortSignal.abort() });
    same(code, { timeoutMs: 0 });
    node_assert_1.strict.deepEqual(same(pdef + 'fn main():int{let p=P(1.0/-0.0,0.0/0.0);print(p.x);print(p.y!=p.y);return 0;}'), { value: 0, output: '-Infinity\ntrue\n' });
});
(0, node_test_1.test)('record declarations resolve across exact-path project imports and duplicate declarations fail', () => {
    const files = { 'main.mku': 'import "shape.mku";fn main():int{return make().x;}', 'shape.mku': 'struct Point {x:int;y:int;} fn make():Point{return Point(9,3);}' };
    const p = (0, compiler_1.compileProject)('main.mku', f => files[f], (_from, f) => f);
    node_assert_1.strict.equal((0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(() => { })), 9);
    node_assert_1.strict.equal((0, ir_runtime_1.runIR)((0, ir_1.lower)(p), (0, stdlib_1.standardLibrary)(() => { })), 9);
    node_assert_1.strict.equal((0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { }).runMain(), 9);
    files['main.mku'] = 'import "shape.mku";struct Point {z:int;} fn main():int{return 0;}';
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('main.mku', f => files[f], (_from, f) => f), /Duplicate or reserved record name/);
});
(0, node_test_1.test)('record maximum 32 fields and multiple constructor arities preserve order and types', () => {
    const n = 32, decl = 'struct Large{' + Array.from({ length: n }, (_, i) => 'f' + i + ':int;').join('') + '}';
    const code = decl + 'struct One{a:int;} fn main():int{let p=Large(' + Array.from({ length: n }, (_, i) => String(i)).join(',') + ');let q=One(p.f31);return p.f1+q.a;}';
    node_assert_1.strict.deepEqual(same(code), { value: 32, output: '' });
});
(0, node_test_1.test)('record handles cannot cross numeric host ABI; calls/traps clear lifetimes and retain original budgets', () => {
    const code = 'struct P{x:int;y:int;} fn make(v:int):P{return P(v,1);} fn use(p:P):int{return p.x;} fn work(x:int):int{let p=make(x);if(x==0){return 1/0;}return use(p);}fn main():int{return 0;}';
    const p = (0, ir_1.lower)((0, compiler_1.compile)(code)), a = (0, wasm_1.buildWasm)(p), rt = (0, wasm_1.createWasmRuntime)(a, () => { }, undefined, { maxAllocationBytes: 32 });
    node_assert_1.strict.throws(() => rt.callInt('make', [2]), /No exported int/);
    node_assert_1.strict.throws(() => rt.callNumeric('make', [2]), /No exported numeric/);
    node_assert_1.strict.throws(() => rt.callInt('use', [0]), /No exported int/);
    node_assert_1.strict.throws(() => rt.callNumeric('use', [0]), /No exported numeric/);
    for (let i = 0; i < 10000; i++) {
        if (i % 500 === 0)
            node_assert_1.strict.throws(() => rt.callInt('work', [0]), /Division by zero/);
        node_assert_1.strict.equal(rt.callInt('work', [i + 1]), i + 1);
    }
    node_assert_1.strict.equal(rt.runMain(), 0);
    let callback = () => { };
    const nested = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)('struct P{x:int;} fn work():int{let p=P(1);print(p.x);return p.x;}fn main():int{return 0;}'))), () => callback());
    callback = () => { nested.callInt('work', []); };
    node_assert_1.strict.throws(() => nested.callInt('work', []), /Reentrant/);
    callback = () => { };
    node_assert_1.strict.equal(nested.callInt('work', []), 1);
});
(0, node_test_1.test)('flat Rect ROI matches independent fractional geometry, including overlap, disjoint, containment and random', () => {
    const code = (0, node_fs_1.readFileSync)('examples/record-roi.mku', 'utf8'), p = (0, compiler_1.compile)(code), rt = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    let seed = 5;
    const n = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % 10000 / 8; };
    const fixtures = [[0.25, 0.5, 3.5, 2, 0.5, 1, 2.25, 1], [0.25, 0.5, 3.5, 2, 3.75, 0.5, 1, 1], [0.25, 0.5, 3.5, 2, -1, -1, 50, 50]];
    for (let i = 0; i < 1024; i++)
        fixtures.push([n(), n(), n() + 0.125, n() + 0.125, n(), n(), n() + 0.125, n() + 0.125]);
    for (const v of fixtures) {
        const [x, y, w, h, bx, by, bw, bh] = v;
        const dx = Math.max(0, Math.min(x + w, bx + bw) - Math.max(x, bx)), dy = Math.max(0, Math.min(y + h, by + bh) - Math.max(y, by));
        node_assert_1.strict.equal(rt.callNumeric('classify', v), dx * dy / (w * h));
    }
    node_assert_1.strict.deepEqual(same(code), { value: 0, output: String(2.25 / 7) + '\n' });
});
(0, node_test_1.test)('native records explicitly rejected in selected graph; unrelated int export still native', () => {
    const ir = (0, ir_1.lower)((0, compiler_1.compile)('struct P{x:int;} fn f():P{return P(1);}fn work():int{return f().x;}fn intonly():int{return 2;}fn main():int{if(false){print(P(1).x);}return 0;}'));
    for (const name of ['f', 'work', 'main'])
        node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir, name), /records are not supported by native AOT yet/);
    node_assert_1.strict.match((0, native_1.emitNativeC)(ir, 'intonly'), /vibe_entry/);
});
(0, node_test_1.test)('record CLI check, source AST/WASM, portable package, native rejection without destination', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-records-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/record-roi.mku'), dest = (0, node_path_1.join)(root, 'pack');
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
        node_assert_1.strict.match(r.stderr, /records are not supported by native AOT yet/);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(native), false);
        const bad = (0, node_path_1.join)(root, 'bad.mku');
        (0, node_fs_1.writeFileSync)(bad, 'struct P{x:int;} fn main():int{return P(1).y;}');
        const invalid = cmd('check', '--json', bad);
        node_assert_1.strict.equal(invalid.status, 1);
        node_assert_1.strict.equal(JSON.parse(invalid.stdout).diagnostics[0].code, 'MK_TYPE');
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
