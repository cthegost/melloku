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
const guest_args_1 = require("../src/runtime/guest-args");
const run_options_1 = require("../src/run-options");
const output_1 = require("../src/output");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
function same(code, args, opts = {}, all = false) {
    const p = (0, compiler_1.compile)(code, 'args.mku'), ir = (0, ir_1.lower)(p);
    function capture(fn) { let out = ''; try {
        return { value: fn(x => out += x), out };
    }
    catch (e) {
        return { error: e.message, out };
    } }
    const ref = capture(w => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w, undefined, args), opts));
    node_assert_1.strict.deepEqual(capture(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w, undefined, args), opts)), ref);
    for (const integerArithmetic of ['host', 'inline'])
        for (const controlFlow of ['structured', 'dispatch']) {
            const a = (0, wasm_1.buildWasm)(ir, { integerArithmetic, controlFlow, ...(all ? { meter: 'inline', depth: 'inline', loop: 'proved' } : {}) });
            node_assert_1.strict.ok(WebAssembly.validate(a.bytes));
            node_assert_1.strict.deepEqual(capture(w => (0, wasm_1.createWasmRuntime)(a, w, undefined, opts, args).runMain()), ref);
        }
    return ref;
}
function temp(t) { const d = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-host-io-')); t.after(() => (0, node_fs_1.rmSync)(d, { recursive: true, force: true })); return d; }
function noTemps(dir) { node_assert_1.strict.ok(!(0, node_fs_1.readdirSync)(dir).some(f => f.startsWith('.melloku-output-'))); }
(0, node_test_1.test)('strict host argument count and UTF-8 bytes, snapshot not alias, empty/emoji values, no ambient args', () => {
    const loc = { file: 'host', line: 1, column: 1 }, b = new limits_1.ExecutionBudget();
    const args = ['', '😀', '--output', 'é'], copy = new guest_args_1.GuestArguments(args);
    args[0] = 'changed';
    node_assert_1.strict.equal(copy.count(loc, b), 4);
    node_assert_1.strict.equal(copy.get(0, loc, b), '');
    node_assert_1.strict.equal(copy.get(1, loc, b), '😀');
    node_assert_1.strict.equal(new guest_args_1.GuestArguments().count(loc, b), 0);
    node_assert_1.strict.equal((0, guest_args_1.snapshotGuestArgs)(Array(guest_args_1.MAX_GUEST_ARGS).fill('')).length, guest_args_1.MAX_GUEST_ARGS);
    node_assert_1.strict.throws(() => (0, guest_args_1.snapshotGuestArgs)(Array(guest_args_1.MAX_GUEST_ARGS + 1).fill('')), /count/);
    const large = '😀'.repeat(guest_args_1.MAX_GUEST_ARG_BYTES / 4);
    node_assert_1.strict.equal((0, guest_args_1.snapshotGuestArgs)([large])[0], large);
    node_assert_1.strict.throws(() => (0, guest_args_1.snapshotGuestArgs)([large, 'x']), /byte limit/);
    node_assert_1.strict.equal((0, guest_args_1.snapshotGuestArgs)(['a'.repeat(guest_args_1.MAX_GUEST_ARG_BYTES)])[0].length, guest_args_1.MAX_GUEST_ARG_BYTES);
    node_assert_1.strict.throws(() => (0, guest_args_1.snapshotGuestArgs)(['\ud800']), /Invalid Unicode/);
    node_assert_1.strict.throws(() => (0, guest_args_1.snapshotGuestArgs)(['\udc00']), /Invalid Unicode/);
});
(0, node_test_1.test)('host arguments only after delimiter: duplicate/missing flags rejected, literal option strings preserved', () => {
    node_assert_1.strict.deepEqual((0, run_options_1.parseRunOptions)(['--output', 'result', '--input', 'input', '--', '--output', 'other', '', '😀']), { input: 'input', output: 'result', guestArgs: ['--output', 'other', '', '😀'] });
    node_assert_1.strict.deepEqual((0, run_options_1.parseRunOptions)(['--', '--', '--input']), { input: undefined, output: undefined, guestArgs: ['--', '--input'] });
    for (const a of [['--input'], ['--output', '--'], ['--output', '--input'], ['--input', '--output'], ['--input', 'a', '--input', 'b'], ['--output', 'a', '--output', 'b'], ['other']])
        node_assert_1.strict.throws(() => (0, run_options_1.parseRunOptions)(a));
});
(0, node_test_1.test)('argument lookup AST/IR/WASM parity, exact allocation/output budgets, source errors and mixed map ABI', () => {
    const s = 'fn main():int {print(io::arg(0));print(io::arg(1));return io::arg_count();}';
    node_assert_1.strict.deepEqual(same(s, ['😀', ''], { maxAllocationBytes: 36, maxOutputBytes: 6 }, true), { value: 2, out: '😀\n\n' });
    node_assert_1.strict.match(same(s, ['😀', ''], { maxAllocationBytes: 35 }).error, /allocation limit/);
    node_assert_1.strict.match(same(s, ['😀', ''], { maxOutputBytes: 5 }).error, /output limit/);
    node_assert_1.strict.match(same(s, []).error, /argument index 0 out of bounds/);
    node_assert_1.strict.match(same('fn main():int{print(io::arg(-1));return 0;}', ['x']).error, /argument index -1/);
    node_assert_1.strict.deepEqual(same('fn main():int{return io::arg_count();}', []), { value: 0, out: '' });
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main():int{print(io::arg("x"));return 0;}'));
    const p = 'struct P{x:int;}fn main():int{let a=map::new<P>();map::set(a,io::arg(0),P(4));let b=vec::new<P>();vec::push(b,map::get(a,io::arg(0)));return vec::get(b,0).x;}';
    node_assert_1.strict.deepEqual(same(p, ['🎥'], {}, true), { value: 4, out: '' });
});
(0, node_test_1.test)('bounded UTF-8 writer completes across exact multibyte boundaries; preserves standard encoding', t => {
    const dir = temp(t), p = (0, node_path_1.join)(dir, 'direct'), fd = (0, node_fs_1.openSync)(p, 'wx', 0o600), s = 'a'.repeat(32767) + '😀' + 'ё'.repeat(20000) + '\ud800' + 'a'.repeat(65539) + '🎥\n';
    try {
        const writer = (0, output_1.makeBufferedOutput)(fd);
        writer.write(s);
        writer.write('');
        writer.write(s);
        writer.flush();
    }
    finally {
        (0, node_fs_1.closeSync)(fd);
    }
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(p), Buffer.from(s + s, 'utf8'));
});
(0, node_test_1.test)('output transaction does not overwrite existing or concurrent destination; no leftovers on traps, timeout and active cancel', t => {
    const dir = temp(t), dest = (0, node_path_1.join)(dir, 'done'), text = '😀'.repeat(12000) + '\n';
    let retained;
    (0, output_1.withOutput)(dest, undefined, w => { retained = w; w(text); });
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(dest, 'utf8'), text);
    node_assert_1.strict.throws(() => retained('late'), /Output writer closed/);
    if (process.platform !== 'win32')
        node_assert_1.strict.equal((0, node_fs_1.lstatSync)(dest).mode & 0o077, 0);
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(dest, undefined, w => w('bad')), /already exists/);
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(dest, 'utf8'), text);
    const missing = (0, node_path_1.join)(dir, 'never');
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(missing, undefined, w => { w(text); throw Error('trap'); }), /trap/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    noTemps(dir);
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(missing, { timeoutMs: 0 }, w => w('x')), /deadline/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    const ac = new AbortController();
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(missing, { signal: ac.signal }, w => { w(text); ac.abort(); }), /cancelled/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    const flag = new Int32Array(new SharedArrayBuffer(4));
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(missing, { cancelFlag: flag }, w => { w(text); Atomics.store(flag, 0, 1); }), /cancelled/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    noTemps(dir);
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(missing, undefined, w => { w(text); (0, node_fs_1.writeFileSync)(missing, 'competitor', { flag: 'wx' }); }), /already exists/);
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(missing, 'utf8'), 'competitor');
    noTemps(dir);
});
(0, node_test_1.test)('existing and newly created dangling/existing symlinks are never followed or overwritten at destination', t => {
    const dir = temp(t), source = (0, node_path_1.join)(dir, 'source'), link = (0, node_path_1.join)(dir, 'link'), other = (0, node_path_1.join)(dir, 'other'), race = (0, node_path_1.join)(dir, 'race');
    (0, node_fs_1.writeFileSync)(source, 'original');
    try {
        (0, node_fs_1.symlinkSync)(source, link);
    }
    catch (e) {
        if (process.platform === 'win32') {
            t.skip('symlink permission unavailable');
            return;
        }
        throw e;
    }
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(link, undefined, w => w('bad')), /already exists/);
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(source, 'utf8'), 'original');
    node_assert_1.strict.ok((0, node_fs_1.lstatSync)(link).isSymbolicLink());
    (0, node_fs_1.symlinkSync)(other, race);
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(race, undefined, w => w('bad')), /already exists/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(other));
    node_assert_1.strict.ok((0, node_fs_1.lstatSync)(race).isSymbolicLink());
    const competing = (0, node_path_1.join)(dir, 'new-link');
    node_assert_1.strict.throws(() => (0, output_1.withOutput)(competing, undefined, w => { w('bad'); (0, node_fs_1.symlinkSync)(other, competing); }), /already exists/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(other));
    node_assert_1.strict.ok((0, node_fs_1.lstatSync)(competing).isSymbolicLink());
    noTemps(dir);
});
(0, node_test_1.test)('real two-module filtered report: old stdout route, both flag orders, standalone package, existing output protected', t => {
    const dir = temp(t), cli = (0, node_path_1.resolve)('dist/src/cli.js'), root = (0, node_path_1.resolve)('examples/options-frame-report'), entry = (0, node_path_1.join)(root, 'main.mku'), data = (0, node_path_1.join)(root, 'frames.tsv'), pkg = (0, node_path_1.join)(dir, 'pkg'), expected = (0, node_fs_1.readFileSync)((0, node_path_1.join)(root, 'expected.txt'), 'utf8');
    const invoke = (args, extra = {}) => (0, node_child_process_1.spawnSync)(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 20000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MELLOKU_') && !k.startsWith('VIBE_'))), ...extra } });
    node_assert_1.strict.equal(JSON.parse(invoke([cli, 'check', '--json', entry]).stdout).ok, true);
    for (const mode of ['run', 'wasm']) {
        const plain = invoke([cli, mode, entry, '--input', data, '--', '20', '🎥 тест']);
        node_assert_1.strict.equal(plain.status, 0, plain.stderr);
        node_assert_1.strict.equal(plain.stdout, expected);
        const p = (0, node_path_1.join)(dir, mode), r = invoke([cli, mode, entry, '--output', p, '--input', data, '--', '20', '🎥 тест']);
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, '');
        node_assert_1.strict.equal(r.stderr, '');
        node_assert_1.strict.equal((0, node_fs_1.readFileSync)(p, 'utf8'), expected);
        const retry = invoke([cli, mode, entry, '--input', data, '--output', p]);
        node_assert_1.strict.notEqual(retry.status, 0);
        node_assert_1.strict.match(retry.stderr, /already exists/);
        node_assert_1.strict.equal((0, node_fs_1.readFileSync)(p, 'utf8'), expected);
    }
    const b = invoke([cli, 'build-wasm', entry, pkg]);
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    const file = (0, node_path_1.join)(dir, 'packaged');
    const r = invoke([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', data, '--output', file, '--', '20', '🎥 тест']);
    node_assert_1.strict.equal(r.status, 0, r.stderr);
    node_assert_1.strict.equal(r.stdout, '');
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(file, 'utf8'), expected);
    node_assert_1.strict.equal(invoke([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', data, '--', '20', '🎥 тест']).stdout, expected);
    const before = (0, node_fs_1.readFileSync)(data);
    node_assert_1.strict.notEqual(invoke([cli, 'run', entry, '--input', data, '--output', data]).status, 0);
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(data), before);
    noTemps(dir);
});
(0, node_test_1.test)('CLI argument separator grants no path, caps checked before execution, and output traps/limits do not commit', t => {
    const dir = temp(t), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.join)(dir, 'main.mku'), pkg = (0, node_path_1.join)(dir, 'pkg');
    const invoke = (args, extra = {}) => (0, node_child_process_1.spawnSync)(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 20000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MELLOKU_') && !k.startsWith('VIBE_'))), ...extra } });
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{print(io::arg_count());print(io::arg(0));print(io::arg(1));return 0;}');
    const notFile = (0, node_path_1.join)(dir, 'not-authorized');
    let r = invoke([cli, 'run', src, '--', '--output', notFile]);
    node_assert_1.strict.equal(r.status, 0, r.stderr);
    node_assert_1.strict.equal(r.stdout, '2\n--output\n' + notFile + '\n');
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(notFile));
    r = invoke([cli, 'run', src, '--output', notFile, '--', ...Array(guest_args_1.MAX_GUEST_ARGS + 1).fill('')]);
    node_assert_1.strict.equal(r.status, 2);
    node_assert_1.strict.match(r.stderr, /argument count/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(notFile));
    r = invoke([cli, 'wasm', src, '--output', notFile, '--', 'a'.repeat(guest_args_1.MAX_GUEST_ARG_BYTES + 1)]);
    node_assert_1.strict.equal(r.status, 2);
    node_assert_1.strict.match(r.stderr, /byte limit/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(notFile));
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{print(io::arg(0));return 0;}');
    let b = invoke([cli, 'build-wasm', src, pkg]);
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    for (const [name, args] of [['ast', [cli, 'run', src]], ['wasm', [cli, 'wasm', src]], ['packaged', [(0, node_path_1.join)(pkg, 'run.cjs')]]]) {
        const dest = (0, node_path_1.join)(dir, name);
        const e = invoke([...args, '--output', dest, '--', '😀'], { MELLOKU_MAX_OUTPUT_BYTES: '4' });
        node_assert_1.strict.notEqual(e.status, 0);
        node_assert_1.strict.match(e.stderr, /output limit/);
        node_assert_1.strict.equal(e.stdout, '');
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
        const m = invoke([...args, '--output', dest, '--', '😀'], { MELLOKU_MAX_ALLOCATION_BYTES: '19' });
        node_assert_1.strict.notEqual(m.status, 0);
        node_assert_1.strict.match(m.stderr, /allocation limit/);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
        const ok = invoke([...args, '--output', dest, '--', '😀'], { MELLOKU_MAX_OUTPUT_BYTES: '5', MELLOKU_MAX_ALLOCATION_BYTES: '20' });
        node_assert_1.strict.equal(ok.status, 0, ok.stderr);
        node_assert_1.strict.equal(ok.stdout, '');
        node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(dest), Buffer.from('😀\n'));
        const timeout = (0, node_path_1.join)(dir, name + '-timeout'), tr = invoke([...args, '--output', timeout, '--', 'x'], { MELLOKU_TIMEOUT_MS: '0' });
        node_assert_1.strict.notEqual(tr.status, 0);
        node_assert_1.strict.match(tr.stderr, /deadline/);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(timeout));
    }
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{print("one");return 1/0;}');
    const trapPkg = (0, node_path_1.join)(dir, 'trap-package');
    b = invoke([cli, 'build-wasm', src, trapPkg]);
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    for (const [name, args] of [['ast', [cli, 'run', src]], ['wasm', [cli, 'wasm', src]], ['packaged', [(0, node_path_1.join)(trapPkg, 'run.cjs')]]]) {
        const dest = (0, node_path_1.join)(dir, name + '-trap'), e = invoke([...args, '--output', dest]);
        node_assert_1.strict.notEqual(e.status, 0);
        node_assert_1.strict.match(e.stderr, /Division by zero/);
        node_assert_1.strict.equal(e.stdout, '');
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
        const legacy = invoke(args);
        node_assert_1.strict.notEqual(legacy.status, 0);
        node_assert_1.strict.equal(legacy.stdout, 'one\n');
        node_assert_1.strict.match(legacy.stderr, /Division by zero/);
        const fuel = invoke([...args, '--output', dest], { MELLOKU_MAX_STEPS: '1' });
        node_assert_1.strict.notEqual(fuel.status, 0);
        node_assert_1.strict.match(fuel.stderr, /step limit/);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    }
    noTemps(dir);
});
(0, node_test_1.test)('host flags are never guest args; bad UTF-8 cannot commit, native guest-argument ABI stays explicitly unsupported', t => {
    const dir = temp(t), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.join)(dir, 'main.mku'), bad = (0, node_path_1.join)(dir, 'bad'), dest = (0, node_path_1.join)(dir, 'never'), pkg = (0, node_path_1.join)(dir, 'pkg');
    const call = (args) => (0, node_child_process_1.spawnSync)(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 20000 });
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{print(io::arg_count());while(io::has_line()){print(read_line());}return 0;}');
    const empty = (0, node_path_1.join)(dir, 'empty');
    (0, node_fs_1.writeFileSync)(empty, '');
    const defaultRun = call([cli, 'run', src, '--input', empty]);
    node_assert_1.strict.equal(defaultRun.status, 0, defaultRun.stderr);
    node_assert_1.strict.equal(defaultRun.stdout, '0\n');
    (0, node_fs_1.writeFileSync)(bad, Buffer.from([97, 10, 0xff, 10]));
    for (const mode of ['run', 'wasm']) {
        const fail = call([cli, mode, src, '--input', bad, '--output', dest]);
        node_assert_1.strict.notEqual(fail.status, 0);
        node_assert_1.strict.match(fail.stderr, /Invalid UTF-8 input/);
        node_assert_1.strict.equal(fail.stdout, '');
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
        noTemps(dir);
    }
    const b = call([cli, 'build-wasm', src, pkg]);
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    const fail = call([(0, node_path_1.join)(pkg, 'run.cjs'), '--input', bad, '--output', dest]);
    node_assert_1.strict.notEqual(fail.status, 0);
    node_assert_1.strict.match(fail.stderr, /Invalid UTF-8 input/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    noTemps(dir);
    const cap = call([(0, node_path_1.join)(pkg, 'run.cjs'), '--output', dest, '--', ...Array(guest_args_1.MAX_GUEST_ARGS + 1).fill('')]);
    node_assert_1.strict.notEqual(cap.status, 0);
    node_assert_1.strict.match(cap.stderr, /argument count/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{return io::arg_count();}');
    const native = (0, node_path_1.join)(dir, 'native'), r = call([cli, 'build-native', src, 'main', native]);
    node_assert_1.strict.notEqual(r.status, 0);
    node_assert_1.strict.match(r.stderr, /guest arguments.*native AOT/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(native));
});
