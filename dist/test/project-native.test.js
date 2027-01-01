"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
const cli = (0, node_path_1.resolve)('dist/src/cli.js');
const nativeHost = process.platform === 'linux' && process.arch === 'x64' && (0, node_fs_1.existsSync)('/usr/bin/gcc') ||
    process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch) && (0, node_fs_1.existsSync)('/usr/bin/clang');
function temp(t) { const d = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-native-project-')); t.after(() => (0, node_fs_1.rmSync)(d, { recursive: true, force: true })); return d; }
function call(args, cwd, env = {}) {
    const clean = { ...process.env };
    for (const k of Object.keys(clean))
        if (/^(VIBE|MELLOKU)_/.test(k))
            delete clean[k];
    const r = (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, ...env } });
    node_assert_1.strict.ifError(r.error);
    node_assert_1.strict.equal(r.signal, null);
    return r;
}
function setup(root, args = ['--output-file', 'not-a-grant']) {
    (0, node_fs_1.mkdirSync)(root);
    (0, node_fs_1.writeFileSync)((0, node_path_1.join)(root, 'main.mku'), 'import "model.mku";fn main():int { while(io::has_line()){print(read_line());} if(io::arg_count()>0){print(io::arg(0));} return score();}');
    (0, node_fs_1.writeFileSync)((0, node_path_1.join)(root, 'model.mku'), 'fn score():int { return -9007199254740991; }');
    const p = (0, node_path_1.join)(root, 'melloku.json');
    (0, node_fs_1.writeFileSync)(p, JSON.stringify({ schemaVersion: 1, entry: 'main.mku', modules: ['main.mku', 'model.mku'], tests: [
            { name: 'unicode', args, lines: ['﻿🎥', 'a\0b', ''], stdout: '﻿🎥\na\0b\n\n' + args[0] + '\n', result: -9007199254740991 },
            { name: 'empty', stdout: '', result: -9007199254740991 }
        ] }));
    return p;
}
(0, node_test_1.test)('native project test runs all declared cases including BOM, NUL line, empty line, option-like argv and full signed result', { skip: !nativeHost }, t => {
    const d = temp(t), p = setup((0, node_path_1.join)(d, 'source'));
    const r = call(['project', 'test-native', p], d, { MELLOKU_NATIVE_ABI: 'not-used', VIBE_NATIVE_TARGET: 'not-used' });
    node_assert_1.strict.equal(r.status, 0, r.stderr);
    node_assert_1.strict.equal(r.stdout, 'PASS unicode (AST + WASM + NATIVE)\nPASS empty (AST + WASM + NATIVE)\n2 case(s) passed\n');
    node_assert_1.strict.deepEqual((0, node_fs_1.readdirSync)(d), ['source']);
    const portable = call(['project', 'test', p], d);
    node_assert_1.strict.equal(portable.status, 0, portable.stderr);
    node_assert_1.strict.equal(portable.stdout, 'PASS unicode (AST + WASM)\nPASS empty (AST + WASM)\n2 case(s) passed\n');
});
(0, node_test_1.test)('native project build uses canonical manifest source names, pinned ABI and host target; no overwrite', { skip: !nativeHost }, t => {
    const d = temp(t), aOut = (0, node_path_1.join)(d, 'out-a'), bOut = (0, node_path_1.join)(d, 'out-b'), p1 = setup((0, node_path_1.join)(d, 'src a')), p2 = setup((0, node_path_1.join)(d, 'src b'));
    const m = JSON.parse((0, node_fs_1.readFileSync)(p2, 'utf8'));
    m.modules.reverse();
    (0, node_fs_1.writeFileSync)(p2, JSON.stringify(m));
    for (const [p, out] of [[p1, aOut], [p2, bOut]]) {
        const built = call(['project', 'build-native', p, out], d, { VIBE_NATIVE_ABI: 'int-v1', MELLOKU_NATIVE_ABI: 'bad', MELLOKU_NATIVE_TARGET: 'bad' });
        node_assert_1.strict.equal(built.status, 0, built.stderr);
        const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(out, 'target.json'), 'utf8'));
        node_assert_1.strict.equal(meta.entryABI, 'cli-output-v1');
        node_assert_1.strict.equal(meta.optimization, 'stock');
        node_assert_1.strict.equal(meta.target, process.platform + '-' + process.arch);
        const source = (0, node_fs_1.readFileSync)((0, node_path_1.join)(out, 'program.c'));
        node_assert_1.strict.equal(call(['project', 'build-native', p, out], d).status, 1);
        node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)((0, node_path_1.join)(out, 'program.c')), source);
        const child = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(out, 'program'), ['case', '--'], { cwd: d, encoding: 'utf8' });
        // This program uses input lookahead; no input is granted in this run.
        // Cases exercised below provide an explicit, empty input file.
        node_assert_1.strict.notEqual(child.status, 0);
        const input = (0, node_path_1.join)(out, 'case-input');
        (0, node_fs_1.writeFileSync)(input, '');
        for (const mode of ['case', 'run']) {
            const r = (0, node_child_process_1.spawnSync)((0, node_path_1.join)(out, 'program'), [mode, '--input', input, '--'], { cwd: d, encoding: 'utf8' });
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, '');
            node_assert_1.strict.equal(r.stderr, mode === 'case' ? 'RESULT -9007199254740991\n' : '');
        }
    }
    node_assert_1.strict.deepEqual((0, node_fs_1.readFileSync)((0, node_path_1.join)(aOut, 'program.c')), (0, node_fs_1.readFileSync)((0, node_path_1.join)(bOut, 'program.c')));
    const x = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(aOut, 'target.json'), 'utf8')), y = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(bOut, 'target.json'), 'utf8'));
    node_assert_1.strict.deepEqual(x.inputs, y.inputs);
});
(0, node_test_1.test)('native test preflights unrepresentable process argv, portable test remains valid, manifest failures leave no package', { skip: !nativeHost }, t => {
    const d = temp(t), root = (0, node_path_1.join)(d, 'src'), p = setup(root, ['x\0y']);
    const native = call(['project', 'test-native', p], d);
    node_assert_1.strict.equal(native.status, 1);
    node_assert_1.strict.match(native.stderr, /unicode \[NATIVE\].*NUL/);
    const portable = call(['project', 'test', p], d);
    node_assert_1.strict.equal(portable.status, 0, portable.stderr);
    const m = JSON.parse((0, node_fs_1.readFileSync)(p, 'utf8'));
    m.modules.pop();
    (0, node_fs_1.writeFileSync)(p, JSON.stringify(m));
    const out = (0, node_path_1.join)(d, 'no-package');
    const fail = call(['project', 'build-native', p, out], d);
    node_assert_1.strict.equal(fail.status, 1);
    node_assert_1.strict.match(fail.stderr, /Undeclared/);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
    node_assert_1.strict.equal(call(['project', 'build-native', p], d).status, 2);
    node_assert_1.strict.equal(call(['project', 'test-native', p, 'extra'], d).status, 2);
});
