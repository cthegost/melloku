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
const input_1 = require("../src/input");
const supported = (process.platform === 'darwin' && (process.arch === 'arm64' || process.arch === 'x64')) ||
    (process.platform === 'linux' && process.arch === 'x64');
const skip = !supported ? 'Unsupported native host' : !(0, node_fs_1.existsSync)(process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang') ? 'System native compiler unavailable' : false;
const cli = (0, node_path_1.resolve)(__dirname, '../src/cli.js');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MELLOKU_') && !k.startsWith('VIBE_')));
function temp(t) { const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-cli-stream-v1-')); t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true })); return root; }
function invoke(path, args, cwd, extra = {}) {
    // Pass a real descriptor so a fast child that intentionally ignores stdin
    // cannot race Node's write to an input pipe (EPIPE). Verify the shared
    // file offset did not move: the native CLI must not read ambient stdin.
    const sentinel = Buffer.from('unguarded stdin\n'), input = (0, node_path_1.join)(cwd, 'unused-stdin.txt');
    (0, node_fs_1.writeFileSync)(input, sentinel);
    const fd = (0, node_fs_1.openSync)(input, 'r');
    try {
        const r = (0, node_child_process_1.spawnSync)(path, args, { cwd, env: { ...cleanEnv, ...extra }, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024, shell: false, stdio: [fd, 'pipe', 'pipe'] });
        node_assert_1.strict.ifError(r.error);
        node_assert_1.strict.equal(r.signal, null);
        const rest = Buffer.alloc(sentinel.length);
        node_assert_1.strict.equal((0, node_fs_1.readSync)(fd, rest), sentinel.length);
        node_assert_1.strict.deepEqual(rest, sentinel);
        return r;
    }
    finally {
        (0, node_fs_1.closeSync)(fd);
    }
}
function command(file, args, options = {}) {
    const flags = [];
    for (const [key, flag] of [['maxSteps', '--fuel'], ['maxAllocationBytes', '--allocation'], ['maxOutputBytes', '--output'], ['timeoutMs', '--timeout-ms']]) {
        if (options[key] !== undefined)
            flags.push(flag, String(options[key]));
    }
    if (options.cancel)
        flags.push('--cancel');
    if (file !== undefined)
        flags.push('--input', file);
    return ['run', ...flags, '--', ...args];
}
function fixture(root, name, source, file = (0, node_path_1.join)(root, name + '.mku')) {
    (0, node_fs_1.writeFileSync)(file, source);
    const pkg = (0, node_path_1.join)(root, name), b = invoke(process.execPath, [cli, 'build-native', file, 'main', pkg], root, { MELLOKU_NATIVE_ABI: 'cli-stream-v1' });
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(pkg, 'target.json'), 'utf8'));
    node_assert_1.strict.equal(meta.entryABI, 'cli-stream-v1');
    node_assert_1.strict.equal(meta.optimization, 'stock');
    const program = (0, compiler_1.compile)(source, file), ir = (0, ir_1.lower)(program);
    const wasm = [...['host', 'inline']].flatMap(integerArithmetic => ['structured', 'dispatch'].map(controlFlow => (0, wasm_1.buildWasm)(ir, { integerArithmetic, controlFlow })));
    const bin = (0, node_path_1.join)(pkg, 'program');
    function differential(input, args = [], options = {}) {
        const inputPath = input === undefined ? undefined : (0, node_path_1.join)(root, 'input');
        if (inputPath !== undefined)
            (0, node_fs_1.writeFileSync)(inputPath, input);
        const { cancel, ...limits } = options, opts = { ...limits, ...(cancel ? { signal: AbortSignal.abort() } : {}) };
        function capture(f) {
            let output = '';
            const fd = inputPath === undefined ? undefined : (0, node_fs_1.openSync)(inputPath, 'r');
            try {
                f(x => output += x, fd === undefined ? undefined : (0, input_1.makeLineReader)(fd, 32768));
                return { output, error: null };
            }
            catch (e) {
                return { output, error: e.message };
            }
            finally {
                if (fd !== undefined)
                    (0, node_fs_1.closeSync)(fd);
            }
        }
        const expected = capture((w, r) => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(w, r, args), opts));
        node_assert_1.strict.deepEqual(capture((w, r) => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w, r, args), opts)), expected);
        for (const a of wasm)
            node_assert_1.strict.deepEqual(capture((w, r) => (0, wasm_1.createWasmRuntime)(a, w, r, opts, args).runMain()), expected);
        const r = invoke(bin, command(inputPath, args, options), root);
        node_assert_1.strict.deepEqual({ output: r.stdout, error: r.status === 0 ? null : r.stderr.trimEnd() }, expected, name);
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
(0, node_test_1.test)('Native cli-stream: blank records, CRLF, BOM, NUL, Unicode and repeated lookahead', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'echo', 'fn main():int {while(io::has_line()){if(!io::has_line()){return 17;}print(read_line());}print(io::has_line());print(io::has_line());return 0;}');
    for (const [input, output] of [['', 'false\nfalse\n'], ['\n', '\nfalse\nfalse\n'], ['abc', 'abc\nfalse\nfalse\n'], ['a\r\n\n\ufeff𐍈м\nlast\r', 'a\n\n\ufeff𐍈м\nlast\r\nfalse\nfalse\n'], ['\n\r', '\n\r\nfalse\nfalse\n'], ['A\0👩🏻‍💻éא\n', 'A\0👩🏻‍💻éא\nfalse\nfalse\n']])
        node_assert_1.strict.deepEqual(f.differential(input), { output, error: null });
});
(0, node_test_1.test)('Native cli-stream: split multibyte and CRLF across buffer boundaries; exact 1MiB raw line limit', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'boundary', 'fn main():int{while(io::has_line()){let text=read_line();print(string_length(text));print(string_slice(text,string_length(text)-1,string_length(text)));}return 0;}');
    for (const prefix of [16381, 16382, 16383, 16384, 32765, 32766, 32767, 32768, 32769, 65535, 65536])
        node_assert_1.strict.deepEqual(f.differential('x'.repeat(prefix) + '😀\r\n'), { output: `${prefix + 1}\n😀\n`, error: null });
    const cap = 1024 * 1024;
    node_assert_1.strict.deepEqual(f.differential('a'.repeat(cap) + '\n'), { output: `${cap}\na\n`, error: null });
    node_assert_1.strict.deepEqual(f.differential('a'.repeat(cap - 1) + '\r\n'), { output: `${cap - 1}\na\n`, error: null });
    node_assert_1.strict.deepEqual(f.differential('a'.repeat(cap)), { output: `${cap}\na\n`, error: null });
    for (const input of ['a'.repeat(cap + 1), 'a'.repeat(cap) + '\r\n']) {
        const observed = f.differential(input);
        node_assert_1.strict.equal(observed.output, '');
        node_assert_1.strict.match(observed.error, /Input line byte limit exceeded/);
    }
});
(0, node_test_1.test)('Native cli-stream: invalid UTF8 and EOF are errors at source location, after prior effects only', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'read-two', 'fn main():int{print(read_line());print(io::has_line());print(read_line());return 0;}');
    const prefix = Buffer.from('first\n');
    node_assert_1.strict.match(f.differential('first\n').error, /End of input$/);
    for (const malformed of [[0x80], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xf0, 0x9f], [0xe2, 0x82, 0x0a]]) {
        const observed = f.differential(Buffer.concat([prefix, Buffer.from(malformed)]));
        node_assert_1.strict.equal(observed.output, 'first\ntrue\n');
        node_assert_1.strict.match(observed.error, /Invalid UTF-8 input$/);
    }
    const noPeek = fixture(root, 'no-peek', 'fn main():int{print(read_line());return 0;}');
    node_assert_1.strict.match(noPeek.differential('').error, /End of input$/);
    node_assert_1.strict.match(noPeek.differential(undefined).error, /Input is unavailable$/);
    const peek = fixture(root, 'peek', 'fn main():int{print(io::has_line());return 0;}');
    node_assert_1.strict.match(peek.differential(undefined).error, /Input lookahead unavailable$/);
});
(0, node_test_1.test)('Native cli-stream: logical budget, output bytes, fuel and pre-cancel exactly match portable engines', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'budget', 'fn main():int{if(io::has_line()){let a=read_line();let b=read_line();print(a);print(b);}return 0;}');
    const input = '😀א\n\n';
    node_assert_1.strict.deepEqual(f.differential(input, [], { maxAllocationBytes: 38, maxOutputBytes: 8 }), { output: '😀א\n\n', error: null });
    node_assert_1.strict.match(f.differential(input, [], { maxAllocationBytes: 37 }).error, /allocation limit exceeded/i);
    node_assert_1.strict.match(f.differential(input, [], { maxOutputBytes: 7 }).error, /output limit exceeded/i);
    for (const options of [{ maxSteps: 0 }, { maxSteps: 1 }, { maxSteps: 2 }, { cancel: true }, { timeoutMs: 0 }]) {
        const r = f.differential(input, [], options);
        node_assert_1.strict.equal(r.output, '');
        node_assert_1.strict.ok(r.error);
    }
});
(0, node_test_1.test)('Native cli-stream: immutable older file-line handles and nested slices survive many buffer refills', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'retain', 'fn main():int{let first=read_line();let left=string_slice(first,0,2);let right=string_slice(first,2,string_length(first));let last="";let count=0;while(io::has_line()){last=read_line();count=count+1;}print(count);print(first);print(left+right);print(last+io::arg(0));return 0;}');
    const line = 'Я😀a'.repeat(100), input = 'я😀𐍈é\n' + (line + '\r\n').repeat(4000) + 'tail\n';
    node_assert_1.strict.deepEqual(f.differential(input, ['!']), { output: '4001\nя😀𐍈é\nя😀𐍈é\ntail!\n', error: null });
});
(0, node_test_1.test)('Native cli-stream: host-only file capability, regular file and size checks, no guest side effects on invalid grant', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'host', 'fn main():int{print("entered");print(io::arg_count());if(io::has_line()){print(read_line());}return 0;}');
    const input = (0, node_path_1.join)(root, 'file');
    (0, node_fs_1.writeFileSync)(input, 'ok\n');
    const run = (args) => invoke(f.bin, args, root);
    const mustRefuse = (args) => { const r = run(args); node_assert_1.strict.notEqual(r.status, 0); node_assert_1.strict.equal(r.stdout, ''); node_assert_1.strict.ok(r.stderr); };
    node_assert_1.strict.equal(run(command(input, ['--input', 'foo'])).stdout, 'entered\n2\nok\n');
    mustRefuse(['run', '--input', input, '--input', input, '--']);
    mustRefuse(['run', '--input']);
    mustRefuse(command((0, node_path_1.join)(root, 'missing'), []));
    mustRefuse(command(root, []));
    const fifo = (0, node_path_1.join)(root, 'fifo');
    const made = (0, node_child_process_1.spawnSync)('/usr/bin/mkfifo', [fifo]);
    node_assert_1.strict.equal(made.status, 0, made.stderr?.toString());
    mustRefuse(command(fifo, []));
    const cap = 64 * 1024 * 1024;
    const big = (0, node_path_1.join)(root, 'large');
    (0, node_fs_1.writeFileSync)(big, 'ok\n');
    (0, node_fs_1.truncateSync)(big, cap + 1);
    mustRefuse(command(big, []));
    (0, node_fs_1.truncateSync)(big, cap);
    node_assert_1.strict.equal(run(command(big, [])).stdout, 'entered\n0\nok\n');
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(input, 'utf8'), 'ok\n');
});
(0, node_test_1.test)('Native cli-stream: old modes reject input calls before package creation, new mode remains stock-only', { skip, timeout: 60000 }, t => {
    const root = temp(t), src = (0, node_path_1.join)(root, 'src.mku');
    (0, node_fs_1.writeFileSync)(src, 'fn main():int{if(io::has_line()){print(read_line());}return 0;}');
    for (const [name, env] of [['default', {}], ['v1', { MELLOKU_NATIVE_ABI: 'cli-text-v1' }], ['v2', { MELLOKU_NATIVE_ABI: 'cli-text-v2' }], ['s1', { MELLOKU_NATIVE_ABI: 'cli-stream-v1', MELLOKU_NATIVE_OPTIMIZATION: 's1' }]]) {
        const dest = (0, node_path_1.join)(root, name), r = invoke(process.execPath, [cli, 'build-native', src, 'main', dest], root, env);
        node_assert_1.strict.notEqual(r.status, 0);
        node_assert_1.strict.ok(r.stderr);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    }
});
