"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveNativeTarget = resolveNativeTarget;
exports.nativeCompilerCommand = nativeCompilerCommand;
exports.nativePackageOptionsFromEnv = nativePackageOptionsFromEnv;
exports.assertNativeBinaryHeader = assertNativeBinaryHeader;
exports.buildNative = buildNative;
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
const limits_1 = require("../runtime/limits");
const index_1 = require("./index");
const supportedTargets = ['darwin-arm64', 'darwin-x64', 'linux-x64'];
const common = ['-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O3', '-ffp-contract=off'];
const tail = ['-Werror=implicit-function-declaration', 'program.c', '-o', 'program'];
const targets = {
    'darwin-arm64': { platform: 'darwin', arch: 'arm64', compiler: '/usr/bin/clang', flags: [...common, '-arch', 'arm64', ...tail], format: 'mach-o' },
    'darwin-x64': { platform: 'darwin', arch: 'x64', compiler: '/usr/bin/clang', flags: [...common, '-arch', 'x86_64', ...tail], format: 'mach-o' },
    'linux-x64': { platform: 'linux', arch: 'x64', compiler: '/usr/bin/gcc', flags: [...common, '-m64', '-march=x86-64', '-mtune=generic', ...tail, '-lm'], format: 'elf' }
};
function isNativeTarget(value) {
    return typeof value === 'string' && supportedTargets.includes(value);
}
/** Resolve fixed targets only; cross-OS and unsupported hosts fail closed. */
function resolveNativeTarget(requested, platform = process.platform, arch = process.arch) {
    const host = platform + '-' + arch;
    if (!isNativeTarget(host))
        throw new Error('Experimental native AOT is supported on macOS arm64/x64 and Linux x64; unsupported host ' + host);
    if (requested === undefined)
        return host;
    if (!isNativeTarget(requested))
        throw new RangeError('VIBE_NATIVE_TARGET must be darwin-arm64, darwin-x64 or linux-x64');
    if (targets[requested].platform !== platform)
        throw new Error('Native cross-OS compilation is not supported: ' + host + ' -> ' + requested);
    return requested;
}
/** Under Rosetta, invoke the available native Apple toolchain rather than
 * trying to load an Intel libxcrun from an arm64-only CLT installation. */
function nativeCompilerCommand(target) {
    const spec = targets[target];
    if (spec.platform === 'darwin' && process.platform === 'darwin' && process.arch === 'x64') {
        const translated = (0, node_child_process_1.spawnSync)('/usr/sbin/sysctl', ['-in', 'sysctl.proc_translated'], {
            shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 1000, killSignal: 'SIGKILL', maxBuffer: 4096,
            env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' }
        });
        if (translated.status === 0 && translated.stdout.trim() === '1')
            return { path: '/usr/bin/arch', prefix: ['-arm64', spec.compiler] };
    }
    return { path: spec.compiler, prefix: [] };
}
function nativePackageOptionsFromEnv(env) {
    const base = (0, index_1.nativeBuildOptionsFromEnv)(env), option = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_NATIVE_TARGET');
    if (option === undefined)
        return base;
    const { name, value } = option;
    if (!isNativeTarget(value))
        throw new RangeError(name + ' must be darwin-arm64, darwin-x64 or linux-x64');
    return { ...base, target: value };
}
/** Validate the output's actual thin executable architecture, not a filename. */
function assertNativeBinaryHeader(header, target) {
    const spec = targets[target];
    if (spec.format === 'mach-o') {
        // MH_MAGIC_64 little-endian, CPU_TYPE_ARM64 or CPU_TYPE_X86_64, MH_EXECUTE.
        if (header.length < 32 || header.readUInt32LE(0) !== 0xfeedfacf ||
            header.readUInt32LE(4) !== (spec.arch === 'arm64' ? 0x0100000c : 0x01000007) ||
            header.readUInt32LE(12) !== 2)
            throw new Error('Native compiler output does not match ' + target + ' Mach-O executable');
    }
    else {
        // ELF64 little-endian x86-64, ET_EXEC or ET_DYN (PIE).
        if (header.length < 64 || header.readUInt32BE(0) !== 0x7f454c46 ||
            header[4] !== 2 || header[5] !== 1 || header[6] !== 1 ||
            (header.readUInt16LE(16) !== 2 && header.readUInt16LE(16) !== 3) ||
            header.readUInt16LE(18) !== 62 || header.readUInt32LE(20) !== 1 ||
            header.readUInt16LE(52) !== 64)
            throw new Error('Native compiler output does not match ' + target + ' ELF executable');
    }
}
function inspectNativeBinary(path, target) {
    const info = (0, node_fs_1.lstatSync)(path);
    if (!info.isFile() || (info.mode & 0o111) === 0)
        throw new Error('Native compiler output is not an executable regular file');
    const fd = (0, node_fs_1.openSync)(path, 'r');
    try {
        const st = (0, node_fs_1.fstatSync)(fd);
        if (!st.isFile() || st.ino !== info.ino || st.dev !== info.dev || st.size !== info.size)
            throw new Error('Native compiler output changed during verification');
        const header = Buffer.alloc(64);
        const count = (0, node_fs_1.readSync)(fd, header, 0, header.length, 0);
        assertNativeBinaryHeader(header.subarray(0, count), target);
        const hash = (0, node_crypto_1.createHash)('sha256'), chunk = Buffer.alloc(64 * 1024);
        let offset = 0;
        while (offset < st.size) {
            const n = (0, node_fs_1.readSync)(fd, chunk, 0, Math.min(chunk.length, st.size - offset), offset);
            if (!n)
                throw new Error('Native compiler output truncated during verification');
            hash.update(chunk.subarray(0, n));
            offset += n;
        }
        if ((0, node_fs_1.fstatSync)(fd).size !== st.size)
            throw new Error('Native compiler output changed during verification');
        return { bytes: st.size, sha256: hash.digest('hex') };
    }
    finally {
        (0, node_fs_1.closeSync)(fd);
    }
}
/** Experimental native compiler package. Existing directories are never modified. */
function buildNative(program, entryName, destination, options = {}) {
    const target = resolveNativeTarget(options.target), spec = targets[target];
    // Do all capability and size checks before touching the destination.
    const source = (0, index_1.emitNativeC)(program, entryName, options), dest = (0, node_path_1.resolve)(destination);
    const support = (0, node_path_1.resolve)(__dirname, '../../../support/native');
    (0, node_fs_1.mkdirSync)(dest);
    try {
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(dest, 'program.c'), source, { encoding: 'utf8', flag: 'wx' });
        (0, node_fs_1.copyFileSync)((0, node_path_1.resolve)(support, '../../LICENSE'), (0, node_path_1.join)(dest, 'MELLOKU-LICENSE.txt'));
        const supportFiles = options.entryABI === 'f64-array-v1' ? ['runtime.h', 'bulk-runtime.h', 'bulk-runner.h'] : options.entryABI === 'cli-output-v1' ? ['runtime.h', 'text-runtime.h', 'text-ops.h', 'text-v2-ops.h', 'text-two-way.h', 'stream-ops.h', 'data-types.h', 'data-ops.h', 'collections-types.h', 'collections-vec.h', 'collections-map.h', 'output-types.h', 'output-ops.h', 'output-runner.h'] : options.entryABI === 'cli-collections-v1' ? ['runtime.h', 'text-runtime.h', 'text-ops.h', 'text-v2-ops.h', 'text-two-way.h', 'stream-ops.h', 'data-types.h', 'data-ops.h', 'collections-types.h', 'collections-vec.h', 'collections-map.h', 'collections-runner.h'] : options.entryABI === 'cli-data-v1' ? ['runtime.h', 'text-runtime.h', 'text-ops.h', 'text-v2-ops.h', 'text-two-way.h', 'stream-ops.h', 'data-types.h', 'data-ops.h', 'data-runner.h'] : options.entryABI === 'cli-stream-v1' ? ['runtime.h', 'text-runtime.h', 'text-ops.h', 'text-v2-ops.h', 'text-two-way.h', 'stream-ops.h', 'stream-runner.h'] : options.entryABI === 'cli-text-v2' ? ['runtime.h', 'text-runtime.h', 'text-ops.h', 'text-v2-ops.h', 'text-two-way.h', 'text-v2-runner.h'] : options.entryABI === 'cli-text-v1' ? ['runtime.h', 'text-runtime.h', 'text-ops.h', 'text-runner.h'] : ['runtime.h', 'runner.h'];
        for (const file of supportFiles) {
            (0, node_fs_1.copyFileSync)((0, node_path_1.join)(support, file), (0, node_path_1.join)(dest, file));
        }
        const scratch = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)(dest, '.compile-'));
        try {
            // Fixed executable and argv only: no shell, user flags, paths to third-party
            // compilers or inherited include/loader overrides. Preserve existing
            // Apple clang flags; use GCC with an x86-64 baseline and -lm on Linux.
            const compilerEnv = { PATH: spec.platform === 'darwin' ? '/usr/bin:/bin:/usr/sbin:/sbin' : '/usr/bin:/bin', HOME: (0, node_os_1.homedir)(), LC_ALL: 'C', TMPDIR: scratch };
            const command = nativeCompilerCommand(target);
            const invoke = (argv) => (0, node_child_process_1.spawnSync)(command.path, [...command.prefix, ...argv], {
                cwd: dest, shell: false, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
                timeout: 30_000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, env: compilerEnv
            });
            const checked = (result) => {
                const prefix = 'Native ' + (spec.platform === 'darwin' ? 'clang' : 'gcc') + ' failed (' + target + '): ';
                if (result.error)
                    throw new Error(prefix + result.error.message);
                if (result.status !== 0)
                    throw new Error(prefix + (result.stderr?.trim() || ('exit ' + String(result.status ?? result.signal))));
                return result.stdout;
            };
            const version = checked(invoke(['--version'])).trim().split(/\r?\n/, 1)[0];
            if (!version)
                throw new Error('Native compiler did not report its version');
            checked(invoke(spec.flags));
            const binary = inspectNativeBinary((0, node_path_1.join)(dest, 'program'), target);
            const inputs = Object.fromEntries(['program.c', ...supportFiles].map(name => [name, (0, node_crypto_1.createHash)('sha256').update((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, name))).digest('hex')]));
            // Informational identity; not a signature or a general security attestation.
            const metadata = { formatVersion: 1, target, optimization: options.optimization ?? 'stock', ...(options.entryABI && options.entryABI !== 'int-v1' ? { entryABI: options.entryABI } : {}),
                compiler: { path: spec.compiler, version, argv: spec.flags, launcher: { path: command.path, prefix: command.prefix } }, binary: { format: spec.format, ...binary }, inputs };
            (0, node_fs_1.writeFileSync)((0, node_path_1.join)(dest, 'target.json'), JSON.stringify(metadata, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
        }
        finally {
            (0, node_fs_1.rmSync)(scratch, { recursive: true, force: true });
        }
    }
    catch (error) {
        (0, node_fs_1.rmSync)(dest, { recursive: true, force: true });
        throw error;
    }
}
