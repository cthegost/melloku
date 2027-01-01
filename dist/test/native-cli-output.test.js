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
const linuxSkip = skip || process.platform !== 'linux';
const cli = (0, node_path_1.resolve)(__dirname, '../src/cli.js');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MELLOKU_') && !k.startsWith('VIBE_')));
function temp(t) { const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-cli-output-v1-')); t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true })); return root; }
function invoke(path, args, cwd, extra = {}) {
    const sentinel = Buffer.from('unguarded stdin\n'), input = (0, node_path_1.join)(cwd, 'unused-stdin.txt');
    (0, node_fs_1.writeFileSync)(input, sentinel);
    const fd = (0, node_fs_1.openSync)(input, 'r');
    try {
        const r = (0, node_child_process_1.spawnSync)(path, args, { cwd, env: { ...cleanEnv, ...extra }, encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024, shell: false, stdio: [fd, 'pipe', 'pipe'] });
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
function fixture(root, name, source, abi = 'cli-output-v1') {
    const file = (0, node_path_1.join)(root, name + '.mku'), pkg = (0, node_path_1.join)(root, name);
    (0, node_fs_1.writeFileSync)(file, source);
    const b = invoke(process.execPath, [cli, 'build-native', file, 'main', pkg], root, { MELLOKU_NATIVE_ABI: abi });
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(pkg, 'target.json'), 'utf8'));
    node_assert_1.strict.equal(meta.entryABI, abi);
    node_assert_1.strict.equal(meta.optimization, 'stock');
    return { pkg, bin: (0, node_path_1.join)(pkg, 'program'), program: (0, compiler_1.compile)(source, file) };
}
function invokeNative(bin, root, flags = [], args = [], mode = 'run') {
    return invoke(bin, [mode, ...flags, '--', ...args], root);
}
function entries(root) { return (0, node_fs_1.readdirSync)(root).sort(); }
function ok(result, stdout = '') {
    node_assert_1.strict.equal(result.status, 0, result.stderr);
    node_assert_1.strict.equal(result.stderr, '');
    node_assert_1.strict.equal(result.stdout, stdout);
}
function failed(result, pattern) {
    node_assert_1.strict.notEqual(result.status, 0);
    node_assert_1.strict.equal(result.stdout, '');
    node_assert_1.strict.ok(result.stderr);
    if (pattern)
        node_assert_1.strict.match(result.stderr, pattern);
}
(0, node_test_1.test)('Native output: exact UTF-8 bytes vs AST/IR/four WASM modes across the 32KiB stage boundary; nonzero main result commits', { skip, timeout: 60000 }, t => {
    const root = temp(t);
    const f = fixture(root, 'print', `
    struct R{text:string;count:int;flag:bool;}
    fn main():int {print("");print("a\u0000b😀");print(-9007199254740991);
      print(false);print(true);print(io::arg(0));
      while(io::has_line()){let row=R(read_line(),4,true);print(row.text);print(row.count);print(row.flag);}
      return -73;}
  `);
    const data = (0, node_path_1.join)(root, 'input.txt');
    const raw = 'a'.repeat(32767) + '😀\u0000Ж\n' + '漢😀'.repeat(11000) + '\n' + 'tail';
    (0, node_fs_1.writeFileSync)(data, raw);
    const ir = (0, ir_1.lower)(f.program), args = ['שלום😀'];
    function capture(fn) {
        let out = '';
        const fd = (0, node_fs_1.openSync)(data, 'r');
        try {
            const value = fn(s => out += s, (0, input_1.makeLineReader)(fd, 32768));
            return { value, out };
        }
        finally {
            (0, node_fs_1.closeSync)(fd);
        }
    }
    const ref = capture((w, r) => (0, runtime_1.run)(f.program, (0, stdlib_1.standardLibrary)(w, r, args)));
    node_assert_1.strict.equal(ref.value, -73);
    node_assert_1.strict.deepEqual(capture((w, r) => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w, r, args))), ref);
    for (const integerArithmetic of ['host', 'inline'])
        for (const controlFlow of ['structured', 'dispatch']) {
            const artifact = (0, wasm_1.buildWasm)(ir, { integerArithmetic, controlFlow });
            node_assert_1.strict.deepEqual(capture((w, r) => (0, wasm_1.createWasmRuntime)(artifact, w, r, undefined, args).runMain()), ref);
        }
    const expected = Buffer.from(ref.out, 'utf8');
    const target = (0, node_path_1.join)(root, 'saved ü 😀.txt'), before = entries(root);
    ok(invokeNative(f.bin, root, ['--input', data, '--output-file', target, '--output', String(expected.length)], args));
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(target), expected);
    node_assert_1.strict.equal((0, node_fs_1.lstatSync)(target).mode & 0o777, 0o600);
    node_assert_1.strict.deepEqual(entries(root), [...before, 'saved ü 😀.txt'].sort());
    ok(invokeNative(f.bin, root, ['--input', data], args), ref.out);
    const caseRun = invokeNative(f.bin, root, ['--input', data], args, 'case');
    node_assert_1.strict.equal(caseRun.status, 0, caseRun.stderr);
    node_assert_1.strict.equal(caseRun.stdout, ref.out);
    node_assert_1.strict.equal(caseRun.stderr, 'RESULT -73\n');
    failed(invokeNative(f.bin, root, ['--input', data, '--output-file', target], args, 'case'));
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(target), expected);
});
(0, node_test_1.test)('Native output: empty result commits under zero-byte budget; exact printed byte budget and rejection with no partial output', { skip, timeout: 60000 }, t => {
    const root = temp(t), empty = fixture(root, 'empty', 'fn main():int{return 21;}');
    const target = (0, node_path_1.join)(root, 'empty.txt'), before = entries(root);
    ok(invokeNative(empty.bin, root, ['--output-file', target, '--output', '0']));
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(target).length, 0);
    node_assert_1.strict.equal((0, node_fs_1.lstatSync)(target).mode & 0o777, 0o600);
    node_assert_1.strict.deepEqual(entries(root), [...before, 'empty.txt'].sort());
    const f = fixture(root, 'boundary', 'fn main():int{print(io::arg(0));return 0;}');
    const file = (0, node_path_1.join)(root, 'boundary.txt'), th = entries(root);
    for (const [flags, pattern] of [
        [['--output', '4'], /output limit/i],
        [['--allocation', '19'], /allocation limit/i],
        [['--fuel', '0'], /step limit/i],
        [['--timeout-ms', '0'], /deadline/i],
        [['--cancel'], /cancel/i],
    ]) {
        failed(invokeNative(f.bin, root, ['--output-file', file, ...flags], ['😀']), pattern);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(file));
        node_assert_1.strict.deepEqual(entries(root), th);
    }
    ok(invokeNative(f.bin, root, ['--output-file', file, '--output', '5', '--allocation', '20'], ['😀']));
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(file), Buffer.from('😀\n'));
    node_assert_1.strict.deepEqual(entries(root), [...th, 'boundary.txt'].sort());
});
(0, node_test_1.test)('Native output: late checked trap and invalid UTF-8 after flushed chunks never publish, stdout still streams without a grant', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'late', 'fn main():int{while(io::has_line()){print(read_line());}return 1/0;}');
    const data = (0, node_path_1.join)(root, 'input.txt'), target = (0, node_path_1.join)(root, 'no-output.txt'), text = 'Ж'.repeat(40000) + '😀\n';
    (0, node_fs_1.writeFileSync)(data, text);
    const before = entries(root);
    failed(invokeNative(f.bin, root, ['--input', data, '--output-file', target]), /Division by zero/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(target));
    node_assert_1.strict.deepEqual(entries(root), before);
    const noGrant = invokeNative(f.bin, root, ['--input', data]);
    node_assert_1.strict.notEqual(noGrant.status, 0);
    node_assert_1.strict.equal(noGrant.stdout, text);
    node_assert_1.strict.match(noGrant.stderr, /Division by zero/);
    (0, node_fs_1.writeFileSync)(data, Buffer.concat([Buffer.from(text), Buffer.from([0xff, 10])]));
    failed(invokeNative(f.bin, root, ['--input', data, '--output-file', target]), /Invalid UTF-8 input/);
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(target));
    node_assert_1.strict.deepEqual(entries(root), before);
});
(0, node_test_1.test)('Native output: invalid grants, existing/dangling symlink/directory protections, host capabilities separate from guest arguments', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'protect', 'fn main():int{print("begin");print(io::arg_count());if(io::arg_count()>0){print(io::arg(0));print(io::arg(1));}return 0;}');
    const existing = (0, node_path_1.join)(root, 'exists'), link = (0, node_path_1.join)(root, 'link'), dangling = (0, node_path_1.join)(root, 'dangling'), missing = (0, node_path_1.join)(root, 'missing'), dir = (0, node_path_1.join)(root, 'dir');
    (0, node_fs_1.writeFileSync)(existing, 'original');
    (0, node_fs_1.symlinkSync)(existing, link);
    (0, node_fs_1.symlinkSync)(missing, dangling);
    (0, node_fs_1.mkdirSync)(dir);
    const before = entries(root);
    for (const flags of [
        ['--output-file', existing], ['--output-file', link], ['--output-file', dangling],
        ['--output-file', dir], ['--output-file', (0, node_path_1.join)(root, 'missing-parent', 'x')],
        ['--output-file', root + '/'], ['--output-file', '.'], ['--output-file', '..'],
        ['--output-file', ''], ['--output-file', missing, '--output-file', (0, node_path_1.join)(root, 'other')],
    ]) {
        failed(invokeNative(f.bin, root, flags));
        node_assert_1.strict.deepEqual(entries(root), before);
    }
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(existing, 'utf8'), 'original');
    node_assert_1.strict.ok((0, node_fs_1.lstatSync)(link).isSymbolicLink());
    node_assert_1.strict.ok((0, node_fs_1.lstatSync)(dangling).isSymbolicLink());
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    ok(invokeNative(f.bin, root, [], ['--output-file', missing]), 'begin\n2\n--output-file\n' + missing + '\n');
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    node_assert_1.strict.deepEqual(entries(root), before);
    failed(invoke(f.bin, ['run', '--output-file'], root));
    node_assert_1.strict.deepEqual(entries(root), before);
    const old = fixture(root, 'older', 'fn main():int{print("old");return 0;}', 'cli-collections-v1');
    failed(invokeNative(old.bin, root, ['--output-file', missing]));
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
    // Existing --output remains the byte budget, not an output path.
    failed(invokeNative(f.bin, root, ['--output', missing]));
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(missing));
});
(0, node_test_1.test)('Native output: race at actual linkat commit never overwrites a file or dangling symlink created by another writer', { skip: linuxSkip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'race', 'fn main():int{print("guest data");return 0;}');
    const wrapper = (0, node_path_1.join)(root, 'race.c'), exe = (0, node_path_1.join)(root, 'raced');
    // GNU ld interposes only the generated program's publication syscall. The
    // competing writer acts immediately before the real linkat, independently
    // of process timing or filesystem event delivery.
    (0, node_fs_1.writeFileSync)(wrapper, `#define _POSIX_C_SOURCE 200809L
#include <fcntl.h>
#include <unistd.h>
#include <stdlib.h>
#include <string.h>
int __real_linkat(int,const char*,int,const char*,int);
int __wrap_linkat(int src,const char* old,int dst,const char* target,int flags){
  if(getenv("MKU_RACE_SYMLINK")){
    if(symlinkat("race-missing",dst,target)!=0)_exit(91);
  }else{
    int fd=openat(dst,target,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600);
    if(fd<0)_exit(92);
    const char competitor[]="winner";
    if(write(fd,competitor,sizeof competitor-1)!=(ssize_t)(sizeof competitor-1)||close(fd)!=0)_exit(93);
  }
  return __real_linkat(src,old,dst,target,flags);
}
`);
    const build = invoke('/usr/bin/gcc', ['-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O1', '-ffp-contract=off', (0, node_path_1.join)(f.pkg, 'program.c'), wrapper, '-Wl,--wrap=linkat', '-lm', '-o', exe], root);
    node_assert_1.strict.equal(build.status, 0, build.stderr);
    const before = entries(root), winner = (0, node_path_1.join)(root, 'winner'), link = (0, node_path_1.join)(root, 'winner-link');
    let r = invoke(exe, ['run', '--output-file', winner, '--'], root);
    failed(r, /exists|publish|commit|link/i);
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(winner, 'utf8'), 'winner');
    node_assert_1.strict.deepEqual(entries(root), [...before, 'winner'].sort());
    r = invoke(exe, ['run', '--output-file', link, '--'], root, { MKU_RACE_SYMLINK: '1' });
    failed(r, /exists|publish|commit|link/i);
    node_assert_1.strict.ok((0, node_fs_1.lstatSync)(link).isSymbolicLink());
    node_assert_1.strict.ok(!(0, node_fs_1.existsSync)((0, node_path_1.join)(root, 'race-missing')));
    node_assert_1.strict.deepEqual(entries(root), [...before, 'winner', 'winner-link'].sort());
});
