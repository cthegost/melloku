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
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const stdlib_1 = require("../src/stdlib");
const wasm_1 = require("../src/wasm");
const limits_1 = require("../src/runtime/limits");
const linear_buffer_1 = require("../src/wasm/linear-buffer");
function compareMain(source, options = {}) {
    const p = (0, compiler_1.compile)(source, 'depth.mku'), ir = (0, ir_1.lower)(p);
    function capture(fn) { let out = ''; try {
        return { value: fn(s => out += s), output: out };
    }
    catch (e) {
        return { error: e.message, output: out };
    } }
    const baseline = capture(w => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w), options));
    node_assert_1.strict.deepEqual(capture(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w), options)), baseline);
    for (const controlFlow of ['dispatch', 'structured'])
        for (const meter of ['host', 'inline'])
            for (const depth of ['host', 'inline']) {
                const a = (0, wasm_1.buildWasm)(ir, { controlFlow, meter, depth, buffer: 'linear' });
                node_assert_1.strict.ok(WebAssembly.validate(a.bytes));
                node_assert_1.strict.deepEqual(capture(w => (0, wasm_1.createWasmRuntime)(a, w, undefined, options).runMain()), baseline);
            }
    return baseline;
}
const rec = 'fn f(n:int):int{if(n==0){return 1;}return f(n-1);}';
(0, node_test_1.test)('exact recursion limit including root, same error location and direct host entry', () => {
    node_assert_1.strict.equal(limits_1.MAX_CALL_DEPTH, 256);
    node_assert_1.strict.deepEqual(compareMain(rec + 'fn main():int{return f(254);}'), { value: 1, output: '' });
    node_assert_1.strict.match(compareMain(rec + 'fn main():int{return f(255);}').error ?? '', /depth\.mku:.*Call depth limit exceeded/);
    const ir = (0, ir_1.lower)((0, compiler_1.compile)(rec + 'fn main():int{return 0;}', 'entry.mku'));
    for (const controlFlow of ['dispatch', 'structured'])
        for (const meter of ['host', 'inline']) {
            const a = (0, wasm_1.buildWasm)(ir, { controlFlow, meter, depth: 'inline' }), b = (0, wasm_1.buildWasm)(ir, { controlFlow, meter, depth: 'host' });
            const rt = (0, wasm_1.createWasmRuntime)(a, () => { }), old = (0, wasm_1.createWasmRuntime)(b, () => { });
            node_assert_1.strict.equal(rt.callInt('f', [255]), 1);
            function message(f) { try {
                f();
                node_assert_1.strict.fail('expected error');
            }
            catch (e) {
                return e.message;
            } }
            node_assert_1.strict.equal(message(() => rt.callInt('f', [256])), message(() => old.callInt('f', [256])));
            node_assert_1.strict.match(message(() => rt.callInt('f', [256])), /entry\.mku:.*Call depth limit exceeded/);
            node_assert_1.strict.equal(rt.callInt('f', [255]), 1);
        }
});
(0, node_test_1.test)('mutual recursion, return balancing, nested leaf in boundary, and checked source failures', () => {
    const code = 'fn even(n:int):int{if(n==0){return 1;}return odd(n-1);}fn odd(n:int):int{if(n==0){return 0;}return even(n-1);}';
    for (const n of [0, 1, 22, 253, 254, 255])
        compareMain(code + 'fn main():int{return even(' + n + ');}');
    const leaf = 'fn leaf():int{return 2;}fn f(n:int):int{if(n==0){return leaf();}return f(n-1);}';
    node_assert_1.strict.equal(compareMain(leaf + 'fn main():int{return f(253);}').value, 2);
    node_assert_1.strict.match(compareMain(leaf + 'fn main():int{return f(254);}').error ?? '', /Call depth limit exceeded/);
    const nested = 'fn a():int{return 3;}fn b():int{return a()+a();}fn main():int{let i=0;let sum=0;while(i<1000){sum=sum+b();i=i+1;}return sum;}';
    node_assert_1.strict.equal(compareMain(nested).value, 6000);
    const overflow = 'fn sub(x:int):int{return x+1;}fn main():int{return sub(9007199254740991);}';
    node_assert_1.strict.match(compareMain(overflow).error ?? '', /Integer overflow/);
    const div = 'fn sub(x:int):int{return 1/x;}fn main():int{return sub(0);}';
    node_assert_1.strict.match(compareMain(div).error ?? '', /Division by zero/);
});
(0, node_test_1.test)('identical source fuel, allocation, output, error order and enum fallback', () => {
    const code = 'enum E{Val(int);None;}fn leaf(n:int):int{print(n);let a=int_array_new(1);return int_array_get(a,0)+n;}fn pick(e:E):int{match(e){E.Val(x){return leaf(x);}E.None(){return 0;}}}fn main():int{return pick(E.Val(2));}';
    for (let n = 0; n < 16; n++) {
        compareMain(code, { maxSteps: n });
        compareMain(code, { maxOutputBytes: n });
    }
    for (const n of [0, 23, 24, 31, 32, 47, 48, 100, 200])
        compareMain(code, { maxAllocationBytes: n });
    for (const n of [0, 1, 700, 765, 766, 767, 768, 769, 10000])
        compareMain(rec + 'fn main():int{return f(255);}', { maxSteps: n });
    compareMain(code, { signal: AbortSignal.abort() });
    compareMain(code, { timeoutMs: 0 });
    const flag = new Int32Array(new SharedArrayBuffer(4));
    Atomics.store(flag, 0, 1);
    compareMain(code, { cancelFlag: flag });
});
(0, node_test_1.test)('recursive traps and reentry do not leak inline depth, fresh invocation and balanced siblings', () => {
    const source = rec + 'fn trap(n:int):int{print(n);return 1/0;}fn main():int{return f(254)+f(254);}';
    const a = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(source, 'reuse.mku')), { controlFlow: 'structured', meter: 'inline', buffer: 'linear', depth: 'inline' });
    let cb = () => { }, count = 0;
    const rt = (0, wasm_1.createWasmRuntime)(a, () => { count++; cb(); });
    for (let i = 0; i < 1000; i++) {
        if (i % 20 === 0) {
            node_assert_1.strict.throws(() => rt.callInt('f', [256]), /Call depth limit exceeded/);
            node_assert_1.strict.throws(() => rt.callInt('trap', [1]), /Division by zero/);
        }
        node_assert_1.strict.equal(rt.callInt('f', [i % 50]), 1);
    }
    node_assert_1.strict.equal(rt.runMain(), 2);
    cb = () => rt.callInt('f', [1]);
    node_assert_1.strict.throws(() => rt.callInt('trap', [2]), /Reentrant/);
    cb = () => { };
    node_assert_1.strict.equal(rt.callInt('f', [255]), 1);
    node_assert_1.strict.equal(count, 51);
});
(0, node_test_1.test)('actual RMS enter/exit host imports gone in quiet and active, unchanged fuel/array checks, depth reset on success/error', () => {
    const ir = (0, ir_1.lower)((0, compiler_1.compile)((0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8'), 'real-rms.mku')), data = Float64Array.from({ length: 4096 }, (_, i) => (i % 513 - 256) / 256);
    for (const options of [{}, { signal: new AbortController().signal }, { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) }, { timeoutMs: 10000 }, { maxSteps: 20485 }]) {
        const a = (0, wasm_1.buildWasm)(ir, { controlFlow: 'structured', meter: 'inline', buffer: 'linear', depth: 'inline' }), native = WebAssembly.Instance;
        let memory, atSqrt = -1, stepDepth = -1;
        const counts = {};
        WebAssembly.Instance = new Proxy(native, { construct(target, [module, imports]) {
                const vibe = Object.fromEntries(Object.entries(imports.vibe).map(([k, fn]) => [k, (...args) => {
                        counts[k] = (counts[k] ?? 0) + 1;
                        if (k === 'f64_sqrt')
                            atSqrt = new DataView(memory.buffer).getUint32(linear_buffer_1.INLINE_DEPTH_OFFSET, true);
                        if (k === 'step_v1')
                            stepDepth = Math.max(stepDepth, new DataView(memory.buffer).getUint32(linear_buffer_1.INLINE_DEPTH_OFFSET, true));
                        return fn(...args);
                    }]));
                const i = new target(module, { ...imports, vibe });
                memory = i.exports.vibe_depth;
                node_assert_1.strict.equal(memory, i.exports.vibe_meter);
                node_assert_1.strict.equal(memory, i.exports.vibe_buffer);
                return i;
            } });
        let rt;
        try {
            rt = (0, wasm_1.createWasmRuntime)(a, () => { }, undefined, options);
        }
        finally {
            WebAssembly.Instance = native;
        }
        if (options.maxSteps !== undefined)
            node_assert_1.strict.throws(() => rt.callF64Array('rms', data), /Execution step limit exceeded/);
        else {
            node_assert_1.strict.equal(rt.callF64Array('rms', data), 0.57739826868975);
            const active = !!(options.signal || options.cancelFlag || options.timeoutMs);
            node_assert_1.strict.equal(counts.step_v1 ?? 0, active ? 20486 : 0);
            node_assert_1.strict.equal(counts.f64_array_get ?? 0, active ? 4096 : 0);
            node_assert_1.strict.equal(atSqrt, 1);
            if (active)
                node_assert_1.strict.equal(stepDepth, 2);
        }
        node_assert_1.strict.equal(counts.enter ?? 0, 0);
        node_assert_1.strict.equal(counts.exit ?? 0, 0);
        node_assert_1.strict.ok(new Uint8Array(memory.buffer).every(x => x === 0));
    }
});
(0, node_test_1.test)('live active cancellation still interrupts same source steps and checked array access', async () => {
    const code = 'fn read(a:f64_array):f64{return f64_array_get(a,0);}fn spin(a:f64_array):int{print(1);let i=0;while(true){let x=read(a);i=i+1;}return i;}fn main():int{return 0;}';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const script = `const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).callF64Array('spin',Float64Array.of(7));parentPort.postMessage('returned');}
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
(0, node_test_1.test)('depth opt-in CLI/package and default artifact compatibility', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-depth-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/f64-array-rms.mku'), dest = (0, node_path_1.join)(root, 'pack');
    const cmd = (args, mode) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 10000, env: { ...process.env, MELLOKU_WASM_METER: 'inline', MELLOKU_WASM_CONTROL_FLOW: 'structured', MELLOKU_WASM_BUFFER: 'linear', MELLOKU_WASM_DEPTH: mode } });
    try {
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({}), {});
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_DEPTH: 'inline' }), { depth: 'inline' });
        node_assert_1.strict.throws(() => (0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_DEPTH: 'inline', VIBE_WASM_DEPTH: 'host' }), /Conflicting environment/);
        const a = cmd(['wasm', src], 'inline');
        node_assert_1.strict.equal(a.status, 0, a.stderr);
        node_assert_1.strict.equal(a.stdout, '0.5\n');
        const b = cmd(['build-wasm', src, dest], 'inline');
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        node_assert_1.strict.equal(JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program.json'), 'utf8')).inlineDepth, true);
        const run = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(run.status, 0, run.stderr);
        node_assert_1.strict.equal(run.stdout, '0.5\n');
        const bad = (0, node_path_1.join)(root, 'bad');
        node_assert_1.strict.equal(cmd(['build-wasm', src, bad], 'invalid').status, 1);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(bad), false);
        const plain = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(rec + 'fn main():int{return f(2);}'))), m = new WebAssembly.Module(plain.bytes);
        node_assert_1.strict.equal(plain.inlineDepth, undefined);
        node_assert_1.strict.ok(!WebAssembly.Module.exports(m).some(e => e.kind === 'memory'));
        node_assert_1.strict.ok(!WebAssembly.Module.imports(m).some(i => i.name === 'depth_exhausted_v1'));
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
