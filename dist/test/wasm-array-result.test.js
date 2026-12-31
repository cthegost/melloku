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
const limits_1 = require("../src/runtime/limits");
const code = `
fn pass(a:f64_array):f64_array{return a;}
fn mutate(a:f64_array):f64_array{f64_array_set(a,0,-0.0);f64_array_set(a,1,1.0/0.0);f64_array_set(a,2,0.0/0.0);return a;}
fn copy_guest(a:f64_array):f64_array{let n=f64_array_length(a);let out=f64_array_new(n);let i=0;while(i<n){f64_array_set(out,i,f64_array_get(a,i));i=i+1;}return out;}
fn text(a:f64_array):f64_array{print(5);return a;}
fn length(a:f64_array):int{return f64_array_length(a);}
fn trap(a:f64_array):f64_array{f64_array_get(a,-1);return a;}
fn main():int{return 0;}`;
const ir = (0, ir_1.lower)((0, compiler_1.compile)(code, 'bulk-result.mku'));
const settings = { controlFlow: 'structured', meter: 'inline', buffer: 'linear', depth: 'inline', loop: 'proved' };
(0, node_test_1.test)('typed copy-out is independent for returned input aliases and guest-created arrays in every prior mode', () => {
    for (const controlFlow of ['dispatch', 'structured'])
        for (const meter of ['host', 'inline'])
            for (const buffer of ['host', 'linear'])
                for (const depth of ['host', 'inline']) {
                    const art = (0, wasm_1.buildWasm)(ir, { controlFlow, meter, buffer, depth, loop: 'proved' }), vm = (0, wasm_1.createWasmRuntime)(art, () => { });
                    const input = Float64Array.of(99, 1, 2, 3, 100).subarray(1, 4), res = vm.callF64ArrayResult('mutate', input);
                    node_assert_1.strict.ok(res instanceof Float64Array);
                    node_assert_1.strict.ok(Object.is(res[0], -0));
                    node_assert_1.strict.equal(res[1], Infinity);
                    node_assert_1.strict.ok(Number.isNaN(res[2]));
                    node_assert_1.strict.deepEqual([...input], [1, 2, 3]);
                    node_assert_1.strict.notEqual(res.buffer, input.buffer);
                    res[0] = 91;
                    const again = vm.callF64ArrayResult('pass', input);
                    node_assert_1.strict.deepEqual([...again], [1, 2, 3]);
                    const out = vm.callF64ArrayResult('copy_guest', Float64Array.of(-0, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE));
                    node_assert_1.strict.ok(Object.is(out[0], -0));
                    node_assert_1.strict.ok(Number.isNaN(out[1]));
                    node_assert_1.strict.equal(out[2], Infinity);
                    node_assert_1.strict.equal(out[3], -Infinity);
                    node_assert_1.strict.equal(out[4], Number.MIN_VALUE);
                    node_assert_1.strict.equal(out[5], Number.MAX_VALUE);
                    node_assert_1.strict.equal(again[0], 1);
                    node_assert_1.strict.equal(vm.runMain(), 0);
                    node_assert_1.strict.equal(vm.callF64Array('length', input), 3);
                }
});
(0, node_test_1.test)('exact copy-out allocation, raw binary output in same output budget, source fuel unchanged', () => {
    const art = (0, wasm_1.buildWasm)(ir, settings), a = Float64Array.of(1.5, 2.5);
    const rt = (opts) => (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, opts);
    node_assert_1.strict.throws(() => rt({ maxAllocationBytes: 63 }).callF64ArrayResult('pass', a), /bulk-result\.mku:.*Execution allocation limit exceeded/);
    node_assert_1.strict.deepEqual(rt({ maxAllocationBytes: 64, maxOutputBytes: 16, maxSteps: 1 }).callF64ArrayResult('pass', a), a);
    node_assert_1.strict.throws(() => rt({ maxAllocationBytes: 95 }).callF64ArrayResult('copy_guest', a), /Execution allocation limit exceeded/);
    node_assert_1.strict.deepEqual(rt({ maxAllocationBytes: 96, maxOutputBytes: 16 }).callF64ArrayResult('copy_guest', a), a);
    node_assert_1.strict.throws(() => rt({ maxOutputBytes: 15 }).callF64ArrayResult('pass', a), /bulk-result\.mku:.*Execution output limit exceeded/);
    node_assert_1.strict.throws(() => rt({ maxSteps: 0 }).callF64ArrayResult('pass', a), /Execution step limit exceeded/);
    node_assert_1.strict.deepEqual(rt({ maxAllocationBytes: 32, maxOutputBytes: 0 }).callF64ArrayResult('pass', new Float64Array(0)), new Float64Array(0));
    let printed = '';
    let vm = (0, wasm_1.createWasmRuntime)(art, s => printed += s, undefined, { maxOutputBytes: 17 });
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('text', a), /Execution output limit exceeded/);
    node_assert_1.strict.equal(printed, '5\n');
    printed = '';
    vm = (0, wasm_1.createWasmRuntime)(art, s => printed += s, undefined, { maxOutputBytes: 18 });
    node_assert_1.strict.deepEqual(vm.callF64ArrayResult('text', a), a);
    node_assert_1.strict.equal(printed, '5\n');
});
(0, node_test_1.test)('fresh snapshots and memory wipe after return/trap, rejected handles and reentry', () => {
    const art = (0, wasm_1.buildWasm)(ir, settings), orig = WebAssembly.Instance;
    let mem;
    WebAssembly.Instance = new Proxy(orig, { construct(target, [module, imports]) {
            const i = new target(module, imports);
            mem = i.exports.vibe_buffer;
            return i;
        } });
    let callback = () => { }, vm;
    try {
        vm = (0, wasm_1.createWasmRuntime)(art, () => callback());
    }
    finally {
        WebAssembly.Instance = orig;
    }
    for (let i = 0; i < 1000; i++) {
        const a = Float64Array.of(i + .5, 2.5);
        if (i % 20 === 0)
            node_assert_1.strict.throws(() => vm.callF64ArrayResult('trap', a), /out of bounds/);
        const out = vm.callF64ArrayResult('pass', a);
        node_assert_1.strict.deepEqual(out, a);
        node_assert_1.strict.ok(new Uint8Array(mem.buffer).every(x => x === 0));
        out[0] = -1;
        node_assert_1.strict.equal(a[0], i + .5);
    }
    callback = () => vm.callF64ArrayResult('pass', Float64Array.of(1));
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('text', Float64Array.of(1)), /Reentrant/);
    callback = () => { };
    node_assert_1.strict.deepEqual(vm.callF64ArrayResult('pass', Float64Array.of(1.25)), Float64Array.of(1.25));
    node_assert_1.strict.ok(new Uint8Array(mem.buffer).every(x => x === 0));
    const lie = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)('fn fake(a:f64_array):int{return 999;}fn main():int{return 0;}', 'bad-handle.mku')));
    const forged = { ...lie, functions: lie.functions.map(f => f.name === 'fake' ? { ...f, result: 'f64_array' } : f) };
    node_assert_1.strict.throws(() => (0, wasm_1.createWasmRuntime)(forged, () => { }).callF64ArrayResult('fake', new Float64Array(1)), /bad-handle\.mku:.*Invalid WASM f64_array result/);
});
(0, node_test_1.test)('typed signature and input validation, old numeric APIs still reject array returns', () => {
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, settings), () => { }), a = Float64Array.of(1);
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('length', a), /No exported f64_array -> f64_array/);
    node_assert_1.strict.throws(() => vm.callF64Array('pass', a), /No exported f64_array -> numeric/);
    node_assert_1.strict.throws(() => vm.callNumeric('pass', [0]), /No exported numeric/);
    node_assert_1.strict.throws(() => vm.callInt('pass', [0]), /No exported int/);
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('pass', new Float32Array(2)), /requires Float64Array/);
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('pass', new Float64Array(new SharedArrayBuffer(8))), /shared memory/);
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('pass', new Float64Array(1000001)), /requires Float64Array/);
    const dead = Float64Array.of(1);
    structuredClone(dead.buffer, { transfer: [dead.buffer] });
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('pass', dead), TypeError);
    node_assert_1.strict.equal(vm.callF64Array('length', a), 1);
});
(0, node_test_1.test)('active signal and output-copy cancellation preserve checks; worker cancellation during guest loop', async () => {
    const art = (0, wasm_1.buildWasm)(ir, settings), a = Float64Array.of(1, 2);
    for (const opts of [{ signal: AbortSignal.abort() }, { timeoutMs: 0 }, { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) }]) {
        if (opts.cancelFlag)
            Atomics.store(opts.cancelFlag, 0, 1);
        node_assert_1.strict.throws(() => (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, opts).callF64ArrayResult('pass', a), /Execution (cancelled|deadline exceeded)/);
    }
    const controller = new AbortController(), vm = (0, wasm_1.createWasmRuntime)(art, () => controller.abort(), undefined, { signal: controller.signal });
    node_assert_1.strict.throws(() => vm.callF64ArrayResult('text', a), /Execution cancelled/);
    const code = 'fn hold(a:f64_array):f64_array{print(1);let i=0;while(true){i=i+1;}return a;}fn main():int{return 0;}';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const script = `const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:'proved'});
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
(0, node_test_1.test)('public fractional ROI geometry batch returns full exact per-rectangle values and rejects invalid schema', () => {
    const original = (0, node_fs_1.readFileSync)('examples/roi-overlap.mku', 'utf8'), batch = (0, node_fs_1.readFileSync)('examples/roi-overlap-batch.mku', 'utf8');
    node_assert_1.strict.ok(batch.includes(original.slice(0, original.indexOf('\nfn main():int'))));
    const { createRoiBatchRuntime, scoreJs } = require((0, node_path_1.resolve)('examples/roi-batch-host.cjs'));
    const vm = createRoiBatchRuntime();
    const a = Float64Array.of(.25, .5, 3.5, 2, .5, 1, 2.25, 1, 0, 0, 4, 4, 4, 0, 2, 2, 0, 0, 1, 1, -1, -1, 3, 3, 0, 0, 1, 1, 2, 2, 3, 3);
    node_assert_1.strict.deepEqual([...vm.score(a)], [.32142857142857145, 0, 1, 0]);
    node_assert_1.strict.deepEqual(vm.score(a), vm.scoreScalar(a));
    node_assert_1.strict.deepEqual(vm.score(a), scoreJs(a, true));
    node_assert_1.strict.deepEqual(vm.proof, []);
    for (const n of [0, 1, 256, 512, 1023, 1024]) {
        const input = Float64Array.from({ length: n * 8 }, (_, i) => (i % 8 === 2 || i % 8 === 3 || i % 8 === 6 || i % 8 === 7) ? ((i % 31) + 1) / 8 : (i % 173) / 8);
        node_assert_1.strict.deepEqual(vm.score(input), vm.scoreScalar(input));
        node_assert_1.strict.deepEqual(vm.score(input), scoreJs(input));
    }
    const input = Float64Array.of(0, 0, 2, 2, 0, 0, 1, 1);
    const out = vm.score(input);
    out[0] = -.5;
    node_assert_1.strict.equal(vm.score(input)[0], .25);
    for (const bad of [Float64Array.of(1), Float64Array.of(NaN, 0, 1, 1, 0, 0, 1, 1), Float64Array.of(0, 0, 0, 1, 0, 0, 1, 1), Float64Array.of(0, 0, 1, 1, 0, 0, Infinity, 1)])
        node_assert_1.strict.throws(() => vm.score(bad), RangeError);
    const raw = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(batch, 'roi-overlap-batch.mku')), settings), () => { });
    node_assert_1.strict.throws(() => raw.callF64ArrayResult('roi_overlap_batch', Float64Array.of(1)), /roi-overlap-batch\.mku:.*out of bounds/);
});
(0, node_test_1.test)('portable package exposes typed result API without exposing memory or changing previous main', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-result-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/roi-overlap-batch.mku'), dest = (0, node_path_1.join)(root, 'pack');
    try {
        const c = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'build-wasm', src, dest], { encoding: 'utf8', timeout: 12000 });
        node_assert_1.strict.equal(c.status, 0, c.stderr);
        const run = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(run.status, 0, run.stderr);
        const bulk = (0, node_child_process_1.spawnSync)(process.execPath, ['-e', `const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64ArrayResult('roi_overlap_batch',Float64Array.of(0,0,2,2,0,0,1,1))[0])`], { cwd: dest, encoding: 'utf8' });
        node_assert_1.strict.equal(bulk.status, 0, bulk.stderr);
        node_assert_1.strict.equal(bulk.stdout, '0.25\n');
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('copy-out rechecks a cancellation flag after reservation; output-budget trap scrubs quiet input', () => {
    const art = (0, wasm_1.buildWasm)(ir, settings), input = Float64Array.of(42.5, 17.25);
    const flag = new Int32Array(new SharedArrayBuffer(4)), active = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { cancelFlag: flag });
    // Deterministic test hook at the boundary, not a production callback:
    // simulate another worker setting cancel immediately after output preflight.
    const original = limits_1.ExecutionBudget.prototype.reserveBinaryOutput;
    limits_1.ExecutionBudget.prototype.reserveBinaryOutput = function (bytes, loc) {
        original.call(this, bytes, loc);
        Atomics.store(flag, 0, 1);
    };
    try {
        node_assert_1.strict.throws(() => active.callF64ArrayResult('pass', input), /bulk-result\.mku:.*Execution cancelled/);
    }
    finally {
        limits_1.ExecutionBudget.prototype.reserveBinaryOutput = original;
        Atomics.store(flag, 0, 0);
    }
    node_assert_1.strict.deepEqual(active.callF64ArrayResult('pass', input), input);
    const Instance = WebAssembly.Instance;
    let privatePage;
    WebAssembly.Instance = new Proxy(Instance, { construct(target, [module, imports]) {
            const i = new target(module, imports);
            privatePage = i.exports.vibe_buffer;
            return i;
        } });
    let limited;
    try {
        limited = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { maxOutputBytes: 15 });
    }
    finally {
        WebAssembly.Instance = Instance;
    }
    node_assert_1.strict.throws(() => limited.callF64ArrayResult('pass', input), /Execution output limit exceeded/);
    node_assert_1.strict.ok(new Uint8Array(privatePage.buffer).every(b => b === 0));
    node_assert_1.strict.equal(limited.callF64Array('length', input), 2);
});
