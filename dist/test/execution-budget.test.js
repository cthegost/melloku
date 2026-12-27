"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
const node_worker_threads_1 = require("node:worker_threads");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const wasm_1 = require("../src/wasm");
const stdlib_1 = require("../src/stdlib");
const input_1 = require("../src/input");
function engines(body) {
    const program = (0, compiler_1.compile)(body, 'budget.vibe'), ir = (0, ir_1.lower)(program), bytes = (0, wasm_1.buildWasm)(ir);
    const cases = {
        ast: (o, w = () => { }, r) => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(w, r), o),
        ir: (o, w = () => { }, r) => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w, r), o),
        wasm: (o, w = () => { }, r) => (0, wasm_1.runWasm)(bytes, w, r, o),
    };
    return Object.values(cases);
}
const main = (s) => 'fn main():int { ' + s + ' }';
function boundary(source, key, n, result, read) {
    for (const exec of engines(source)) {
        node_assert_1.strict.equal(exec({ [key]: n }, undefined, read), result);
        node_assert_1.strict.throws(() => exec({ [key]: n - 1 }, undefined, read), /budget\.vibe:1:\d+: Execution (step|allocation|output) limit exceeded/);
    }
}
(0, node_test_1.test)('fuel counts source statements, while tests (including final false), and entered callees only', () => {
    boundary(main('return 42;'), 'maxSteps', 1, 42);
    boundary(main('let n=0; while(n<2){n=n+1;} return n;'), 'maxSteps', 7, 2);
    boundary(main('if(false){print(123);} return 0;'), 'maxSteps', 2, 0);
    boundary('fn f():bool {return true;} ' + main('if(true || f()){return 7;} return 0;'), 'maxSteps', 2, 7);
    boundary('fn f():int {return 1;} ' + main('return f();'), 'maxSteps', 2, 1);
});
(0, node_test_1.test)('refusing the next step precedes its effects and gives the same location across engines', () => {
    for (const exec of engines('fn main():int {\n print(1);\n print(2);\n return 0;\n}')) {
        const lines = [];
        node_assert_1.strict.throws(() => exec({ maxSteps: 1 }, s => lines.push(s)), /budget\.vibe:3:2: Execution step limit exceeded/);
        node_assert_1.strict.deepEqual(lines, ['1\n']);
    }
    for (const exec of engines(main('while(true){} return 0;')))
        node_assert_1.strict.throws(() => exec({ maxSteps: 2 }), /budget\.vibe:1:17: Execution step limit exceeded/);
});
(0, node_test_1.test)('logical allocation accounting matches across builtins, empty objects and Unicode', () => {
    boundary(main('let a=int_array_new(2); let b=int_array_new(0); return int_array_length(a);'), 'maxAllocationBytes', 48, 2);
    boundary(main('let s="🌍"+"x"; return string_length(s);'), 'maxAllocationBytes', 22, 2);
    boundary(main('let a=to_string(13); let b=to_string(false); return 42;'), 'maxAllocationBytes', 46, 42);
    boundary(main('let s=string_slice("a🌍🪐z",1,3); return string_length(s);'), 'maxAllocationBytes', 24, 2);
    boundary(main('let s=string_slice("a🌍",1,1); return string_length(s);'), 'maxAllocationBytes', 16, 0);
    boundary(main('return string_length(read_line());'), 'maxAllocationBytes', 22, 2, () => '🌍a');
    for (const exec of engines(main('let a=int_array_new(-1); return 0;')))
        node_assert_1.strict.throws(() => exec({ maxAllocationBytes: 0 }), /Array length must be between/);
    for (const exec of engines(main('let s=string_slice("🌍",2,2); return 0;')))
        node_assert_1.strict.throws(() => exec({ maxAllocationBytes: 0 }), /String slice indices out of bounds/);
});
(0, node_test_1.test)('output limit is cumulative UTF-8 bytes incl LF; oversize write never reaches host', () => {
    boundary(main('print("Ж🌍"); print(-1); return 3;'), 'maxOutputBytes', 10, 3);
    for (const exec of engines(main('print(""); print("🌍"); return 0;'))) {
        const lines = [];
        node_assert_1.strict.throws(() => exec({ maxOutputBytes: 5 }, s => lines.push(s)), /output limit exceeded/);
        node_assert_1.strict.deepEqual(lines, ['\n']);
    }
});
(0, node_test_1.test)('abort before entry or inside trusted callbacks and elapsed deadlines are reported with source location', () => {
    for (const exec of engines(main('print(read_line()); return 0;'))) {
        const signal = AbortSignal.abort();
        node_assert_1.strict.throws(() => exec({ signal }), /Execution cancelled/);
        node_assert_1.strict.throws(() => exec({ timeoutMs: 0 }), /Execution deadline exceeded/);
        const ctrl = new AbortController();
        const lines = [];
        node_assert_1.strict.throws(() => exec({ signal: ctrl.signal }, v => lines.push(v), () => { ctrl.abort(); return 'x'; }), /Execution cancelled/);
        node_assert_1.strict.deepEqual(lines, []);
        const ctrl2 = new AbortController();
        node_assert_1.strict.throws(() => exec({ signal: ctrl2.signal }, () => ctrl2.abort(), () => 'x'), /Execution cancelled/);
    }
    for (const exec of engines(main('let n=0; while(n<9000000){n=n+1;} return n;')))
        node_assert_1.strict.throws(() => exec({ timeoutMs: 5 }), /Execution deadline exceeded/);
});
(0, node_test_1.test)('invalid options are not silently disabled', () => {
    for (const exec of engines(main('return 1;'))) {
        for (const n of [-1, 0.5, Infinity, NaN]) {
            for (const key of ['maxSteps', 'maxOutputBytes', 'maxAllocationBytes', 'timeoutMs'])
                node_assert_1.strict.throws(() => exec({ [key]: n }), RangeError);
        }
        node_assert_1.strict.throws(() => exec({ cancelFlag: new Int32Array(1) }), /shared Int32Array/);
        node_assert_1.strict.throws(() => exec({ cancelFlag: new Int32Array(new SharedArrayBuffer(0)) }), /shared Int32Array/);
    }
});
(0, node_test_1.test)('an active worker can be cancelled by its host without needing a same-thread timer', async () => {
    for (const engine of ['ast', 'ir', 'wasm']) {
        const flag = new Int32Array(new SharedArrayBuffer(4));
        const worker = new node_worker_threads_1.Worker((0, node_path_1.join)(__dirname, 'fixtures', 'budget-worker.js'), { workerData: { flag, engine } });
        const phases = [];
        try {
            await new Promise((ok, fail) => {
                const timeout = setTimeout(() => fail(new Error(engine + ' cancellation timed out')), 5000);
                worker.on('message', (text) => {
                    phases.push(text);
                    if (text === 'running')
                        setTimeout(() => Atomics.store(flag, 0, 1), 15);
                });
                worker.once('exit', code => { clearTimeout(timeout); if (code === 0)
                    ok();
                else
                    fail(new Error(engine + ' worker exited ' + code)); });
                worker.once('error', e => { clearTimeout(timeout); fail(e); });
            });
            node_assert_1.strict.equal(phases[0], 'running');
            node_assert_1.strict.match(phases[1] ?? '', /worker\.vibe:1:\d+: Execution cancelled/);
        }
        finally {
            await worker.terminate();
        }
    }
});
(0, node_test_1.test)('WASM string lifetimes span nested VIBE calls but not host calls or exceptions', () => {
    const artifact = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)('fn pass(s:string):string{return s+"!";} fn ok(i:int):int {let s=pass(to_string(i)); return string_length(s);} ' +
        'fn bad(i:int):int {let a=int_array_new(1); let s=pass(to_string(i)); print(s); return 1/i;} ' +
        main('return 7;'), 'lifetime.vibe')));
    let throwWrite = false;
    const vm = (0, wasm_1.createWasmRuntime)(artifact, () => { if (throwWrite)
        throw Error('host writer failed'); }, undefined, { maxAllocationBytes: 68, maxSteps: 8 });
    for (let i = 0; i < 1000; i++) {
        node_assert_1.strict.equal(vm.callInt('ok', [i]), String(i).length + 1);
    }
    node_assert_1.strict.throws(() => vm.callInt('bad', [0]), /Division by zero/);
    throwWrite = true;
    node_assert_1.strict.throws(() => vm.callInt('bad', [0]), /host writer failed/);
    node_assert_1.strict.throws(() => vm.callInt('bad', [1234567890]), /allocation limit exceeded/);
    node_assert_1.strict.equal(vm.runMain(), 7);
    node_assert_1.strict.equal(vm.callInt('ok', [3]), 2);
});
(0, node_test_1.test)('same-runtime reentry is rejected without clearing outer handles or depth', () => {
    const artifact = (0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)(main('let a=int_array_new(1); int_array_set(a,0,19); let s="a"+"b"; print(s); return int_array_get(a,0)+string_length(s);'))));
    let attempts = 0, caught = true;
    const vm = (0, wasm_1.createWasmRuntime)(artifact, () => {
        attempts++;
        if (!caught)
            vm.runMain();
        else
            node_assert_1.strict.throws(() => vm.callInt('main', []), /Reentrant/);
    });
    node_assert_1.strict.equal(vm.runMain(), 21);
    caught = false;
    node_assert_1.strict.throws(() => vm.runMain(), /Reentrant/);
    caught = true;
    node_assert_1.strict.equal(vm.runMain(), 21);
    node_assert_1.strict.equal(attempts, 3);
});
(0, node_test_1.test)('unmetered legacy artifacts are rejected before execution', () => {
    const empty = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
    node_assert_1.strict.throws(() => (0, wasm_1.createWasmRuntime)({ bytes: empty, locations: [], strings: [] }, () => { }), /rebuild this artifact/);
});
(0, node_test_1.test)('stdin enforces its byte limit before growing the input buffer', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-in-')), path = (0, node_path_1.join)(dir, 'in');
    try {
        (0, node_fs_1.writeFileSync)(path, '🌍\nabc\n');
        const fd = (0, node_fs_1.openSync)(path, 'r');
        try {
            node_assert_1.strict.equal((0, input_1.readLineFromFd)(fd, 4), '🌍');
            node_assert_1.strict.throws(() => (0, input_1.readLineFromFd)(fd, 2), /Input line byte limit exceeded/);
        }
        finally {
            (0, node_fs_1.closeSync)(fd);
        }
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('CLI and packaged executable enforce default fuel on an empty loop', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-meter-')), file = (0, node_path_1.join)(dir, 'loop.vibe'), pkg = (0, node_path_1.join)(dir, 'pkg'), cli = (0, node_path_1.resolve)('dist/src/cli.js');
    const exec = (args) => (0, node_child_process_1.spawnSync)(process.execPath, args, { encoding: 'utf8', timeout: 8000 });
    try {
        (0, node_fs_1.writeFileSync)(file, main('while(true){} return 0;'));
        const built = exec([cli, 'build-wasm', file, pkg]);
        node_assert_1.strict.equal(built.status, 0, built.stderr);
        for (const args of [[cli, 'run', file], [cli, 'wasm', file], [(0, node_path_1.join)(pkg, 'run.cjs')]]) {
            const result = exec(args);
            node_assert_1.strict.equal(result.status, 1, [result.error, result.stderr].join(' '));
            node_assert_1.strict.match(result.stderr, /loop\.vibe:1:17: Execution step limit exceeded/);
            node_assert_1.strict.equal(result.stdout, '');
        }
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('dynamic WASM strings do not accumulate across 250000 calls on the same VM', () => {
    const child = (0, node_child_process_1.spawnSync)(process.execPath, ['--expose-gc', (0, node_path_1.resolve)('benchmarks/wasm-lifetime.cjs')], { encoding: 'utf8', timeout: 15000 });
    node_assert_1.strict.equal(child.status, 0, child.stderr);
    const measured = JSON.parse(child.stdout);
    node_assert_1.strict.ok(measured.delta < 4 * 1024 * 1024, 'post-GC heap grew ' + measured.delta + ' bytes');
});
(0, node_test_1.test)('CLI environment overrides apply equally to AST, WASM and packaged exports', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-exec-env-')), file = (0, node_path_1.join)(dir, 'short.vibe'), pkg = (0, node_path_1.join)(dir, 'pkg'), cli = (0, node_path_1.resolve)('dist/src/cli.js');
    const exec = (args, env) => (0, node_child_process_1.spawnSync)(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env } });
    try {
        (0, node_fs_1.writeFileSync)(file, main('print("Ж"); return 0;'));
        node_assert_1.strict.equal(exec([cli, 'build-wasm', file, pkg], {}).status, 0);
        for (const args of [[cli, 'run', file], [cli, 'wasm', file], [(0, node_path_1.join)(pkg, 'run.cjs')]]) {
            const bad = exec(args, { VIBE_MAX_STEPS: '12ms' });
            node_assert_1.strict.equal(bad.status, 1);
            node_assert_1.strict.match(bad.stderr, /decimal digits/);
            const short = exec(args, { VIBE_MAX_OUTPUT_BYTES: '2' });
            node_assert_1.strict.equal(short.status, 1);
            node_assert_1.strict.equal(short.stdout, '');
            const exact = exec(args, { VIBE_MAX_STEPS: '2', VIBE_MAX_OUTPUT_BYTES: '3' });
            node_assert_1.strict.equal(exact.status, 0, exact.stderr);
            node_assert_1.strict.equal(exact.stdout, 'Ж\n');
        }
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
