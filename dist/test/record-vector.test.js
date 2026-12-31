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
const limits_1 = require("../src/runtime/limits");
const record_vector_1 = require("../src/runtime/record-vector");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
function same(code, opts = {}, all = false) {
    const p = (0, compiler_1.compile)(code, 'vector.mku'), ir = (0, ir_1.lower)(p);
    function capture(fn) { let out = ''; try {
        return { value: fn(x => out += x), out };
    }
    catch (e) {
        return { error: e.message, out };
    } }
    const ref = capture(w => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w), opts));
    node_assert_1.strict.deepEqual(capture(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w), opts)), ref);
    for (const integerArithmetic of ['host', 'inline'])
        for (const controlFlow of ['structured', 'dispatch']) {
            const a = (0, wasm_1.buildWasm)(ir, { integerArithmetic, controlFlow, ...(all ? { meter: 'inline', depth: 'inline', loop: 'proved' } : {}) });
            node_assert_1.strict.ok(WebAssembly.validate(a.bytes));
            node_assert_1.strict.deepEqual(capture(w => (0, wasm_1.createWasmRuntime)(a, w, undefined, opts).runMain()), ref);
        }
    return ref;
}
const point = 'struct P{x:int;}';
(0, node_test_1.test)('typed growable collection: aliases across function boundary, independent vectors, immutable value reuse, return types and old names', () => {
    const code = point + `fn vec():int{return 8;}
 fn edit(a:vec<P>):vec<P>{vec::push(a,P(2));vec::set(a,0,P(7));return a;}
 fn main():int{let a=vec::new<P>();let b=vec::new<P>(3);let p=P(5);vec::push(a,p);vec::push(b,p);
 let alias=edit(a);let n=vec::pop(alias);print(n.x);print(vec::get(b,0).x);print(vec::len(a));
 return vec::get(a,0).x+vec();}
 `;
    node_assert_1.strict.deepEqual(same(code, {}, true), { value: 15, out: '2\n5\n1\n' });
});
(0, node_test_1.test)('more than four logical slots, repeated growth, pop and reinsert agree on all backends', () => {
    const code = point + 'fn main():int{let a=vec::new<P>();let i=0;while(i<129){vec::push(a,P(i));i=i+1;}let s=0;while(vec::len(a)>0){s=s+vec::pop(a).x;}vec::push(a,P(7));return s+vec::get(a,0).x;}';
    node_assert_1.strict.deepEqual(same(code, {}, true), { value: 8263, out: '' });
});
(0, node_test_1.test)('vector element types are nominal; reject arrays/nested mutable members, unknown types, equality, generic misuse and bad arity', () => {
    const bad = [
        point + 'struct Q{x:int;}fn main():int{let a=vec::new<P>();vec::push(a,Q(2));return 0;}',
        point + 'struct Q{x:int;}fn f(v:vec<Q>):int{return 2;}fn main():int{return f(vec::new<P>());}',
        point + 'struct Q{p:vec<P>;}fn main():int{return 0;}',
        point + 'enum Q{P(vec<P>);}fn main():int{return 0;}',
        point + 'fn main():int{let v=vec::new<P>();if(v==v){return 1;}return 0;}',
        point + 'fn main():int{return vec::len(P(2));}',
        'fn main():int{let v=vec::new<Missing>();return 0;}',
        'enum E{A;}fn main():int{let v=vec::new<E>();return 0;}',
        point + 'fn main():int{let v=vec::new<P>(true);return 0;}',
        point + 'fn main():int{let v=vec::new<P>();vec::get(v,0,1);return 0;}',
        point + 'fn f(v:vec<Missing>):int{return 0;}fn main():int{return 0;}',
    ];
    for (const s of bad)
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(s), s);
});
(0, node_test_1.test)('source-located errors: length/capacity/index bounds, empty pop, allocation and cancellation contracts', () => {
    const examples = [
        ['let a=vec::new<P>(-1);', /Vector capacity/],
        ['let a=vec::new<P>(1000001);', /Vector capacity/],
        ['let a=vec::new<P>();vec::get(a,0);', /Vector index 0/],
        ['let a=vec::new<P>();vec::push(a,P(1));vec::set(a,-1,P(2));', /Vector index -1/],
        ['let a=vec::new<P>();vec::pop(a);', /empty vector/],
    ];
    for (const [body, re] of examples)
        node_assert_1.strict.match(same(point + 'fn main():int{' + body + 'return 0;}').error, re);
    const s = point + 'fn main():int{let a=vec::new<P>();let p=P(print(1));vec::push(a,p);return vec::get(a,0).x;}';
    // Header 16, immutable record 24, first allocation of 4 slots 32 = 72.
    node_assert_1.strict.match(same(s, { maxAllocationBytes: 71 }).error, /allocation limit/);
    node_assert_1.strict.deepEqual(same(s, { maxAllocationBytes: 72 }), { value: 1, out: '1\n' });
    for (let steps = 0; steps < 7; steps++)
        same(s, { maxSteps: steps }, true);
    const ac = new AbortController();
    ac.abort();
    node_assert_1.strict.match(same(s, { signal: ac.signal }, true).error, /cancelled/);
});
(0, node_test_1.test)('runtime vector allocation is cumulative, max bounded, failed growth never changes length, pop releases slot not cost', () => {
    const loc = { file: 'host', line: 1, column: 1 };
    class Counting extends limits_1.ExecutionBudget {
        bytes = 0;
        reserve(n, l) { super.reserve(n, l); this.bytes += n; }
    }
    const budget = new Counting({ maxAllocationBytes: 16 + 8 * 12 }), v = new record_vector_1.VibeRecordVector('P', 0, loc, budget);
    for (let i = 0; i < 8; i++)
        v.push(i, loc, budget);
    node_assert_1.strict.equal(budget.bytes, 112);
    node_assert_1.strict.throws(() => v.push(8, loc, budget), /allocation limit/);
    node_assert_1.strict.equal(v.length(loc, budget), 8);
    node_assert_1.strict.equal(v.pop(loc, budget), 7);
    node_assert_1.strict.equal(v.push(90, loc, budget), 8);
    node_assert_1.strict.equal(v.get(7, loc, budget), 90);
    node_assert_1.strict.equal(budget.bytes, 112);
    const large = new limits_1.ExecutionBudget(), cap = new record_vector_1.VibeRecordVector('P', record_vector_1.MAX_RECORD_VECTOR_LENGTH, loc, large);
    for (let i = 0; i < record_vector_1.MAX_RECORD_VECTOR_LENGTH; i++)
        cap.push(1, loc, large);
    node_assert_1.strict.throws(() => cap.push(1, loc, large), /length limit/);
});
(0, node_test_1.test)('WASM vector handles stay private across exports, repeated traps and subsequent successful calls', () => {
    const p = (0, compiler_1.compile)(point + 'fn hidden():vec<P>{return vec::new<P>();}fn kernel(n:int):int{let a=vec::new<P>(n);vec::push(a,P(n));return vec::pop(a).x;}fn main():int{return kernel(2);}');
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    node_assert_1.strict.throws(() => vm.callInt('hidden', []));
    node_assert_1.strict.throws(() => vm.callNumeric('hidden', []));
    node_assert_1.strict.throws(() => vm.callInt('kernel', [-1]), /Vector capacity/);
    for (let i = 0; i < 10; i++)
        node_assert_1.strict.equal(vm.callInt('kernel', [i]), i);
});
(0, node_test_1.test)('grouped report: exact output through source CLI, staged portable package, no empty output on unknown data', t => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-vec-cli-'));
    t.after(() => (0, node_fs_1.rmSync)(dir, { recursive: true, force: true }));
    const root = (0, node_path_1.resolve)('examples/grouped-frame-report'), cli = (0, node_path_1.resolve)('dist/src/cli.js'), entry = (0, node_path_1.join)(root, 'main.mku'), data = (0, node_path_1.join)(root, 'frames.tsv'), pkg = (0, node_path_1.join)(dir, 'pkg'), expected = (0, node_fs_1.readFileSync)((0, node_path_1.join)(root, 'expected.txt'), 'utf8');
    function call(args) { return (0, node_child_process_1.spawnSync)(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 20000 }); }
    node_assert_1.strict.equal(JSON.parse(call([cli, 'check', '--json', entry]).stdout).ok, true);
    for (const mode of ['run', 'wasm']) {
        const r = call([cli, mode, entry, '--input', data]);
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, expected);
    }
    const b = call([cli, 'build-wasm', entry, pkg]);
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    node_assert_1.strict.equal(call([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', data]).stdout, expected);
    const many = (0, node_path_1.join)(dir, 'many');
    const rows = Array.from({ length: 140 }, (_, i) => 'clip' + i + '\t12');
    (0, node_fs_1.writeFileSync)(many, rows.join('\n') + '\nclip5\t23');
    const m = call([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', many]);
    node_assert_1.strict.equal(m.status, 0, m.stderr);
    node_assert_1.strict.equal(m.stdout, rows.map((_, i) => 'clip' + i + (i === 5 ? '\t2\t1\t35' : '\t1\t0\t12')).join('\n') + '\nrejected=0\n');
    const n = call([cli, 'build-native', entry, 'main', (0, node_path_1.join)(dir, 'native')]);
    node_assert_1.strict.notEqual(n.status, 0);
    node_assert_1.strict.match(n.stderr, /native|AOT/i);
});
