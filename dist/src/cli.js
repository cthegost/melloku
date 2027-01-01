#!/usr/bin/env node
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = require("node:fs");
const compiler_1 = require("./compiler");
const node_path_1 = require("node:path");
const MAX_NATIVE_FILE_BYTES = 1024 * 1024;
const MAX_NATIVE_SOURCE_BYTES = 4 * MAX_NATIVE_FILE_BYTES;
function readNativeText(path, limit) {
    const descriptor = (0, node_fs_1.openSync)(path, node_fs_1.constants.O_RDONLY | node_fs_1.constants.O_NONBLOCK);
    try {
        const info = (0, node_fs_1.fstatSync)(descriptor);
        if (!info.isFile() || info.size > limit)
            throw new Error('AOT source input limit exceeded (regular files, 1 MiB each, 64 files, 4 MiB total)');
        // Bound the bytes actually read, even if a local file grows after fstat.
        const buffer = Buffer.alloc(limit + 1);
        let length = 0;
        while (length < buffer.length) {
            const count = (0, node_fs_1.readSync)(descriptor, buffer, length, buffer.length - length, null);
            if (!count)
                break;
            length += count;
        }
        if (length > limit)
            throw new Error('AOT source input limit exceeded');
        return { text: buffer.toString('utf8', 0, length), bytes: length };
    }
    finally {
        (0, node_fs_1.closeSync)(descriptor);
    }
}
const usage = `Melloku (legacy name: VIBE)
Usage: melloku <command> <file>

Commands:
  run <file> [--input data] [--output file] [-- arguments]    Check and run a Melloku program
  check <file>  Check a Melloku program without running it
  check --json <file>  Write a versioned JSON check result to stdout (no execution)
  wasm <file> [--input data] [--output file] [-- arguments]   Check and run a program using WebAssembly
  build-wasm <file> <directory>  Create a runnable WASM package
  build-native <file> <export> <directory>  Experimental macOS arm64/x64 or Linux x64 AOT
  project check|test|test-native <manifest>  Check or test a declared graph (test-native adds native)
  project build <manifest> <directory>  Build a reproducible standalone WASM package
  project build-native <manifest> <directory>  Build declared graph with stock cli-output-v1 native ABI
  help          Show this help

Shortcut: melloku <file> runs the program. New files: .mku; legacy .vibe remains supported.\nLocal commands: npm run melloku -- ... or npm run vibe -- ...\nWASM build option: MELLOKU_WASM_ARITHMETIC=inline|host (default inline).\nNative build options: MELLOKU_NATIVE_OPTIMIZATION=stock|s1 (default stock), MELLOKU_NATIVE_TARGET=darwin-arm64|darwin-x64|linux-x64 (default current host; no cross-OS builds).\nNative typed bulk experiment: MELLOKU_NATIVE_ABI=f64-array-v1 (default int-v1; stock only).\nLegacy VIBE_* environment names remain accepted; conflicting aliases are rejected.`;
function reportCheck(diagnostic) {
    const diagnostics = diagnostic ? [diagnostic] : [];
    console.log(JSON.stringify({ schemaVersion: 1, ok: diagnostics.length === 0, diagnostics }));
}
const rawArgs = process.argv.slice(2);
const jsonCheck = rawArgs[0] === 'check' && rawArgs.includes('--json');
const args = jsonCheck ? rawArgs.filter(arg => arg !== '--json') : rawArgs;
if (rawArgs[0] === 'project' && rawArgs.length > 1) {
    const { projectCommand } = require('./project-cli');
    projectCommand(rawArgs.slice(1));
}
else if (args.length === 1 && (args[0] === 'help' || args[0] === '--help' || args[0] === '-h')) {
    console.log(usage);
}
else {
    const command = args.length === 1 ? 'run' : args[0];
    const file = args.length === 1 ? args[0] : args[1];
    const building = command === 'build-wasm';
    const nativeBuilding = command === 'build-native';
    const executing = command === 'run' || command === 'wasm';
    let runOptions, runError;
    if (executing) {
        try {
            const { parseRunOptions } = require('./run-options');
            runOptions = parseRunOptions(args.slice(2));
        }
        catch (e) {
            runError = e instanceof Error ? e.message : String(e);
        }
    }
    if ((jsonCheck && (rawArgs.length !== 3 || args.length !== 2)) || (command !== 'run' && command !== 'check' && command !== 'wasm' && !building && !nativeBuilding) || !file || (nativeBuilding ? args.length !== 4 || !args[2] || args[2].startsWith('-') || !args[3] || args[3].startsWith('-') : building ? args.length !== 3 || !args[2] || args[2].startsWith('-') : executing ? runOptions === undefined : args.length !== 1 && args.length !== 2) || file.startsWith('-') || (args.length === 1 && (file === 'run' || file === 'check' || file === 'wasm' || file === 'build-wasm' || file === 'build-native'))) {
        if (jsonCheck)
            reportCheck({ code: 'MK_USAGE', severity: 'error', message: 'Usage: melloku check --json <file>', location: null });
        else {
            if (runError)
                console.error(runError);
            console.error(usage);
        }
        process.exitCode = 2;
    }
    else {
        let source;
        try {
            const entry = (0, node_path_1.resolve)(file);
            const sources = new Map();
            let nativeSourceBytes = 0;
            const program = (0, compiler_1.compileProject)(entry, path => {
                let text;
                if (nativeBuilding) {
                    if (sources.size >= 64)
                        throw new Error('AOT source input limit exceeded (64 files)');
                    const input = readNativeText(path, Math.min(MAX_NATIVE_FILE_BYTES, MAX_NATIVE_SOURCE_BYTES - nativeSourceBytes));
                    nativeSourceBytes += input.bytes;
                    text = input.text;
                }
                else
                    text = (0, node_fs_1.readFileSync)(path, 'utf8');
                sources.set(path, text);
                return text;
            }, (from, path) => (0, node_path_1.resolve)((0, node_path_1.dirname)(from), path));
            source = sources.get(entry);
            if (command !== 'check') {
                const { execute } = require('./cli-execute');
                execute(command, program, args, runOptions);
            }
            else if (jsonCheck)
                reportCheck();
            else
                console.log(`OK: ${file}`);
        }
        catch (error) {
            if (jsonCheck) {
                if (error instanceof compiler_1.VibeError)
                    reportCheck({ code: error.code, severity: 'error', message: error.detail, location: error.location });
                else {
                    const io = error instanceof Error && 'syscall' in error && 'code' in error;
                    reportCheck({ code: io ? 'MK_INPUT' : 'MK_INTERNAL', severity: 'error', message: error instanceof Error ? error.message : String(error), location: null });
                }
            }
            else if (error instanceof compiler_1.VibeError) {
                console.error(error.message);
                let errorSource = source;
                if (error.location.file !== (0, node_path_1.resolve)(file) || errorSource === undefined) {
                    try {
                        errorSource = nativeBuilding ? readNativeText(error.location.file, MAX_NATIVE_FILE_BYTES).text : (0, node_fs_1.readFileSync)(error.location.file, 'utf8');
                    }
                    catch {
                        errorSource = undefined;
                    }
                }
                const line = errorSource?.split(/\r?\n/)[error.location.line - 1];
                if (line !== undefined) {
                    console.error(`  ${line}`);
                    const prefix = line.slice(0, error.location.column - 1).replace(/[^\t]/g, ' ');
                    console.error(`  ${prefix}^`);
                }
            }
            else
                console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 1;
        }
    }
}
