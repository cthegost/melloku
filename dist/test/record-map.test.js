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
const record_map_1 = require("../src/runtime/record-map");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
function same(code, opts = {}, all = false) {
    const p = (0, compiler_1.compile)(code, 'map.mku'), ir = (0, ir_1.lower)(p);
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
(0, node_test_1.test)('typed map: exact keys, stable first-seen slot, get/set/key/has/index, immutable old record, alias and safe mixed vector', () => {
    const code = point + `fn map():int{return 8;}
 fn edit(a:map<P>):map<P>{map::set(a,"яблоко",P(7));map::set(a,"",P(2));return a;}
 fn main():int{let a=map::new<P>();let b=map::new<P>();let p=P(5);map::set(a,"😀",p);map::set(b,"😀",p);
 let old=map::get(a,"😀");let alias=edit(a);let i=map::index(alias,"😀");map::set_at(alias,i,P(9));
 let v=vec::new<P>();vec::push(v,map::get_at(alias,1));
 print(map::key_at(a,0));print(map::key_at(a,1));print(map::key_at(a,2));print(map::has(a,""));print(map::index(a,"absent"));
 print(old.x);print(map::get(b,"😀").x);print(vec::get(v,0).x);print(map::len(a));
 return map::get(a,"😀").x+map();}
 `;
    node_assert_1.strict.deepEqual(same(code, {}, true), { value: 17, out: '😀\nяблоко\n\ntrue\n-1\n5\n5\n7\n3\n' });
});
(0, node_test_1.test)('case-sensitive exact Unicode and overwrite keeps first slot/key', () => {
    const s = point + 'fn main():int{let m=map::new<P>();map::set(m,"é",P(1));map::set(m,"é",P(2));map::set(m,"É",P(3));map::set(m,"😀a",P(4));map::set(m,"😀b",P(5));map::set(m,"é",P(8));print(map::len(m));print(map::key_at(m,0));print(map::key_at(m,1));return map::get_at(m,0).x+map::get(m,"é").x+map::get(m,"😀b").x;}';
    node_assert_1.strict.deepEqual(same(s, {}, true), { value: 15, out: '5\né\né\n' });
});
(0, node_test_1.test)('static nominal and mutability constraints', () => {
    const bad = [
        point + 'struct Q{x:int;}fn main():int{let m=map::new<P>();map::set(m,"x",Q(2));return 0;}',
        point + 'struct Q{x:int;}fn f(m:map<Q>):int{return 0;}fn main():int{return f(map::new<P>());}',
        point + 'struct Q{m:map<P>;}fn main():int{return 0;}',
        point + 'enum Q{P(map<P>);}fn main():int{return 0;}',
        point + 'fn main():int{let m=map::new<P>();if(m==m){return 1;}return 0;}',
        point + 'fn main():int{return map::len(vec::new<P>());}',
        'fn main():int{let m=map::new<Missing>();return 0;}',
        'enum E{A;}fn main():int{let m=map::new<E>();return 0;}',
        point + 'fn main():int{let m=map::new<P>(1);return 0;}',
        point + 'fn main():int{let m=map::new<P>();map::get(m,0);return 0;}',
        point + 'fn main():int{let m=map::new<P>();map::get_at(m,"x");return 0;}',
        point + 'fn f(m:map<Missing>):int{return 0;}fn main():int{return 0;}',
    ];
    for (const s of bad)
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(s), s);
});
(0, node_test_1.test)('errors and exact limits, source fuel and active cancellation agree across backends', () => {
    const examples = [
        ['let m=map::new<P>();map::get(m,"missing");', /Map key not found/],
        ['let m=map::new<P>();map::get_at(m,0);', /Map index 0/],
        ['let m=map::new<P>();map::set(m,"x",P(1));map::set_at(m,-1,P(2));', /Map index -1/],
        ['let m=map::new<P>();map::has(m,"' + 'a'.repeat(4097) + '");', /4096 UTF-16 units/],
    ];
    for (const [body, re] of examples)
        node_assert_1.strict.match(same(point + 'fn main():int{' + body + 'return 0;}').error, re);
    const s = point + 'fn main():int{let m=map::new<P>();let p=P(print(1));map::set(m,"x",p);map::set(m,"x",p);map::set_at(m,0,p);return map::get(m,"x").x;}';
    node_assert_1.strict.match(same(s, { maxAllocationBytes: 111 }).error, /allocation limit/);
    node_assert_1.strict.deepEqual(same(s, { maxAllocationBytes: 112 }), { value: 1, out: '1\n' });
    for (let steps = 0; steps < 10; steps++)
        same(s, { maxSteps: steps }, true);
    const ac = new AbortController();
    ac.abort();
    node_assert_1.strict.match(same(s, { signal: ac.signal }, true).error, /cancelled/);
    const k = '😀'.repeat(record_map_1.MAX_RECORD_MAP_KEY_UNITS / 2), p = point + 'fn main():int{let a=map::new<P>();map::set(a,"' + k + '",P(7));return map::get(a,"' + k + '").x;}';
    node_assert_1.strict.deepEqual(same(p), { value: 7, out: '' });
});
(0, node_test_1.test)('WASM handles remain private and reset after traps and successes', () => {
    const p = (0, compiler_1.compile)(point + 'fn hidden():map<P>{return map::new<P>();}fn kernel(n:int):int{let a=map::new<P>();map::set(a,"k",P(n));return map::get_at(a,n).x;}fn main():int{return kernel(0);}');
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)(p)), () => { });
    node_assert_1.strict.throws(() => vm.callInt('hidden', []));
    node_assert_1.strict.throws(() => vm.callNumeric('hidden', []));
    node_assert_1.strict.throws(() => vm.callInt('kernel', [-1]), /Map index -1/);
    for (let i = 0; i < 20; i++)
        node_assert_1.strict.equal(vm.callInt('kernel', [0]), 0);
});
(0, node_test_1.test)('AVL structurally balanced at cap under sorted, reverse and shuffled common-prefix insertion; slots stable', () => {
    const loc = { file: 'host', line: 1, column: 1 };
    for (const order of ['asc', 'desc', 'random']) {
        const b = new limits_1.ExecutionBudget(), m = new record_map_1.VibeRecordMap('P', loc, b);
        const keys = Array.from({ length: record_map_1.MAX_RECORD_MAP_ENTRIES }, (_, i) => 'common-prefix-' + String(i).padStart(6, '0'));
        if (order === 'desc')
            keys.reverse();
        if (order === 'random') {
            let s = 3;
            for (let i = keys.length - 1; i > 0; i--) {
                s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
                const j = s % (i + 1);
                [keys[i], keys[j]] = [keys[j], keys[i]];
            }
        }
        keys.forEach((s, i) => m.set(s, i, i, loc, b));
        const raw = m, seen = new Set();
        function inspect(i, min, max) {
            if (i < 0)
                return 0;
            node_assert_1.strict.ok(!seen.has(i));
            seen.add(i);
            const n = raw.nodes[i];
            node_assert_1.strict.ok((min === undefined || n.key > min) && (max === undefined || n.key < max));
            const l = inspect(n.left, min, n.key), r = inspect(n.right, n.key, max);
            node_assert_1.strict.equal(n.height, Math.max(l, r) + 1);
            node_assert_1.strict.ok(Math.abs(l - r) <= 1);
            return n.height;
        }
        node_assert_1.strict.ok(inspect(raw.root) <= 23);
        node_assert_1.strict.equal(seen.size, record_map_1.MAX_RECORD_MAP_ENTRIES);
        keys.forEach((k, i) => { node_assert_1.strict.equal(m.index(k, loc, b), i); node_assert_1.strict.equal(m.keyAt(i, loc, b), i); node_assert_1.strict.equal(m.getAt(i, loc, b), i); });
        node_assert_1.strict.throws(() => m.set('absent', 0, 0, loc, b), /entry limit/);
        node_assert_1.strict.equal(m.set(keys[0], 123, -1, loc, b), -1);
        node_assert_1.strict.equal(m.keyAt(0, loc, b), 0);
        node_assert_1.strict.equal(m.length(loc, b), record_map_1.MAX_RECORD_MAP_ENTRIES);
    }
});
(0, node_test_1.test)('long same-prefix keys, failed allocation and in-search cancellation leave slots intact', () => {
    const loc = { file: 'host', line: 1, column: 1 };
    class Counting extends limits_1.ExecutionBudget {
        bytes = 0;
        reserve(n, l) { super.reserve(n, l); this.bytes += n; }
    }
    const b = new Counting({ maxAllocationBytes: record_map_1.RECORD_MAP_HEADER_BYTES + record_map_1.RECORD_MAP_ENTRY_BYTES * 256 });
    const m = new record_map_1.VibeRecordMap('P', loc, b), prefix = 'x'.repeat(record_map_1.MAX_RECORD_MAP_KEY_UNITS - 4);
    for (let i = 0; i < 256; i++) {
        const k = prefix + String(i).padStart(4, '0');
        m.set(k, k, k, loc, b);
    }
    node_assert_1.strict.equal(b.bytes, record_map_1.RECORD_MAP_HEADER_BYTES + record_map_1.RECORD_MAP_ENTRY_BYTES * 256);
    node_assert_1.strict.throws(() => m.set(prefix + '9999', 'bad', 'bad', loc, b), /allocation limit/);
    node_assert_1.strict.equal(m.length(loc, b), 256);
    node_assert_1.strict.equal(m.index(prefix + '9999', loc, b), -1);
    node_assert_1.strict.equal(m.set(prefix + '0010', 'new', 'updated', loc, b), 'updated');
    node_assert_1.strict.equal(m.keyAt(10, loc, b), prefix + '0010');
    class Trip extends limits_1.ExecutionBudget {
        n = 0;
        check(l) { if (++this.n === 4)
            throw new Error('test cancellation'); super.check(l); }
    }
    node_assert_1.strict.throws(() => m.set(prefix + '9998', 'bad', 'bad', loc, new Trip()), /test cancellation/);
    node_assert_1.strict.equal(m.length(loc, b), 256);
    node_assert_1.strict.equal(m.index(prefix + '9998', loc, b), -1);
    for (let i = 0; i < 256; i++) {
        const k = prefix + String(i).padStart(4, '0');
        node_assert_1.strict.equal(m.get(k, loc, b), i === 10 ? 'updated' : k);
    }
    const fresh = new limits_1.ExecutionBudget(), extra = new record_map_1.VibeRecordMap('P', loc, fresh);
    for (const k of ['\0', '__proto__', 'constructor', 'é', 'é', '😀', '']) {
        extra.set(k, k, k, loc, fresh);
        node_assert_1.strict.equal(extra.get(k, loc, fresh), k);
    }
    node_assert_1.strict.equal(extra.length(loc, fresh), 7);
});
(0, node_test_1.test)('old/new CLI, independent package, different cardinality and malformed rows produce identical complete report', t => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-map-cli-'));
    t.after(() => (0, node_fs_1.rmSync)(dir, { recursive: true, force: true }));
    const root = (0, node_path_1.resolve)('examples/indexed-frame-report'), cli = (0, node_path_1.resolve)('dist/src/cli.js'), entry = (0, node_path_1.join)(root, 'main.mku'), linear = (0, node_path_1.resolve)('examples/grouped-frame-report/main.mku'), data = (0, node_path_1.join)(root, 'frames.tsv'), pkg = (0, node_path_1.join)(dir, 'pkg'), expected = (0, node_fs_1.readFileSync)((0, node_path_1.join)(root, 'expected.txt'), 'utf8');
    function call(args) { return (0, node_child_process_1.spawnSync)(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 20000 }); }
    node_assert_1.strict.equal(JSON.parse(call([cli, 'check', '--json', entry]).stdout).ok, true);
    for (const mode of ['run', 'wasm'])
        for (const src of [entry, linear]) {
            const r = call([cli, mode, src, '--input', data]);
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, expected);
        }
    const b = call([cli, 'build-wasm', entry, pkg]);
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    node_assert_1.strict.equal(call([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', data]).stdout, expected);
    const many = (0, node_path_1.join)(dir, 'many');
    const rows = Array.from({ length: 300 }, (_, i) => '🎥clip' + i + '\t12');
    (0, node_fs_1.writeFileSync)(many, rows.reverse().join('\r\n') + '\r\n🎥clip5\t23\r\ninvalid');
    const a = call([cli, 'run', linear, '--input', many]), c = call([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', many]);
    node_assert_1.strict.equal(a.status, 0, a.stderr);
    node_assert_1.strict.equal(c.status, 0, c.stderr);
    node_assert_1.strict.equal(a.stdout, c.stdout);
    node_assert_1.strict.match(c.stdout, /🎥clip5\t2\t1\t35/);
    node_assert_1.strict.match(c.stdout, /rejected=1\n$/);
    const n = call([cli, 'build-native', entry, 'main', (0, node_path_1.join)(dir, 'native')]);
    node_assert_1.strict.notEqual(n.status, 0);
    node_assert_1.strict.match(n.stderr, /native|AOT/i);
});
