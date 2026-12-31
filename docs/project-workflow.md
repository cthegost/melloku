# A project you can check, test and build

From the repository root, no dependency installation:

~~~sh
node dist/src/cli.js project check examples/options-frame-report/melloku.json
node dist/src/cli.js project test examples/options-frame-report/melloku.json
node dist/src/cli.js project build examples/options-frame-report/melloku.json ./frame-tool
node ./frame-tool/run.cjs --input examples/options-frame-report/frames.tsv -- 20 '🎥 тест'
~~~

The example reuses the actual dev.13 two-module frame report; the demo tests run both the empty-input case and the filtered Unicode report. A build writes a **new directory**, never overwriting an existing file/directory. The portable runner accepts the same explicit input/output/argument flags as before.

## Manifest schema 1

~~~json
{
  "schemaVersion": 1,
  "entry": "src/main.mku",
  "modules": ["src/main.mku", "src/math.mku"],
  "tests": [
    {"name": "zero", "lines": [], "args": [], "stdout": "0\n", "result": 0}
  ]
}
~~~

- Select the manifest explicitly. There is no upward search, directory scan, registry, dependency fetch, network, glob, installation or shell script hook. Unknown top-level and test fields are errors. JSON uses standard JSON.parse semantics.
- Entry and modules are exact portable IDs relative to the manifest directory, never paths relative to the launching shell. Use forward slashes and ASCII letters, numbers, underscores, dots or hyphens; each path component must start with a letter, digit, hyphen or underscore. Windows device names and trailing dots are rejected. Only .mku and .vibe source suffixes are supported. Duplicate/case-colliding module IDs, including a nondeclared entry, are errors. Files must be regular UTF-8 files.
- An import resolves relative to its importer; e.g. ../shared/math.mku works only within the manifest root and for a declared ID. Every declared module must be reachable from the entry. Cycles, missing sources and duplicate global symbols still fail. This controls the *source graph*, not symbol namespaces or visibility. Unrelated files are not read.
- Schema 1 requires 1–64 source files (each at most 1 MiB, total 4 MiB), manifest <=128 KiB and 1–32 uniquely named tests. Each case takes at most 1,024 inline input lines and the existing 128-argument / 65,536 UTF-8-byte limit. Test names are 1–64 ASCII letters, digits, hyphens or underscores. Input lines contain no line terminators. The host-selected manifest is data, not guest code.
- project check type-checks without running the project. project test compiles once, builds one WASM artifact, then runs each case twice with fresh independent state. stdout (including final newline) and integer main return must match on **both** engines. Input is exclusively the declared lines, optional args default to empty; cases cannot grant guest file access. First failure stops with case, engine and reason. Each run has at most 1M steps, 8 MiB cumulative logical allocation, and 128 KiB UTF-8 output. Lower host limits from the existing runtime env still apply. These are execution budgets, not process isolation.
- project build pins the dev.14 default WASM settings, independent of MELLOKU_WASM_* or VIBE_WASM_* variables. Canonical project-relative source IDs go into location metadata; no absolute checkout path is embedded. With the same toolchain and source bytes, the full runnable directory has the same relative filenames and file bytes across checkout locations, module-list permutations and working directories. Timestamps, filesystem permissions and external ZIP tools are not part of this guarantee.
- Manifest symlinks and symlinks *under* the selected manifest directory in source paths are rejected. The caller chooses and trusts that root; this is not an OS sandbox for hostile concurrent local filesystem mutation. Legacy file-based CLI commands intentionally retain their existing resolution semantics. No new native ABI, Windows binary, downloaded dependencies, symbol namespaces, general test language or compiler/runtime speedup is implied.

## Measurement

Run on a quiet machine with the pristine dev.13 checkout as the argument:

~~~sh
node benchmarks/project-workflow.cjs ../melloku-dev13
~~~

This compares four fresh CLI processes (two practical report cases times interpreted/WASM) to one project-test process checking the same output on both engines, plus integer results. Both sides include Node startup; it is a developer feedback-loop measurement, not a claim about program throughput. Nine paired, alternating-order trials after warm-up; exact samples are in [the Linux result](../benchmarks/project-workflow-linux-result.json).
