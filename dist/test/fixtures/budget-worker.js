"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_worker_threads_1 = require("node:worker_threads");
const compiler_1 = require("../../src/compiler");
const ir_1 = require("../../src/ir");
const runtime_1 = require("../../src/runtime");
const ir_runtime_1 = require("../../src/ir-runtime");
const wasm_1 = require("../../src/wasm");
const stdlib_1 = require("../../src/stdlib");
const { engine, flag } = node_worker_threads_1.workerData;
const program = (0, compiler_1.compile)('fn main():int {print(1); let i=0; while(i<100000000){i=i+1;} return i;}', 'worker.vibe');
const options = { maxSteps: 300_000_000, cancelFlag: flag };
const write = () => node_worker_threads_1.parentPort.postMessage('running');
try {
    if (engine === 'ast')
        (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(write), options);
    else if (engine === 'ir')
        (0, ir_runtime_1.runIR)((0, ir_1.lower)(program), (0, stdlib_1.standardLibrary)(write), options);
    else
        (0, wasm_1.runWasm)((0, wasm_1.buildWasm)((0, ir_1.lower)(program)), write, undefined, options);
    node_worker_threads_1.parentPort.postMessage('returned');
}
catch (e) {
    node_worker_threads_1.parentPort.postMessage(e instanceof Error ? e.message : String(e));
}
