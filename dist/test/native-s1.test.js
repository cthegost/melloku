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
// Keep the new optimization separately selectable and the stock regression
// suite unchanged. Native execution tests run on the supported host targets.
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
const ir = (source, file) => (0, ir_1.lower)((0, compiler_1.compile)(source + main, file));
function temp(t) {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-native-s1-test-'));
    t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true }));
    return root;
}
function exec(path, args, cwd, env = process.env) {
    const result = (0, node_child_process_1.spawnSync)(path, args, { cwd, env, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
    node_assert_1.strict.ifError(result.error);
    node_assert_1.strict.equal(result.signal, null, `${path} ${args.join(' ')} terminated by ${result.signal}`);
    return result;
}
function ok(result) {
    node_assert_1.strict.equal(result.status, 0, result.stderr);
    return result.stdout;
}
function build(root, name, source) {
    const program = ir(source, name + '.vibe'), dir = (0, node_path_1.join)(root, name);
    (0, package_1.buildNative)(program, 'work', dir, { optimization: 's1' });
    return { program, dir, bin: (0, node_path_1.join)(dir, 'program') };
}
const c = (args, opts = {}) => ({ args, opts });
const flags = { maxSteps: '--fuel', maxAllocationBytes: '--allocation', maxOutputBytes: '--output', timeoutMs: '--timeout-ms' };
function argv({ args, opts }) {
    const out = ['run'];
    for (const key of Object.keys(opts)) {
        if (key === 'cancel') {
            if (opts.cancel)
                out.push('--cancel');
        }
        else {
            node_assert_1.strict.ok(flags[key], `Unknown option: ${key}`);
            out.push(flags[key], String(opts[key]));
        }
    }
    return [...out, '--', ...args.map(String)];
}
function expected(program, cases) {
    const wasm = (0, wasm_1.buildWasm)(program);
    return cases.map(({ args, opts }) => {
        const { cancel, ...options } = opts;
        let output = '';
        const vm = (0, wasm_1.createWasmRuntime)(wasm, s => { output += s; }, undefined, { ...options, ...(cancel ? { signal: AbortSignal.abort() } : {}) });
        try {
            return { value: vm.callInt('work', args), output, error: null };
        }
        catch (e) {
            return { value: null, output, error: e instanceof Error ? e.message : String(e) };
        }
    });
}
function observed(bin, dir, testCase) {
    const r = exec(bin, argv(testCase), dir);
    if (r.status === 0) {
        node_assert_1.strict.equal(r.stderr, '');
        const idx = r.stdout.lastIndexOf('RESULT ');
        const match = /^RESULT (-?\d+)\n$/.exec(r.stdout.slice(idx));
        node_assert_1.strict.ok(idx >= 0 && match, `Missing native return value: ${r.stdout}`);
        const value = Number(match[1]);
        node_assert_1.strict.ok(Number.isSafeInteger(value));
        return { value, output: r.stdout.slice(0, idx), error: null };
    }
    node_assert_1.strict.equal(r.status, 1, r.stderr);
    node_assert_1.strict.ok(r.stderr.endsWith('\n'));
    return { value: null, output: r.stdout, error: r.stderr.slice(0, -1) };
}
function compare(bin, dir, program, cases) {
    const want = expected(program, cases);
    for (let i = 0; i < cases.length; i++)
        node_assert_1.strict.deepEqual(observed(bin, dir, cases[i]), want[i], JSON.stringify(cases[i]));
}
const affine = 'fn helper(s:int):int{return s%1000003;} fn work(s:int):int{return helper(s*17+13);}';
const guardedLoop = `fn work(s:int):int {
  print(7);
  let x=s;
  let i=0;
  while(i<2){
    x=x*17+13;
    x=x%1000003;
    i=i+1;
  }
  return x;
}`;
(0, node_test_1.test)('Native S1 is opt-in; guarded clones reuse the same checked source and support graph', () => {
    const program = ir(affine, 's1-emission.vibe');
    const stock = (0, native_1.emitNativeC)(program, 'work', { optimization: 'stock' });
    node_assert_1.strict.equal((0, native_1.emitNativeC)(program, 'work'), stock);
    node_assert_1.strict.doesNotMatch(stock, /v_step_quiet\(c,/);
    node_assert_1.strict.doesNotMatch(stock, /fn_\d+_(?:q|rq)\(/);
    const optimized = (0, native_1.emitNativeC)(program, 'work', { optimization: 's1' });
    node_assert_1.strict.equal((0, native_1.emitNativeC)(program, 'work', { optimization: 's1' }), optimized);
    node_assert_1.strict.notEqual(optimized, stock);
    node_assert_1.strict.match(optimized, /v_step_quiet\(c,/);
    node_assert_1.strict.match(optimized, /static vi fn_\d+_q\(/);
    node_assert_1.strict.match(optimized, /static vi fn_\d+_rq\(/);
    node_assert_1.strict.match(optimized, /v_step\(c,/);
    node_assert_1.strict.match(optimized, /c->options_valid/);
    node_assert_1.strict.match(optimized, /!\s*c->cancel_flag/);
    node_assert_1.strict.match(optimized, /!\s*c->has_deadline/);
    node_assert_1.strict.match(optimized, /2147483648/);
    node_assert_1.strict.match(optimized, /2147483647/);
    // An actually proved multiply and add occur in the range root. The
    // original checked variants still emit both checked operators.
    node_assert_1.strict.match(optimized, /s_\d+\s*=\s*s_\d+\s*\*\s*s_\d+;/);
    node_assert_1.strict.match(optimized, /s_\d+\s*=\s*s_\d+\s*\+\s*s_\d+;/);
    node_assert_1.strict.match(optimized, /v_mul\(c,/);
    node_assert_1.strict.match(optimized, /v_add\(c,/);
    const overflow = (0, native_1.emitNativeC)(ir('fn work(s:int):int{return s+9007199254740991;}', 'unsafe.vibe'), 'work', { optimization: 's1' });
    node_assert_1.strict.doesNotMatch(overflow, /s_\d+\s*=\s*s_\d+\s*\+\s*s_\d+;/);
    node_assert_1.strict.match(overflow, /v_add\(c,/);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir('fn work(s:int):int{return parse_int(read_line());}', 's1-io.vibe'), 'work', { optimization: 's1' }), /AOT unsupported/i);
});
(0, node_test_1.test)('Native S1 guarded range and exact fuel are equivalent across int32 and safe-int extremes', { skip: skipNative, timeout: 60000 }, t => {
    const built = build(temp(t), 's1-guarded-fuel', guardedLoop);
    const seeds = [-M, -2147483649, -2147483648, -1, 0, 1, 2147483647, 2147483648, M];
    const cases = [...seeds.map(s => c([s])),
        ...[-2147483649, 2147483647, M].flatMap(s => Array.from({ length: 15 }, (_, maxSteps) => c([s], { maxSteps }))),
        c([2147483647], { maxOutputBytes: 1 }), c([2147483647], { maxOutputBytes: 2 }),
        c([M], { cancel: true, maxSteps: 0 }), c([M], { timeoutMs: 0, maxSteps: 0 })];
    compare(built.bin, built.dir, built.program, cases);
    node_assert_1.strict.equal(observed(built.bin, built.dir, c([1], { maxSteps: 12 })).error, 's1-guarded-fuel.vibe:10:3: Execution step limit exceeded');
    node_assert_1.strict.equal(observed(built.bin, built.dir, c([1], { maxSteps: 13 })).error, null);
    node_assert_1.strict.equal(observed(built.bin, built.dir, c([M], { maxSteps: 4 })).error, 's1-guarded-fuel.vibe:6:5: Execution step limit exceeded');
    node_assert_1.strict.equal(observed(built.bin, built.dir, c([M], { maxSteps: 5 })).error, 's1-guarded-fuel.vibe:6:8: Integer overflow');
});
(0, node_test_1.test)('Native S1 keeps nested caller/callee fuel and array effects, uncertain joins and depth checks', { skip: skipNative, timeout: 60000 }, t => {
    const root = temp(t);
    const fixtures = [
        ['nested', 'fn helper(n:int,a:int_array):int{if(n==0){return int_array_get(a,0);}int_array_set(a,0,int_array_get(a,0)+1);return helper(n-1,a);} fn work(n:int):int{let a=int_array_new(1);return helper(n,a);}', [...Array.from({ length: 15 }, (_, maxSteps) => c([3], { maxSteps })), c([2], { maxAllocationBytes: 23 }), c([2], { maxAllocationBytes: 24 }), c([254]), c([255])]],
        ['join', 'fn work(s:int):int{let x=9007199254740991;if(s==0){x=1;}return x+1;}', [c([0]), c([1]), c([M]), c([-M])]],
        ['alias', 'fn work(s:int):int{let a=int_array_new(1);let b=a;int_array_set(b,0,9007199254740991);return int_array_get(a,0)+1;}', [c([0]), c([2147483648]), c([0], { maxSteps: 3 })]],
    ];
    for (const [name, source, cases] of fixtures) {
        const built = build(root, name, source);
        compare(built.bin, built.dir, built.program, cases);
    }
});
(0, node_test_1.test)('Native S1 CLI selects only the requested build mode and rejects invalid environment modes', { skip: skipNative, timeout: 30000 }, t => {
    const root = temp(t), source = (0, node_path_1.join)(root, 'source.vibe');
    (0, node_fs_1.writeFileSync)(source, affine + main);
    for (const mode of ['stock', 's1']) {
        const out = (0, node_path_1.join)(root, mode);
        ok(exec(process.execPath, [cli, 'build-native', source, 'work', out], root, { ...process.env, VIBE_NATIVE_OPTIMIZATION: mode }));
        const generated = (0, node_fs_1.readFileSync)((0, node_path_1.join)(out, 'program.c'), 'utf8');
        node_assert_1.strict.equal(generated.includes('v_step_quiet(c,'), mode === 's1');
        const value = ((3 * 17 + 13) % 1000003);
        node_assert_1.strict.equal(ok(exec((0, node_path_1.join)(out, 'program'), ['run', '--', '3'], root)), `RESULT ${value}\n`);
    }
    const badout = (0, node_path_1.join)(root, 'bad');
    const invalid = exec(process.execPath, [cli, 'build-native', source, 'work', badout], root, { ...process.env, VIBE_NATIVE_OPTIMIZATION: 'unchecked' });
    node_assert_1.strict.equal(invalid.status, 1);
    node_assert_1.strict.match(invalid.stderr, /optimization|VIBE_NATIVE_OPTIMIZATION/i);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(badout), false);
});
(0, node_test_1.test)('Native S1 uses the polled clone for a positive deadline and live cross-thread cancellation, then resets cleanly', { skip: skipNative, timeout: 30000 }, t => {
    const source = `fn spin(n:int):int {
  let i=0;
  while(i<n){
    i=i+1;
  }
  return i;
}
fn work(n:int):int {
  print(1);
  return spin(n);
}`;
    const built = build(temp(t), 's1-interrupt', source);
    const checks = /^s1-interrupt\.vibe:(2:3|3:3|4:5|9:3|10:3): Execution (deadline exceeded|cancelled)\n$/;
    const deadline = exec(built.bin, ['run', '--fuel', '5000000000', '--timeout-ms', '250', '--', '1000000000'], built.dir);
    node_assert_1.strict.equal(deadline.status, 1);
    node_assert_1.strict.equal(deadline.stdout, '1\n');
    node_assert_1.strict.match(deadline.stderr, checks);
    node_assert_1.strict.match(deadline.stderr, /deadline exceeded/);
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
    ok(exec(nativeInvocation.path, [...nativeInvocation.prefix, '-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O2', '-pthread', thread, '-o', binary, ...nativeLinkFlags], built.dir));
    const cancelled = exec(binary, [], built.dir);
    node_assert_1.strict.equal(ok(cancelled), '1\n1\n');
    node_assert_1.strict.match(cancelled.stderr, checks);
    node_assert_1.strict.match(cancelled.stderr, /cancelled/);
});
(0, node_test_1.test)('Native S1 proof, wide fallback, unproved overflow and division/bounds remain UBSan-clean', { skip: skipNative, timeout: 30000 }, t => {
    const root = temp(t);
    const fixtures = [
        ['san-guard', guardedLoop, [-2147483649, -2147483648, 2147483647, 2147483648, M, -M].map(s => c([s]))],
        ['san-mul', 'fn work(a:int,b:int):int{return a*b;}', [c([2147483647, 2147483647]), c([4294967296, 4294967296]), c([M, -1])]],
        ['san-div', 'fn work(a:int,b:int):int{return a/b;}', [c([-M, -1]), c([1, 0])]],
        ['san-array', 'fn work(a:int):int{let x=int_array_new(a);return int_array_get(x,a);}', [c([2]), c([0])]],
    ];
    for (const [name, source, cases] of fixtures) {
        const built = build(root, name, source), binary = (0, node_path_1.join)(built.dir, 'sanitized');
        ok(exec(nativeInvocation.path, [...nativeInvocation.prefix, '-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O1', '-fsanitize=undefined', '-fno-sanitize-recover=all', (0, node_path_1.join)(built.dir, 'program.c'), '-o', binary, ...nativeLinkFlags], built.dir));
        compare(binary, built.dir, built.program, cases);
    }
});
