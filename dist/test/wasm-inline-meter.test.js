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
const limits_1 = require("../src/runtime/limits");
const wasm_1 = require("../src/wasm");
function compare(code, options = {}) {
    const p = (0, compiler_1.compile)(code, 'meter.mku'), ir = (0, ir_1.lower)(p);
    function captured(fn) { let out = ''; try {
        return { value: fn(s => out += s), output: out };
    }
    catch (e) {
        return { error: e.message, output: out };
    } }
    const ref = captured(w => (0, runtime_1.run)(p, (0, stdlib_1.standardLibrary)(w), options));
    node_assert_1.strict.deepEqual(captured(w => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w), options)), ref);
    for (const controlFlow of ['dispatch', 'structured'])
        for (const meter of ['host', 'inline']) {
            const a = (0, wasm_1.buildWasm)(ir, { controlFlow, meter });
            node_assert_1.strict.ok(WebAssembly.validate(a.bytes));
            node_assert_1.strict.deepEqual(captured(w => (0, wasm_1.createWasmRuntime)(a, w, undefined, options).runMain()), ref, controlFlow + '/' + meter);
        }
    return ref;
}
(0, node_test_1.test)('quiet fuel transfer consumes host remainder and is never offered to interactive runs', () => {
    const loc = { file: 'x', line: 1, column: 1 }, b = new limits_1.ExecutionBudget({ maxSteps: 9 });
    b.step(loc);
    node_assert_1.strict.equal(b.takeQuietFuel(), 8);
    node_assert_1.strict.throws(() => b.step(loc), /Execution step limit exceeded/);
    node_assert_1.strict.equal(b.takeQuietFuel(), 0);
    node_assert_1.strict.equal(new limits_1.ExecutionBudget().takeQuietFuel(), limits_1.DEFAULT_EXECUTION_LIMITS.maxSteps);
    for (const opt of [{ signal: new AbortController().signal }, { timeoutMs: 1000 }, { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) }])
        node_assert_1.strict.equal(new limits_1.ExecutionBudget({ ...opt, maxSteps: 8 }).takeQuietFuel(), undefined);
});
(0, node_test_1.test)('inline exact source-step fuel and first effects/errors across nested calls, branches, arrays and enum fallback', () => {
    const code = `enum E{V(int);None;}fn mk(i:int):E{return E.V(i);}
 fn f(e:E):int{match(e){E.V(n){let a=int_array_new(1);int_array_set(a,0,n);print(n);return int_array_get(a,0)+1;}E.None(){return 0;}}}
 fn main():int {let i=0;while(i<4){i=f(mk(i));}return i;}`;
    for (let n = 0; n < 65; n++)
        compare(code, { maxSteps: n });
    for (const n of [0, 23, 24, 47, 48, 95, 96, 191, 192, 500])
        compare(code, { maxAllocationBytes: n });
    for (let n = 0; n < 12; n++)
        compare(code, { maxOutputBytes: n });
    compare(code, { maxSteps: Number.MAX_SAFE_INTEGER });
    compare('fn main():int{print(1);return 9007199254740991+1;}', { maxSteps: 2 });
    compare('fn main():int{print(1);return 1/0;}', { maxSteps: 1 });
    compare('fn f(x:int):int{return f(x);}fn main():int{return f(1);}', { maxSteps: 1000 });
});
(0, node_test_1.test)('inline meter boundary 20485/20486 on real bulk RMS and exact failure locations', () => {
    const p = (0, ir_1.lower)((0, compiler_1.compile)((0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8'), 'real-rms.mku')), arr = Float64Array.from({ length: 4096 }, (_, i) => (i % 513 - 256) / 256);
    const a = (0, wasm_1.buildWasm)(p, { controlFlow: 'structured', meter: 'host' }), b = (0, wasm_1.buildWasm)(p, { controlFlow: 'structured', meter: 'inline' });
    function result(art, opt) { try {
        return { n: (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, opt).callF64Array('rms', arr) };
    }
    catch (e) {
        return { error: e.message };
    } }
    for (const opt of [{}, { maxSteps: 0 }, { maxSteps: 20484 }, { maxSteps: 20485 }, { maxSteps: 20486 }, { maxSteps: 20487 }, { maxSteps: Number.MAX_SAFE_INTEGER }, { maxAllocationBytes: 32783 }, { maxAllocationBytes: 32784 }, { timeoutMs: 0 }, { signal: AbortSignal.abort() }])
        node_assert_1.strict.deepEqual(result(a, opt), result(b, opt));
    node_assert_1.strict.equal(result(b, { maxSteps: 20486 }).n, 0.57739826868975);
    node_assert_1.strict.match(result(b, { maxSteps: 20485 }).error ?? '', /real-rms\.mku:.*Execution step limit exceeded/);
});
(0, node_test_1.test)('validated fuel read exactly once, fresh budget per host call, checked errors and reentry recovery', () => {
    const p = (0, ir_1.lower)((0, compiler_1.compile)('fn f(n:int):int{let a=int_array_new(1);if(n==0){return 1/0;}print(n);return n;}fn main():int{return 0;}', 'reuse.mku'));
    const a = (0, wasm_1.buildWasm)(p, { meter: 'inline', controlFlow: 'structured' });
    let cb = () => { }, reads = 0;
    const options = { get maxSteps() { reads++; return 5; } };
    const rt = (0, wasm_1.createWasmRuntime)(a, () => cb(), undefined, options);
    for (let i = 0; i < 1000; i++) {
        if (i % 50 === 0)
            node_assert_1.strict.throws(() => rt.callInt('f', [0]), /Division by zero/);
        node_assert_1.strict.equal(rt.callInt('f', [i + 1]), i + 1);
    }
    node_assert_1.strict.equal(reads, 1020);
    cb = () => { rt.callInt('f', [2]); };
    node_assert_1.strict.throws(() => rt.callInt('f', [1]), /Reentrant/);
    cb = () => { };
    node_assert_1.strict.equal(rt.callInt('f', [1]), 1);
    for (const bad of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        const other = (0, wasm_1.createWasmRuntime)(a, () => { node_assert_1.strict.fail('unexpected output'); }, undefined, { maxSteps: bad });
        node_assert_1.strict.throws(() => other.callInt('f', [1]), /must be a non-negative safe integer/);
    }
});
(0, node_test_1.test)('instrumented inline quiet debits exact i64 fuel and resets; any active signal or deadline keeps host steps', () => {
    const source = (0, node_fs_1.readFileSync)('examples/f64-array-rms.mku', 'utf8'), ir = (0, ir_1.lower)((0, compiler_1.compile)(source, 'count.mku')), data = Float64Array.from({ length: 4096 }, (_, i) => (i % 513 - 256) / 256);
    for (const mode of ['quiet', 'signal', 'flag', 'deadline']) {
        const art = (0, wasm_1.buildWasm)(ir, { controlFlow: 'structured', meter: 'inline' }), Instance = WebAssembly.Instance;
        let memory, steps = 0, flag = -1, remaining = -1n;
        // Trusted test-only instrumentation around the constructor; public host API
        // never returns the meter memory.
        WebAssembly.Instance = new Proxy(Instance, { construct(target, [module, imports]) {
                const vibe = { ...imports.vibe, step_v1: (...a) => { steps++; return imports.vibe.step_v1(...a); },
                    f64_sqrt: (...a) => { const v = new DataView(memory.buffer); flag = v.getUint32(0, true); remaining = v.getBigUint64(8, true); return imports.vibe.f64_sqrt(...a); } };
                const inst = new target(module, { ...imports, vibe });
                memory = inst.exports.vibe_meter;
                return inst;
            } });
        let rt;
        try {
            rt = (0, wasm_1.createWasmRuntime)(art, () => { }, undefined, { maxSteps: 30000, ...(mode === 'signal' ? { signal: new AbortController().signal } : mode === 'flag' ? { cancelFlag: new Int32Array(new SharedArrayBuffer(4)) } : mode === 'deadline' ? { timeoutMs: 10000 } : {}) });
        }
        finally {
            WebAssembly.Instance = Instance;
        }
        node_assert_1.strict.equal(rt.callF64Array('rms', data), 0.57739826868975);
        node_assert_1.strict.equal(steps, mode === 'quiet' ? 0 : 20486);
        node_assert_1.strict.equal(flag, mode === 'quiet' ? 1 : 0);
        node_assert_1.strict.equal(remaining, mode === 'quiet' ? 9514n : 0n);
        const v = new DataView(memory.buffer);
        node_assert_1.strict.equal(v.getUint32(0, true), 0);
        node_assert_1.strict.equal(v.getBigUint64(8, true), 0n);
    }
});
(0, node_test_1.test)('activated worker cancellation in inline-meter artifact falls back to original polling', async () => {
    const code = 'fn main():int{print(1);let i=0;while(true){i=i+1;}return i;}';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const script = `const {parentPort,workerData}=require('node:worker_threads');const root=workerData.root;
 const {compile}=require(root+'/compiler'),{lower}=require(root+'/ir'),{buildWasm,createWasmRuntime}=require(root+'/wasm');
 const a=buildWasm(lower(compile(workerData.code,'live.mku')),{controlFlow:'structured',meter:'inline'});
 try{createWasmRuntime(a,()=>parentPort.postMessage('started'),undefined,{maxSteps:1000000000,timeoutMs:5000,cancelFlag:new Int32Array(workerData.flag)}).runMain();parentPort.postMessage('unexpected return');}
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
(0, node_test_1.test)('inline-meter CLI opt-in and portable metadata, default has no memory or extra import', () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-meter-')), cli = (0, node_path_1.resolve)('dist/src/cli.js'), src = (0, node_path_1.resolve)('examples/f64-array-rms.mku'), dest = (0, node_path_1.join)(root, 'pack');
    const cmd = (args, mode) => (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 10000, env: { ...process.env, MELLOKU_WASM_METER: mode, MELLOKU_WASM_CONTROL_FLOW: 'structured' } });
    try {
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({}), {});
        node_assert_1.strict.deepEqual((0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_METER: 'inline' }), { meter: 'inline' });
        node_assert_1.strict.throws(() => (0, wasm_1.wasmBuildOptionsFromEnv)({ MELLOKU_WASM_METER: 'inline', VIBE_WASM_METER: 'host' }), /Conflicting environment/);
        const plain = cmd(['wasm', src], 'inline');
        node_assert_1.strict.equal(plain.status, 0, plain.stderr);
        node_assert_1.strict.equal(plain.stdout, '0.5\n');
        const b = cmd(['build-wasm', src, dest], 'inline');
        node_assert_1.strict.equal(b.status, 0, b.stderr);
        node_assert_1.strict.equal(JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dest, 'program.json'), 'utf8')).inlineMeter, true);
        const r = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, '0.5\n');
        const exhausted = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(dest, 'run.cjs')], { encoding: 'utf8', env: { ...process.env, MELLOKU_MAX_STEPS: '0' } });
        node_assert_1.strict.equal(exhausted.status, 1);
        node_assert_1.strict.match(exhausted.stderr, /Execution step limit exceeded/);
        const bad = (0, node_path_1.join)(root, 'bad');
        node_assert_1.strict.equal(cmd(['build-wasm', src, bad], 'invalid').status, 1);
        node_assert_1.strict.equal((0, node_fs_1.existsSync)(bad), false);
        const a = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)('fn main():int{return 1;}'))), m = new WebAssembly.Module(a.bytes);
        node_assert_1.strict.equal(a.inlineMeter, undefined);
        node_assert_1.strict.ok(!WebAssembly.Module.exports(m).some(e => e.kind === 'memory'));
        node_assert_1.strict.ok(!WebAssembly.Module.imports(m).some(i => i.name === 'step_exhausted_v1'));
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
