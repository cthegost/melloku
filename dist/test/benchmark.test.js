"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_path_1 = require("node:path");
(0, node_test_1.test)('benchmark workloads return expected results and report measurements', () => {
    const child = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.resolve)('benchmarks/run.cjs')], { encoding: 'utf8', env: { ...process.env, VIBE_BENCH_SAMPLES: '1' } });
    node_assert_1.strict.equal(child.status, 0, child.stderr);
    const report = JSON.parse(child.stdout);
    node_assert_1.strict.ok(report && typeof report === 'object' && 'workloads' in report);
    const workloads = report.workloads;
    node_assert_1.strict.equal(workloads.arithmetic?.expected, 448872);
    node_assert_1.strict.equal(workloads.calls?.expected, 198645);
    node_assert_1.strict.ok((workloads.startup?.median.wallMs ?? 0) > 0);
    node_assert_1.strict.ok((workloads.startup?.median.peakRssKiB ?? 0) > 0);
});
(0, node_test_1.test)('benchmark harness supports the WASM engine', () => {
    const child = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.resolve)('benchmarks/run.cjs')], { encoding: 'utf8', env: { ...process.env, VIBE_BENCH_SAMPLES: '1', VIBE_BENCH_ENGINE: 'wasm' } });
    node_assert_1.strict.equal(child.status, 0, child.stderr);
    const report = JSON.parse(child.stdout);
    node_assert_1.strict.equal(report.engine, 'wasm');
    node_assert_1.strict.equal(report.workloads.calls?.expected, 198645);
    node_assert_1.strict.ok((report.workloads.calls?.median.wasmBuildMs ?? 0) > 0);
});
