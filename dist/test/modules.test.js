"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const runtime_1 = require("../src/runtime");
const ir_runtime_1 = require("../src/ir-runtime");
const stdlib_1 = require("../src/stdlib");
const wasm_1 = require("../src/wasm");
const cli = (0, node_path_1.resolve)('dist/src/cli.js');
const sources = {
    main: 'import "math"; import "format"; fn main(): int {print(describe(double(21))); return 0;}',
    math: 'import "shared"; fn double(x:int): int {return add(x,x);}',
    format: 'import "shared"; fn describe(x:int): string {return "Result: "+to_string(add(x,0));}',
    shared: 'fn add(a:int,b:int): int {return a+b;}',
};
const load = (file) => { const source = sources[file]; if (source === undefined)
    throw Error('missing'); return source; };
(0, node_test_1.test)('multi-file imports, including shared dependencies, match AST and WASM', () => {
    const program = (0, compiler_1.compileProject)('main', load, (_from, path) => path);
    let ast = '', ir = '', wasm = '';
    (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(text => { ast += text; }));
    (0, ir_runtime_1.runIR)((0, ir_1.lower)(program), (0, stdlib_1.standardLibrary)(text => { ir += text; }));
    (0, wasm_1.runWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program)), text => { wasm += text; });
    node_assert_1.strict.equal(ast, 'Result: 42\n');
    node_assert_1.strict.equal(ir, ast);
    node_assert_1.strict.equal(wasm, ast);
});
(0, node_test_1.test)('imports reject cycles, missing files and duplicate symbols with source positions', () => {
    const files = { a: 'import "b"; fn main(): int {return 0;}', b: 'import "a";' };
    const loader = (file) => { if (files[file] === undefined)
        throw Error('missing'); return files[file]; };
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('a', loader, (_from, path) => path), /b:1:8: Circular import/);
    files.b = 'import "missing";';
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('a', loader, (_from, path) => path), /b:1:8: Cannot read import/);
    files.b = 'fn main(): int {return 1;}';
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('a', loader, (_from, path) => path), /a:1:13: Duplicate function/);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('import "x"; fn main(): int {return 0;}', 'one.vibe'), /one\.vibe:1:8: Imports require a project loader/);
});
(0, node_test_1.test)('CLI resolves nested imports, includes their diagnostics, and packages project as WASM', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-modules-'));
    const main = (0, node_path_1.join)(dir, 'main.vibe'), folder = (0, node_path_1.join)(dir, 'lib'), helper = (0, node_path_1.join)(folder, 'helper.vibe'), out = (0, node_path_1.join)(dir, 'out');
    try {
        (0, node_fs_1.mkdirSync)(folder);
        (0, node_fs_1.writeFileSync)(main, 'import "lib/helper.vibe"; fn main(): int {print(answer()); return 0;}');
        (0, node_fs_1.writeFileSync)(helper, 'fn answer(): int {return 42;}');
        for (const mode of ['check', 'run', 'wasm']) {
            const result = (0, node_child_process_1.spawnSync)(process.execPath, [cli, mode, main], { encoding: 'utf8' });
            node_assert_1.strict.equal(result.status, 0, result.stderr);
            if (mode !== 'check')
                node_assert_1.strict.equal(result.stdout, '42\n');
        }
        const built = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'build-wasm', main, out], { encoding: 'utf8' });
        node_assert_1.strict.equal(built.status, 0, built.stderr);
        const packaged = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(out, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(packaged.status, 0, packaged.stderr);
        node_assert_1.strict.equal(packaged.stdout, '42\n');
        node_assert_1.strict.ok((0, node_fs_1.readFileSync)((0, node_path_1.join)(out, 'program.wasm')).length > 0);
        (0, node_fs_1.writeFileSync)(helper, 'fn answer(): int {\n  return missing;\n}');
        const invalid = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'check', main], { encoding: 'utf8' });
        node_assert_1.strict.equal(invalid.status, 1);
        node_assert_1.strict.match(invalid.stderr, /helper\.vibe:2:10: Unknown variable/);
        node_assert_1.strict.match(invalid.stderr, /return missing;\n\s+\^/);
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('imports must precede functions and use string paths', () => {
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('a', () => 'import 42; fn main(): int {return 0;}', () => ''), compiler_1.VibeError);
    node_assert_1.strict.throws(() => (0, compiler_1.compileProject)('a', () => 'fn main(): int {return 0;} import "b";', () => ''), compiler_1.VibeError);
});
(0, node_test_1.test)('budget example produces the same result in interpreter and WASM', () => {
    const file = (0, node_path_1.resolve)('examples/budget/main.vibe');
    for (const mode of ['run', 'wasm']) {
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [cli, mode, file], { encoding: 'utf8', input: '1500\n420\n' });
        node_assert_1.strict.equal(result.status, 0, result.stderr);
        node_assert_1.strict.equal(result.stdout, 'Доход:\nРасходы:\nОстаток: 1080\n');
    }
});
