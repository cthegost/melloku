"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.execute = execute;
const runtime_1 = require("./runtime");
const limits_1 = require("./runtime/limits");
const stdlib_1 = require("./stdlib");
const input_1 = require("./input");
const ir_1 = require("./ir");
const wasm_1 = require("./wasm");
const package_1 = require("./wasm/package");
const package_2 = require("./native/package");
// Only execution commands load runtimes and backend code. The check path never imports this module.
function execute(command, program, args) {
    if (command === 'run')
        (0, input_1.withLineInput)(args[3], read => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(text => process.stdout.write(text), read), (0, limits_1.executionOptionsFromEnv)(process.env)));
    else if (command === 'build-wasm') {
        (0, package_1.packageWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program), (0, wasm_1.wasmBuildOptionsFromEnv)(process.env)), args[2]);
        console.log(`Built: ${args[2]}`);
    }
    else if (command === 'build-native') {
        (0, package_2.buildNative)((0, ir_1.lower)(program), args[2], args[3], (0, package_2.nativePackageOptionsFromEnv)(process.env));
        console.log(`Built native: ${args[3]}`);
    }
    else if (command === 'wasm')
        (0, input_1.withLineInput)(args[3], read => (0, wasm_1.runWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program), (0, wasm_1.wasmBuildOptionsFromEnv)(process.env)), text => process.stdout.write(text), read, (0, limits_1.executionOptionsFromEnv)(process.env)));
}
