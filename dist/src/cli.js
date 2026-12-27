#!/usr/bin/env node
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = require("node:fs");
const compiler_1 = require("./compiler");
const node_path_1 = require("node:path");
const runtime_1 = require("./runtime");
const limits_1 = require("./runtime/limits");
const stdlib_1 = require("./stdlib");
const input_1 = require("./input");
const ir_1 = require("./ir");
const wasm_1 = require("./wasm");
const package_1 = require("./wasm/package");
const package_2 = require("./native/package");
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
  run <file>    Check and run a Melloku program
  check <file>  Check a Melloku program without running it
  wasm <file>   Check and run a program using WebAssembly
  build-wasm <file> <directory>  Create a runnable WASM package
  build-native <file> <export> <directory>  Experimental macOS arm64/x64 or Linux x64 AOT
  help          Show this help

Shortcut: melloku <file> runs the program. New files: .mku; legacy .vibe remains supported.\nLocal commands: npm run melloku -- ... or npm run vibe -- ...\nWASM build option: MELLOKU_WASM_ARITHMETIC=inline|host (default inline).\nNative build options: MELLOKU_NATIVE_OPTIMIZATION=stock|s1 (default stock), MELLOKU_NATIVE_TARGET=darwin-arm64|darwin-x64|linux-x64 (default current host; no cross-OS builds).\nLegacy VIBE_* environment names remain accepted; conflicting aliases are rejected.`;
const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === 'help' || args[0] === '--help' || args[0] === '-h')) {
    console.log(usage);
}
else {
    const command = args.length === 1 ? 'run' : args[0];
    const file = args.length === 1 ? args[0] : args[1];
    const building = command === 'build-wasm';
    const nativeBuilding = command === 'build-native';
    if ((command !== 'run' && command !== 'check' && command !== 'wasm' && !building && !nativeBuilding) || !file || (nativeBuilding ? args.length !== 4 || !args[2] || args[2].startsWith('-') || !args[3] || args[3].startsWith('-') : building ? args.length !== 3 || !args[2] || args[2].startsWith('-') : args.length !== 1 && args.length !== 2) || file.startsWith('-') || (args.length === 1 && (file === 'run' || file === 'check' || file === 'wasm' || file === 'build-wasm' || file === 'build-native'))) {
        console.error(usage);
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
            if (command === 'run')
                (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(text => process.stdout.write(text), () => (0, input_1.readLineFromFd)(0)), (0, limits_1.executionOptionsFromEnv)(process.env));
            else if (building) {
                (0, package_1.packageWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program), (0, wasm_1.wasmBuildOptionsFromEnv)(process.env)), args[2]);
                console.log(`Built: ${args[2]}`);
            }
            else if (nativeBuilding) {
                (0, package_2.buildNative)((0, ir_1.lower)(program), args[2], args[3], (0, package_2.nativePackageOptionsFromEnv)(process.env));
                console.log(`Built native: ${args[3]}`);
            }
            else if (command === 'wasm')
                (0, wasm_1.runWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program), (0, wasm_1.wasmBuildOptionsFromEnv)(process.env)), text => process.stdout.write(text), () => (0, input_1.readLineFromFd)(0), (0, limits_1.executionOptionsFromEnv)(process.env));
            else
                console.log(`OK: ${file}`);
        }
        catch (error) {
            if (error instanceof compiler_1.VibeError) {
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
