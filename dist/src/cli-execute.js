"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.execute = execute;
const runtime_1 = require("./runtime");
const limits_1 = require("./runtime/limits");
const stdlib_1 = require("./stdlib");
const input_1 = require("./input");
const output_1 = require("./output");
const ir_1 = require("./ir");
const wasm_1 = require("./wasm");
const package_1 = require("./wasm/package");
const package_2 = require("./native/package");
// Only execution commands load runtimes and backend code. The check path never imports this module.
function execute(command, program, args, runOptions) {
    if (command === 'run' || command === 'wasm') {
        const config = runOptions, options = (0, limits_1.executionOptionsFromEnv)(process.env);
        (0, input_1.withLineInput)(config.input, read => (0, output_1.withOutput)(config.output, options, write => {
            if (command === 'run')
                return (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(write, read, config.guestArgs), options);
            return (0, wasm_1.runWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program), (0, wasm_1.wasmBuildOptionsFromEnv)(process.env)), write, read, options, config.guestArgs);
        }));
    }
    else if (command === 'build-wasm') {
        (0, package_1.packageWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program), (0, wasm_1.wasmBuildOptionsFromEnv)(process.env)), args[2]);
        console.log(`Built: ${args[2]}`);
    }
    else if (command === 'build-native') {
        (0, package_2.buildNative)((0, ir_1.lower)(program), args[2], args[3], (0, package_2.nativePackageOptionsFromEnv)(process.env));
        console.log(`Built native: ${args[3]}`);
    }
}
