"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.packageWasm = packageWasm;
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
// A fresh directory prevents overwriting user files and keeps failure cleanup safe.
function packageWasm(artifact, destination) {
    (0, node_fs_1.mkdirSync)(destination);
    try {
        (0, node_fs_1.mkdirSync)((0, node_path_1.join)(destination, 'wasm'));
        (0, node_fs_1.mkdirSync)((0, node_path_1.join)(destination, 'runtime'));
        (0, node_fs_1.mkdirSync)((0, node_path_1.join)(destination, 'compiler'));
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(destination, 'program.wasm'), artifact.bytes);
        (0, node_fs_1.writeFileSync)((0, node_path_1.join)(destination, 'program.json'), JSON.stringify({ version: 1, locations: artifact.locations, strings: artifact.strings, functions: artifact.functions, records: artifact.records, enums: artifact.enums, controlFlow: artifact.controlFlow, inlineMeter: artifact.inlineMeter, linearBuffer: artifact.linearBuffer, wideLinearBuffer: artifact.wideLinearBuffer, inlineDepth: artifact.inlineDepth, provenLoops: artifact.provenLoops }) + '\n');
        const dist = (0, node_path_1.resolve)(__dirname, '..');
        (0, node_fs_1.copyFileSync)((0, node_path_1.resolve)(dist, '../../LICENSE'), (0, node_path_1.join)(destination, 'MELLOKU-LICENSE.txt'));
        for (const file of ['wasm/host.js', 'wasm/linear-buffer.js', 'runtime/limits.js', 'runtime/guest-args.js', 'runtime/conversion.js', 'runtime/strings.js', 'runtime/int-array.js', 'runtime/f64-array.js', 'runtime/record.js', 'runtime/record-vector.js', 'runtime/record-map.js', 'runtime/enum.js', 'compiler/diagnostics.js', 'input.js', 'output.js', 'run-options.js'])
            (0, node_fs_1.copyFileSync)((0, node_path_1.join)(dist, file), (0, node_path_1.join)(destination, file));
        (0, node_fs_1.copyFileSync)((0, node_path_1.resolve)(dist, '../../support/wasm-runner.cjs'), (0, node_path_1.join)(destination, 'run.cjs'));
    }
    catch (error) {
        (0, node_fs_1.rmSync)(destination, { recursive: true, force: true });
        throw error;
    }
}
