"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const package_1 = require("../src/native/package");
const supported = (process.platform === 'darwin' && (process.arch === 'arm64' || process.arch === 'x64')) ||
    (process.platform === 'linux' && process.arch === 'x64');
const compiler = process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang';
const skip = !supported ? 'Unsupported native host' : !(0, node_fs_1.existsSync)(compiler) ? 'System native compiler unavailable' : false;
const program = (0, ir_1.lower)((0, compiler_1.compile)('fn work(n:int):int { return n*2+1; } fn main():int{return 0;}', 'target.vibe'));
const cli = (0, node_path_1.resolve)(__dirname, '../src/cli.js');
function temp(t) { const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-target-')); t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true })); return root; }
function sha(buffer) { return (0, node_crypto_1.createHash)('sha256').update(buffer).digest('hex'); }
function exec(path, args, cwd, env = process.env) {
    const r = (0, node_child_process_1.spawnSync)(path, args, { cwd, env, encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024, shell: false });
    node_assert_1.strict.ifError(r.error);
    node_assert_1.strict.equal(r.signal, null);
    return r;
}
(0, node_test_1.test)('Native targets choose only fixed supported hosts and reject arbitrary/cross-OS targets', () => {
    node_assert_1.strict.equal((0, package_1.resolveNativeTarget)(undefined, 'darwin', 'arm64'), 'darwin-arm64');
    node_assert_1.strict.equal((0, package_1.resolveNativeTarget)(undefined, 'darwin', 'x64'), 'darwin-x64');
    node_assert_1.strict.equal((0, package_1.resolveNativeTarget)(undefined, 'linux', 'x64'), 'linux-x64');
    node_assert_1.strict.equal((0, package_1.resolveNativeTarget)('darwin-x64', 'darwin', 'arm64'), 'darwin-x64');
    node_assert_1.strict.equal((0, package_1.resolveNativeTarget)('darwin-arm64', 'darwin', 'x64'), 'darwin-arm64');
    for (const [platform, arch] of [['win32', 'x64'], ['linux', 'arm64'], ['linux', 'ia32'], ['darwin', 'ia32']])
        node_assert_1.strict.throws(() => (0, package_1.resolveNativeTarget)(undefined, platform, arch), /unsupported host/i);
    node_assert_1.strict.throws(() => (0, package_1.resolveNativeTarget)('linux-x64', 'darwin', 'arm64'), /cross-OS/i);
    node_assert_1.strict.throws(() => (0, package_1.resolveNativeTarget)('darwin-x64', 'linux', 'x64'), /cross-OS/i);
    for (const value of ['', 'win32-x64', 'linux-arm64', 'darwin-x86_64', '-arch arm64', '__proto__', 'x64; echo no', null, 7]) {
        node_assert_1.strict.throws(() => (0, package_1.resolveNativeTarget)(value, 'linux', 'x64'), /VIBE_NATIVE_TARGET/);
    }
    node_assert_1.strict.deepEqual((0, package_1.nativePackageOptionsFromEnv)({}), {});
    node_assert_1.strict.deepEqual((0, package_1.nativePackageOptionsFromEnv)({ VIBE_NATIVE_OPTIMIZATION: 's1', VIBE_NATIVE_TARGET: 'linux-x64' }), { optimization: 's1', target: 'linux-x64' });
    node_assert_1.strict.throws(() => (0, package_1.nativePackageOptionsFromEnv)({ VIBE_NATIVE_TARGET: 'unsupported' }), /VIBE_NATIVE_TARGET/);
});
(0, node_test_1.test)('Executable header check rejects wrong magic, bitness, endianness, architecture and type', () => {
    const mach = (cpu) => { const b = Buffer.alloc(64); b.writeUInt32LE(0xfeedfacf, 0); b.writeUInt32LE(cpu, 4); b.writeUInt32LE(2, 12); return b; };
    const arm = mach(0x0100000c), intel = mach(0x01000007);
    node_assert_1.strict.doesNotThrow(() => (0, package_1.assertNativeBinaryHeader)(arm, 'darwin-arm64'));
    node_assert_1.strict.doesNotThrow(() => (0, package_1.assertNativeBinaryHeader)(intel, 'darwin-x64'));
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(intel, 'darwin-arm64'), /Mach-O/);
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(arm, 'darwin-x64'), /Mach-O/);
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(arm.subarray(0, 20), 'darwin-arm64'), /Mach-O/);
    const object = Buffer.from(arm);
    object.writeUInt32LE(1, 12);
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(object, 'darwin-arm64'), /Mach-O/);
    const elf = Buffer.alloc(64);
    elf.writeUInt32BE(0x7f454c46, 0);
    elf[4] = 2;
    elf[5] = 1;
    elf[6] = 1;
    elf.writeUInt16LE(3, 16);
    elf.writeUInt16LE(62, 18);
    elf.writeUInt32LE(1, 20);
    elf.writeUInt16LE(64, 52);
    node_assert_1.strict.doesNotThrow(() => (0, package_1.assertNativeBinaryHeader)(elf, 'linux-x64'));
    const regular = Buffer.from(elf);
    regular.writeUInt16LE(2, 16);
    node_assert_1.strict.doesNotThrow(() => (0, package_1.assertNativeBinaryHeader)(regular, 'linux-x64'));
    for (const [offset, value] of [[0, 0], [4, 1], [5, 2], [6, 0], [16, 1], [18, 183], [20, 0], [52, 0]]) {
        const bad = Buffer.from(elf);
        bad[offset] = value;
        node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(bad, 'linux-x64'), /ELF/);
    }
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(elf.subarray(0, 32), 'linux-x64'), /ELF/);
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(arm, 'linux-x64'), /ELF/);
    node_assert_1.strict.throws(() => (0, package_1.assertNativeBinaryHeader)(elf, 'darwin-x64'), /Mach-O/);
});
(0, node_test_1.test)('Native default and explicit host packages use actual verified architecture and exact metadata', { skip, timeout: 60000 }, t => {
    const root = temp(t), target = (0, package_1.resolveNativeTarget)();
    for (const optimization of ['stock', 's1']) {
        const dest = (0, node_path_1.join)(root, optimization);
        (0, package_1.buildNative)(program, 'work', dest, optimization === 'stock' ? {} : { target, optimization });
        const binary = (0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program'));
        (0, package_1.assertNativeBinaryHeader)(binary.subarray(0, 64), target);
        const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'target.json'), 'utf8'));
        node_assert_1.strict.equal(meta.formatVersion, 1);
        node_assert_1.strict.equal(meta.target, target);
        node_assert_1.strict.equal(meta.optimization, optimization);
        node_assert_1.strict.equal(meta.compiler.path, compiler);
        node_assert_1.strict.deepEqual(meta.compiler.launcher, (0, package_1.nativeCompilerCommand)(target));
        node_assert_1.strict.equal(typeof meta.compiler.version, 'string');
        node_assert_1.strict.ok(meta.compiler.version.length > 0);
        node_assert_1.strict.equal(meta.binary.format, process.platform === 'darwin' ? 'mach-o' : 'elf');
        node_assert_1.strict.equal(meta.binary.bytes, binary.length);
        node_assert_1.strict.equal(meta.binary.sha256, sha(binary));
        for (const n of ['program.c', 'runtime.h', 'runner.h'])
            node_assert_1.strict.equal(meta.inputs[n], sha((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, n))));
        node_assert_1.strict.deepEqual((0, node_fs_1.readdirSync)(dest).sort(), ['MELLOKU-LICENSE.txt', 'program', 'program.c', 'runner.h', 'runtime.h', 'target.json']);
        if (target === 'linux-x64')
            node_assert_1.strict.equal(meta.compiler.argv.at(-1), '-lm');
        else
            node_assert_1.strict.ok(meta.compiler.argv.includes(target === 'darwin-arm64' ? 'arm64' : 'x86_64'));
        const r = exec((0, node_path_1.join)(dest, 'program'), ['run', '20'], dest);
        node_assert_1.strict.equal(r.status, 0);
        node_assert_1.strict.equal(r.stdout, 'RESULT 41\n');
    }
});
(0, node_test_1.test)('Native target CLI ignores caller compiler and include/loader overrides, invalid target leaves no destination', { skip, timeout: 60000 }, t => {
    const root = temp(t), src = (0, node_path_1.join)(root, 'hello.vibe'), dest = (0, node_path_1.join)(root, 'actual');
    (0, node_fs_1.writeFileSync)(src, 'fn work(n:int):int{return n*2+1;} fn main():int{return 0;}');
    const target = (0, package_1.resolveNativeTarget)();
    const env = { ...process.env, VIBE_NATIVE_TARGET: target, VIBE_NATIVE_OPTIMIZATION: 's1', CC: '/nonexistent/compiler',
        CFLAGS: '-DBROKEN', CPPFLAGS: '-include /nonexistent/file', C_INCLUDE_PATH: '/nonexistent/path', CPATH: '/nonexistent/path', COMPILER_PATH: '/nonexistent/path',
        LIBRARY_PATH: '/nonexistent/path', GCC_EXEC_PREFIX: '/nonexistent/path/', SDKROOT: '/nonexistent/sdk', PATH: '/nonexistent/path' };
    const r = exec(process.execPath, [cli, 'build-native', src, 'work', dest], root, env);
    node_assert_1.strict.equal(r.status, 0, r.stderr);
    node_assert_1.strict.equal(JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'target.json'), 'utf8')).target, target);
    node_assert_1.strict.equal(exec((0, node_path_1.join)(dest, 'program'), ['run', '20'], dest).stdout, 'RESULT 41\n');
    const invalidOut = (0, node_path_1.join)(root, 'invalid');
    const bad = exec(process.execPath, [cli, 'build-native', src, 'work', invalidOut], root, { ...env, VIBE_NATIVE_TARGET: '../../bin/sh' });
    node_assert_1.strict.equal(bad.status, 1);
    node_assert_1.strict.match(bad.stderr, /VIBE_NATIVE_TARGET/);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(invalidOut), false);
    const foreign = process.platform === 'linux' ? 'darwin-x64' : 'linux-x64';
    node_assert_1.strict.throws(() => (0, package_1.buildNative)(program, 'work', invalidOut, { target: foreign }), /cross-OS/i);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(invalidOut), false);
});
(0, node_test_1.test)('Native Mac explicit other 64-bit target creates correctly typed thin binary', {
    skip: process.platform !== 'darwin' || !supported || !(0, node_fs_1.existsSync)('/usr/bin/clang') ? 'macOS compiler only' : false,
    timeout: 60000
}, t => {
    // Do not launch an unsupported architecture/install Rosetta. Other-arch runtime
    // is tested separately by running the same test suite under an actual x64 Node.
    const root = temp(t), target = process.arch === 'arm64' ? 'darwin-x64' : 'darwin-arm64';
    const dest = (0, node_path_1.join)(root, 'other');
    (0, package_1.buildNative)(program, 'work', dest, { target, optimization: 's1' });
    const binary = (0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program'));
    (0, package_1.assertNativeBinaryHeader)(binary.subarray(0, 64), target);
    node_assert_1.strict.equal(JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'target.json'), 'utf8')).target, target);
});
