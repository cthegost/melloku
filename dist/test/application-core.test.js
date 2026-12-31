"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
const input_1 = require("../src/input");
const compiler_1 = require("../src/compiler");
const runtime_1 = require("../src/runtime");
const ir_1 = require("../src/ir");
const ir_runtime_1 = require("../src/ir-runtime");
const stdlib_1 = require("../src/stdlib");
const wasm_1 = require("../src/wasm");
const limits_1 = require("../src/runtime/limits");
const strings_1 = require("../src/runtime/strings");
function temp(t) { const d = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-application-')); t.after(() => (0, node_fs_1.rmSync)(d, { recursive: true, force: true })); return d; }
(0, node_test_1.test)('bounded file input: exact blank/CRLF/UTF-8/BOM/unterminated records at every chunk boundary; lookahead is idempotent', t => {
    const d = temp(t), p = (0, node_path_1.join)(d, 'input');
    for (const chunk of [1, 2, 3, 7, 32768])
        for (const [data, expect] of [['', []], ['\n', ['']], ['\r\n\n\uFEFF𐍈м\nlast\r', ['', '', '\uFEFF𐍈м', 'last\r']], ['abc', ['abc']], ['\n\r', ['', '\r']]]) {
            (0, node_fs_1.writeFileSync)(p, data);
            const fd = (0, node_fs_1.openSync)(p, 'r');
            try {
                const read = (0, input_1.makeLineReader)(fd, chunk);
                const seen = [];
                while (read.hasLine()) {
                    node_assert_1.strict.ok(read.hasLine());
                    seen.push(read());
                }
                node_assert_1.strict.equal(read.hasLine(), false);
                node_assert_1.strict.throws(read, /End of input/);
                node_assert_1.strict.deepEqual(seen, expect);
            }
            finally {
                (0, node_fs_1.closeSync)(fd);
            }
        }
});
(0, node_test_1.test)('input errors are not mistaken for EOF: strict UTF-8, max bytes, CR before LF, closed fd', t => {
    const p = (0, node_path_1.join)(temp(t), 'input');
    for (const [bytes, limit, expected] of [[Buffer.from('abc\n'), 3, 'abc'], [Buffer.from('a\r\n'), 1, /limit exceeded/], [Buffer.from([0xf0, 0x9f]), 4, /Invalid UTF-8/], [Buffer.from('abc'), 2, /limit exceeded/], [Buffer.from('\n'), 0, '']]) {
        for (const size of [1, 4]) {
            (0, node_fs_1.writeFileSync)(p, bytes);
            const fd = (0, node_fs_1.openSync)(p, 'r');
            try {
                const read = (0, input_1.makeLineReader)(fd, size, limit);
                node_assert_1.strict.ok(read.hasLine());
                if (typeof expected === 'string')
                    node_assert_1.strict.equal(read(), expected);
                else
                    node_assert_1.strict.throws(read, expected);
            }
            finally {
                (0, node_fs_1.closeSync)(fd);
            }
        }
    }
    (0, node_fs_1.writeFileSync)(p, 'x');
    const fd = (0, node_fs_1.openSync)(p, 'r'), r = (0, input_1.makeLineReader)(fd, 8);
    (0, node_fs_1.closeSync)(fd);
    node_assert_1.strict.throws(r.hasLine, /EBADF/);
});
(0, node_test_1.test)('namespaced find uses scalar indices, not UTF-16 offsets; old user function names remain usable', () => {
    const code = 'fn has_line():int{return 4;}fn main():int{return has_line()+text::find("🎥ё\\t","\\t");}';
    const p = (0, compiler_1.compile)(code), ir = (0, ir_1.lower)(p);
    node_assert_1.strict.equal((0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(() => { })), 6);
    node_assert_1.strict.equal((0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(() => { })), 6);
    node_assert_1.strict.equal((0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir), () => { }).runMain(), 6);
    for (const [text, needle, result] of [['abc', '', 0], ['', 'x', -1], ['A😀a😀', '😀', 1], ['😃tu', 'x', -1], ['🎥е́🎥', 'е́', 1], ['é', 'é', -1]])
        node_assert_1.strict.equal((0, strings_1.stringFind)(text, needle), result);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main():int{return text::find(1,"a");}'));
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main():int{return text::missing();}'));
});
(0, node_test_1.test)('acyclic nested records and enum payloads: same nominal identity, non-primitive result survives all runtimes', () => {
    const p = (0, compiler_1.compile)('struct Envelope{item:Payload;}enum Payload{Some(Frame);Empty;}struct Frame{n:int;}fn unwrap(e:Envelope):int{match(e.item){Payload.Some(f){return f.n;}Payload.Empty(){return 0;}}}fn main():int{let a=Envelope(Payload.Some(Frame(7)));let b=a;return unwrap(b)+unwrap(a);}'), ir = (0, ir_1.lower)(p);
    node_assert_1.strict.equal((0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(() => { })), 14);
    node_assert_1.strict.equal((0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(() => { })), 14);
    for (const controlFlow of ['structured', 'dispatch'])
        for (const integerArithmetic of ['inline', 'host'])
            node_assert_1.strict.equal((0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, { controlFlow, integerArithmetic }), () => { }).runMain(), 14);
    for (const s of ['struct A{x:B;}struct B{a:A;}', 'enum A{X(B);}struct B{a:A;}', 'enum A{X(B);}enum B{X(A);}', 'struct A{x:int_array;}', 'struct A{x:Missing;}', 'enum A{X(f64_array);}'])
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(s + 'fn main():int{return 0;}'));
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('struct A{x:int;}struct B{x:int;}enum E{Y(A);}fn main():int{let e=E.Y(B(1));return 0;}'));
});
(0, node_test_1.test)('lookahead checks runtime contract and cancellation; an input failure is never reported as EOF', () => {
    const l = { file: 'caller', line: 1, column: 1 };
    const b = new limits_1.ExecutionBudget();
    node_assert_1.strict.throws(() => b.inputAvailable(() => '', l), /lookahead unavailable/i);
    const boom = Object.assign(() => '', { hasLine: () => { throw new Error('device gone'); } });
    node_assert_1.strict.throws(() => b.inputAvailable(boom, l), /device gone/);
    const ac = new AbortController();
    let calls = 0;
    const r = Object.assign(() => '', { hasLine: () => { calls++; ac.abort(); return true; } });
    node_assert_1.strict.throws(() => new limits_1.ExecutionBudget({ signal: ac.signal }).inputAvailable(r, l), /cancel/i);
    node_assert_1.strict.equal(calls, 1);
    node_assert_1.strict.throws(() => new limits_1.ExecutionBudget({ signal: ac.signal }).inputAvailable(r, l), /cancel/i);
    node_assert_1.strict.equal(calls, 1);
    const p = (0, compiler_1.compile)('fn main():int{if(io::has_line()){return 1;}return 0;}'), ir = (0, ir_1.lower)(p);
    node_assert_1.strict.throws(() => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(() => { }, boom)), /device gone/);
    node_assert_1.strict.throws(() => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(() => { }, boom)), /device gone/);
    node_assert_1.strict.throws(() => (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir), () => { }, boom).runMain(), /device gone/);
});
(0, node_test_1.test)('real two-module frame report: CLI check, interpreter, wasm, independent portable package, native limitation, invalid input', t => {
    const d = temp(t), cli = (0, node_path_1.resolve)('dist/src/cli.js'), ex = (0, node_path_1.resolve)('examples/frame-report'), p = (0, node_path_1.join)(ex, 'main.mku'), file = (0, node_path_1.join)(ex, 'frames.tsv'), empty = (0, node_path_1.join)(d, 'empty');
    (0, node_fs_1.writeFileSync)(empty, '');
    const invoke = (args, cwd = d) => (0, node_child_process_1.spawnSync)(process.execPath, args, { encoding: 'utf8', cwd, timeout: 10000 });
    node_assert_1.strict.equal(JSON.parse(invoke([cli, 'check', '--json', p]).stdout).ok, true);
    const ok = (0, node_fs_1.readFileSync)((0, node_path_1.join)(ex, 'expected.txt'), 'utf8');
    for (const mode of ['run', 'wasm']) {
        const r = invoke([cli, mode, p, '--input', file]);
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, ok);
        node_assert_1.strict.match(invoke([cli, mode, p, '--input', empty]).stdout, /frames=0 rejected=0 slow=0 total_ms=0/);
        const non = invoke([cli, mode, p, '--input', d]);
        node_assert_1.strict.notEqual(non.status, 0);
        node_assert_1.strict.match(non.stderr, /regular file/);
        const missing = invoke([cli, mode, p, '--input', (0, node_path_1.join)(d, 'missing')]);
        node_assert_1.strict.notEqual(missing.status, 0);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)((0, node_path_1.join)(d, 'missing')));
    }
    const pkg = (0, node_path_1.join)(d, 'portable');
    const built = invoke([cli, 'build-wasm', p, pkg]);
    node_assert_1.strict.equal(built.status, 0, built.stderr);
    const packaged = invoke([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', file]);
    node_assert_1.strict.equal(packaged.status, 0, packaged.stderr);
    node_assert_1.strict.equal(packaged.stdout, ok);
    const bad = (0, node_path_1.join)(d, 'bad');
    (0, node_fs_1.writeFileSync)(bad, Buffer.from([0xff, 10]));
    const invalid = invoke([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', bad]);
    node_assert_1.strict.notEqual(invalid.status, 0);
    node_assert_1.strict.match(invalid.stderr, /Invalid UTF-8 input/);
    node_assert_1.strict.equal(invalid.stdout, '');
    const native = invoke([cli, 'build-native', p, 'main', (0, node_path_1.join)(d, 'native')]);
    node_assert_1.strict.notEqual(native.status, 0);
    node_assert_1.strict.match(native.stderr, /native|AOT/i);
});
(0, node_test_1.test)('default stdin never prefetches the next command: plain old reader and new peek, even when stdin is redirected', t => {
    const d = temp(t), cli = (0, node_path_1.resolve)('dist/src/cli.js'), p = (0, node_path_1.join)(d, 'p.mku'), file = (0, node_path_1.join)(d, 'shared');
    for (const peek of [false, true])
        for (const mode of ['run', 'wasm']) {
            (0, node_fs_1.writeFileSync)(p, 'fn main():int{' + (peek ? 'if(!io::has_line()){return 0;}' : '') + 'print(read_line());return 0;}');
            (0, node_fs_1.writeFileSync)(file, 'first\nkeep\n');
            const fd = (0, node_fs_1.openSync)(file, 'r');
            try {
                const r = (0, node_child_process_1.spawnSync)(process.execPath, [cli, mode, p], { encoding: 'utf8', stdio: [fd, 'pipe', 'pipe'] });
                node_assert_1.strict.equal(r.status, 0, r.stderr);
                node_assert_1.strict.equal(r.stdout, 'first\n');
                const out = Buffer.alloc(10);
                node_assert_1.strict.equal(out.subarray(0, (0, node_fs_1.readSync)(fd, out)).toString(), 'keep\n');
            }
            finally {
                (0, node_fs_1.closeSync)(fd);
            }
        }
});
(0, node_test_1.test)('nested values charge each allocation once; error location/budget and side effects match all three engines', () => {
    const source = 'struct Inner{n:int;}enum Outer{Ok(Inner);}fn main():int{let a=Outer.Ok(Inner(print(3)));let b=a;match(b){Outer.Ok(i){return i.n;}}}';
    const p = (0, compiler_1.compile)(source, 'nested-budget.mku'), ir = (0, ir_1.lower)(p);
    for (const maxAllocationBytes of [23, 47, 48]) {
        let reference;
        for (const impl of ['AST', 'IR', 'WASM']) {
            let out = '', result;
            const w = (x) => { out += x; }, o = { maxAllocationBytes };
            try {
                result = impl === 'AST' ? (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w), o) : impl === 'IR' ? (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w), o) : (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir), w, undefined, o).runMain();
            }
            catch (e) {
                result = e.message;
            }
            if (impl === 'AST')
                reference = result;
            else
                node_assert_1.strict.equal(result, reference);
            node_assert_1.strict.equal(out, '3\n');
            if (maxAllocationBytes === 48)
                node_assert_1.strict.equal(result, 3);
            else
                node_assert_1.strict.match(String(result), /nested-budget\.mku:1:.*allocation/i);
        }
    }
});
(0, node_test_1.test)('schema resolution is iterative for a long forward-declared record chain; cycle has a source location', () => {
    const n = 900;
    let text = '';
    for (let i = 0; i < n; i++)
        text += 'struct R' + i + '{v:' + (i === n - 1 ? 'int' : 'R' + (i + 1)) + ';}\n';
    node_assert_1.strict.doesNotThrow(() => (0, compiler_1.compile)(text + 'fn main():int{return 0;}', 'long.mku'));
    node_assert_1.strict.throws(() => (0, compiler_1.compile)(text.replace('v:int', 'v:R0') + 'fn main():int{return 0;}', 'cycle.mku'), /cycle\.mku:900:.*Recursive value declaration/);
});
