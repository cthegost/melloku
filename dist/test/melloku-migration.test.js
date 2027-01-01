"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_crypto_1 = require("node:crypto");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const limits_1 = require("../src/runtime/limits");
const wasm_1 = require("../src/wasm");
const native_1 = require("../src/native");
const package_1 = require("../src/native/package");
const cli = (0, node_path_1.resolve)('dist/src/cli.js');
const bench = (0, node_path_1.resolve)('benchmarks/run.cjs');
function ownEnv(extra = {}) {
    const env = { ...process.env };
    for (const key of Object.keys(env))
        if (/^(VIBE|MELLOKU)_/.test(key))
            delete env[key];
    return { ...env, ...extra };
}
function run(args, env = {}) { return (0, node_child_process_1.spawnSync)(process.execPath, args, { encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024, env: ownEnv(env) }); }
function ok(r) { node_assert_1.strict.ifError(r.error); node_assert_1.strict.equal(r.signal, null); node_assert_1.strict.equal(r.status, 0, r.stderr); return r.stdout; }
function temp(t) { const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-compat-')); t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true })); return root; }
(0, node_test_1.test)('Melloku package uses same local CLI as legacy VIBE, with unchanged lock and old inputs', () => {
    const pkg = JSON.parse((0, node_fs_1.readFileSync)('package.json', 'utf8'));
    const lock = JSON.parse((0, node_fs_1.readFileSync)('package-lock.json', 'utf8'));
    node_assert_1.strict.equal(pkg.name, 'melloku');
    node_assert_1.strict.equal(pkg.private, true);
    node_assert_1.strict.equal(pkg.version, '0.2.1-dev.18');
    node_assert_1.strict.equal(pkg.scripts.melloku, 'node dist/src/cli.js');
    node_assert_1.strict.equal(pkg.scripts.vibe, pkg.scripts.melloku);
    node_assert_1.strict.equal(lock.name, pkg.name);
    node_assert_1.strict.equal(lock.packages['']?.name, pkg.name);
    node_assert_1.strict.equal(lock.version, pkg.version);
    node_assert_1.strict.match(ok(run([cli, 'help'])), /Melloku[\s\S]*Usage: melloku/);
    node_assert_1.strict.match(ok(run([cli, 'help'])), /npm run vibe/);
    for (const command of ['run', 'wasm'])
        node_assert_1.strict.equal(ok(run([cli, command, 'examples/hello.mku'])), 'Hello, Melloku!\n');
    node_assert_1.strict.equal(ok(run([cli, 'examples/hello.mku'])), 'Hello, Melloku!\n');
    node_assert_1.strict.equal(ok(run([cli, 'run', 'examples/gcd.vibe'])), '21\n');
});
(0, node_test_1.test)('Exact mixed-extension imports work both ways; duplicate symbols and missing exact paths are not hidden', t => {
    const root = temp(t);
    const newMain = (0, node_path_1.join)(root, 'new.mku'), oldMain = (0, node_path_1.join)(root, 'old.vibe'), legacy = (0, node_path_1.join)(root, 'same.vibe'), modern = (0, node_path_1.join)(root, 'same.mku');
    (0, node_fs_1.writeFileSync)(legacy, 'import "extra.mku"; fn answer():int{return extra()+1;}');
    (0, node_fs_1.writeFileSync)((0, node_path_1.join)(root, 'extra.mku'), 'fn extra():int{return 41;}');
    (0, node_fs_1.writeFileSync)(modern, 'fn answer():int{return 7;}');
    (0, node_fs_1.writeFileSync)(newMain, 'import "same.vibe"; fn main():int {print(answer());return 0;}');
    (0, node_fs_1.writeFileSync)(oldMain, 'import "same.mku"; fn main():int {print(answer());return 0;}');
    for (const mode of ['run', 'wasm']) {
        node_assert_1.strict.equal(ok(run([cli, mode, newMain])), '42\n');
        node_assert_1.strict.equal(ok(run([cli, mode, oldMain])), '7\n');
    }
    (0, node_fs_1.writeFileSync)(newMain, 'import "same.mku"; import "same.vibe"; fn main():int{return 0;}');
    const duplicate = run([cli, 'check', newMain]);
    node_assert_1.strict.equal(duplicate.status, 1);
    node_assert_1.strict.match(duplicate.stderr, /same\.vibe:1:\d+: Duplicate function 'answer'/);
    (0, node_fs_1.writeFileSync)((0, node_path_1.join)(root, 'only.vibe'), 'fn legacy():int{return 1;}');
    (0, node_fs_1.writeFileSync)(newMain, 'import "only.mku"; fn main():int{return 0;}');
    const missing = run([cli, 'check', newMain]);
    node_assert_1.strict.equal(missing.status, 1);
    node_assert_1.strict.match(missing.stderr, /new\.mku:1:8: Cannot read import .*only\.mku/);
    (0, node_fs_1.writeFileSync)(oldMain, 'fn main():int{return 1/0;}');
    const oldError = run([cli, 'run', oldMain]);
    node_assert_1.strict.equal(oldError.status, 1);
    node_assert_1.strict.match(oldError.stderr, /old\.vibe:1:23: Division by zero/);
});
const specs = [
    ['MAX_STEPS', '6', '7', limits_1.executionOptionsFromEnv],
    ['MAX_ALLOCATION_BYTES', '16', '17', limits_1.executionOptionsFromEnv],
    ['MAX_OUTPUT_BYTES', '3', '4', limits_1.executionOptionsFromEnv],
    ['TIMEOUT_MS', '0', '1', limits_1.executionOptionsFromEnv],
    ['WASM_ARITHMETIC', 'host', 'inline', wasm_1.wasmBuildOptionsFromEnv],
    ['NATIVE_OPTIMIZATION', 's1', 'stock', native_1.nativeBuildOptionsFromEnv],
    ['NATIVE_TARGET', 'linux-x64', 'darwin-x64', package_1.nativePackageOptionsFromEnv],
];
for (const [suffix, good, other, parse] of specs)
    (0, node_test_1.test)(`Melloku environment alias ${suffix} preserves old options and rejects conflicts`, () => {
        const legacy = 'VIBE_' + suffix, modern = 'MELLOKU_' + suffix;
        const previous = parse({ [legacy]: good });
        node_assert_1.strict.deepEqual(parse({ [modern]: good }), previous);
        node_assert_1.strict.deepEqual(parse({ [legacy]: good, [modern]: good }), previous);
        node_assert_1.strict.deepEqual(parse({ [legacy]: undefined, [modern]: undefined }), parse({}));
        node_assert_1.strict.throws(() => parse({ [legacy]: good, [modern]: other }), error => error instanceof RangeError && error.message.includes(legacy) && error.message.includes(modern));
        for (const name of [legacy, modern])
            for (const value of ['not-valid', ''])
                node_assert_1.strict.throws(() => parse({ [name]: value }), error => error instanceof RangeError && error.message.includes(name));
    });
(0, node_test_1.test)('Benchmark aliases preserve both names and historical defaults for defined empty values', () => {
    for (const suffix of ['BENCH_ENGINE', 'BENCH_SAMPLES']) {
        const old = `VIBE_${suffix}`, modern = `MELLOKU_${suffix}`;
        for (const value of ['', suffix === 'BENCH_ENGINE' ? 'ast' : '1']) {
            node_assert_1.strict.deepEqual((0, limits_1.readMellokuEnvironment)({ [old]: value }, old), { name: old, value });
            node_assert_1.strict.deepEqual((0, limits_1.readMellokuEnvironment)({ [modern]: value }, old), { name: modern, value });
            node_assert_1.strict.deepEqual((0, limits_1.readMellokuEnvironment)({ [old]: value, [modern]: value }, old), { name: modern, value });
        }
        node_assert_1.strict.equal((0, limits_1.readMellokuEnvironment)({}, old), undefined);
        const conflict = run([bench], { [old]: 'a', [modern]: 'b' });
        node_assert_1.strict.notEqual(conflict.status, 0);
        node_assert_1.strict.match(conflict.stderr, new RegExp(`${modern} and ${old}`));
    }
    for (const names of [['VIBE_BENCH_ENGINE', 'VIBE_BENCH_SAMPLES'], ['MELLOKU_BENCH_ENGINE', 'MELLOKU_BENCH_SAMPLES']]) {
        const [engine, count] = names;
        const report = JSON.parse(ok(run([bench], { [engine]: '', [count]: '1' })));
        node_assert_1.strict.equal(report.engine, 'ast');
        node_assert_1.strict.equal(report.samples, 1);
        node_assert_1.strict.equal(report.workloads.arithmetic?.expected, 448872);
        for (const [name, value] of [[engine, 'invalid'], [count, '0']]) {
            const invalid = run([bench], { [name]: value });
            node_assert_1.strict.notEqual(invalid.status, 0);
            node_assert_1.strict.match(invalid.stderr, new RegExp(name));
        }
    }
});
(0, node_test_1.test)('Old/new CLI limit and WASM build aliases match; new portable package runs without source and rejects conflicts', t => {
    const root = temp(t), src = (0, node_path_1.join)(root, 'new.mku');
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{print(42);return 0;}');
    for (const mode of ['run', 'wasm']) {
        const legacy = run([cli, mode, src], { VIBE_MAX_STEPS: '0' }), newer = run([cli, mode, src], { MELLOKU_MAX_STEPS: '0' });
        node_assert_1.strict.equal(legacy.status, 1);
        node_assert_1.strict.equal(newer.status, legacy.status);
        node_assert_1.strict.equal(newer.stdout, legacy.stdout);
        node_assert_1.strict.equal(newer.stderr, legacy.stderr);
        node_assert_1.strict.match(newer.stderr, /Execution step limit exceeded/);
        const conflict = run([cli, mode, src], { VIBE_MAX_STEPS: '1', MELLOKU_MAX_STEPS: '2' });
        node_assert_1.strict.equal(conflict.status, 1);
        node_assert_1.strict.equal(conflict.stdout, '');
        node_assert_1.strict.match(conflict.stderr, /MELLOKU_MAX_STEPS and VIBE_MAX_STEPS/);
    }
    const old = (0, node_path_1.join)(root, 'old'), modern = (0, node_path_1.join)(root, 'new'), bad = (0, node_path_1.join)(root, 'bad');
    ok(run([cli, 'build-wasm', src, old], { VIBE_WASM_ARITHMETIC: 'host' }));
    ok(run([cli, 'build-wasm', src, modern], { MELLOKU_WASM_ARITHMETIC: 'host' }));
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)((0, node_path_1.join)(old, 'program.wasm')), (0, node_fs_1.readFileSync)((0, node_path_1.join)(modern, 'program.wasm')));
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)((0, node_path_1.join)(old, 'program.json')), (0, node_fs_1.readFileSync)((0, node_path_1.join)(modern, 'program.json')));
    const conflict = run([cli, 'build-wasm', src, bad], { VIBE_WASM_ARITHMETIC: 'host', MELLOKU_WASM_ARITHMETIC: 'inline' });
    node_assert_1.strict.equal(conflict.status, 1);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(bad), false);
    (0, node_fs_1.rmSync)(src);
    for (const dir of [old, modern]) {
        const launch = (0, node_path_1.join)(dir, 'run.cjs');
        node_assert_1.strict.equal(ok(run([launch], { MELLOKU_MAX_STEPS: '2' })), '42\n');
        node_assert_1.strict.equal(ok(run([launch], { VIBE_MAX_STEPS: '2' })), '42\n');
        const collision = run([launch], { MELLOKU_MAX_OUTPUT_BYTES: '2', VIBE_MAX_OUTPUT_BYTES: '3' });
        node_assert_1.strict.equal(collision.status, 1);
        node_assert_1.strict.equal(collision.stdout, '');
        node_assert_1.strict.match(collision.stderr, /MELLOKU_MAX_OUTPUT_BYTES and VIBE_MAX_OUTPUT_BYTES/);
    }
});
(0, node_test_1.test)('Frozen metered VIBE ABI v1 runs with new host, new artifact identical and runs with frozen old host', t => {
    const frozen = JSON.parse((0, node_fs_1.readFileSync)('test/fixtures/melloku-legacy-v1.json', 'utf8'));
    const old = { ...frozen.artifact, bytes: new Uint8Array(Buffer.from(frozen.artifact.bytes, 'base64')) };
    const ir = (0, ir_1.lower)((0, compiler_1.compile)(frozen.source, frozen.file));
    const current = (0, wasm_1.buildWasm)(ir);
    node_assert_1.strict.deepEqual(current, old);
    const mod = new WebAssembly.Module(current.bytes);
    node_assert_1.strict.ok(WebAssembly.Module.imports(mod).every(item => item.module === 'vibe'));
    node_assert_1.strict.ok(WebAssembly.Module.imports(mod).some(item => item.name === 'step_v1'));
    node_assert_1.strict.deepEqual(WebAssembly.Module.exports(mod).map(x => x.name), ['main', 'vibe_work', 'vibe_main']);
    const root = temp(t);
    for (const file of ['wasm/host.js', 'runtime/limits.js', 'runtime/conversion.js', 'runtime/strings.js', 'runtime/int-array.js', 'compiler/diagnostics.js']) {
        const value = frozen.hostFiles[file];
        node_assert_1.strict.equal(typeof value, 'string');
        const dest = (0, node_path_1.join)(root, file);
        (0, node_fs_1.mkdirSync)((0, node_path_1.dirname)(dest), { recursive: true });
        (0, node_fs_1.writeFileSync)(dest, value);
    }
    const previous = require((0, node_path_1.join)(root, 'wasm/host.js'));
    for (const [create, artifact] of [[wasm_1.createWasmRuntime, old], [previous.createWasmRuntime, current]]) {
        let output = '';
        const vm = create(artifact, s => { output += s; });
        node_assert_1.strict.equal(vm.runMain(), 0);
        node_assert_1.strict.equal(output, 'Привет, мир!\n42\n');
        node_assert_1.strict.equal(vm.callInt('work', [2, 3]), 5);
        node_assert_1.strict.throws(() => vm.callInt('work', [9007199254740991, 1]), /legacy\.vibe|legacy-abi\.vibe:1:\d+: Integer overflow/);
    }
    // Source path, IR and options identical: retain exact generated C and ABI.
    for (const optimization of ['stock', 's1'])
        node_assert_1.strict.equal((0, node_crypto_1.createHash)('sha256').update((0, native_1.emitNativeC)(ir, 'work', { optimization })).digest('hex'), frozen.nativeSHA[optimization]);
});
const nativeSupported = (process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch) && (0, node_fs_1.existsSync)('/usr/bin/clang')) || (process.platform === 'linux' && process.arch === 'x64' && (0, node_fs_1.existsSync)('/usr/bin/gcc'));
(0, node_test_1.test)('Melloku native target and S1 aliases produce the same package inputs and executable results as VIBE', { skip: nativeSupported ? false : 'Unverified native host/toolchain', timeout: 60000 }, t => {
    const root = temp(t), source = (0, node_path_1.join)(root, 'work.mku'), target = process.platform + '-' + process.arch;
    (0, node_fs_1.writeFileSync)(source, 'fn work(n:int):int{return n*2+1;} fn main():int{return 0;}');
    const old = (0, node_path_1.join)(root, 'old'), modern = (0, node_path_1.join)(root, 'modern');
    ok(run([cli, 'build-native', source, 'work', old], { VIBE_NATIVE_TARGET: target, VIBE_NATIVE_OPTIMIZATION: 's1' }));
    ok(run([cli, 'build-native', source, 'work', modern], { MELLOKU_NATIVE_TARGET: target, MELLOKU_NATIVE_OPTIMIZATION: 's1' }));
    const metadata = (root) => JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(root, 'target.json'), 'utf8'));
    const a = metadata(old), b = metadata(modern);
    node_assert_1.strict.equal(a.formatVersion, 1);
    node_assert_1.strict.equal(a.target, target);
    node_assert_1.strict.equal(a.optimization, 's1');
    node_assert_1.strict.equal(b.target, target);
    node_assert_1.strict.deepEqual(a.inputs, b.inputs);
    for (const dir of [old, modern]) {
        const r = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dir, 'program'), ['run', '--', '20'], { encoding: 'utf8', timeout: 5000 });
        node_assert_1.strict.ifError(r.error);
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, 'RESULT 41\n');
    }
    const dest = (0, node_path_1.join)(root, 'collision');
    const conflict = run([cli, 'build-native', source, 'work', dest], { VIBE_NATIVE_OPTIMIZATION: 'stock', MELLOKU_NATIVE_OPTIMIZATION: 's1' });
    node_assert_1.strict.equal(conflict.status, 1);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(dest), false);
});
