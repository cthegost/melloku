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
const settings = { controlFlow: 'structured', meter: 'inline', buffer: 'linear', depth: 'inline' };
const source = (0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8');
const rmsIR = (0, ir_1.lower)((0, compiler_1.compile)(source, 'real-rms.mku'));
function compare(ir, fn, data, opts = {}) {
    function go(loop) {
        let out = '';
        const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, { ...settings, loop }), s => out += s, undefined, opts);
        try {
            return { value: vm.callF64Array(fn, data), output: out };
        }
        catch (e) {
            return { error: e.message, output: out };
        }
    }
    const old = go('checked'), next = go('proved');
    node_assert_1.strict.deepEqual(next, old, fn);
    return old;
}
function make(s) { return (0, ir_1.lower)((0, compiler_1.compile)(s, 'proof.mku')); }
function instrument(art, opts = {}) {
    let memory, atSqrt = null;
    const counts = {};
    const native = WebAssembly.Instance;
    WebAssembly.Instance = new Proxy(native, { construct(target, [module, imports]) {
            const vibe = Object.fromEntries(Object.entries(imports.vibe).map(([k, fn]) => [k, (...args) => {
                    const name = k === 'hot_probe' ? 'hot_' + args[0] : k;
                    counts[name] = (counts[name] ?? 0) + 1;
                    if (k === 'f64_sqrt')
                        atSqrt = String(new DataView(memory.buffer).getBigUint64(8, true));
                    return fn(...args);
                }]));
            const i = new target(module, { ...imports, vibe });
            memory = i.exports.vibe_meter;
            return i;
        } });
    let vm;
    try {
        vm = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, opts);
    }
    finally {
        WebAssembly.Instance = native;
    }
    return { vm, counts, fuel: () => atSqrt, memory: () => memory };
}
(0, node_test_1.test)('real RMS proved iteration count and exact source fuel, positive fast vs insufficient fallback', () => {
    const art = (0, wasm_1.buildWasm)(rmsIR, { ...settings, loop: 'proved', countHot: true });
    node_assert_1.strict.deepEqual(art.provenLoops, [{ function: 'rms', loopStart: 16, iterationCost: 5, exitCost: 1 }]);
    const a = Float64Array.from({ length: 4096 }, (_, i) => (i % 513 - 256) / 256);
    const ob = instrument(art, { maxSteps: 30000 });
    node_assert_1.strict.equal(ob.vm.callF64Array('rms', a), 0.57739826868975);
    node_assert_1.strict.equal(ob.fuel(), '9514');
    node_assert_1.strict.equal(ob.counts.hot_0, 5);
    node_assert_1.strict.equal(ob.counts.hot_6, 1);
    for (const k of ['hot_1', 'hot_2', 'hot_3'])
        node_assert_1.strict.equal(ob.counts[k] ?? 0, 0, k);
    node_assert_1.strict.equal(ob.counts.hot_4, 8193);
    node_assert_1.strict.equal(ob.counts.hot_7, 4096);
    node_assert_1.strict.equal(ob.counts.hot_8, 4096);
    node_assert_1.strict.ok(new Uint8Array(ob.memory().buffer).every(x => x === 0));
    for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 10, 31, 20480, 20481, 20482, 20483, 20484, 20485, 20486, 20487, Number.MAX_SAFE_INTEGER]) {
        const r = compare(rmsIR, 'rms', a, { maxSteps: n });
        if (n < 20486)
            node_assert_1.strict.match(r.error ?? '', /Execution step limit exceeded/);
        else
            node_assert_1.strict.equal(r.value, 0.57739826868975);
    }
    for (const n of [20484, 20485, 20486]) {
        const ob = instrument(art, { maxSteps: n });
        if (n < 20486)
            node_assert_1.strict.throws(() => ob.vm.callF64Array('rms', a), /Execution step limit exceeded/);
        else
            node_assert_1.strict.equal(ob.vm.callF64Array('rms', a), 0.57739826868975);
        node_assert_1.strict.equal(ob.counts.hot_6 ?? 0, n >= 20485 ? 1 : 0, 'fallback selection at exact remaining budget');
        node_assert_1.strict.ok(new Uint8Array(ob.memory().buffer).every(x => x === 0));
    }
    node_assert_1.strict.match(compare(rmsIR, 'rms', a, { maxSteps: 20484 }).error ?? '', /real-rms\.mku:8:3:/);
    node_assert_1.strict.match(compare(rmsIR, 'rms', a, { maxSteps: 20485 }).error ?? '', /real-rms\.mku:13:3:/);
});
(0, node_test_1.test)('runtime bounds guard: empty, negative, zero, oversized, invalid length, partial prefix, induction state after loop', () => {
    const s = `fn scan(a:f64_array):f64{let n=f64_array_length(a);let i=0;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x+to_f64(i);}
 fn prefix(a:f64_array):f64{let n=2;let i=1;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x+to_f64(i);}
 fn negative(a:f64_array):f64{let n=2;let i=-1;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x;}
 fn tooFar(a:f64_array):f64{let n=f64_array_length(a)+1;let i=0;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x;}
 fn zero(a:f64_array):f64{let n=0;let i=2;let x=-0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x;}
 fn main():int{return 0;}`;
    const ir = make(s), art = (0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved', countHot: true });
    node_assert_1.strict.equal(art.provenLoops?.length, 5);
    for (const len of [0, 1, 2, 256, 4096, linear_buffer_1.LINEAR_BUFFER_CAPACITY, linear_buffer_1.LINEAR_BUFFER_CAPACITY + 1]) {
        const data = new Float64Array(len).fill(.25), ob = instrument(art);
        node_assert_1.strict.equal(ob.vm.callF64Array('scan', data), len * 1.25);
        node_assert_1.strict.equal(ob.counts.hot_6 ?? 0, len > 0 && len <= linear_buffer_1.LINEAR_BUFFER_CAPACITY ? 1 : 0);
        compare(ir, 'scan', data);
    }
    const data = Float64Array.of(1.0, 2.0, 3.0);
    for (const fn of ['negative', 'tooFar']) {
        const ob = instrument(art);
        node_assert_1.strict.throws(() => ob.vm.callF64Array(fn, data), /out of bounds/);
        node_assert_1.strict.equal(ob.counts.hot_6 ?? 0, 0);
        node_assert_1.strict.match(compare(ir, fn, data).error ?? '', /proof\.mku:.*out of bounds/);
    }
    node_assert_1.strict.equal(compare(ir, 'prefix', data).value, 4);
    node_assert_1.strict.ok(Object.is(compare(ir, 'zero', data).value, -0));
    const ob = instrument(art);
    node_assert_1.strict.ok(Object.is(ob.vm.callF64Array('zero', data), -0));
    node_assert_1.strict.equal(ob.counts.hot_6 ?? 0, 0);
});
(0, node_test_1.test)('math order, signed zero, NaN/infinity, private alias read and nested pure leaf expressions', () => {
    const s = `fn leaf(v:f64,w:f64):f64{return (v+w)*(-w);}
 fn sum(a:f64_array):f64{let alias=a;let n=f64_array_length(alias);let i=0;let x=0.0;while(i<n){let v=f64_array_get(alias,i);x=x+v;i=i+1;}return x;}
 fn product(a:f64_array):f64{let n=f64_array_length(a);let i=0;let x=-0.0;while(i<n){x=x*f64_array_get(a,i);i=i+1;}return x;}
 fn calc(a:f64_array):f64{let n=f64_array_length(a);let i=0;let x=0.0;while(i<n){let v=f64_array_get(a,i);x=x+leaf(v,2.0);i=i+1;}return x;}
 fn main():int{return 0;}`;
    const ir = make(s);
    node_assert_1.strict.equal((0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved' }).provenLoops?.length, 3);
    node_assert_1.strict.equal(compare(ir, 'sum', Float64Array.of(1e16, -1e16, 1)).value, 1);
    node_assert_1.strict.ok(Object.is(compare(ir, 'product', Float64Array.of(1, 2, 3)).value, -0));
    for (const v of [NaN, Infinity, -Infinity, -0, 0, Number.MIN_VALUE, Number.MAX_VALUE, -2.5])
        for (const name of ['sum', 'product', 'calc'])
            compare(ir, name, Float64Array.of(v, 1.0));
    const input = Float64Array.of(99, 1.5, 2.5, 100).subarray(1, 3);
    compare(ir, 'calc', input);
    node_assert_1.strict.deepEqual([...input], [1.5, 2.5]);
});
(0, node_test_1.test)('ambiguous/effectful or potentially trapping CFG never cloned; errors and callback order retained', () => {
    const loops = [
        'let x=0.0;while(i<n){print(i);x=x+f64_array_get(a,i);i=i+1;}return x;',
        'let x=0.0;while(i<n){f64_array_set(a,i,9.0);x=x+f64_array_get(a,i);i=i+1;}return x;',
        'let x=0.0;while(i<n){if(i==0){x=x+f64_array_get(a,i);}else{x=x+1.0;}i=i+1;}return x;',
        'let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+2;}return x;',
        'let x=0.0;while(i<n){let bad=9007199254740991+i; x=x+f64_array_get(a,i);i=i+1;}return x;',
        'let x=0.0;while(i<n){x=x+f64_array_get(a,i);n=n-1;i=i+1;}return x;',
        'let x=0.0;while(i<n){x=x+(f64_array_get(a,i)%2.0);i=i+1;}return x;',
        'let x=0.0;while(i<n){x=x+bad(a,i);i=i+1;}return x;',
        'let x=0.0;let other=f64_array_new(1);while(i<n){x=x+f64_array_get(a,i)+f64_array_get(other,0);i=i+1;}return x;'
    ];
    const a = Float64Array.of(.25, .5);
    for (const body of loops) {
        const ir = make('fn bad(a:f64_array,i:int):f64{return f64_array_get(a,i)+1.0;}fn scan(a:f64_array):f64{let n=f64_array_length(a);let i=0;' + body + '}fn main():int{return 0;}');
        node_assert_1.strict.deepEqual((0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved' }).provenLoops, []);
        compare(ir, 'scan', a);
    }
    const prior = make('fn scan(a:f64_array):f64{let n=9007199254740991+1;let i=0;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x;}fn main():int{return 0;}');
    node_assert_1.strict.match(compare(prior, 'scan', a).error ?? '', /Integer overflow/);
    const effects = make('fn scan(a:f64_array):f64{print(1);let n=f64_array_length(a);let i=0;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}print(x);return x;}fn main():int{return 0;}');
    node_assert_1.strict.deepEqual(compare(effects, 'scan', a), { value: .75, output: '1\n0.75\n' });
    for (let n = 0; n < 19; n++) {
        compare(effects, 'scan', a, { maxSteps: n });
        compare(effects, 'scan', a, { maxOutputBytes: n });
    }
    for (const n of [0, 31, 32, 33, 64])
        compare(effects, 'scan', a, { maxAllocationBytes: n });
});
(0, node_test_1.test)('pure leaf at nested call-depth limit must fallback at exact location, no depth weakening', () => {
    const ir = make(`fn leaf(v:f64):f64{return v*v;}fn scan(a:f64_array):f64{let n=f64_array_length(a);let i=0;let x=0.0;while(i<n){x=x+leaf(f64_array_get(a,i));i=i+1;}return x;}
 fn descend(a:f64_array,k:int):f64{if(k==0){return scan(a);}return descend(a,k-1);}
 fn ok(a:f64_array):f64{return descend(a,252);}
 fn bad(a:f64_array):f64{return descend(a,253);}
 fn main():int{return 0;}`);
    const a = Float64Array.of(.5), art = (0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved', countHot: true });
    const ok = instrument(art);
    node_assert_1.strict.equal(ok.vm.callF64Array('ok', a), .25);
    node_assert_1.strict.equal(ok.counts.hot_6, 1);
    const bad = instrument(art);
    node_assert_1.strict.throws(() => bad.vm.callF64Array('bad', a), /Call depth limit exceeded/);
    node_assert_1.strict.equal(bad.counts.hot_6 ?? 0, 0);
    node_assert_1.strict.match(compare(ir, 'bad', a).error ?? '', /proof\.mku:.*Call depth limit exceeded/);
    node_assert_1.strict.equal(compare(ir, 'ok', a).value, .25);
    node_assert_1.strict.equal(bad.vm.callF64Array('ok', a), .25);
    node_assert_1.strict.ok(new Uint8Array(bad.memory().buffer).every(x => x === 0));
});
(0, node_test_1.test)('interruptible access retains old polling, no proof under any active option, and no-op unsupported options', () => {
    const a = Float64Array.from({ length: 4096 }, (_, i) => (i % 513 - 256) / 256), art = (0, wasm_1.buildWasm)(rmsIR, { ...settings, loop: 'proved', countHot: true });
    for (const opts of [{ signal: new AbortController().signal }, { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) }, { timeoutMs: 10000 }]) {
        const ob = instrument(art, opts);
        node_assert_1.strict.equal(ob.vm.callF64Array('rms', a), 0.57739826868975);
        node_assert_1.strict.equal(ob.counts.hot_6 ?? 0, 0);
        node_assert_1.strict.equal(ob.counts.step_v1, 20486);
        node_assert_1.strict.equal(ob.counts.f64_array_get, 4096);
        node_assert_1.strict.equal(ob.counts.hot_0, 20486);
    }
    compare(rmsIR, 'rms', a, { signal: AbortSignal.abort() });
    compare(rmsIR, 'rms', a, { timeoutMs: 0 });
    for (const override of [{ controlFlow: 'dispatch' }, { meter: 'host' }, { buffer: 'host' }, { depth: 'host' }, { integerArithmetic: 'host' }]) {
        const a = (0, wasm_1.buildWasm)(rmsIR, { ...settings, ...override, loop: 'proved' });
        node_assert_1.strict.deepEqual(a.provenLoops, []);
    }
    const exhausted = instrument(art, { maxSteps: 0 });
    node_assert_1.strict.throws(() => exhausted.vm.callF64Array('rms', a), /Execution step limit exceeded/);
    node_assert_1.strict.equal(exhausted.counts.hot_6 ?? 0, 0);
    node_assert_1.strict.ok(new Uint8Array(exhausted.memory().buffer).every(x => x === 0));
});
(0, node_test_1.test)('live worker cancellation while repeatedly invoking eligible proved loop', async () => {
    const code = 'fn scan(a:f64_array):f64{let n=f64_array_length(a);let i=0;let x=0.0;while(i<n){x=x+f64_array_get(a,i);i=i+1;}return x;}fn hold(a:f64_array):int{print(1);let i=0;while(true){let x=scan(a);i=i+1;}return i;}fn main():int{return 0;}';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const script = `const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:'proved'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64Array('hold',new Float64Array(4096));parentPort.postMessage('returned');}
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
(0, node_test_1.test)('nested pure loop is safe without hoisting effects from enclosing loop; CLI/package and default metadata', () => {
    const ir = make('fn scan(a:f64_array):f64{let n=f64_array_length(a);let j=0;let s=0.0;while(j<3){let i=0;while(i<n){s=s+f64_array_get(a,i);i=i+1;}print(j);j=j+1;}return s;}fn main():int{return 0;}');
    const art = (0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved', countHot: true });
    node_assert_1.strict.equal(art.provenLoops?.length, 1);
    node_assert_1.strict.deepEqual(compare(ir, 'scan', Float64Array.of(.25, .5)), { value: 2.25, output: '0\n1\n2\n' });
    for (let n = 0; n < 38; n++)
        compare(ir, 'scan', Float64Array.of(.25, .5), { maxSteps: n });
    const tmp = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-proof-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/f64-array-rms.mku'), dest = (0, node_path_1.join)(tmp, 'pack');
    const cmd = (args, mode) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 10000, env: { ...process.env, MELLOKU_WASM_METER: 'inline', MELLOKU_WASM_CONTROL_FLOW: 'structured', MELLOKU_WASM_BUFFER: 'linear', MELLOKU_WASM_DEPTH: 'inline', MELLOKU_WASM_LOOP: mode } });
    try {
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({}), {});
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_LOOP: 'proved' }), { loop: 'proved' });
        node_assert_1.strict.throws(() => (0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_LOOP: 'proved', VIBE_WASM_LOOP: 'checked' }), /Conflicting environment/);
        const a = cmd(['wasm', src], 'proved');
        node_assert_1.strict.equal(a.status, 0, a.stderr);
        node_assert_1.strict.equal(a.stdout, '0.5\n');
        const b = cmd(['build-wasm', src, dest], 'proved');
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        node_assert_1.strict.equal(JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program.json'), 'utf8')).provenLoops.length, 1);
        const run = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(run.status, 0, run.stderr);
        node_assert_1.strict.equal(run.stdout, '0.5\n');
        const bulk = (0, node_child_process_1.spawnSync)(process.execPath, ['-e', `const {readFileSync}=require('fs'),{createWasmRuntime}=require('./wasm/host');const a={...JSON.parse(readFileSync('program.json')),bytes:readFileSync('program.wasm')};console.log(createWasmRuntime(a,()=>{}).callF64Array('rms',Float64Array.of(.25,-.25)))`], { cwd: dest, encoding: 'utf8' });
        node_assert_1.strict.equal(bulk.status, 0, bulk.stderr);
        node_assert_1.strict.equal(bulk.stdout, '0.25\n');
        const bad = (0, node_path_1.join)(tmp, 'bad');
        node_assert_1.strict.equal(cmd(['build-wasm', src, bad], 'invalid').status, 1);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(bad), false);
        node_assert_1.strict.equal((0, wasm_1.buildWasm)(rmsIR).provenLoops, undefined);
    }
    finally {
        (0, node_fs_1.rmSync)(tmp, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('generated bounded partial scans, multiple same-handle reads, ordered f64 leaf and VM reuse', () => {
    let seed = 9321;
    const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
    const vals = [-0, 0, 1.5, -2.25, 1e16, -1e16, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE];
    for (let k = 0; k < 32; k++) {
        const start = next() % 6, end = start + 1 + next() % 6, initial = k % 2 ? -0 : 0;
        const code = `fn leaf(v:f64,w:f64):f64{return (v+w)*(-w);}
   fn scan(a:f64_array):f64{let n=${end};let i=${start};let s=${k % 2 ? '-0.0' : '0.0'};
    while(i<n){let v=f64_array_get(a,i);let w=f64_array_get(a,i);s=s+leaf(v,w);i=i+1;}return s+to_f64(i);}
   fn main():int{return 0;}`;
        const ir = make(code), a = Float64Array.from({ length: 12 }, () => vals[next() % vals.length]);
        const art = (0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved', countHot: true }), ob = instrument(art);
        node_assert_1.strict.equal(art.provenLoops?.length, 1);
        let expected = initial;
        for (let i = start; i < end; i++) {
            const v = a[i], w = a[i];
            expected = expected + (v + w) * (-w);
        }
        expected = expected + end;
        node_assert_1.strict.ok(Object.is(ob.vm.callF64Array('scan', a), expected));
        node_assert_1.strict.equal(ob.counts.hot_6, 1);
        node_assert_1.strict.equal(ob.counts.hot_7, (end - start) * 2);
        node_assert_1.strict.ok(Object.is(compare(ir, 'scan', a).value, expected));
        compare(ir, 'scan', a, { maxSteps: next() % 30 });
    }
    const ir = make(`fn f(a:f64_array):f64{print(1);let n=f64_array_length(a);let i=0;let s=0.0;while(i<n){s=s+f64_array_get(a,i);i=i+1;}return s;}
 fn bad(a:f64_array):f64{let n=f64_array_length(a)+1;let i=0;let s=0.0;while(i<n){s=s+f64_array_get(a,i);i=i+1;}return s;}fn main():int{return 0;}`);
    let input = Float64Array.of(1.0, 2.0);
    const vm = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(ir, { ...settings, loop: 'proved' }), () => { input[0] = 99; });
    node_assert_1.strict.equal(vm.callF64Array('f', input), 3); // input copied before host callback
    for (let k = 0; k < 500; k++) {
        if (k % 10 === 0)
            node_assert_1.strict.throws(() => vm.callF64Array('bad', Float64Array.of(.25)), /out of bounds/);
        input = Float64Array.of(.25, .5);
        node_assert_1.strict.equal(vm.callF64Array('f', input), .75);
    }
    node_assert_1.strict.equal(vm.runMain(), 0);
});
