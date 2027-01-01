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
const guest_args_1 = require("../src/runtime/guest-args");
const supported = (process.platform === 'darwin' && (process.arch === 'arm64' || process.arch === 'x64')) ||
    (process.platform === 'linux' && process.arch === 'x64');
const skip = !supported ? 'Unsupported native host' : !(0, node_fs_1.existsSync)(process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang') ? 'System native compiler unavailable' : false;
const cli = (0, node_path_1.resolve)(__dirname, '../src/cli.js');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MELLOKU_') && !k.startsWith('VIBE_')));
function temp(t) { const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-cli-text-')); t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true })); return root; }
function invoke(path, args, cwd, extra = {}) {
    const r = (0, node_child_process_1.spawnSync)(path, args, { cwd, env: { ...cleanEnv, ...extra }, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024, shell: false });
    node_assert_1.strict.ifError(r.error);
    node_assert_1.strict.equal(r.signal, null);
    return r;
}
function command(args, options = {}) {
    const flags = [];
    for (const [key, flag] of [['maxSteps', '--fuel'], ['maxAllocationBytes', '--allocation'], ['maxOutputBytes', '--output'], ['timeoutMs', '--timeout-ms']]) {
        if (options[key] !== undefined)
            flags.push(flag, String(options[key]));
    }
    if (options.cancel)
        flags.push('--cancel');
    return ['run', ...flags, '--', ...args];
}
function fixture(root, name, source, file = (0, node_path_1.join)(root, name + '.mku')) {
    (0, node_fs_1.writeFileSync)(file, source);
    const pkg = (0, node_path_1.join)(root, name), b = invoke(process.execPath, [cli, 'build-native', file, 'main', pkg], root, { MELLOKU_NATIVE_ABI: 'cli-text-v1' });
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(pkg, 'target.json'), 'utf8'));
    node_assert_1.strict.equal(meta.entryABI, 'cli-text-v1');
    node_assert_1.strict.equal(meta.optimization, 'stock');
    const program = (0, compiler_1.compile)(source, file), ir = (0, ir_1.lower)(program);
    const wasm = [...['host', 'inline']].flatMap(integerArithmetic => ['structured', 'dispatch'].map(controlFlow => (0, wasm_1.buildWasm)(ir, { integerArithmetic, controlFlow })));
    const bin = (0, node_path_1.join)(pkg, 'program');
    function differential(args, options = {}) {
        const { cancel, ...limits } = options, opts = { ...limits, ...(cancel ? { signal: AbortSignal.abort() } : {}) };
        function capture(f) {
            let output = '';
            try {
                f(x => output += x);
                return { output, error: null };
            }
            catch (e) {
                return { output, error: e.message };
            }
        }
        const expected = capture(w => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(w, undefined, args), opts));
        node_assert_1.strict.deepEqual(capture(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w, undefined, args), opts)), expected);
        for (const a of wasm)
            node_assert_1.strict.deepEqual(capture(w => (0, wasm_1.createWasmRuntime)(a, w, undefined, opts, args).runMain()), expected);
        const r = invoke(bin, command(args, options), root);
        node_assert_1.strict.deepEqual({ output: r.stdout, error: r.status === 0 ? null : r.stderr.trimEnd() }, expected, `${name} (args: ${args.map(s => s.slice(0, 40)).join(',')}, limits: ${JSON.stringify(options)})`);
        if (expected.error)
            node_assert_1.strict.equal(r.status, 1);
        else {
            node_assert_1.strict.equal(r.status, 0);
            node_assert_1.strict.equal(r.stderr, '');
        }
        return expected;
    }
    return { bin, differential };
}
(0, node_test_1.test)('Native cli-text frame audit: identical actionable reports across AST, IR, WASM and packaged native', { skip, timeout: 60000 }, t => {
    const root = temp(t), source = (0, node_fs_1.readFileSync)((0, node_path_1.resolve)(__dirname, '../../examples/argv-frame-audit.mku'), 'utf8'), f = fixture(root, 'frame-audit', source);
    const report = ['clip', '🎬 Сцена А', 'threshold_ms', '16', 'frames', '4', 'slow', '2', 'peak_ms', '23', 'mean_ms', '15', 'skipped', '1', 'rejected', '3', 'action', 'investigate slow frames', ''].join('\n');
    const args = ['16', '🎬 Сцена А', '12', '23', 'пропуск', '17', '9', '-1', '1.5', '600001'];
    node_assert_1.strict.deepEqual(f.differential(args), { output: report, error: null });
    const run = invoke(f.bin, command(['16', '--output', '0', '16']), root);
    node_assert_1.strict.equal(run.status, 0, run.stderr);
    node_assert_1.strict.match(run.stdout, /clip\n--output\n/);
    node_assert_1.strict.match(run.stdout, /within budget\n$/);
    node_assert_1.strict.ok(!run.stdout.includes('RESULT '));
    node_assert_1.strict.match(f.differential(['16', 'пусто', 'пропуск', 'x']).output, /collect frame samples\n$/);
    node_assert_1.strict.match(f.differential(['0', 'x']).output, /invalid threshold/);
    node_assert_1.strict.match(f.differential([]).output, /usage:/);
});
(0, node_test_1.test)('Native cli-text values are length-delimited: Unicode scalars, contents, NUL, percent, integer parsing and bool/int output', { skip, timeout: 60000 }, t => {
    const root = temp(t);
    const source = 'fn id(s:string):string{return s;} fn main():int {let a=id(io::arg(0));let b=io::arg(1);print(a);print(string_length(a));print(a==b);print(a!=b);print(a=="🎬");print("A\0B%");print(string_length("A\0B%"));print("A\0B"=="A");print(is_int(a));if(is_int(a)){print(parse_int(a));}return 0;}';
    const f = fixture(root, 'strings', source);
    for (const args of [['🎬', '🎬'], ['é', 'é'], ['é', 'é'], ['A😀е́', 'A😀е́'], ['', ''], ['--output', '--output'], ['%n %s', '%n %s'], ['\n\t', '\n'], ['-0', '0'], ['000000009007199254740991', ''], ['-9007199254740991', ''], ['9007199254740992', ''], ['-9007199254740992', ''], ['+1', ''], [' 1', ''], ['１２', ''], ['-', '']]) {
        const result = f.differential(args);
        node_assert_1.strict.equal(result.error, null);
        node_assert_1.strict.ok(result.output.includes('A\0B%\n4\nfalse\n'));
    }
    node_assert_1.strict.match(f.differential(['🎬', '🎬']).output, /^🎬\n1\ntrue\nfalse\ntrue\n/);
    node_assert_1.strict.match(f.differential(['é', 'é']).output, /^é\n1\nfalse\ntrue\n/);
    node_assert_1.strict.match(f.differential(['-0', '0']).output, /true\n0\n$/);
    const parser = fixture(root, 'parse', 'fn main():int {print(parse_int(io::arg(0)));return 0;}');
    for (const [s, msg] of [['+1', 'Invalid integer format'], ['1\n', 'Invalid integer format'], ['9007199254740992', 'Integer out of range'], ['-9007199254740992', 'Integer out of range']])
        node_assert_1.strict.ok(parser.differential([s]).error?.includes(msg));
});
(0, node_test_1.test)('Native cli-text per-use UTF-16 allocation, UTF-8 output and exact fuel; no partial failing line', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'limits', 'fn main():int {print(io::arg(0));print(io::arg(1));return 0;}');
    node_assert_1.strict.deepEqual(f.differential(['😀', ''], { maxAllocationBytes: 36, maxOutputBytes: 6 }), { output: '😀\n\n', error: null });
    for (const [maxAllocationBytes, output] of [[19, ''], [20, '😀\n'], [35, '😀\n'], [36, '😀\n\n']])
        node_assert_1.strict.equal(f.differential(['😀', ''], { maxAllocationBytes }).output, output);
    for (const [maxOutputBytes, output] of [[0, ''], [4, ''], [5, '😀\n'], [6, '😀\n\n']])
        node_assert_1.strict.equal(f.differential(['😀', ''], { maxOutputBytes }).output, output);
    for (let maxSteps = 0; maxSteps <= 4; maxSteps++)
        f.differential(['😀', ''], { maxSteps });
    node_assert_1.strict.match(f.differential(['x']).error, /argument index 1 out of bounds/);
    node_assert_1.strict.match(f.differential([], {}).error, /argument index 0 out of bounds/);
    node_assert_1.strict.match(f.differential(['x', 'y'], { cancel: true }).error, /cancelled/);
    node_assert_1.strict.match(f.differential(['x', 'y'], { timeoutMs: 0 }).error, /deadline/);
    const repeat = fixture(root, 'repeat', 'fn main():int {let a=io::arg(0);let b=io::arg(0);print(a==b);return 0;}');
    node_assert_1.strict.match(repeat.differential(['😀'], { maxAllocationBytes: 39 }).error, /allocation limit/);
    node_assert_1.strict.deepEqual(repeat.differential(['😀'], { maxAllocationBytes: 40 }), { output: 'true\n', error: null });
    const negative = fixture(root, 'negative', 'fn main():int{return string_length(io::arg(-1));}');
    node_assert_1.strict.match(negative.differential(['x']).error, /argument index -1 out of bounds/);
});
(0, node_test_1.test)('Native cli-text guest caps apply before execution, and options are not guest arguments', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'caps', 'fn main():int {print(io::arg_count());if(io::arg_count()>0){print(string_length(io::arg(0)));}return 0;}');
    const bytes = '😀'.repeat(guest_args_1.MAX_GUEST_ARG_BYTES / 4);
    node_assert_1.strict.deepEqual(f.differential([bytes]), { output: '1\n16384\n', error: null });
    node_assert_1.strict.deepEqual(f.differential(Array(guest_args_1.MAX_GUEST_ARGS).fill('')), { output: '128\n0\n', error: null });
    node_assert_1.strict.deepEqual(f.differential(['--allocation', '--', '--cancel']), { output: '3\n12\n', error: null });
    for (const [args, msg] of [[Array(guest_args_1.MAX_GUEST_ARGS + 1).fill(''), /argument count/i], [[bytes, 'x'], /byte limit/i], [['a'.repeat(guest_args_1.MAX_GUEST_ARG_BYTES + 1)], /byte limit/i]]) {
        const r = invoke(f.bin, command(args), root);
        node_assert_1.strict.notEqual(r.status, 0);
        node_assert_1.strict.equal(r.stdout, '');
        node_assert_1.strict.match(r.stderr, msg);
    }
    for (const flags of [['--fuel'], ['--fuel', '-1'], ['--timeout-ms', 'abc'], ['--bad']]) {
        const r = invoke(f.bin, ['run', ...flags, '--'], root);
        node_assert_1.strict.notEqual(r.status, 0);
        node_assert_1.strict.equal(r.stdout, '');
    }
});
(0, node_test_1.test)('Native cli-text remains opt-in and rejects unsupported capabilities before writing a package', { skip, timeout: 60000 }, t => {
    const root = temp(t), src = (0, node_path_1.join)(root, 'source.mku');
    function reject(source, name, env = { MELLOKU_NATIVE_ABI: 'cli-text-v1' }, entry = 'main') {
        (0, node_fs_1.writeFileSync)(src, source);
        const dest = (0, node_path_1.join)(root, name), r = invoke(process.execPath, [cli, 'build-native', src, entry, dest], root, env);
        node_assert_1.strict.notEqual(r.status, 0, r.stdout);
        node_assert_1.strict.ok(r.stderr);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    }
    reject('fn main():int{return io::arg_count();}', 'default', {});
    reject('fn main():int{return io::arg_count();}', 's1', { MELLOKU_NATIVE_ABI: 'cli-text-v1', MELLOKU_NATIVE_OPTIMIZATION: 's1' });
    reject('fn main():int{return io::arg_count();}', 'conflict', { MELLOKU_NATIVE_ABI: 'cli-text-v1', VIBE_NATIVE_ABI: 'int-v1' });
    reject('fn main():int{print("a"+"b");return 0;}', 'concat');
    reject('fn main():int{print(string_slice("ab",0,1));return 0;}', 'slice');
    reject('fn main():int{print(read_line());return 0;}', 'read');
    reject('fn main():int{if(io::has_line()){return 1;}return 0;}', 'lookahead');
    reject('struct R{x:int;}fn main():int{let a=R(5);return a.x;}', 'record');
    reject('fn helper(n:int):int{return n;}fn main():int{return 0;}', 'params', undefined, 'helper');
    reject('fn helper():bool{return true;}fn main():int{return 0;}', 'return-type', undefined, 'helper');
});
(0, node_test_1.test)('Native cli-text rejects malformed POSIX argv before the guest can print', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'raw', 'fn main():int {print("entered");print(io::arg(0));return 0;}');
    // Node encodes JS strings as UTF-8 before exec. A tiny POSIX test driver is
    // needed to exercise actual invalid bytes without relying on a shell locale.
    const driver = (0, node_path_1.join)(root, 'raw-argv.c'), exe = (0, node_path_1.join)(root, 'raw-argv');
    (0, node_fs_1.writeFileSync)(driver, `#include <unistd.h>
int main(int argc,char **argv){
  const char *args[]={"\\x80","\\xc0\\x80","\\xed\\xa0\\x80","\\xf4\\x90\\x80\\x80","\\xf0\\x9f"};
  if(argc!=3||argv[2][0]<'0'||argv[2][0]>'4')return 10;
  execl(argv[1],argv[1],"run","--",args[argv[2][0]-'0'],(char *)0);
  return 11;
}`);
    const built = invoke(process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang', ['-std=c17', driver, '-o', exe], root);
    node_assert_1.strict.equal(built.status, 0, built.stderr);
    for (let i = 0; i < 5; i++) {
        const r = invoke(exe, [f.bin, String(i)], root);
        node_assert_1.strict.equal(r.status, 1);
        node_assert_1.strict.equal(r.stdout, '');
        node_assert_1.strict.match(r.stderr, /Invalid Unicode scalar in guest argument/);
    }
});
