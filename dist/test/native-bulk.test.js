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
const package_1 = require("../src/native/package");
const native_1 = require("../src/native");
const wasm_1 = require("../src/wasm");
const native = process.platform === 'linux' && process.arch === 'x64' || process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch);
const source = (0, node_fs_1.readFileSync)('examples/roi-overlap-batch.mku', 'utf8');
const ir = (s = source) => (0, ir_1.lower)((0, compiler_1.compile)(s, 'bulk.mku'));
const abi = { entryABI: 'f64-array-v1' };
const artifact = (0, wasm_1.buildWasm)(ir());
const rows = Float64Array.of(0, 0, 2, 2, 0, 0, 1, 1, 0, 0, 2, 2, 4, 0, 1, 1, .25, .5, 3.5, 2, .5, 1, 2.25, 1);
function encode(a) { const b = Buffer.alloc(a.length * 8); for (let i = 0; i < a.length; i++)
    b.writeDoubleLE(a[i], i * 8); return b; }
function decode(b) { node_assert_1.strict.equal(b.length % 8, 0); return Float64Array.from({ length: b.length / 8 }, (_, i) => b.readDoubleLE(i * 8)); }
function run(dest, input, output, flags = []) {
    return (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'program'), ['run', ...flags, '--', input, output], { encoding: 'utf8', timeout: 15000 });
}
function ref(p, fn, data, opts = {}) {
    let stdout = '', stderr = '';
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(p), s => stdout += s, undefined, opts);
    try {
        return { v: vm.callF64ArrayResult(fn, data), stdout, stderr };
    }
    catch (e) {
        stderr = e.message + '\n';
        return { stdout, stderr };
    }
}
(0, node_test_1.test)('native typed ABI is explicit and scoped; default old native still rejects unsupported types and old modes', () => {
    node_assert_1.strict.deepEqual((0, native_1.nativeBuildOptionsFromEnv)({}), {});
    node_assert_1.strict.deepEqual((0, native_1.nativeBuildOptionsFromEnv)({ MELLOKU_NATIVE_ABI: 'f64-array-v1' }), abi);
    node_assert_1.strict.throws(() => (0, native_1.nativeBuildOptionsFromEnv)({ MELLOKU_NATIVE_ABI: 'f64-array-v1', VIBE_NATIVE_ABI: 'int-v1' }), /Conflicting/);
    node_assert_1.strict.throws(() => (0, native_1.nativeBuildOptionsFromEnv)({ MELLOKU_NATIVE_ABI: 'pointer' }), /must be int-v1 or f64-array-v1/);
    const p = ir();
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(p, 'roi_overlap_batch'), /not supported by native AOT/);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(p, 'roi_overlap_batch', { ...abi, optimization: 's1' }), /stock lowering only/);
    node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(p, 'roi_overlap', abi), /exactly f64_array -> f64_array/);
    const c = (0, native_1.emitNativeC)(p, 'roi_overlap_batch', abi);
    node_assert_1.strict.match(c, /bulk-runtime.h/);
    node_assert_1.strict.match(c, /v_f64_array_get/);
    node_assert_1.strict.match(c, /v_f64_array_set/);
    node_assert_1.strict.match(c, /vibe_bulk_entry/);
    node_assert_1.strict.doesNotMatch(c, /vibe_entry\(VCtx \*c, const vi \*args\)/);
    const old = ir('fn work(a:int):int{return a+1;}fn main():int{return work(0);}');
    node_assert_1.strict.equal((0, native_1.emitNativeC)(old, 'work'), (0, native_1.emitNativeC)(old, 'work', { entryABI: 'int-v1' }));
    const invalid = [
        'fn work(a:f64_array):f64_array{if(false){print("bad");}return a;}fn main():int{return 0;}',
        'fn work(a:f64_array):f64_array{if(false){print(1.0);}return a;}fn main():int{return 0;}',
        'struct P{x:f64;}fn work(a:f64_array):f64_array{let p=P(1.0);return a;}fn main():int{return 0;}',
    ];
    for (const s of invalid)
        node_assert_1.strict.throws(() => (0, native_1.emitNativeC)(ir(s), 'work', abi), /AOT unsupported/);
});
(0, node_test_1.test)('native complete public ROI typed output exactly matches WASM, including varied real fractional values and large files', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-bulk-')), dest = (0, node_path_1.join)(root, 'build');
    try {
        (0, package_1.buildNative)(ir(), 'roi_overlap_batch', dest, abi);
        const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'target.json'), 'utf8'));
        node_assert_1.strict.equal(meta.entryABI, 'f64-array-v1');
        node_assert_1.strict.ok(meta.inputs['bulk-runtime.h']);
        node_assert_1.strict.ok(meta.inputs['bulk-runner.h']);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)((0, node_path_1.join)(dest, 'runner.h')));
        for (const size of [0, 1, 3, 256, 1024, 4096, 16384]) {
            const data = new Float64Array(size * 8);
            for (let i = 0; i < size; i++) {
                const p = (i % 127) / 8;
                data.set(i % 3 === 0 ? [p, p, 3.5, 3, p + .5, p + .25, 2.25, 1.5] : i % 3 === 1 ? [p, p, 2, 2, p + 3, p, 1, 1] : [p, p, 1, 1, p - 1, p - 1, 4, 4], i * 8);
            }
            const input = (0, node_path_1.join)(root, 'input-' + size), out = (0, node_path_1.join)(root, 'output-' + size);
            const bytes = encode(data);
            (0, node_fs_1.writeFileSync)(input, bytes);
            const v = (0, wasm_1.createWasmRuntime)(artifact, () => { }).callF64ArrayResult('roi_overlap_batch', data);
            const r = run(dest, input, out, ['--roi-pairs']);
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, '');
            node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(out), encode(v));
            node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(input), bytes);
        }
        node_assert_1.strict.ok((0, node_fs_1.readdirSync)(root).every(n => !n.includes('.melloku-')));
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native exact fuel, allocation, raw result output, trap location and pre-cancel/deadline equal WASM', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-bulk-limits-')), dest = (0, node_path_1.join)(root, 'build');
    try {
        const p = ir();
        (0, package_1.buildNative)(p, 'roi_overlap_batch', dest, abi);
        const input = (0, node_path_1.join)(root, 'input'), out = (0, node_path_1.join)(root, 'out');
        (0, node_fs_1.writeFileSync)(input, encode(rows));
        const cases = [
            ...Array.from({ length: 65 }, (_, n) => ({ opts: { maxSteps: n }, flags: ['--fuel', String(n)] })),
            ...[0, 16, 207, 208, 239, 240, 287, 288, 289].map(n => ({ opts: { maxAllocationBytes: n }, flags: ['--allocation', String(n)] })),
            ...[0, 23, 24, 25].map(n => ({ opts: { maxOutputBytes: n }, flags: ['--output', String(n)] })),
            { opts: { signal: AbortSignal.abort() }, flags: ['--cancel'] }, { opts: { timeoutMs: 0 }, flags: ['--timeout-ms', '0'] }
        ];
        for (const c of cases) {
            const want = ref(p, 'roi_overlap_batch', rows, c.opts), actual = run(dest, input, out, c.flags);
            node_assert_1.strict.equal(actual.status, want.stderr ? 1 : 0, c.flags.join(' ') + ' ' + actual.stderr);
            node_assert_1.strict.equal(actual.stderr, want.stderr);
            node_assert_1.strict.equal(actual.stdout, want.stdout);
            if (want.v) {
                node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(out), encode(want.v));
                (0, node_fs_1.rmSync)(out);
            }
            else
                node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
        }
        // With malformed raw packed input, exact checked get source error,
        // rather than a partial result or a host validation error.
        const bad = Float64Array.of(...rows, 1);
        (0, node_fs_1.writeFileSync)(input, encode(bad));
        const actual = run(dest, input, out), want = ref(p, 'roi_overlap_batch', bad);
        node_assert_1.strict.equal(actual.status, 1);
        node_assert_1.strict.equal(actual.stderr, want.stderr);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native guest aliasing, fresh zeroes, signed zero/NaN/Inf, mixed binary/text budget and distinct int/f64 handles', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-bulk-alias-')), dest = (0, node_path_1.join)(root, 'build');
    const code = `
 fn work(a:f64_array):f64_array{
   let mode=to_int(f64_array_get(a,0));let alias=a;
   if(mode==0){f64_array_set(alias,0,-0.0);f64_array_set(alias,1,1.0/0.0);f64_array_set(alias,2,0.0/0.0);return a;}
   let ints=int_array_new(1);int_array_set(ints,0,2);
   let out=f64_array_new(3);let same=out;f64_array_set(same,0,to_f64(int_array_get(ints,0)));f64_array_set(a,0,11.0);
   f64_array_set(out,2,f64_array_get(alias,0));print(5);return out;
 }fn main():int{return 0;}`;
    const p = ir(code);
    try {
        (0, package_1.buildNative)(p, 'work', dest, abi);
        for (const mode of [0, 1])
            for (const lim of [0, 23, 24, 25, 26, 100]) {
                const data = Float64Array.of(mode, 2.0, 3.0), input = (0, node_path_1.join)(root, 'input'), out = (0, node_path_1.join)(root, 'out');
                (0, node_fs_1.writeFileSync)(input, encode(data));
                const want = ref(p, 'work', data, { maxOutputBytes: lim }), actual = run(dest, input, out, ['--output', String(lim)]);
                node_assert_1.strict.equal(actual.status, want.stderr ? 1 : 0, actual.stderr);
                node_assert_1.strict.equal(actual.stdout, want.stdout);
                node_assert_1.strict.equal(actual.stderr, want.stderr);
                node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(input), encode(data));
                if (want.v) {
                    node_assert_1.strict.deepEqual(decode((0, node_fs_1.readFileSync)(out)), want.v);
                    (0, node_fs_1.rmSync)(out);
                }
                else
                    node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
            }
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native file host bounds/schema, no overwrite/symlink/partial on error, real CLI package entry', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-bulk-file-')), dest = (0, node_path_1.join)(root, 'build'), cli = (0, node_path_1.resolve)('dist/src/cli.js');
    try {
        const build = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'build-native', (0, node_path_1.resolve)('examples/roi-overlap-batch.mku'), 'roi_overlap_batch', dest], { encoding: 'utf8', timeout: 20000, env: { ...process.env, MELLOKU_NATIVE_ABI: 'f64-array-v1' } });
        node_assert_1.strict.equal(build.status, 0, build.stderr);
        const input = (0, node_path_1.join)(root, 'input'), output = (0, node_path_1.join)(root, 'out');
        (0, node_fs_1.writeFileSync)(input, encode(rows));
        (0, node_fs_1.writeFileSync)(output, 'sentinel');
        node_assert_1.strict.equal(run(dest, input, output).status, 1);
        node_assert_1.strict.equal((0, node_fs_1.readFileSync)(output, 'utf8'), 'sentinel');
        (0, node_fs_1.rmSync)(output);
        const target = (0, node_path_1.join)(root, 'target');
        (0, node_fs_1.writeFileSync)(target, 'keep');
        (0, node_fs_1.symlinkSync)(target, output);
        node_assert_1.strict.equal(run(dest, input, output).status, 1);
        node_assert_1.strict.equal((0, node_fs_1.readFileSync)(target, 'utf8'), 'keep');
        (0, node_fs_1.rmSync)(output);
        node_assert_1.strict.equal(run(dest, input, input).status, 1);
        node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(input), encode(rows));
        for (const bad of [Buffer.alloc(7), encode(Float64Array.of(0)), encode(Float64Array.of(0, 0, 0, 1, 0, 0, 1, 1)), encode(Float64Array.of(NaN, 0, 1, 1, 0, 0, 1, 1))]) {
            (0, node_fs_1.writeFileSync)(input, bad);
            node_assert_1.strict.equal(run(dest, input, output, ['--roi-pairs']).status, 1);
            node_assert_1.strict.equal((0, node_fs_1.existsSync)(output), false);
        }
        (0, node_fs_1.truncateSync)(input, 8000008);
        node_assert_1.strict.equal(run(dest, input, output).status, 1);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(output), false);
        node_assert_1.strict.equal(run(dest, root, output).status, 1);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(output), false);
        if (process.platform === 'linux') {
            const pipe = (0, node_path_1.join)(root, 'pipe');
            node_assert_1.strict.equal((0, node_child_process_1.spawnSync)('mkfifo', [pipe], { timeout: 5000 }).status, 0);
            node_assert_1.strict.equal(run(dest, pipe, output).status, 1);
            node_assert_1.strict.equal((0, node_fs_1.existsSync)(output), false);
        }
        node_assert_1.strict.ok((0, node_fs_1.readdirSync)(root).every(n => !n.includes('.melloku-')));
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native C trusted embedding: independent copies, reusable after errors and live cancel, UBSan-clean', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-bulk-live-')), dest = (0, node_path_1.join)(root, 'build');
    const code = `fn work(a:f64_array):f64_array{
  let mode=to_int(f64_array_get(a,0));
  if(mode==0){let alias=a;f64_array_set(alias,1,-0.0);return a;}
  if(mode==1){print(1);while(true){let x=f64_array_get(a,0);}return a;}
  if(mode==2){let b=f64_array_new(1);f64_array_set(b,1,3.0);return b;}
  return a;
 }fn main():int{return 0;}`;
    try {
        (0, package_1.buildNative)(ir(code), 'work', dest, abi);
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(dest, 'host.c'), `
#define MELLOKU_BULK_NO_MAIN
#include "program.c"
#include <assert.h>
#include <pthread.h>
static void *stop(void *p){struct timespec t={.tv_sec=0,.tv_nsec=100000000};nanosleep(&t,NULL);atomic_store((_Atomic int32_t *)p,1);return NULL;}
int main(void){
 double a[]={0,5};BulkLimits lim=bulk_defaults();
 BulkResult result=bulk_invoke(a,2,lim);assert(result.ok&&result.length==2&&a[1]==5&&signbit(result.values[1]));
 result.values[0]=42;assert(a[0]==0);bulk_release(&result);assert(!result.values&&!result.ok);
 double b[]={2,5};result=bulk_invoke(b,2,lim);assert(!result.ok&&!result.values);
 double c[]={1,5};_Atomic int32_t flag=0;pthread_t thread;
 assert(pthread_create(&thread,NULL,stop,&flag)==0);lim.cancel=&flag;lim.steps=1000000000;
 result=bulk_invoke(c,2,lim);assert(!result.ok&&!result.values);assert(pthread_join(thread,NULL)==0);
 lim=bulk_defaults();result=bulk_invoke(a,2,lim);assert(result.ok&&signbit(result.values[1]));bulk_release(&result);
 return 0;
}`);
        const target = (0, package_1.resolveNativeTarget)(), compiler = (0, package_1.nativeCompilerCommand)(target), args = ['-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O1', '-ffp-contract=off', '-fsanitize=undefined', '-fno-sanitize-recover=all', '-pthread', 'host.c', '-o', 'host', '-lm'];
        const cc = (0, node_child_process_1.spawnSync)(compiler.path, [...compiler.prefix, ...args], { cwd: dest, encoding: 'utf8', timeout: 30000 });
        node_assert_1.strict.equal(cc.status, 0, cc.stderr);
        const r = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'host'), [], { encoding: 'utf8', timeout: 15000 });
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, '1\n');
        node_assert_1.strict.match(r.stderr, /Array index 1 out of bounds \(length 1\)/);
        node_assert_1.strict.match(r.stderr, /Execution cancelled/);
        node_assert_1.strict.doesNotMatch(r.stderr, /runtime error:|UndefinedBehaviorSanitizer/);
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native typed bulk exact depth boundary, invalid array lengths/conversion and maximum result budget', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-bulk-depth-')), dest = (0, node_path_1.join)(root, 'build');
    const code = `
 fn descend(a:f64_array,n:int):f64_array{if(n==0){return a;}return descend(a,n-1);}
 fn work(a:f64_array):f64_array{
  let mode=to_int(f64_array_get(a,0));
  if(mode==0){return descend(a,to_int(f64_array_get(a,1)));}
  return f64_array_new(to_int(f64_array_get(a,1)));
 }fn main():int{return 0;}`;
    const p = ir(code);
    try {
        (0, package_1.buildNative)(p, 'work', dest, abi);
        const input = (0, node_path_1.join)(root, 'input'), out = (0, node_path_1.join)(root, 'out');
        const cases = [
            { data: Float64Array.of(0, 254), opts: {}, flags: [] },
            { data: Float64Array.of(0, 255), opts: {}, flags: [] },
            ...[-1, 1000001, NaN, Infinity, -Infinity, 9007199254740992].map(n => ({ data: Float64Array.of(1, n), opts: {}, flags: [] })),
            { data: Float64Array.of(1, 1000000), opts: {}, flags: [] },
            { data: Float64Array.of(1, 1000000), opts: { maxOutputBytes: 8000000 }, flags: ['--output', '8000000'] },
        ];
        for (const c of cases) {
            (0, node_fs_1.writeFileSync)(input, encode(c.data));
            const want = ref(p, 'work', c.data, c.opts), actual = run(dest, input, out, c.flags);
            node_assert_1.strict.equal(actual.status, want.stderr ? 1 : 0, actual.stderr);
            node_assert_1.strict.equal(actual.stderr, want.stderr);
            if (want.v) {
                node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)(out), encode(want.v));
                (0, node_fs_1.rmSync)(out);
            }
            else
                node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
        }
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
