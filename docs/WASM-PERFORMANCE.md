# Dev.6 experimental WASM performance modes

These are **explicit opt-ins**, not new language features, general sandboxing or claims that Melloku is faster than Rust/JS. Default remains dispatch control flow, host metering, host array storage; the existing inline checked integer arithmetic default is unchanged. No native or AST/IR semantic changes. The artifact metadata and bytecode of previous builds stay identical without the new options.

## Select the modes

| BuildWasm option | Current CLI environment | Default | Experiment |
|---|---|---|---|
| controlFlow | MELLOKU_WASM_CONTROL_FLOW=structured | dispatch | structured control lowering (Lab03) |
| meter | MELLOKU_WASM_METER=inline | host | exact source-step i64 fuel (Lab04) |
| buffer | MELLOKU_WASM_BUFFER=linear | host | bounded private input buffer (Lab05) |

VIBE_WASM_* aliases also work; contradictory values are errors. These options compose and do not silently change other options. `wasm` and `build-wasm` CLI accept these environment settings; a standalone WASM package includes the matching runner/metadata. `countDispatch` is internal instrumentation only, not a speed mode. New opt-in artifacts require the matching runtime, while the current host can run prior metered artifacts.

Run the included RMS example (the CLI main itself creates a guest array, not the scoped bulk input):
~~~sh
MELLOKU_WASM_CONTROL_FLOW=structured MELLOKU_WASM_METER=inline MELLOKU_WASM_BUFFER=linear node dist/src/cli.js wasm examples/f64-array-rms.mku
# 0.5
~~~

To exercise the scoped bulk bridge with an actual private snapshot:
~~~js
const {readFileSync}=require('node:fs');
const {compile}=require('./dist/src/compiler');
const {lower}=require('./dist/src/ir');
const {buildWasm,createWasmRuntime}=require('./dist/src/wasm');
const source='examples/f64-array-rms.mku';
const ir=lower(compile(readFileSync(source,'utf8'),source));
const artifact=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear'});
const vm=createWasmRuntime(artifact,()=>{});
console.log(vm.callF64Array('rms',Float64Array.of(.25,-.25))); // 0.25
~~~

For interruptible production workloads, prefer the existing host meter/buffer or explicitly build the original artifact (the experimental paths are not faster under active polling).

## Contract and limitations

- **Structured:** recognizes canonical if/else, while, short circuit only after conservative CFG checks. Unsupported functions (including noncanonical enum lowerings) use prior dispatch. Same direct instruction emitter, virtual locals, source locations and charged steps. Artifact report identifies which functions actually used the mode.
- **Inline meter:** ExecutionBudget validates existing options; only when no signal/cancelFlag/timeoutMs is configured, transfers exact remaining validated fuel once to an i64 in fixed 64KiB unshared WASM memory, leaving host remainder zero (fail-closed). Each original source step decrements exactly one, zero traps at the original location. Same logical allocation, output, integer overflow and call depth. Active runs retain the original step_v1 and checks; default caps remain, there is no newly disabled default timeout. Fuel and flag reset on every return/trap.
- **Linear buffer:** only a normal, non-shared little-endian Float64Array input to existing scoped callF64Array, nonempty length at most 8188, handle zero and a quiet budget. One fixed 64KiB page shared with inline meter when both selected; 32-byte header, remaining aligned dense values. The physical buffer belongs to the runtime; input is copied, never borrowed. Logical allocation remains exactly 16+8×length; bounds/integrality checked before address conversion; fallback import produces the identical source error. Guest alias writes go through the checked host array on the same private backing, not the caller's data. Other handles, guest-created arrays, main, invalid/empty/exotic inputs, oversized valid arrays and all active runs go through the prior host checks. No change to one-million-element language limit. Meter and touched array payload scrubbed after return or errors, reentry denied; no raw WASM memory in public runtime API. NaN, signed-zero, infinities and value semantics verified; raw NaN payload identity is not a language guarantee.
- **Security:** logical allocation is not total RSS or CPU cap, option builds can add one fixed memory page; code accepted by the host must come from the trusted compiler. The modes do not validate arbitrary hand-written WASM/IR, grant file/network access, or bypass the previous depth, output, allocation or active cancellation checks.

## Measured effects, not a universal ranking

All three **separate** matched experiment series measured the real examples/f64-array-rms.mku function on Linux x64 Intel Xeon Platinum 8370C, Node v24.24.0 and fixed rustc1.85.1. Same deterministic input arrays, exact IEEE binary64 results, private copied Melloku input, 6 warm blocks and 21 measured blocks; 64 repetitions for 256 values or 16 for 4096. p50/p95 are over per-block mean microseconds per entire RMS call, not the percentile of every individual invocation. No concurrent benchmark runs. Cloud timings are noisy; paired process-wise median wins reported. Use each series only for its within-run comparison.

| 4096 values quiet, independent series | Prior p50/p95 µs | Opt-in p50/p95 µs | p50 change | Paired median wins |
|---|---:|---:|---:|---:|
| Structured vs dispatch (5 groups) | 795.52 / 1445.89 | 683.43 / 1014.05 | −14.1% | 5/5 |
| Inline vs host meter (7 groups) | 575.30 / 1169.88 | 350.22 / 936.58 | −39.1% | 7/7 |
| Linear vs host buffer; both inline meter (7 groups) | 434.72 / 996.38 | 199.62 / 496.37 | −54.1% | 7/7 |

At 256 values, separate paired median gains were 24.0% (4/5 wins), 48.6% (6/7), and 58.5% (7/7). Do not combine the absolute numbers or compound the speedup across separate time series. Lab03 compared 650 exact outputs over 282880 fixture input values; Lab04 and Lab05 each compared 1274 output bit patterns over 396032 fixture input values.

Instruments show 237636 dispatch PC checks to zero, then 20486 host steps to zero **while exactly 20486 fuel debits remain**, then 4096 f64_array_get and one length import to zero. Call depth enter/exit remain 4096 each. Module sizes in the paired series 2042→1236, 1236→1856, 1856→1962 bytes; fixed page cost as above.

| Active at 4096, same non-aborted AbortSignal | Prior p50/p95 µs | Opt-in p50/p95 µs | Paired wins |
|---|---:|---:|---:|
| Inline-meter artifact | 871.71 / 1951.24 | 952.37 / 1922.30 | 2/7 |
| Linear-buffer artifact | 1103.38 / 2655.27 | 1204.18 / 2942.69 | 3/7 |

These are regressions in active p50 (about +9% each), not improvements. Existing polling and pre/post array-access cancellation/deadline behavior are preserved. No cold win claimed: Lab04 quiet cold 30.44→29.28 ms and active 39.03→58.79, Lab05 quiet 47.39→49.16 and active 66.25→73.27, noisy p50s. Cold includes source read, compile, WASM build, VM instantiation and first prepared 4096-array call/copy; excludes Node startup, module loading and fixture generation. Full p95s in raw data.

In Lab05 on 4096 values, JS direct p50 5.398 µs, JS typed copy 126.267 µs, Rust private Vec copy 5.727 µs (Rust -C opt-level=3 -C target-cpu=x86-64 -C codegen-units=1). Melloku linear quiet 199.615 µs includes private copy, exact generic execution/alloc/depth/output contract and explicit scrub; the JS/Rust controls have the same computation/order/results but not those generic budgets or explicit scrub. The gap to the Rust private-copy control remains ~35× on this workload. Do not claim a whole-app speedup, RSS improvement, or comparison of cold Rust startup.

## Reproduce

Compiled JS and original reference source included. Existing Node; npm ci + npm run build only to rebuild. Rust separately installed for matched control; no toolchains bundled. Raw per-worker samples/bitchecks and instrumented counters: [Lab03](../benchmarks/structured-rms-result.json), [Lab04](../benchmarks/inline-meter-result.json), [Lab05](../benchmarks/linear-buffer-result.json).

~~~sh
node --test dist/test/wasm-structured.test.js dist/test/wasm-inline-meter.test.js dist/test/wasm-linear-buffer.test.js
node benchmarks/dispatch-counters.cjs structured
node benchmarks/meter-counters.cjs inline-quiet
node benchmarks/meter-counters.cjs inline-active
node benchmarks/linear-buffer-counters.cjs lab05-quiet
node benchmarks/linear-buffer-counters.cjs lab05-active
node benchmarks/linear-buffer-counters.cjs lab05-oversized
RUSTC=rustc node benchmarks/structured-rms.cjs > structured-local.json
RUSTC=rustc node benchmarks/inline-meter-rms.cjs > meter-local.json
RUSTC=rustc node benchmarks/linear-buffer-rms.cjs > buffer-local.json
~~~

QA additionally checks exact adjacent allocation/fuel failure boundaries (32783/32784 allocation bytes, 20485/20486 fuel steps for 4096 RMS), nested calls/aliases, source errors, IEEE cases, old artifacts, live cross-worker cancellation, package runner and browser build. Linux x64 tested; no claim that these experiments ran physically on macOS/Windows. Main public v0.2.0 unchanged. Next hypotheses: exact depth-counter specialization and safe, versioned data layout for realistic local components; no application rewrite yet.
