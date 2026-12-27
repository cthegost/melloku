"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const native_1 = require("../src/native");
const package_1 = require("../src/native/package");
const wasm_1 = require("../src/wasm");
// Native execution is verified only for this first supported host. The IR
// emitter still has host-independent rejection/determinism tests below.
const supportedNative = (process.platform === 'darwin' && (process.arch === 'arm64' || process.arch === 'x64')) ||
    (process.platform === 'linux' && process.arch === 'x64');
const nativeCompiler = process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang';
const nativeLinkFlags = process.platform === 'linux' ? ['-lm'] : ['-arch', process.arch === 'x64' ? 'x86_64' : 'arm64'];
const nativeInvocation = supportedNative ? (0, package_1.nativeCompilerCommand)((0, package_1.resolveNativeTarget)()) : { path: nativeCompiler, prefix: [] };
const skipNative = !supportedNative ? 'Native execution target is unsupported' :
    !(0, node_fs_1.existsSync)(nativeCompiler) ? 'System native compiler is unavailable' : false;
const cli = (0, node_path_1.resolve)(__dirname, '../src/cli.js');
const M = Number.MAX_SAFE_INTEGER;
const main = '\nfn main():int{return 0;}\n';
const ir = (source, file) => (0, ir_1.lower)((0, compiler_1.compile)(source, file));
function temp(t) {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-native-test-'));
    t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true }));
    return root;
}
function exec(path, args, cwd) {
    const result = (0, node_child_process_1.spawnSync)(path, args, { cwd, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
    node_assert_1.strict.ifError(result.error);
    node_assert_1.strict.equal(result.signal, null, `${path} ${args.join(' ')} terminated by ${result.signal}`);
    return result;
}
function succeeded(result) {
    node_assert_1.strict.equal(result.status, 0, result.stderr);
    return result.stdout;
}
function packageAt(root, name, source, file = name + '.vibe', entry = 'work') {
    const program = ir(source, file), dir = (0, node_path_1.join)(root, name);
    (0, package_1.buildNative)(program, entry, dir);
    const bin = (0, node_path_1.join)(dir, 'program');
    for (const artifact of ['program', 'program.c', 'runtime.h', 'runner.h'])
        node_assert_1.strict.ok((0, node_fs_1.existsSync)((0, node_path_1.join)(dir, artifact)), `missing native ${artifact}`);
    return { program, file, dir, bin, entry };
}
const c = (args, opts = {}) => ({ args, opts });
const flagNames = { maxSteps: '--fuel', maxAllocationBytes: '--allocation', maxOutputBytes: '--output', timeoutMs: '--timeout-ms' };
function cmdline({ args, opts }) {
    const flags = [];
    for (const key of Object.keys(opts)) {
        if (key === 'cancel') {
            if (opts.cancel)
                flags.push('--cancel');
        }
        else {
            node_assert_1.strict.ok(flagNames[key], `Unknown option: ${key}`);
            flags.push(flagNames[key], String(opts[key]));
        }
    }
    return ['run', ...flags, '--', ...args.map(String)];
}
function oracle(program, entry, cases) {
    const artifact = (0, wasm_1.buildWasm)(program);
    return cases.map(({ args, opts }) => {
        const { cancel, ...options } = opts;
        let output = '';
        const vm = (0, wasm_1.createWasmRuntime)(artifact, text => { output += text; }, undefined, { ...options, ...(cancel ? { signal: AbortSignal.abort() } : {}) });
        try {
            return { value: vm.callInt(entry, args), output, error: null };
        }
        catch (e) {
            return { value: null, output, error: e instanceof Error ? e.message : String(e) };
        }
    });
}
function observed(bin, dir, testCase) {
    const r = exec(bin, cmdline(testCase), dir);
    if (r.status === 0) {
        node_assert_1.strict.equal(r.stderr, '');
        const match = /^RESULT (-?\d+)\n$/m.exec(r.stdout.slice(r.stdout.lastIndexOf('RESULT ')));
        node_assert_1.strict.ok(match, `Missing native return value: ${r.stdout}`);
        const value = Number(match[1]);
        node_assert_1.strict.ok(Number.isSafeInteger(value));
        return { value, output: r.stdout.slice(0, r.stdout.lastIndexOf('RESULT ')), error: null };
    }
    node_assert_1.strict.equal(r.status, 1, r.stderr);
    node_assert_1.strict.ok(r.stderr.endsWith('\n'));
    return { value: null, output: r.stdout, error: r.stderr.slice(0, -1) };
}
function differential(root, name, source, cases, file) {
    const built = packageAt(root, name, source + main, file);
    const expected = oracle(built.program, built.entry, cases);
    for (let i = 0; i < cases.length; i++) {
        const testCase = cases[i];
        node_assert_1.strict.deepEqual(observed(built.bin, built.dir, testCase), expected[i], `${name}: ${JSON.stringify(testCase)}`);
    }
    return built;
}
(0, node_test_1.test)('Native emission uses only checked selected int/bool/array graph and is deterministic', () => {
    const checked = ir('fn work(s:int):int{return s+1;} fn ignored():string{return "not selected";} fn main():int{return parse_int(read_line());}', 'native.vibe');
    const emitted = (0, native_1.emitNativeC)(checked, 'work');
    node_assert_1.strict.ok(emitted.length > 0);
    node_assert_1.strict.equal((0, native_1.emitNativeC)(checked, 'work'), emitted);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(checked, 'main'), /AOT unsupported/i);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(checked, 'missing'), /exported int function/i);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(checked, 'ignored'), /exported int function/i);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)({ ...checked, meteringVersion: 0 }, 'work'), /unmetered|metering/i);
});
(0, node_test_1.test)('Native capability and type failures precede generation, including dead/transitive instructions', () => {
    const rejects = [
        ['fn work(s:int):int{return parse_int(read_line());}', /AOT unsupported/i],
        ['fn work(s:int):int{if(false){return parse_int(read_line());}return s;}', /AOT unsupported/i],
        ['fn later(s:int):int{return string_length("a");} fn work(s:int):int{return later(s);}', /AOT unsupported/i],
        ['fn work(s:int):int{return s; print("unreachable");}', /AOT unsupported/i],
        ['fn work(s:bool):int{return 0;}', /exported int function/i],
        ['fn work(s:int):bool{return true;}', /exported int function/i],
        ['fn unused():int{return true;} fn work(s:int):int{return s;}', /Expected int, got bool/],
        ['fn work(s:int):int{let a=int_array_new(1);if(a==a){return 1;}return 0;}', /Array equality is not supported/],
        ['fn work(s:int):int{let a=int_array_new(1);return int_array_set(a,0,true);}', /No matching signature/],
        ['fn work(s:int):int{return 9007199254740992;}', /Integer literal out of range/],
    ];
    for (let i = 0; i < rejects.length; i++) {
        const [source, error] = rejects[i];
        node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir(source + main, `reject-${i}.vibe`), 'work'), error);
    }
});
(0, node_test_1.test)('Native differential: 500 checked arithmetic boundary combinations', { skip: skipNative, timeout: 120000 }, t => {
    const root = temp(t);
    const vals = [-M, -4294967296, -2147483648, -7, 0, 1, 3, 2147483647, 4294967296, M];
    const cases = vals.flatMap(a => vals.map(b => c([a, b])));
    for (const [name, op] of [['plus', '+'], ['minus', '-'], ['times', '*'], ['div', '/'], ['rem', '%']])
        differential(root, name, `fn work(a:int,b:int):int{return a${op}b;}`, cases);
});
(0, node_test_1.test)('Native differential: exact fuel/locations, depth, arrays, order, short-circuit, output and names', { skip: skipNative, timeout: 90000 }, t => {
    const root = temp(t);
    const fixtures = [
        ['fuel', 'fn work(s:int):int {\n  let i=0;\n  while (i<s) {\n    i=i+1;\n  }\n  return i;\n}', [...Array.from({ length: 8 }, (_, maxSteps) => c([2], { maxSteps })), c([0], { maxSteps: 2 }), c([0], { maxSteps: 3 }), c([100000000], { timeoutMs: 0 }), c([2], { cancel: true })]],
        ['depth', 'fn work(n:int):int {\n  if(n==0){return 7;}\n  return work(n-1);\n}', [0, 1, 254, 255, 256].map(n => c([n], { maxSteps: 100000 }))],
        ['array', 'fn make(n:int):int_array{return int_array_new(n);} fn work(n:int,i:int,v:int):int {let a=make(n);let b=a;int_array_set(b,i,v);return int_array_get(a,i);}', [...[0, 31, 32, 33].map(maxAllocationBytes => c([2, 0, 29], { maxAllocationBytes })), ...[[0, 0], [2, -1], [2, 2], [2, 1], [-1, 0], [1000001, 0]].map(([n, i]) => c([n, i, 1]))]],
        ['clear-array', 'fn work(n:int):int{let a=int_array_new(n);return int_array_get(a,0);}', [1, 2, 20].map(n => c([n]))],
        ['fuel-alloc', 'fn work(n:int):int{let a=int_array_new(n);a=int_array_new(n);return int_array_length(a);}', [63, 64, 65].map(maxAllocationBytes => c([2], { maxAllocationBytes }))],
        ['effects', 'fn pair(x:int,y:int):int{return x*10+y;} fn work(s:int):int{let a=int_array_new(1);return pair(int_array_set(a,0,s),int_array_get(a,0));}', [3, -3, 0, M].map(s => c([s]))],
        ['short', 'fn work(s:int):int{let a=int_array_new(1);if((s==0 || int_array_set(a,0,9)==9) && !(false && 1/0==0)){return int_array_get(a,0);}return -1;}', [c([0]), c([1])]],
        ['order', 'fn pair(x:int,y:int):int{return x+y;} fn work(s:int):int{return pair(1/0,int_array_get(int_array_new(0),0));}', [c([0], { maxAllocationBytes: 0 })]],
        ['print', 'fn work(s:int):int{print(true);return print(-s);}', [c([12], { maxOutputBytes: 8 }), c([12], { maxOutputBytes: 9 }), c([0]), c([1], { cancel: true })]],
        ['names', 'fn switch(auto:int):int{let volatile=auto+1;return volatile;} fn work(i:int):int{return switch(i);}', [c([2]), c([M])]],
    ];
    node_assert_1.strict.equal(fixtures.reduce((n, f) => n + f[2].length, 0), 46);
    for (const [name, source, cases] of fixtures)
        differential(root, name, source, cases);
    // Additional edge cases outside the 546-case lab matrix.
    differential(root, 'empty-array', 'fn work(n:int):int{return int_array_length(int_array_new(n));}', [c([0], { maxAllocationBytes: 15 }), c([0], { maxAllocationBytes: 16 }), c([-1], { maxAllocationBytes: 0 }), c([1000001], { maxAllocationBytes: 0 })]);
    differential(root, 'depth-builtin', 'fn recur(n:int):int {if(n==0){return int_array_length(int_array_new(0));}return recur(n-1);} fn work(n:int):int{return recur(n);}', [c([254]), c([255])]);
    differential(root, 'source-filename', 'fn work(s:int):int{return s/0;}', [c([1])], 'путь "quotes" \\ backslash.vibe');
});
(0, node_test_1.test)('Native build API and executable reject invalid inputs without replacing files', { skip: skipNative, timeout: 30000 }, t => {
    const root = temp(t);
    const source = 'fn work(a:int,b:int):int{return a+b;}' + main;
    const built = packageAt(root, 'valid', source);
    const original = (0, node_fs_1.readFileSync)((0, node_path_1.join)(built.dir, 'program.c'));
    const binary = (0, node_fs_1.readFileSync)(built.bin);
    node_assert_1.strict.throws(() => (0, package_1.buildNative)(built.program, 'work', built.dir));
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)((0, node_path_1.join)(built.dir, 'program.c')), original);
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(built.bin), binary);
    const file = (0, node_path_1.join)(root, 'existing-file');
    (0, node_fs_1.writeFileSync)(file, 'keep');
    node_assert_1.strict.throws(() => (0, package_1.buildNative)(built.program, 'work', file));
    node_assert_1.strict.equal((0, node_fs_1.readFileSync)(file, 'utf8'), 'keep');
    const empty = (0, node_path_1.join)(root, 'existing-empty');
    (0, node_fs_1.mkdirSync)(empty);
    node_assert_1.strict.throws(() => (0, package_1.buildNative)(built.program, 'work', empty));
    node_assert_1.strict.deepEqual((0, node_fs_1.readdirSync)(empty), []);
    const rejected = (0, node_path_1.join)(root, 'unsupported');
    node_assert_1.strict.throws(() => (0, package_1.buildNative)(ir('fn work(s:int):int{return parse_int(read_line());}' + main, 'unsupported.vibe'), 'work', rejected), /AOT unsupported/i);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(rejected), false);
    for (const argv of [[], ['1'], ['1', '2', '3'], ['9007199254740992', '0'], ['abc', '0'], ['1.5', '2'], ['1e3', '2'], ['--fuel', '-1', '1', '2'], ['--allocation', '9007199254740992', '1', '2'], ['--wat', '3', '1', '2'], ['--timeout-ms', 'NaN', '1', '2']]) {
        const r = exec(built.bin, ['run', ...argv], built.dir);
        node_assert_1.strict.equal(r.status, 2, `${argv.join(' ')}: ${r.stderr}`);
        node_assert_1.strict.match(r.stderr, /usage:/i);
        node_assert_1.strict.equal(r.stdout, '');
    }
    for (const argv of [[], ['hello'], ['bench', '2', '1', '2']]) {
        const r = exec(built.bin, argv, built.dir);
        node_assert_1.strict.equal(r.status, 2);
        node_assert_1.strict.match(r.stderr, /usage:/i);
    }
});
(0, node_test_1.test)('Native public CLI builds runnable package including imported functions and preserves source diagnostics', { skip: skipNative, timeout: 30000 }, t => {
    const root = temp(t);
    const source = (0, node_path_1.join)(root, 'source.vibe');
    const dep = (0, node_path_1.join)(root, 'helpers.vibe');
    (0, node_fs_1.writeFileSync)(dep, 'fn calc(s:int):int{return 12/s;}');
    (0, node_fs_1.writeFileSync)(source, 'import "helpers.vibe";\nfn work(s:int):int{return calc(s);}\nfn main():int{return parse_int(read_line());}');
    node_assert_1.strict.match(succeeded(exec(process.execPath, [cli, 'help'], root)), /build-native/);
    const out = (0, node_path_1.join)(root, 'out');
    node_assert_1.strict.equal(exec(process.execPath, [cli, 'build-native', source, 'work', out], root).status, 0);
    const bin = (0, node_path_1.join)(out, 'program');
    node_assert_1.strict.equal(succeeded(exec(bin, ['run', '--', '3'], root)), 'RESULT 4\n');
    const error = exec(bin, ['run', '--', '0'], root);
    node_assert_1.strict.equal(error.status, 1);
    node_assert_1.strict.equal(error.stderr, `${dep}:1:29: Division by zero\n`);
    const bench = exec(bin, ['bench', '2', '1', '2'], root);
    const rows = succeeded(bench).trim().split('\n').map(line => line.split(/\s+/).map(Number));
    node_assert_1.strict.equal(rows.length, 2);
    node_assert_1.strict.deepEqual(rows.map(row => [row[0], row[2]]), [[3, 4], [4, 3]]);
    node_assert_1.strict.ok(rows.every(row => row.length === 3 && Number.isFinite(row[1]) && row[1] >= 0));
    const before = (0, node_fs_1.readFileSync)(bin);
    node_assert_1.strict.notEqual(exec(process.execPath, [cli, 'build-native', source, 'work', out], root).status, 0);
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(bin), before);
    const badout = (0, node_path_1.join)(root, 'bad');
    const unsupported = exec(process.execPath, [cli, 'build-native', source, 'main', badout], root);
    node_assert_1.strict.equal(unsupported.status, 1);
    node_assert_1.strict.match(unsupported.stderr, /AOT unsupported/i);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(badout), false);
    const invalid = (0, node_path_1.join)(root, 'invalid.vibe');
    (0, node_fs_1.writeFileSync)(invalid, 'fn unused():int{return true;} fn work(s:int):int{return s;}' + main);
    const typeError = exec(process.execPath, [cli, 'build-native', invalid, 'work', badout], root);
    node_assert_1.strict.equal(typeError.status, 1);
    node_assert_1.strict.match(typeError.stderr, /Expected int, got bool/);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(badout), false);
    const wrongArgs = exec(process.execPath, [cli, 'build-native', source, 'work'], root);
    node_assert_1.strict.equal(wrongArgs.status, 2);
    node_assert_1.strict.match(wrongArgs.stderr, /Usage:/i);
});
(0, node_test_1.test)('Native cancellation interrupts active execution and leaves a new invocation clean; positive deadline', { skip: skipNative, timeout: 30000 }, t => {
    const root = temp(t);
    const source = 'fn work(n:int):int {print(1); let i=0;while(i<n){i=i+1;}return i;}';
    const built = packageAt(root, 'interrupt', source + main);
    const deadline = exec(built.bin, ['run', '--fuel', '5000000000', '--timeout-ms', '250', '--', '1000000000'], built.dir);
    node_assert_1.strict.equal(deadline.status, 1);
    node_assert_1.strict.equal(deadline.stdout, '1\n');
    // Wall clock can interrupt at the loop test or body; both are actual IR
    // statement locations. Unlike deterministic budgets exact timing is not assumed.
    node_assert_1.strict.match(deadline.stderr, /^interrupt\.vibe:1:(39|50): Execution deadline exceeded\n$/);
    const thread = (0, node_path_1.join)(built.dir, 'thread.c'), binary = (0, node_path_1.join)(built.dir, 'thread-test');
    (0, node_fs_1.writeFileSync)(thread, `#define main compiled_main
#include "program.c"
#undef main
#include <pthread.h>
#include <unistd.h>
static int pipe_read;
static void *flip(void *arg) {
  char first;
  if (read(pipe_read,&first,1)!=1 || first!='1') return (void *)1;
  atomic_store_explicit((_Atomic int32_t *)arg,1,memory_order_seq_cst);
  return NULL;
}
int main(void) {
  int fd[2]; if (pipe(fd)!=0) return 2;
  const int original=dup(STDOUT_FILENO);
  if (original<0 || dup2(fd[1],STDOUT_FILENO)<0) return 3;
  close(fd[1]); pipe_read=fd[0];
  _Atomic int32_t flag=0; pthread_t worker;
  if (pthread_create(&worker,NULL,flip,&flag)!=0) return 4;
  const vi large=1000000000;
  const Limits lim={INT64_C(5000000000),67108864,1048576,-1,&flag};
  const Run r=invoke(&large,lim);
  if (fflush(stdout)==EOF || dup2(original,STDOUT_FILENO)<0) return 5;
  close(original); void *thread_result=NULL;
  if (pthread_join(worker,&thread_result)!=0 || thread_result!=NULL || r.ok) return 6;
  char lf; if (read(fd[0],&lf,1)!=1 || lf!='\\n') return 7;
  close(fd[0]);
  fputs("1\\n",stdout);
  const vi small=2;const Limits reset={50,67108864,1048576,-1,NULL};
  const Run again=invoke(&small,reset);
  return again.ok&&again.value==2?0:8;
}
`);
    succeeded(exec(nativeInvocation.path, [...nativeInvocation.prefix, '-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O2', '-pthread', thread, '-o', binary, ...nativeLinkFlags], built.dir));
    const cancelled = exec(binary, [], built.dir);
    node_assert_1.strict.equal(succeeded(cancelled), '1\n1\n');
    // The cancel thread is released only after the actual print. The trap can
    // happen at print's post-write poll, the next let, or either loop statement.
    node_assert_1.strict.match(cancelled.stderr, /^interrupt\.vibe:1:(21|31|39|50): Execution cancelled\n$/);
});
(0, node_test_1.test)('Native generated C has no UBSan report in representative overflow, division and bounds cases', { skip: skipNative, timeout: 30000 }, t => {
    const root = temp(t);
    const fixtures = [
        ['times', 'fn work(a:int,b:int):int{return a*b;}', c([4294967296, 4294967296])],
        ['div', 'fn work(a:int,b:int):int{return a/b;}', c([-M, -1])],
        ['array', 'fn work(a:int):int{let x=int_array_new(a);return int_array_get(x,a);}', c([2])],
    ];
    for (const [name, source, testCase] of fixtures) {
        const built = packageAt(root, name, source + main);
        const binary = (0, node_path_1.join)(built.dir, 'sanitized');
        succeeded(exec(nativeInvocation.path, [...nativeInvocation.prefix, '-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O1', '-fsanitize=undefined', '-fno-sanitize-recover=all', (0, node_path_1.join)(built.dir, 'program.c'), '-o', binary, ...nativeLinkFlags], built.dir));
        node_assert_1.strict.deepEqual(observed(binary, built.dir, testCase), oracle(built.program, built.entry, [testCase])[0]);
    }
});
(0, node_test_1.test)('Native compiler enforces resource caps before generating a package', t => {
    const root = temp(t);
    const chain = Array.from({ length: 65 }, (_, i) => 'fn f' + i + '():int{return ' + (i === 64 ? '0' : 'f' + (i + 1) + '()') + ';}').join(' ') + ' fn main():int{return f0();}';
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir(chain, 'chain.vibe'), 'main'), /AOT compilation limit exceeded/);
    const manyLocals = 'fn main():int{' + Array.from({ length: 257 }, (_, i) => 'let v' + i + '=0;').join('') + 'return 0;}';
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir(manyLocals, 'locals.vibe'), 'main'), /AOT compilation limit exceeded/);
    const manyInstructions = 'fn main():int{let i=0;' + 'i=i+1;'.repeat(700) + 'return i;}';
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir(manyInstructions, 'size.vibe'), 'main'), /AOT compilation limit exceeded/);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir('fn main():int{return 0;}', 'x'.repeat(4097)), 'main'), /AOT compilation limit exceeded/);
    const source = (0, node_path_1.join)(root, 'oversize.vibe'), out = (0, node_path_1.join)(root, 'oversize-out');
    (0, node_fs_1.writeFileSync)(source, Buffer.alloc(1024 * 1024 + 1, 32));
    const result = exec(process.execPath, [cli, 'build-native', source, 'main', out], root);
    node_assert_1.strict.equal(result.status, 1);
    node_assert_1.strict.match(result.stderr, /AOT source input limit exceeded/);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
});
