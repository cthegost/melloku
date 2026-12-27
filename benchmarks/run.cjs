'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const root = path.resolve(__dirname, '..');
const { readMellokuEnvironment } = require('../dist/src/runtime/limits');
const engineOption = readMellokuEnvironment(process.env, 'VIBE_BENCH_ENGINE');
const engine = engineOption?.value || 'ast';
if (!['ast','ir','wasm'].includes(engine)) throw new Error(`${engineOption?.name || 'VIBE_BENCH_ENGINE'} must be ast, ir or wasm`);
const countOption = readMellokuEnvironment(process.env, 'VIBE_BENCH_SAMPLES');
const count = Number(countOption?.value || 5);
if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error(`${countOption?.name || 'VIBE_BENCH_SAMPLES'} must be an integer from 1 to 100`);
const workloads = [
  { name: 'startup', expected: 0 },
  { name: 'arithmetic', expected: 448872 },
  { name: 'calls', expected: 198645 },
];
function median(values) { const sorted = [...values].sort((a,b) => a-b); const mid = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid]) / 2; }
function size(dir) { return fs.readdirSync(dir, {withFileTypes:true}).reduce((sum, item) => { const p=path.join(dir,item.name); return sum + (item.isDirectory() ? size(p) : fs.statSync(p).size); },0); }
function sample(workload) {
  const start = performance.now();
  const child = spawnSync(process.execPath, [path.join(__dirname,'worker.cjs'), path.join(__dirname,'programs',`${workload.name}.vibe`)], { encoding:'utf8' });
  const wallMs = performance.now() - start;
  if (child.status !== 0) throw new Error(`Benchmark ${workload.name} failed: ${child.error || child.stderr}`);
  const result = JSON.parse(child.stdout);
  if (result.result !== workload.expected) throw new Error(`${workload.name}: expected ${workload.expected}, got ${result.result}`);
  return {...result, wallMs};
}
const report = { engine, date: new Date().toISOString(), node: process.version, platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(), samples: count, warmups: 1, artifactBytes: size(path.join(root,'dist','src')), nodeExecutableBytes: fs.statSync(process.execPath).size, workloads: {} };
for (const workload of workloads) {
  sample(workload);
  const samples = Array.from({length:count}, () => sample(workload));
  report.workloads[workload.name] = { expected: workload.expected, median: Object.fromEntries(['wallMs','compileMs','lowerMs','wasmBuildMs','runMs','peakRssKiB'].map(k => [k,median(samples.map(s=>s[k]))])), samples };
}
process.stdout.write(JSON.stringify(report,null,2)+'\n');
