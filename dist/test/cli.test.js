"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const cli = (0, node_path_1.resolve)('dist/src/cli.js');
function invoke(...args) { return (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8' }); }
(0, node_test_1.test)('CLI checks without executing, runs explicitly and via shortcut', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-cli-'));
    const file = (0, node_path_1.join)(dir, 'program.vibe');
    try {
        (0, node_fs_1.writeFileSync)(file, 'fn main(): int { print(42); return 0; }\n');
        const check = invoke('check', file);
        node_assert_1.strict.equal(check.status, 0);
        node_assert_1.strict.equal(check.stdout, `OK: ${file}\n`);
        for (const args of [['run', file], [file]]) {
            const result = invoke(...args);
            node_assert_1.strict.equal(result.status, 0);
            node_assert_1.strict.equal(result.stdout, '42\n');
        }
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('CLI reports source location and context, with no side effects on invalid programs', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-cli-'));
    const file = (0, node_path_1.join)(dir, 'bad.vibe');
    try {
        (0, node_fs_1.writeFileSync)(file, 'fn main(): int {\n  print(42);\n  return missing;\n}\n');
        for (const command of ['run', 'check']) {
            const result = invoke(command, file);
            node_assert_1.strict.equal(result.status, 1);
            node_assert_1.strict.equal(result.stdout, '');
            node_assert_1.strict.match(result.stderr, /bad\.vibe:3:10: Unknown variable 'missing'/);
            node_assert_1.strict.match(result.stderr, /return missing;\n\s+\^/);
        }
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('CLI help, usage and missing files use appropriate exit codes', () => {
    node_assert_1.strict.equal(invoke('help').status, 0);
    node_assert_1.strict.match(invoke('--help').stdout, /check <file>/);
    for (const args of [[], ['check'], ['run'], ['bogus', 'file'], ['run', 'file', 'extra']])
        node_assert_1.strict.equal(invoke(...args).status, 2);
    const missing = invoke('check', '__missing_vibe_file__.vibe');
    node_assert_1.strict.equal(missing.status, 1);
    node_assert_1.strict.match(missing.stderr, /ENOENT/);
});
(0, node_test_1.test)('CLI reads UTF-8 lines on demand, handles empty lines, EOF and invalid bytes', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-input-'));
    const file = (0, node_path_1.join)(dir, 'input.vibe');
    try {
        (0, node_fs_1.writeFileSync)(file, 'fn main(): int { print(read_line()); print(read_line()); return 0; }');
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'run', file], { encoding: 'utf8', input: 'Привет\r\n\n' });
        node_assert_1.strict.equal(result.status, 0);
        node_assert_1.strict.equal(result.stdout, 'Привет\n\n');
        const eof = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'run', file], { encoding: 'utf8', input: 'last' });
        node_assert_1.strict.equal(eof.status, 1);
        node_assert_1.strict.equal(eof.stdout, 'last\n');
        node_assert_1.strict.match(eof.stderr, /End of input/);
        const invalid = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'run', file], { encoding: 'utf8', input: Buffer.from([0xff, 10]) });
        node_assert_1.strict.equal(invalid.status, 1);
        node_assert_1.strict.match(invalid.stderr, /Invalid UTF-8 input/);
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('CLI runs the full language through WASM with input and reports errors', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-wasm-'));
    const file = (0, node_path_1.join)(dir, 'program.vibe');
    try {
        (0, node_fs_1.writeFileSync)(file, 'fn greet(s: string): string {return "Привет, "+s;} fn main(): int {print(greet(read_line())); return 0;}');
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'wasm', file], { encoding: 'utf8', input: 'Мария\n' });
        node_assert_1.strict.equal(result.status, 0, result.stderr);
        node_assert_1.strict.equal(result.stdout, 'Привет, Мария\n');
        const eof = (0, node_child_process_1.spawnSync)(process.execPath, [cli, 'wasm', file], { encoding: 'utf8', input: '' });
        node_assert_1.strict.equal(eof.status, 1);
        node_assert_1.strict.match(eof.stderr, /End of input/);
        (0, node_fs_1.writeFileSync)(file, 'fn main(): int {return 1/0;}');
        const bad = invoke('wasm', file);
        node_assert_1.strict.equal(bad.status, 1);
        node_assert_1.strict.match(bad.stderr, /program\.vibe:1:25: Division by zero/);
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('build-wasm produces a portable package without overwriting existing files', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-package-'));
    const file = (0, node_path_1.join)(dir, 'source.vibe');
    const output = (0, node_path_1.join)(dir, 'bundle');
    try {
        (0, node_fs_1.writeFileSync)(file, 'fn greet(s: string): string {return "Привет, "+s;} fn main(): int {print(greet(read_line())); return 0;}');
        const built = invoke('build-wasm', file, output);
        node_assert_1.strict.equal(built.status, 0, built.stderr);
        (0, node_fs_1.rmSync)(file); // The generated package does not need the compiler or source file.
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(output, 'run.cjs')], { cwd: dir, encoding: 'utf8', input: 'мир\n' });
        node_assert_1.strict.equal(result.status, 0, result.stderr);
        node_assert_1.strict.equal(result.stdout, 'Привет, мир\n');
        (0, node_fs_1.writeFileSync)(file, 'fn main(): int {return 1;}');
        const existing = invoke('build-wasm', file, output);
        node_assert_1.strict.equal(existing.status, 1);
        const again = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(output, 'run.cjs')], { encoding: 'utf8', input: 'мир\n' });
        node_assert_1.strict.equal(again.stdout, 'Привет, мир\n');
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('build-wasm preserves error locations in the package', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-package-error-'));
    const file = (0, node_path_1.join)(dir, 'bad.vibe');
    const output = (0, node_path_1.join)(dir, 'bundle');
    try {
        (0, node_fs_1.writeFileSync)(file, 'fn main(): int { return 1/0; }');
        node_assert_1.strict.equal(invoke('build-wasm', file, output).status, 0);
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(output, 'run.cjs')], { encoding: 'utf8' });
        node_assert_1.strict.equal(result.status, 1);
        node_assert_1.strict.match(result.stderr, /bad\.vibe:1:26: Division by zero/);
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('temperature program works with input on both engines and packaged WASM', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-convert-'));
    const output = (0, node_path_1.join)(dir, 'bundle');
    const file = (0, node_path_1.resolve)('examples/temperature.vibe');
    try {
        for (const args of [['run', file], ['wasm', file]]) {
            const r = (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { encoding: 'utf8', input: '-40\n' });
            node_assert_1.strict.equal(r.status, 0, r.stderr);
            node_assert_1.strict.equal(r.stdout, 'Температура в °C:\n-40 °C = -40 °F\n');
        }
        const build = invoke('build-wasm', file, output);
        node_assert_1.strict.equal(build.status, 0, build.stderr);
        const r = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(output, 'run.cjs')], { encoding: 'utf8', input: '20\n' });
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        node_assert_1.strict.equal(r.stdout, 'Температура в °C:\n20 °C = 68 °F\n');
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
(0, node_test_1.test)('temperature program retries invalid input in AST, WASM and packaged WASM', () => {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'vibe-retry-'));
    const output = (0, node_path_1.join)(dir, 'bundle');
    const file = (0, node_path_1.resolve)('examples/temperature.vibe');
    const expected = 'Температура в °C:\nНужно целое число. Попробуй ещё раз:\nНужно целое число. Попробуй ещё раз:\n20 °C = 68 °F\n';
    try {
        const built = invoke('build-wasm', file, output);
        node_assert_1.strict.equal(built.status, 0, built.stderr);
        for (const args of [[cli, 'run', file], [cli, 'wasm', file], [(0, node_path_1.join)(output, 'run.cjs')]]) {
            const result = (0, node_child_process_1.spawnSync)(process.execPath, args, { encoding: 'utf8', input: 'oops\n9007199254740992\n20\n' });
            node_assert_1.strict.equal(result.status, 0, result.stderr);
            node_assert_1.strict.equal(result.stdout, expected);
        }
    }
    finally {
        (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
    }
});
