"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const wasm_1 = require("../src/wasm");
const native_1 = require("../src/native");
const package_1 = require("../src/native/package");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
const native = (process.platform === 'linux' && process.arch === 'x64') || (process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch));
const fixture = `
fn sum(n:int,x:f64):f64 {
  if(n==0){return x;}
  return sum(n-1,x+0.125);
}
fn work(mode:int):int{
  let a=to_f64(mode);let l=int_array_new(1);int_array_set(l,0,mode);
  if(mode==0){
    print((1.0/-0.0)<0.0);
    print((0.0/0.0)!=(0.0/0.0));
    print(!is_finite(1e308*10.0)); print(!is_finite(sqrt(-1.0)));
    print(1.0/sqrt(-0.0)<0.0);
    print(5e-324>0.0);print(5e-324/2.0==0.0);
    print(7.5%2.0==1.5);print(!is_finite(1.0%0.0));
    print(0.1+0.2!=0.3);
    return to_int(-0.75);
  }
  if(mode==1){print(9);return to_int(1.0/0.0);}
  if(mode==2){return to_int(9007199254740992.0);}
  if(mode==3){return to_int(9007199254740991.0)+1;}
  if(mode==4){return 1/0;}
  if(mode==5){return to_int(-9007199254740992.0);}
  if(mode==6){return to_int(0.0/0.0);}
  if(mode==7){return to_int(-9007199254740991.0);}
  if(mode==8){return to_int(9007199254740991.0);}
  if(mode==9){return to_int(sum(300,0.0));}
  if(mode==10){let i=0;let x=0.25;while(i<5){x=x+0.125;i=i+1;}return to_int(x*16.0);}
  if(mode==11){let x=1.0000000000000002;let y=0.9999999999999999; if(x*y-1.0==0.0){return 1;}return 0;}
  let x=sum(2,a);return int_array_get(l,0)+to_int(x);
}
fn main():int{return work(0);}
`;
(0, node_test_1.test)('native typed float stack: IEEE cases, int overflow, array handles, calls, exact fuel/cancellation and S1 fallback', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-float-')), p = (0, ir_1.lower)((0, compiler_1.compile)(fixture, 'native-float.mku')), art = (0, wasm_1.buildWasm)(p);
    try {
        const cases = [...Array.from({ length: 15 }, (_, i) => ({ mode: i, opts: {}, flags: [] })),
            ...Array.from({ length: 45 }, (_, n) => ({ mode: 10, opts: { maxSteps: n }, flags: ['--fuel', String(n)] })),
            ...[0, 23, 24].map(n => ({ mode: 10, opts: { maxAllocationBytes: n }, flags: ['--allocation', String(n)] })),
            ...[0, 5, 6, 40, 60].map(n => ({ mode: 0, opts: { maxOutputBytes: n }, flags: ['--output', String(n)] })),
            { mode: 10, opts: { timeoutMs: 0 }, flags: ['--timeout-ms', '0'] }, { mode: 10, opts: { signal: AbortSignal.abort() }, flags: ['--cancel'] }];
        const bodies = ['stock', 's1'].map(m => (0, native_1.emitNativeC)(p, 'work', { optimization: m }));
        node_assert_1.strict.equal(bodies[0], bodies[1]);
        node_assert_1.strict.match(bodies[0], /VSlot/);
        node_assert_1.strict.match(bodies[0], /0x1\.0000000000001p0/);
        for (const optimization of ['stock', 's1']) {
            const dest = (0, node_path_1.join)(root, optimization);
            (0, package_1.buildNative)(p, 'work', dest, { optimization });
            for (const c of cases) {
                let out = '', ref, err = '';
                const rt = (0, wasm_1.createWasmRuntime)(art, s => out += s, undefined, c.opts);
                try {
                    const n = rt.callInt('work', [c.mode]);
                    ref = out + 'RESULT ' + n + '\n';
                }
                catch (e) {
                    err = e.message + '\n';
                    ref = out;
                }
                const actual = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'program'), ['run', ...c.flags, '--', String(c.mode)], { encoding: 'utf8', timeout: 8000 });
                node_assert_1.strict.equal(actual.status, err ? 1 : 0, c.mode + ': ' + actual.stderr);
                node_assert_1.strict.equal(actual.stdout, ref);
                node_assert_1.strict.equal(actual.stderr, err);
            }
        }
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native f64 real ROI with internal float parameters and checked int projection', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-roi-'));
    const src = (0, node_fs_1.readFileSync)('examples/roi-overlap.mku', 'utf8') +
        '\nfn projected(i:int):int {let x=to_f64(i)*0.125;return to_int(roi_overlap(x,0.5,3.5,2.0,0.5,1.0,2.25,1.0)*1000000.0);}';
    const p = (0, ir_1.lower)((0, compiler_1.compile)(src, 'roi.mku')), rt = (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)(p), () => { });
    try {
        const dest = (0, node_path_1.join)(root, 'build');
        (0, package_1.buildNative)(p, 'projected', dest);
        for (let i = -16; i <= 32; i++) {
            const expected = rt.callInt('projected', [i]), r = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'program'), ['run', String(i)], { encoding: 'utf8' });
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, 'RESULT ' + expected + '\n');
        }
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native f64 generated code is UBSan-clean over float narrowing and int checks', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-f64-sanitize-'));
    const p = (0, ir_1.lower)((0, compiler_1.compile)(fixture, 'native-float.mku'));
    try {
        const dest = (0, node_path_1.join)(root, 'stock');
        (0, package_1.buildNative)(p, 'work', dest);
        const tool = process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang';
        const compiled = (0, node_child_process_1.spawnSync)(tool, ['-std=c17', '-D_POSIX_C_SOURCE=200809L', '-O1', '-ffp-contract=off', '-fsanitize=undefined,float-cast-overflow', '-fno-sanitize-recover=all', 'program.c', '-o', 'sanitized', '-lm'], { cwd: dest, encoding: 'utf8', timeout: 20000 });
        node_assert_1.strict.equal(compiled.status, 0, compiled.stderr);
        for (let i = 0; i < 15; i++) {
            const r = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'sanitized'), ['run', String(i)], { encoding: 'utf8' });
            node_assert_1.strict.match(String(r.status), /^[01]$/);
            node_assert_1.strict.doesNotMatch(r.stderr, /runtime error:|UndefinedBehaviorSanitizer/);
        }
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('native float loop obeys a live deadline without disabling fuel', { skip: !native }, () => {
    const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-f64-poll-'));
    try {
        const p = (0, ir_1.lower)((0, compiler_1.compile)('fn spin(seed:int):int {let f=to_f64(seed);while(true){f=f+1.25;}return 0;} fn main():int{return 0;}', 'spin.mku')), dest = (0, node_path_1.join)(root, 'build');
        (0, package_1.buildNative)(p, 'spin', dest, { optimization: 's1' });
        const r = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'program'), ['run', '--fuel', '50000000', '--timeout-ms', '2', '--', '1'], { encoding: 'utf8', timeout: 8000 });
        node_assert_1.strict.equal(r.status, 1, r.stderr);
        node_assert_1.strict.match(r.stderr, /spin\.mku:1:\d+: Execution deadline exceeded/);
        node_assert_1.strict.equal(r.stdout, '');
        const fuel = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(dest, 'program'), ['run', '--fuel', '3', '--', '1'], { encoding: 'utf8', timeout: 8000 });
        node_assert_1.strict.equal(fuel.status, 1);
        node_assert_1.strict.match(fuel.stderr, /Execution step limit exceeded/);
    }
    finally {
        (0, node_fs_1.rmSync)(root, { recursive: true, force: true });
    }
});
