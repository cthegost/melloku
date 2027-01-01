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
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const stdlib_1 = require("../src/stdlib");
const wasm_1 = require("../src/wasm");
const input_1 = require("../src/input");
const supported = (process.platform === 'darwin' && (process.arch === 'arm64' || process.arch === 'x64')) ||
    (process.platform === 'linux' && process.arch === 'x64');
const skip = !supported ? 'Unsupported native host' : !(0, node_fs_1.existsSync)(process.platform === 'linux' ? '/usr/bin/gcc' : '/usr/bin/clang') ? 'System native compiler unavailable' : false;
const cli = (0, node_path_1.resolve)(__dirname, '../src/cli.js');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MELLOKU_') && !k.startsWith('VIBE_')));
function temp(t) { const root = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-cli-collections-v1-')); t.after(() => (0, node_fs_1.rmSync)(root, { recursive: true, force: true })); return root; }
function invoke(path, args, cwd, extra = {}) {
    // Pass a real descriptor so a fast child that intentionally ignores stdin
    // cannot race Node's write to an input pipe (EPIPE). Verify the shared
    // file offset did not move: the native CLI must not read ambient stdin.
    const sentinel = Buffer.from('unguarded stdin\n'), input = (0, node_path_1.join)(cwd, 'unused-stdin.txt');
    (0, node_fs_1.writeFileSync)(input, sentinel);
    const fd = (0, node_fs_1.openSync)(input, 'r');
    try {
        const r = (0, node_child_process_1.spawnSync)(path, args, { cwd, env: { ...cleanEnv, ...extra }, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024, shell: false, stdio: [fd, 'pipe', 'pipe'] });
        node_assert_1.strict.ifError(r.error);
        node_assert_1.strict.equal(r.signal, null);
        const rest = Buffer.alloc(sentinel.length);
        node_assert_1.strict.equal((0, node_fs_1.readSync)(fd, rest), sentinel.length);
        node_assert_1.strict.deepEqual(rest, sentinel);
        return r;
    }
    finally {
        (0, node_fs_1.closeSync)(fd);
    }
}
function command(file, args, options = {}) {
    const flags = [];
    for (const [key, flag] of [['maxSteps', '--fuel'], ['maxAllocationBytes', '--allocation'], ['maxOutputBytes', '--output'], ['timeoutMs', '--timeout-ms']]) {
        if (options[key] !== undefined)
            flags.push(flag, String(options[key]));
    }
    if (options.cancel)
        flags.push('--cancel');
    if (file !== undefined)
        flags.push('--input', file);
    return ['run', ...flags, '--', ...args];
}
function fixture(root, name, source, file = (0, node_path_1.join)(root, name + '.mku')) {
    (0, node_fs_1.writeFileSync)(file, source);
    const pkg = (0, node_path_1.join)(root, name), b = invoke(process.execPath, [cli, 'build-native', file, 'main', pkg], root, { MELLOKU_NATIVE_ABI: 'cli-collections-v1' });
    node_assert_1.strict.equal(b.status, 0, b.stderr);
    const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(pkg, 'target.json'), 'utf8'));
    node_assert_1.strict.equal(meta.entryABI, 'cli-collections-v1');
    node_assert_1.strict.equal(meta.optimization, 'stock');
    const program = (0, compiler_1.compile)(source, file), ir = (0, ir_1.lower)(program);
    const wasm = [...['host', 'inline']].flatMap(integerArithmetic => ['structured', 'dispatch'].map(controlFlow => (0, wasm_1.buildWasm)(ir, { integerArithmetic, controlFlow })));
    const bin = (0, node_path_1.join)(pkg, 'program');
    function differential(input, args = [], options = {}) {
        const inputPath = input === undefined ? undefined : (0, node_path_1.join)(root, 'input');
        if (inputPath !== undefined)
            (0, node_fs_1.writeFileSync)(inputPath, input);
        const { cancel, ...limits } = options, opts = { ...limits, ...(cancel ? { signal: AbortSignal.abort() } : {}) };
        function capture(f) {
            let output = '';
            const fd = inputPath === undefined ? undefined : (0, node_fs_1.openSync)(inputPath, 'r');
            try {
                f(x => output += x, fd === undefined ? undefined : (0, input_1.makeLineReader)(fd, 32768));
                return { output, error: null };
            }
            catch (e) {
                return { output, error: e.message };
            }
            finally {
                if (fd !== undefined)
                    (0, node_fs_1.closeSync)(fd);
            }
        }
        const expected = capture((w, r) => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(w, r, args), opts));
        node_assert_1.strict.deepEqual(capture((w, r) => (0, ir_runtime_1.runIR)(ir, (0, stdlib_1.standardLibrary)(w, r, args), opts)), expected);
        for (const a of wasm)
            node_assert_1.strict.deepEqual(capture((w, r) => (0, wasm_1.createWasmRuntime)(a, w, r, opts, args).runMain()), expected);
        const r = invoke(bin, command(inputPath, args, options), root);
        node_assert_1.strict.deepEqual({ output: r.stdout, error: r.status === 0 ? null : r.stderr.trimEnd() }, expected, name);
        if (expected.error)
            node_assert_1.strict.equal(r.status, 1);
        else {
            node_assert_1.strict.equal(r.status, 0);
            node_assert_1.strict.equal(r.stderr, '');
        }
        return expected;
    }
    return { bin, differential };
}
const point = 'struct P{x:int;}';
(0, node_test_1.test)('Native collections: aliased mutable vectors and maps, independent slots, nested immutable payloads across calls', { skip, timeout: 60000 }, t => {
    const root = temp(t), f = fixture(root, 'nested', `
 enum Kind { Real(f64); Text(string); Empty; }
 struct Meta { kind:Kind; label:string; ok:bool; }
 struct Row { id:int; meta:Meta; }
 fn alias(v:vec<Row>,m:map<Row>,r:Row):vec<Row>{
  vec::push(v,r);map::set(m,"new",r);return v;
 }
 fn map_alias(m:map<Row>):map<Row>{return m;}
 fn show(r:Row):int {
  print(r.id);print(r.meta.label);print(r.meta.ok);
  match(r.meta.kind){
    Kind.Real(x){print(to_int(x*2.0));}
    Kind.Text(s){print(s);}
    Kind.Empty(){print("empty");}
  }return 0;
 }
 fn main():int{
  let a=vec::new<Row>();let b=vec::new<Row>(3);
  let m=map::new<Row>();let n=map::new<Row>();
  let old=Row(10,Meta(Kind.Real(2.5),"first",true));
  let replacement=Row(20,Meta(Kind.Text("😀"),"next",false));
  print(vec::push(a,old));vec::push(b,old);
  map::set(m,"same",old);map::set(n,"same",old);
  let av=alias(a,m,replacement);let am=map_alias(m);
  let saved=vec::get(av,0);
  show(vec::set(av,0,replacement));
  show(vec::pop(a));print(vec::len(a));show(vec::get(b,0));show(saved);
  show(map::set_at(am,map::index(am,"same"),replacement));
  print(map::len(m));print(map::key_at(m,0));print(map::key_at(m,1));
  print(map::has(m,"new"));print(map::has(m,"absent"));print(map::index(m,"absent"));
  show(map::get(m,"same"));show(map::get_at(m,1));show(map::get(n,"same"));
  return 0;
 }`);
    const expected = ['1', '20', 'next', 'false', '😀', '20', 'next', 'false', '😀', '1', '10', 'first', 'true', '5', '10', 'first', 'true', '5',
        '20', 'next', 'false', '😀', '2', 'same', 'new', 'true', 'false', '-1', '20', 'next', 'false', '😀', '20', 'next', 'false', '😀', '10', 'first', 'true', '5'].join('\n') + '\n';
    node_assert_1.strict.deepEqual(f.differential(undefined), { output: expected, error: null });
});
(0, node_test_1.test)('Native collections: exact cumulative vector growth, reuse pop capacity and exact map insertion charges', { skip, timeout: 60000 }, t => {
    const root = temp(t);
    const v = fixture(root, 'vector-budget', point + `fn main():int{
  let a=vec::new<P>();let p=P(print(1));let i=0;
  while(i<9){vec::push(a,p);i=i+1;}
  print(vec::len(a));print(vec::pop(a).x);
  print(vec::push(a,p));print(vec::get(a,8).x);return 0;
 }`);
    // Header 16, immutable record 24, 4/8/16 slots (32+64+128).
    for (const budget of [0, 15, 16, 39, 40, 71, 72, 135, 136, 263])
        node_assert_1.strict.match(v.differential(undefined, [], { maxAllocationBytes: budget }).error, /allocation limit/i);
    node_assert_1.strict.deepEqual(v.differential(undefined, [], { maxAllocationBytes: 264 }), { output: '1\n9\n1\n9\n1\n', error: null });
    const m = fixture(root, 'map-budget', point + `fn main():int{
  let a=map::new<P>();let p=P(print(1));map::set(a,"k",p);map::set(a,"k",p);map::set_at(a,0,p);
  print(map::get(a,"k").x);print(map::len(a));map::set(a,"y",p);
  print(map::key_at(a,1));return 0;
 }`);
    // Header 24, one record 24, two distinct entries 64 each.
    for (const budget of [0, 23, 24, 47, 48, 111, 112, 175])
        node_assert_1.strict.match(m.differential(undefined, [], { maxAllocationBytes: budget }).error, /allocation limit/i);
    node_assert_1.strict.deepEqual(m.differential(undefined, [], { maxAllocationBytes: 176 }), { output: '1\n1\n1\ny\n', error: null });
    for (const step of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
        m.differential(undefined, [], { maxSteps: step });
    node_assert_1.strict.match(m.differential(undefined, [], { cancel: true }).error, /cancelled/i);
});
(0, node_test_1.test)('Native collections: preserve Unicode exact comparison and first insertion slots across AVL rotations', { skip, timeout: 60000 }, t => {
    const root = temp(t);
    const keys = ['', '😀', '\uE000', '\uD7FF', '𐀀', 'a\0b', 'a', 'a\0', 'é', 'é', 'É', '😀a', '😀b', '\uFFFF', '𝄞',
        ...Array.from({ length: 85 }, (_, i) => 'common-' + String(i).padStart(3, '0') + '😀')];
    const rows = [...keys, ...keys.slice().reverse()].map((k, i) => 'k' + k + '|' + i).join('\n') + '\n';
    const f = fixture(root, 'unicode', point + `fn main():int{
  let m=map::new<P>();let n=0;while(io::has_line()){
    let row=read_line();let i=text::find(row,"|");let key=string_slice(row,1,i);
    map::set(m,key,P(parse_int(string_slice(row,i+1,string_length(row)))));n=n+1;
  }
  print(map::len(m));let i=0;
  while(i<map::len(m)){let k=map::key_at(m,i);print(k);print(map::index(m,k));print(map::get(m,k).x);i=i+1;}
  print(map::index(m,"missing"));return 0;
 }`);
    const expected = [String(keys.length), ...keys.flatMap((k, i) => [k, String(i), String(2 * keys.length - 1 - i)]), '-1'].join('\n') + '\n';
    node_assert_1.strict.deepEqual(f.differential(rows), { output: expected, error: null });
});
(0, node_test_1.test)('Native collections: whole capacity, index and UTF-16 key error boundaries with source locations', { skip, timeout: 60000 }, t => {
    const root = temp(t);
    const cases = [
        ['let v=vec::new<P>(-1);', /Vector capacity/],
        ['let v=vec::new<P>(1000001);', /Vector capacity/],
        ['let v=vec::new<P>();vec::get(v,0);', /Vector index 0/],
        ['let v=vec::new<P>();vec::pop(v);', /empty vector/],
        ['let v=vec::new<P>();vec::push(v,P(1));vec::set(v,-1,P(print(2)));', /Vector index -1/],
        ['let m=map::new<P>();map::get(m,"missing");', /Map key not found/],
        ['let m=map::new<P>();map::get_at(m,0);', /Map index 0/],
        ['let m=map::new<P>();map::key_at(m,-1);', /Map index -1/],
        ['let m=map::new<P>();map::set(m,"x",P(1));map::set_at(m,1,P(print(2)));', /Map index 1/],
        ['let m=map::new<P>();map::has(m,"' + 'a'.repeat(4097) + '");', /4096 UTF-16 units/],
        ['let m=map::new<P>();map::set(m,"' + '😀'.repeat(2048) + 'x",P(print(2)));', /4096 UTF-16 units/]
    ];
    for (const [i, [body, re]] of cases.entries()) {
        const f = fixture(root, 'bounds-' + i, point + 'fn main():int{' + body + 'return 0;}');
        const r = f.differential(undefined);
        node_assert_1.strict.match(r.error, re);
        if (body.includes('print(2)'))
            node_assert_1.strict.equal(r.output, '2\n');
    }
    const k = '😀'.repeat(2048);
    const f = fixture(root, 'max-key', point + 'fn main():int{let m=map::new<P>();map::set(m,"' + k + '",P(8));print(map::get(m,"' + k + '").x);print(string_length(map::key_at(m,0)));return 0;}');
    node_assert_1.strict.deepEqual(f.differential(undefined), { output: '8\n2048\n', error: null });
});
(0, node_test_1.test)('Native collections: native-only hard length/entry ceilings, independent fixed expected results', { skip, timeout: 60000 }, t => {
    const root = temp(t), v = fixture(root, 'length-cap', point + `fn main():int{
 let a=vec::new<P>(1000000);let p=P(1);let i=0;while(i<1000000){vec::push(a,p);i=i+1;}
 print(vec::len(a));vec::push(a,p);return 0;}`);
    const vr = invoke(v.bin, command(undefined, [], { maxSteps: 5000000 }), root);
    node_assert_1.strict.equal(vr.status, 1);
    node_assert_1.strict.equal(vr.stdout, '1000000\n');
    node_assert_1.strict.match(vr.stderr, /Vector length limit exceeded/);
    const m = fixture(root, 'map-cap', point + `fn main():int{
 let a=map::new<P>();let p=P(1);let i=0;while(i<65536){map::set(a,to_string(i),p);i=i+1;}
 print(map::len(a));print(map::index(a,"65535"));map::set(a,"0",p);
 map::set(a,"extra",p);return 0;}`);
    const mr = invoke(m.bin, command(undefined, []), root);
    node_assert_1.strict.equal(mr.status, 1);
    node_assert_1.strict.equal(mr.stdout, '65536\n65535\n');
    node_assert_1.strict.match(mr.stderr, /Map entry limit exceeded/);
});
(0, node_test_1.test)('Native collections: reject mismatched nominal/invalid collections and prior ABI without package creation', { skip, timeout: 60000 }, t => {
    const root = temp(t), src = (0, node_path_1.join)(root, 'src.mku');
    const malformed = [
        point + 'struct Q{x:int;}fn main():int{let v=vec::new<P>();vec::push(v,Q(2));return 0;}',
        point + 'struct Q{x:int;}fn main():int{let m=map::new<P>();map::set(m,"x",Q(2));return 0;}',
        point + 'struct Q{x:int;}fn f(m:map<Q>):int{return 0;}fn main():int{return f(map::new<P>());}',
        point + 'struct Q{m:map<P>;}fn main():int{return 0;}',
        point + 'enum Q{P(vec<P>);}fn main():int{return 0;}',
        point + 'fn main():int{let v=vec::new<P>();if(v==v){return 1;}return 0;}',
        point + 'fn main():int{return map::len(vec::new<P>());}'
    ];
    for (const [i, s] of malformed.entries()) {
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(s));
        (0, node_fs_1.writeFileSync)(src, s);
        const dest = (0, node_path_1.join)(root, 'bad-' + i);
        const r = invoke(process.execPath, [cli, 'build-native', src, 'main', dest], root, { MELLOKU_NATIVE_ABI: 'cli-collections-v1' });
        node_assert_1.strict.notEqual(r.status, 0);
        node_assert_1.strict.ok(r.stderr);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    }
    for (const [i, s] of [point + 'fn main():int{return vec::len(vec::new<P>());}', point + 'fn main():int{return map::len(map::new<P>());}'].entries()) {
        node_assert_1.strict.doesNotThrow(() => (0, compiler_1.compile)(s));
        (0, node_fs_1.writeFileSync)(src, s);
        const dest = (0, node_path_1.join)(root, 'prior-' + i);
        const r = invoke(process.execPath, [cli, 'build-native', src, 'main', dest], root, { MELLOKU_NATIVE_ABI: 'cli-data-v1' });
        node_assert_1.strict.notEqual(r.status, 0);
        node_assert_1.strict.ok(r.stderr);
        node_assert_1.strict.ok(!(0, node_fs_1.existsSync)(dest));
    }
});
