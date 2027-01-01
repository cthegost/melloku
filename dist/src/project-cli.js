"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectCommand = projectCommand;
const project_1 = require("./project");
const usage = 'Usage: melloku project check|test|test-native <manifest>  /  melloku project build|build-native <manifest> <new directory>';
function projectCommand(args) {
    const [command, file, destination] = args;
    const building = command === 'build' || command === 'build-native';
    if (!file || file.startsWith('-') || !['check', 'test', 'build', 'build-native', 'test-native'].includes(command) ||
        (building ? args.length !== 3 || !destination || destination.startsWith('-') : args.length !== 2)) {
        console.error(usage);
        process.exitCode = 2;
        return;
    }
    try {
        const { program, tests, sources } = (0, project_1.loadProject)(file);
        if (command === 'check') {
            console.log('OK: ' + sources + ' source module(s), ' + tests.length + ' declared case(s)');
            return;
        }
        const { lower } = require('./ir');
        const ir = lower(program);
        if (command === 'build-native') {
            const { buildNative } = require('./native/package');
            buildNative(ir, 'main', destination, { entryABI: 'cli-output-v1', optimization: 'stock' });
            console.log('Built: ' + destination);
            return;
        }
        const { buildWasm } = require('./wasm');
        const artifact = buildWasm(ir); // Schema 1 uses pinned defaults, not ambient build flags.
        if (command === 'build') {
            const { packageWasm } = require('./wasm/package');
            packageWasm(artifact, destination);
            console.log('Built: ' + destination);
            return;
        }
        const { run } = require('./runtime');
        const { runWasm } = require('./wasm/host');
        const { standardLibrary } = require('./stdlib');
        const { executionOptionsFromEnv } = require('./runtime/limits');
        const host = executionOptionsFromEnv(process.env);
        const options = { ...host, maxSteps: Math.min(host.maxSteps ?? 1_000_000, 1_000_000),
            maxAllocationBytes: Math.min(host.maxAllocationBytes ?? 8_388_608, 8_388_608),
            maxOutputBytes: Math.min(host.maxOutputBytes ?? 131_072, 131_072) };
        const native = command === 'test-native';
        if (native) {
            // A POSIX process argument can't contain NUL; portable in-memory tests
            // retain their old capabilities. Reject before allocating a package.
            for (const t of tests)
                if (t.args.some(arg => arg.includes('\0')))
                    throw new Error(t.name + ' [NATIVE]: NUL cannot be represented in a process argument');
        }
        const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
        const { tmpdir } = require('node:os');
        const { join } = require('node:path');
        const { spawnSync } = require('node:child_process');
        const scratch = native ? mkdtempSync(join(tmpdir(), 'melloku-project-native-')) : undefined;
        try {
            if (scratch !== undefined) {
                const { buildNative } = require('./native/package');
                buildNative(ir, 'main', join(scratch, 'package'), { entryABI: 'cli-output-v1', optimization: 'stock' });
            }
            for (const [caseIndex, t] of tests.entries()) {
                for (const backend of ['AST', 'WASM']) {
                    let pos = 0, outputPos = 0;
                    const read = Object.assign(() => { if (pos >= t.lines.length)
                        throw new Error('End of input'); return t.lines[pos++]; }, { hasLine: () => pos < t.lines.length });
                    const write = (line) => {
                        if (!t.stdout.startsWith(line, outputPos))
                            throw new Error('stdout mismatch at output offset ' + outputPos);
                        outputPos += line.length;
                    };
                    try {
                        const result = backend === 'AST' ? run(program, standardLibrary(write, read, t.args), options) : runWasm(artifact, write, read, options, t.args);
                        if (outputPos !== t.stdout.length)
                            throw new Error('stdout ended at output offset ' + outputPos);
                        if (result !== t.result)
                            throw new Error('expected main result ' + t.result + ', got ' + result);
                    }
                    catch (e) {
                        throw new Error(t.name + ' [' + backend + ']: ' + (e instanceof Error ? e.message : String(e)));
                    }
                }
                if (scratch !== undefined) {
                    try {
                        const input = join(scratch, 'case-' + caseIndex + '.txt');
                        // One LF per declared line, including blank lines; zero lines is
                        // an empty file. Existing manifest validates scalar UTF-8 lines.
                        writeFileSync(input, t.lines.map(line => line + '\n').join(''), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
                        const flags = ['case', '--fuel', String(options.maxSteps), '--allocation', String(options.maxAllocationBytes),
                            '--output', String(options.maxOutputBytes), '--input', input];
                        if (options.timeoutMs !== undefined)
                            flags.push('--timeout-ms', String(options.timeoutMs));
                        const hardTimeout = options.timeoutMs === undefined ? 30_000 : Math.min(30_000, options.timeoutMs + 1000);
                        const child = spawnSync(join(scratch, 'package', 'program'), [...flags, '--', ...t.args], {
                            cwd: scratch, shell: false, stdio: ['ignore', 'pipe', 'pipe'], timeout: hardTimeout, killSignal: 'SIGKILL',
                            maxBuffer: 256 * 1024, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }
                        });
                        if (child.error)
                            throw new Error('Native case process failed: ' + child.error.message);
                        if (child.status !== 0)
                            throw new Error(child.stderr.toString('utf8').trim() || ('Native case exit ' + String(child.status ?? child.signal)));
                        if (!child.stdout.equals(Buffer.from(t.stdout, 'utf8')))
                            throw new Error('stdout mismatch');
                        const expected = 'RESULT ' + String(t.result) + '\n';
                        if (!child.stderr.equals(Buffer.from(expected, 'ascii')))
                            throw new Error('expected main result ' + t.result + '; native result protocol mismatch: ' + child.stderr.toString('utf8').trim());
                    }
                    catch (e) {
                        throw new Error(t.name + ' [NATIVE]: ' + (e instanceof Error ? e.message : String(e)));
                    }
                }
                console.log('PASS ' + t.name + ' (AST + WASM' + (native ? ' + NATIVE' : '') + ')');
            }
            console.log(tests.length + ' case(s) passed');
        }
        finally {
            if (scratch !== undefined)
                rmSync(scratch, { recursive: true, force: true });
        }
    }
    catch (e) {
        console.error(e instanceof Error ? e.message : String(e));
        process.exitCode = 1;
    }
}
