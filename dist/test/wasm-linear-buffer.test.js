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
fn read(a:f64_array,i:int):f64{return f64_array_get(a,i);}
fn first(a:f64_array):f64{return read(a,0);}
fn length(a:f64_array):int{return f64_array_length(a);}
fn last(a:f64_array):f64{return read(a,f64_array_length(a)-1);}
fn negative(a:f64_array):f64{return read(a,-1);}
fn outside(a:f64_array):f64{return read(a,f64_array_length(a));}
fn huge(a:f64_array):f64{return read(a,9007199254740991);}
fn mutate(a:f64_array):f64 {
 let alias=a; let independent=f64_array_new(2);
 f64_array_set(independent,0,8.0);f64_array_set(independent,1,-0.0);
 print(f64_array_get(a,0));f64_array_set(alias,0,9.25);
 print(f64_array_get(a,0));print(f64_array_get(independent,0));
 print(1.0/f64_array_get(independent,1));print(f64_array_get(a,1));
 alias=independent;print(f64_array_length(alias));print(f64_array_get(alias,0));
 return read(a,0)+read(a,1);
}
fn trap(a:f64_array):f64{f64_array_set(a,0,333.0);return read(a,-1);}
fn main():int {let a=f64_array_new(1);f64_array_set(a,0,3.0);return to_int(read(a,0));}`;
const ir = (0, ir_1.lower)((0, compiler_1.compile)(code, 'buffer.mku'));
function compare(name, input, options = {}) {
    function run(buffer, controlFlow, meter) {
        let output = '';
        const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, { buffer, controlFlow, meter }), s => output += s, undefined, options);
        try {
            return { value: vm.callF64Array(name, input), output };
        }
        catch (e) {
            return { error: e.message, output };
        }
    }
    const ref = run('host', 'dispatch', 'host');
    for (const controlFlow of ['dispatch', 'structured'])
        for (const meter of ['host', 'inline'])
            node_assert_1.strict.deepEqual(run('linear', controlFlow, meter), ref, name + '/' + controlFlow + '/' + meter);
    return ref;
}
(0, node_test_1.test)('private view preserves aliases, unrelated handles, callback mutation of original input and runMain fallback', () => {
    const input = Float64Array.of(99, 1.5, 2.5, 100).subarray(1, 3);
    node_assert_1.strict.deepEqual(compare('mutate', input), { value: 11.75, output: '1.5\n9.25\n8\n-Infinity\n2.5\n2\n8\n' });
    node_assert_1.strict.deepEqual([...input], [1.5, 2.5]);
    const art = (0, wasm_1.buildWasm)(ir, { controlFlow: 'structured', meter: 'inline', buffer: 'linear' });
    const vm = (0, wasm_1.createWasmRuntime)(art, () => { input[1] = 1000; });
    node_assert_1.strict.equal(vm.callF64Array('mutate', input), 11.75);
    node_assert_1.strict.equal(input[0], 1.5);
    node_assert_1.strict.equal(input[1], 1000);
    node_assert_1.strict.equal(vm.runMain(), 3);
    node_assert_1.strict.equal(vm.callF64Array('first', Float64Array.of(2.5)), 2.5);
});
(0, node_test_1.test)('IEEE semantics and exact source-located checked bounds, empty and capacity fallback', () => {
    for (const value of [-0, 0, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE, -2.5])
        node_assert_1.strict.ok(Object.is(compare('first', Float64Array.of(value)).value, value));
    for (const size of [0, 1, 2, 256, 4096, linear_buffer_1.LINEAR_BUFFER_CAPACITY, linear_buffer_1.LINEAR_BUFFER_CAPACITY + 1, 1000000]) {
        const input = new Float64Array(size);
        if (size)
            input[size - 1] = -2.75;
        node_assert_1.strict.equal(compare('length', input).value, size);
        if (size)
            node_assert_1.strict.equal(compare('last', input).value, -2.75);
        for (const name of ['negative', 'outside', 'huge'])
            node_assert_1.strict.match(compare(name, input).error ?? '', /buffer\.mku:.*out of bounds \(length /);
    }
    node_assert_1.strict.match(compare('first', new Float64Array(0)).error ?? '', /out of bounds \(length 0\)/);
});
(0, node_test_1.test)('identical fuel, allocation, output and interrupt errors; fresh snapshots after traps and reentry', () => {
    const a = Float64Array.of(1.5, 2.5);
    for (const n of [0, 15, 16, 31, 32, 63, 64, 65])
        compare('mutate', a, { maxAllocationBytes: n });
    for (let n = 0; n < 27; n++) {
        compare('mutate', a, { maxSteps: n });
        compare('mutate', a, { maxOutputBytes: n });
    }
    for (const opts of [{ timeoutMs: 0 }, { signal: AbortSignal.abort() }, { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) }, { maxSteps: Number.MAX_SAFE_INTEGER }]) {
        if (opts.cancelFlag)
            Atomics.store(opts.cancelFlag, 0, 1);
        compare('mutate', a, opts);
    }
    node_assert_1.strict.match(compare('trap', a).error ?? '', /out of bounds/);
    const artifact = (0, wasm_1.buildWasm)(ir, { controlFlow: 'structured', meter: 'inline', buffer: 'linear' });
    let cb = () => { };
    const vm = (0, wasm_1.createWasmRuntime)(artifact, () => cb());
    for (let i = 0; i < 1000; i++) {
        if (i % 20 === 0)
            node_assert_1.strict.throws(() => vm.callF64Array('trap', a), /out of bounds/);
        node_assert_1.strict.equal(vm.callF64Array('first', a), 1.5);
        node_assert_1.strict.equal(vm.runMain(), 3);
    }
    cb = () => vm.callF64Array('first', a);
    node_assert_1.strict.throws(() => vm.callF64Array('mutate', a), /Reentrant/);
    cb = () => { };
    node_assert_1.strict.equal(vm.callF64Array('mutate', a), 11.75);
    node_assert_1.strict.deepEqual([...a], [1.5, 2.5]);
});
function instrument(options = {}, meter = 'inline') {
    const prog = (0, ir_1.lower)((0, compiler_1.compile)((0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8'), 'real-rms.mku'));
    const artifact = (0, wasm_1.buildWasm)(prog, { controlFlow: 'structured', meter, buffer: 'linear' }), native = WebAssembly.Instance;
    let header, atFlag = null, atLength = null;
    const counts = {};
    WebAssembly.Instance = new Proxy(native, { construct(target, [module, imports]) {
            const vibe = Object.fromEntries(Object.entries(imports.vibe).map(([k, fn]) => [k, (...args) => {
                    counts[k] = (counts[k] ?? 0) + 1;
                    if (k === 'f64_sqrt') {
                        atFlag = header.getUint32(linear_buffer_1.LINEAR_BUFFER_ACTIVE, true);
                        atLength = header.getUint32(linear_buffer_1.LINEAR_BUFFER_LENGTH, true);
                    }
                    return fn(...args);
                }]));
            const instance = new target(module, { ...imports, vibe }), memory = instance.exports.vibe_buffer;
            node_assert_1.strict.ok(memory instanceof WebAssembly.Memory);
            node_assert_1.strict.equal(memory.buffer.byteLength, 65536);
            // Fixed maximum. Avoid grow(0), which could detach a non-shared view.
            node_assert_1.strict.throws(() => memory.grow(1), RangeError);
            if (meter === 'inline')
                node_assert_1.strict.equal(memory, instance.exports.vibe_meter);
            header = new DataView(memory.buffer);
            return instance;
        } });
    let vm;
    try {
        vm = (0, wasm_1.createWasmRuntime)(artifact, () => { }, undefined, options);
    }
    finally {
        WebAssembly.Instance = native;
    }
    return { header: header, counts, getFlag: () => atFlag, getLength: () => atLength, vm };
}
(0, node_test_1.test)('quiet get/length imports eliminated; interruptible, oversized fallback; memory scrubbed even after traps', () => {
    const a = Float64Array.from({ length: 4096 }, (_, i) => (i % 513 - 256) / 256);
    for (const meter of ['host', 'inline'])
        for (const mode of ['quiet', 'signal', 'flag', 'timeout', 'oversized']) {
            const opts = mode === 'signal' ? { signal: new AbortController().signal } : mode === 'flag' ? { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) } : mode === 'timeout' ? { timeoutMs: 10000 } : {};
            const ob = instrument({ ...opts, maxSteps: 100000 }, meter), input = mode === 'oversized' ? new Float64Array(linear_buffer_1.LINEAR_BUFFER_CAPACITY + 1).fill(.25) : a;
            node_assert_1.strict.equal(ob.vm.callF64Array('rms', input), mode === 'oversized' ? .25 : 0.57739826868975);
            node_assert_1.strict.equal(ob.counts.f64_array_get ?? 0, mode === 'quiet' ? 0 : input.length);
            node_assert_1.strict.equal(ob.counts.f64_array_length ?? 0, mode === 'quiet' ? 0 : 1);
            node_assert_1.strict.equal(ob.counts.enter, input.length);
            node_assert_1.strict.equal(ob.counts.exit, input.length);
            node_assert_1.strict.equal(ob.counts.step_v1 ?? 0, meter === 'inline' && (mode === 'quiet' || mode === 'oversized') ? 0 : input.length * 5 + 6);
            node_assert_1.strict.equal(ob.getFlag(), mode === 'quiet' ? 1 : 0);
            node_assert_1.strict.equal(ob.getLength(), mode === 'quiet' ? input.length : 0);
            node_assert_1.strict.ok(new Uint8Array(ob.header.buffer).every(x => x === 0), 'meter and payload scrubbed');
        }
    const tooSmall = instrument({ maxSteps: 20485 });
    node_assert_1.strict.throws(() => tooSmall.vm.callF64Array('rms', a), /Execution step limit exceeded/);
    node_assert_1.strict.ok(new Uint8Array(tooSmall.header.buffer).every(x => x === 0));
    const noAlloc = instrument({ maxAllocationBytes: 32783 });
    node_assert_1.strict.throws(() => noAlloc.vm.callF64Array('rms', a), /Execution allocation limit exceeded/);
    node_assert_1.strict.ok(new Uint8Array(noAlloc.header.buffer).every(x => x === 0));
});
(0, node_test_1.test)('nonstandard inputs fall back; shared input is still rejected, resizable and detached values handled', () => {
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, { buffer: 'linear' }), () => { });
    class SubArray extends Float64Array {
    }
    node_assert_1.strict.equal(vm.callF64Array('first', new SubArray([3.5])), 3.5);
    const decorated = Float64Array.of(7.5);
    Object.defineProperty(decorated, 'length', { value: 1 });
    node_assert_1.strict.equal(vm.callF64Array('first', decorated), 7.5);
    node_assert_1.strict.throws(() => vm.callF64Array('first', new Float64Array(new SharedArrayBuffer(8))), /shared memory/);
    node_assert_1.strict.throws(() => vm.callF64Array('first', new Float32Array(2)), /requires Float64Array/);
    node_assert_1.strict.throws(() => vm.callF64Array('first', new Float64Array(1000001)), /requires Float64Array/);
    const resizable = Reflect.construct(ArrayBuffer, [16, { maxByteLength: 32 }]), view = new Float64Array(resizable);
    view[0] = -0;
    node_assert_1.strict.ok(Object.is(vm.callF64Array('first', view), -0));
    const detach = Float64Array.of(4);
    structuredClone(detach.buffer, { transfer: [detach.buffer] });
    node_assert_1.strict.throws(() => vm.callF64Array('first', detach), TypeError);
});
(0, node_test_1.test)('live worker cancellation in linear artifact keeps old access and polling', async () => {
    const code = 'fn hold(a:f64_array):int{print(1);let i=0;while(true){let x=f64_array_get(a,0);i=i+1;}return i;}fn main():int{return 0;}';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const script = `const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64Array('hold',Float64Array.of(7));parentPort.postMessage('returned');}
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
(0, node_test_1.test)('linear opt-in CLI and package, default artifact no extra memory/metadata, no-array program unchanged', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-buffer-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/f64-array-rms.mku'), dest = (0, node_path_1.join)(root, 'pack');
    const cmd = (args, mode) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 10000, env: { ...process.env, MELLOKU_WASM_METER: 'inline', MELLOKU_WASM_CONTROL_FLOW: 'structured', MELLOKU_WASM_BUFFER: mode } });
    try {
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({}), {});
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_BUFFER: 'linear' }), { buffer: 'linear' });
        node_assert_1.strict.throws(() => (0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_BUFFER: 'linear', VIBE_WASM_BUFFER: 'host' }), /Conflicting environment/);
        const a = cmd(['wasm', src], 'linear');
        node_assert_1.strict.equal(a.status, 0, a.stderr);
        node_assert_1.strict.equal(a.stdout, '0.5\n');
        const b = cmd(['build-wasm', src, dest], 'linear');
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        node_assert_1.strict.equal(JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program.json'), 'utf8')).linearBuffer, true);
        const run = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(run.status, 0, run.stderr);
        node_assert_1.strict.equal(run.stdout, '0.5\n');
        const bulk = (0, node_child_process_1.spawnSync)(process.execPath, ['-e', `const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64Array('rms',Float64Array.of(.25,-.25)))`], { cwd: dest, encoding: 'utf8' });
        node_assert_1.strict.equal(bulk.status, 0, bulk.stderr);
        node_assert_1.strict.equal(bulk.stdout, '0.25\n');
        const bad = (0, node_path_1.join)(root, 'bad');
        node_assert_1.strict.equal(cmd(['build-wasm', src, bad], 'invalid').status, 1);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(bad), false);
        const plain = (0, wasm_1.buildWasm)(ir), m = new WebAssembly.Module(plain.bytes);
        node_assert_1.strict.equal(plain.linearBuffer, undefined);
        node_assert_1.strict.ok(!WebAssembly.Module.exports(m).some(e => e.kind === 'memory'));
        const empty = (0, ir_1.lower)((0, compiler_1.compile)('fn main():int{return 1;}'));
        node_assert_1.strict.deepEqual((0, wasm_1.buildWasm)(empty), (0, wasm_1.buildWasm)(empty, { buffer: 'linear' }));
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
