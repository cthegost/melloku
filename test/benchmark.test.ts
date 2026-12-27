import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
test('benchmark workloads return expected results and report measurements', () => {
  const child=spawnSync(process.execPath,[resolve('benchmarks/run.cjs')],{encoding:'utf8',env:{...process.env,VIBE_BENCH_SAMPLES:'1'}});
  assert.equal(child.status,0,child.stderr);
  const report: unknown=JSON.parse(child.stdout);
  assert.ok(report && typeof report === 'object' && 'workloads' in report);
  const workloads=(report as {workloads:Record<string,{expected:number;median:{wallMs:number;peakRssKiB:number}}>}).workloads;
  assert.equal(workloads.arithmetic?.expected,448872);
  assert.equal(workloads.calls?.expected,198645);
  assert.ok((workloads.startup?.median.wallMs ?? 0)>0);
  assert.ok((workloads.startup?.median.peakRssKiB ?? 0)>0);
});
test('benchmark harness supports the WASM engine',()=>{
  const child=spawnSync(process.execPath,[resolve('benchmarks/run.cjs')],{encoding:'utf8',env:{...process.env,VIBE_BENCH_SAMPLES:'1',VIBE_BENCH_ENGINE:'wasm'}});
  assert.equal(child.status,0,child.stderr);
  const report=JSON.parse(child.stdout) as {engine:string;workloads:Record<string,{expected:number;median:{wasmBuildMs:number}}>};
  assert.equal(report.engine,'wasm'); assert.equal(report.workloads.calls?.expected,198645); assert.ok((report.workloads.calls?.median.wasmBuildMs ?? 0)>0);
});
