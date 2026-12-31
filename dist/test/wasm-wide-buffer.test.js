"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
const node_child_process_1 = require("node:child_process");
const node_worker_threads_1 = require("node:worker_threads");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const wasm_1 = require("../src/wasm");
const linear_buffer_1 = require("../src/wasm/linear-buffer");
const code = `
fn copy(a:f64_array):f64_array{let n=f64_array_length(a);let out=f64_array_new(n);let i=0;while(i<n){f64_array_set(out,i,f64_array_get(a,i));i=i+1;}return out;}
fn second(a:f64_array):f64_array{
 let out=f64_array_new(3);let other=f64_array_new(3);let alias=out;
 f64_array_set(out,0,-0.0);f64_array_set(other,0,9.0);
 f64_array_set(alias,1,f64_array_get(other,0));f64_array_set(a,0,44.0);
 f64_array_set(out,2,f64_array_get(a,0));return alias;
}
fn capacity(a:f64_array):f64_array{
 let n=to_int(f64_array_get(a,0));let out=f64_array_new(n);
 if(n>0){f64_array_set(out,n-1,-1.25);}return out;
}
fn input_last(a:f64_array):f64_array{f64_array_set(a,f64_array_length(a)-1,-9.5);return a;}
fn trap(a:f64_array):f64_array{let out=f64_array_new(2);f64_array_set(out,0,81.0);f64_array_set(out,2,4.0);return out;}
fn read_trap(a:f64_array):f64_array{let out=f64_array_new(1);f64_array_set(out,0,55.0);f64_array_get(out,-1);return out;}
fn huge_trap(a:f64_array):f64_array{let out=f64_array_new(1);f64_array_set(out,9007199254740991,1.0);return out;}
fn text(a:f64_array):f64_array{let out=copy(a);print(5);return out;}
fn numeric(a:f64_array):int{let out=f64_array_new(1);f64_array_set(out,0,12.0);return to_int(f64_array_get(out,0));}
fn write_value(a:f64_array):f64{let out=f64_array_new(1);return f64_array_set(out,0,-0.0);}
fn main():int {let out=f64_array_new(2);f64_array_set(out,0,3.0);return to_int(f64_array_get(out,0));}`;
const ir = (0, ir_1.lower)((0, compiler_1.compile)(code, 'wide.mku'));
const settings = { controlFlow: 'structured', meter: 'inline', depth: 'inline', loop: 'proved' };
function capture(opts = {}, callback = () => { }, mode = 'linear-wide') {
    const artifact = (0, wasm_1.buildWasm)(ir, { ...settings, buffer: mode }), native = WebAssembly.Instance;
    let memory;
    const counts = {};
    let inputActive = 0, outputActive = 0;
    WebAssembly.Instance = new Proxy(native, { construct(target, [module, imports]) {
            const vibe = Object.fromEntries(Object.entries(imports.vibe).map(([k, fn]) => [k, (...args) => {
                    counts[k] = (counts[k] ?? 0) + 1;
                    const result = fn(...args);
                    if (memory) {
                        const header = new DataView(memory.buffer);
                        inputActive = Math.max(inputActive, header.getUint32(linear_buffer_1.LINEAR_BUFFER_ACTIVE, true));
                        outputActive = Math.max(outputActive, header.getUint32(linear_buffer_1.WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE, true));
                    }
                    return result;
                }]));
            const i = new target(module, { ...imports, vibe });
            memory = i.exports.vibe_buffer;
            return i;
        } });
    let vm;
    try {
        vm = (0, wasm_1.createWasmRuntime)(artifact, callback, undefined, opts);
    }
    finally {
        WebAssembly.Instance = native;
    }
    if (mode === 'linear-wide') {
        node_assert_1.strict.equal(memory.buffer.byteLength, linear_buffer_1.WIDE_LINEAR_MEMORY_BYTES);
        node_assert_1.strict.throws(() => memory.grow(1), RangeError);
    }
    return { vm, artifact, counts, memory, active: () => [inputActive, outputActive], wipe: () => node_assert_1.strict.ok(new Uint8Array(memory.buffer).every(b => b === 0)) };
}
(0, node_test_1.test)('wide private slots retain aliases, independent arrays, IEEE values and guest allocation zeroing in all lowering modes', () => {
    const input = Float64Array.of(99, -0, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE, 100).subarray(1, 7);
    for (const controlFlow of ['dispatch', 'structured'])
        for (const meter of ['host', 'inline'])
            for (const depth of ['host', 'inline']) {
                const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, { controlFlow, meter, depth, buffer: 'linear-wide', loop: 'proved' }), () => { });
                node_assert_1.strict.deepEqual(vm.callF64ArrayResult('copy', input), input);
                node_assert_1.strict.ok(Object.is(vm.callF64Array('write_value', input), -0));
                const result = vm.callF64ArrayResult('second', input);
                node_assert_1.strict.deepEqual(result, Float64Array.of(-0, 9, 44));
                result[1] = 0;
                node_assert_1.strict.deepEqual(vm.callF64ArrayResult('second', input), Float64Array.of(-0, 9, 44));
                node_assert_1.strict.ok(Object.is(input[0], -0));
                node_assert_1.strict.equal(input[2], Infinity);
                node_assert_1.strict.equal(vm.callF64Array('numeric', input), 12);
                node_assert_1.strict.equal(vm.runMain(), 3);
                node_assert_1.strict.deepEqual(vm.callF64ArrayResult('capacity', Float64Array.of(3)), Float64Array.of(0, 0, -1.25));
            }
});
(0, node_test_1.test)('bounded slots, exact host fallback and fixed memory at both capacity boundaries', () => {
    for (const size of [0, 1, 8188, 8189, 40956, linear_buffer_1.WIDE_LINEAR_INPUT_CAPACITY + 1, 1_000_000]) {
        const r = capture({ maxOutputBytes: size * 8 }), a = new Float64Array(size);
        if (size)
            a[size - 1] = 13;
        if (size) {
            const b = r.vm.callF64ArrayResult('input_last', a);
            node_assert_1.strict.equal(b.length, a.length);
            node_assert_1.strict.equal(b[b.length - 1], -9.5);
            node_assert_1.strict.equal(a[a.length - 1], 13);
            node_assert_1.strict.equal(r.counts.f64_array_set ?? 0, size <= linear_buffer_1.WIDE_LINEAR_INPUT_CAPACITY ? 0 : 1);
        }
        else
            node_assert_1.strict.throws(() => r.vm.callF64ArrayResult('input_last', a), /out of bounds \(length 0\)/);
        r.wipe();
    }
    for (const size of [0, 1, 8191, linear_buffer_1.WIDE_LINEAR_OUTPUT_CAPACITY, linear_buffer_1.WIDE_LINEAR_OUTPUT_CAPACITY + 1, 1_000_000]) {
        const r = capture({ maxOutputBytes: size * 8 }), v = r.vm.callF64ArrayResult('capacity', Float64Array.of(size));
        node_assert_1.strict.equal(v.length, size);
        if (size)
            node_assert_1.strict.equal(v[size - 1], -1.25);
        node_assert_1.strict.ok(v.subarray(0, Math.max(0, size - 1)).every(x => x === 0));
        node_assert_1.strict.equal(r.counts.f64_array_set ?? 0, size > linear_buffer_1.WIDE_LINEAR_OUTPUT_CAPACITY ? 1 : 0);
        node_assert_1.strict.deepEqual(r.active(), [1, size <= linear_buffer_1.WIDE_LINEAR_OUTPUT_CAPACITY ? size + 1 : 0]);
        r.wipe();
    }
});
(0, node_test_1.test)('exact source errors, allocation/copy-out/fuel/output limits and error cleanup', () => {
    const input = Float64Array.of(1.25, 2.5);
    function result(opt, fn, mode) {
        let output = '';
        const r = capture(opt, s => output += s, mode);
        try {
            return { value: r.vm.callF64ArrayResult(fn, input), output };
        }
        catch (e) {
            return { error: e.message, output };
        }
        finally {
            if (mode === 'linear-wide')
                r.wipe();
        }
    }
    for (const n of [0, 31, 32, 63, 64, 95, 96, 97, 128])
        node_assert_1.strict.deepEqual(result({ maxAllocationBytes: n }, 'copy', 'linear-wide'), result({ maxAllocationBytes: n }, 'copy', 'host'));
    for (const n of [0, 15, 16, 17, 18])
        node_assert_1.strict.deepEqual(result({ maxOutputBytes: n }, 'text', 'linear-wide'), result({ maxOutputBytes: n }, 'text', 'host'));
    for (let n = 0; n < 23; n++)
        node_assert_1.strict.deepEqual(result({ maxSteps: n }, 'copy', 'linear-wide'), result({ maxSteps: n }, 'copy', 'host'));
    for (const fn of ['trap', 'read_trap', 'huge_trap']) {
        const r = result({}, fn, 'linear-wide');
        node_assert_1.strict.match(r.error, /wide\.mku:.*out of bounds/);
        node_assert_1.strict.deepEqual(r, result({}, fn, 'host'));
    }
    node_assert_1.strict.deepEqual(result({ maxAllocationBytes: 96, maxOutputBytes: 16 }, 'copy', 'linear-wide').value, input);
    node_assert_1.strict.match(result({ maxAllocationBytes: 95 }, 'copy', 'linear-wide').error, /allocation limit/);
    node_assert_1.strict.match(result({ maxOutputBytes: 15 }, 'copy', 'linear-wide').error, /output limit/);
});
(0, node_test_1.test)('no host get/set in quiet copy, active and unusual inputs fall back; unrelated handles remain host-side', () => {
    const a = Float64Array.from({ length: 40960 }, (_, i) => i / 8);
    // Output capacity is independent of input capacity: choose 8192 here.
    const small = a.subarray(0, 8192);
    for (const options of [{}, { signal: new AbortController().signal }, { timeoutMs: 10000 }, { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) }]) {
        const r = capture(options), active = Object.keys(options).length > 0;
        node_assert_1.strict.deepEqual(r.vm.callF64ArrayResult('copy', small), small);
        node_assert_1.strict.equal(r.counts.f64_array_get ?? 0, active ? small.length : 0);
        node_assert_1.strict.equal(r.counts.f64_array_set ?? 0, active ? small.length : 0);
        node_assert_1.strict.equal(r.counts.step_v1 ?? 0, active ? small.length * 3 + 5 : 0);
        node_assert_1.strict.deepEqual(r.active(), active ? [0, 0] : [1, 8193]);
        r.wipe();
    }
    const r = capture();
    node_assert_1.strict.deepEqual(r.vm.callF64ArrayResult('second', Float64Array.of(1)), Float64Array.of(-0, 9, 44));
    node_assert_1.strict.equal(r.counts.f64_array_set, 1);
    node_assert_1.strict.equal(r.counts.f64_array_get, 1);
    r.wipe();
    const fallback = capture();
    class Sub extends Float64Array {
    }
    node_assert_1.strict.deepEqual(fallback.vm.callF64ArrayResult('copy', new Sub([1.5, 2.5])), Float64Array.of(1.5, 2.5));
    node_assert_1.strict.equal(fallback.counts.f64_array_get, 2);
    node_assert_1.strict.equal(fallback.counts.f64_array_set, 2);
    node_assert_1.strict.throws(() => fallback.vm.callF64ArrayResult('copy', new Float64Array(new SharedArrayBuffer(8))), /shared memory/);
    const dead = Float64Array.of(1);
    structuredClone(dead.buffer, { transfer: [dead.buffer] });
    node_assert_1.strict.throws(() => fallback.vm.callF64ArrayResult('copy', dead), TypeError);
    fallback.wipe();
});
(0, node_test_1.test)('private slots scrub on reuse, copy-out failure, callback error and reentry; active cancellation remains', () => {
    let cb = () => { };
    const r = capture({}, () => cb());
    for (let i = 0; i < 200; i++) {
        const a = Float64Array.of(i + .5, 2.5);
        if (i % 10 === 0)
            node_assert_1.strict.throws(() => r.vm.callF64ArrayResult('trap', a), /out of bounds/);
        const old = r.vm.callF64ArrayResult('copy', a);
        node_assert_1.strict.deepEqual(old, a);
        r.wipe();
        old[0] = 0;
        node_assert_1.strict.equal(a[0], i + .5);
    }
    cb = () => r.vm.callF64ArrayResult('copy', Float64Array.of(1));
    node_assert_1.strict.throws(() => r.vm.callF64ArrayResult('text', Float64Array.of(1)), /Reentrant/);
    r.wipe();
    cb = () => { };
    node_assert_1.strict.deepEqual(r.vm.callF64ArrayResult('copy', Float64Array.of(7)), Float64Array.of(7));
    r.wipe();
    const limited = capture({ maxOutputBytes: 15 });
    node_assert_1.strict.throws(() => limited.vm.callF64ArrayResult('copy', Float64Array.of(1, 2)), /output limit/);
    limited.wipe();
    node_assert_1.strict.equal(limited.vm.callF64Array('numeric', Float64Array.of(1)), 12);
    limited.wipe();
    const c = new AbortController(), active = capture({ signal: c.signal }, () => c.abort());
    node_assert_1.strict.throws(() => active.vm.callF64ArrayResult('text', Float64Array.of(2)), /Execution cancelled/);
    active.wipe();
    node_assert_1.strict.throws(() => capture({ timeoutMs: 0 }).vm.callF64ArrayResult('copy', Float64Array.of(1)), /deadline exceeded/);
});
(0, node_test_1.test)('live worker cancellation in a guest output-writing loop with wide artifact', async () => {
    const code = 'fn hold(a:f64_array):f64_array{let out=f64_array_new(1);print(1);while(true){f64_array_set(out,0,1.0);}return out;}fn main():int{return 0;}';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const script = `const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear-wide',depth:'inline',loop:'proved'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64ArrayResult('hold',Float64Array.of(7));parentPort.postMessage('returned');}
 catch(e){parentPort.postMessage(e.message);}`;
    const worker = new node_worker_threads_1.Worker(script, { eval: true, workerData: { root: (0, node_path_1.resolve)('dist/src'), code, flag: flag.buffer } });
    try {
        await new Promise((ok, fail) => {
            let started = false;
            const timer = setTimeout(() => fail(new Error('worker timeout')), 8000);
            worker.on('error', e => { clearTimeout(timer); fail(e); });
            worker.on('message', m => {
                if (m === 'started') {
                    started = true;
                    setTimeout(() => Atomics.store(flag, 0, 1), 10);
                }
                else {
                    clearTimeout(timer);
                    try {
                        node_assert_1.strict.ok(started);
                        node_assert_1.strict.match(m, /Execution cancelled/);
                        ok();
                    }
                    catch (e) {
                        fail(e);
                    }
                }
            });
        });
    }
    finally {
        await worker.terminate();
    }
});
(0, node_test_1.test)('opt-in CLI, portable typed bulk, no-array default unchanged, mismatched layout rejected', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-wide-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/roi-overlap-batch.mku'), dest = (0, node_path_1.join)(root, 'pack');
    try {
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_BUFFER: 'linear-wide' }), { buffer: 'linear-wide' });
        node_assert_1.strict.throws(() => (0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_BUFFER: 'linear-wide', VIBE_WASM_BUFFER: 'linear' }), /Conflicting/);
        const c = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'build-wasm', src, dest], { encoding: 'utf8', timeout: 15000, env: { ...process.env, MELLOKU_WASM_BUFFER: 'linear-wide', MELLOKU_WASM_METER: 'inline', MELLOKU_WASM_DEPTH: 'inline', MELLOKU_WASM_CONTROL_FLOW: 'structured' } });
        node_assert_1.strict.equal(c.status, 0, c.stderr);
        const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program.json'), 'utf8'));
        node_assert_1.strict.equal(meta.wideLinearBuffer, true);
        const run = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(run.status, 0, run.stderr);
        const bulk = (0, node_child_process_1.spawnSync)(process.execPath, ['-e', `const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64ArrayResult('roi_overlap_batch',Float64Array.of(0,0,2,2,0,0,1,1))[0])`], { cwd: dest, encoding: 'utf8' });
        node_assert_1.strict.equal(bulk.status, 0, bulk.stderr);
        node_assert_1.strict.equal(bulk.stdout, '0.25\n');
        const empty = (0, ir_1.lower)((0, compiler_1.compile)('fn main():int{return 1;}'));
        node_assert_1.strict.deepEqual((0, wasm_1.buildWasm)(empty), (0, wasm_1.buildWasm)(empty, { buffer: 'linear-wide' }));
        const a = (0, wasm_1.buildWasm)(ir, { buffer: 'linear-wide' });
        node_assert_1.strict.throws(() => (0, wasm_1.createWasmRuntime)({ ...a, wideLinearBuffer: undefined }, () => { }), /private buffer memory/);
        node_assert_1.strict.throws(() => (0, wasm_1.createWasmRuntime)({ ...a, linearBuffer: undefined }, () => { }), /wide buffer layout/);
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('previous pure read-only proof extends only to the actual bound, exact fuel and IEEE order', () => {
    const prog = (0, ir_1.lower)((0, compiler_1.compile)((0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8'), 'wide-rms.mku'));
    const a = (0, wasm_1.buildWasm)(prog, { ...settings, buffer: 'linear-wide', countHot: true });
    node_assert_1.strict.equal(a.provenLoops?.length, 1);
    for (const len of [0, 8188, 8189, 40956, 40957]) {
        const input = new Float64Array(len).fill(.25), counts = {};
        let memory;
        const native = WebAssembly.Instance;
        WebAssembly.Instance = new Proxy(native, { construct(target, [module, imports]) {
                const vibe = Object.fromEntries(Object.entries(imports.vibe).map(([k, fn]) => [k, (...args) => {
                        const key = k === 'hot_probe' ? 'hot_' + args[0] : k;
                        counts[key] = (counts[key] ?? 0) + 1;
                        return fn(...args);
                    }]));
                const i = new target(module, { ...imports, vibe });
                memory = i.exports.vibe_buffer;
                return i;
            } });
        let vm;
        try {
            vm = (0, wasm_1.createWasmRuntime)(a, () => { });
        }
        finally {
            WebAssembly.Instance = native;
        }
        const val = vm.callF64Array('rms', input);
        node_assert_1.strict.ok(Object.is(val, len > 0 ? .25 : 0));
        node_assert_1.strict.equal(counts.hot_6 ?? 0, len > 0 && len <= linear_buffer_1.WIDE_LINEAR_INPUT_CAPACITY ? 1 : 0);
        node_assert_1.strict.ok(new Uint8Array(memory.buffer).every(b => b === 0));
        for (const steps of [Math.max(0, len * 5 + 4), len * 5 + 5, len * 5 + 6]) {
            const run = (loop) => {
                const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(prog, { ...settings, loop, buffer: 'linear-wide' }), () => { }, undefined, { maxSteps: steps });
                try {
                    return { v: vm.callF64Array('rms', input) };
                }
                catch (e) {
                    return { err: e.message };
                }
            };
            node_assert_1.strict.deepEqual(run('proved'), run('checked'));
        }
    }
});
