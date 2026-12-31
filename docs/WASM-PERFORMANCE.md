# Dev.6–dev.8 experimental WASM performance modes

These are **explicit opt-ins**, not new language features, general sandboxing or claims that Melloku is faster than Rust/JS. Default remains dispatch control flow, host metering, host array storage, host call depth and checked loops; the existing inline checked integer arithmetic default is unchanged. No native or AST/IR semantic changes. The artifact metadata and bytecode of previous builds stay identical without the new options.

## Select the modes

| BuildWasm option | Current CLI environment | Default | Experiment |
|---|---|---|---|
| controlFlow | MELLOKU_WASM_CONTROL_FLOW=structured | dispatch | structured control lowering (Lab03) |
| meter | MELLOKU_WASM_METER=inline | host | exact source-step i64 fuel (Lab04) |
| buffer | MELLOKU_WASM_BUFFER=linear | host | bounded private input buffer (Lab05) |
| buffer | MELLOKU_WASM_BUFFER=linear-wide | host | fixed six-page private input/first guest output arena (Lab09, dev.8) |
| depth | MELLOKU_WASM_DEPTH=inline | host | exact call-depth counter (Lab06, dev.7) |
| loop | MELLOKU_WASM_LOOP=proved | checked | guarded read-only bounded reduction (Lab07, dev.7) |

For typed array results and the deliberately bounded wide arena, see [ROI bulk contract and paired measurements](ROI-BULK.md). Prior modes and default remain unchanged. VIBE_WASM_* aliases also work; contradictory values are errors. These options compose and do not silently change other options. `wasm` and `build-wasm` CLI accept these environment settings; a standalone WASM package includes the matching runner/metadata. `countDispatch and countHot` is internal instrumentation only, not a speed mode. New opt-in artifacts require the matching runtime, while the current host can run prior metered artifacts.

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

For interruptible production workloads, prefer the existing checked host path; the quiet-only proved loop never executes with active polling, and its active file-level p95 regressions do not justify selecting it for those runs. Inline depth is a separate optional strategy preserving all active checks.

## Contract and limitations

- **Structured:** recognizes canonical if/else, while, short circuit only after conservative CFG checks. Unsupported functions (including noncanonical enum lowerings) use prior dispatch. Same direct instruction emitter, virtual locals, source locations and charged steps. Artifact report identifies which functions actually used the mode.
- **Inline meter:** ExecutionBudget validates existing options; only when no signal/cancelFlag/timeoutMs is configured, transfers exact remaining validated fuel once to an i64 in fixed 64KiB unshared WASM memory, leaving host remainder zero (fail-closed). Each original source step decrements exactly one, zero traps at the original location. Same logical allocation, output, integer overflow and call depth. Active runs retain the original step_v1 and checks; default caps remain, there is no newly disabled default timeout. Fuel and flag reset on every return/trap.
- **Linear buffer:** only a normal, non-shared little-endian Float64Array input to existing scoped callF64Array, nonempty length at most 8188, handle zero and a quiet budget. One fixed 64KiB page shared with inline meter when both selected; 32-byte header, remaining aligned dense values. The physical buffer belongs to the runtime; input is copied, never borrowed. Logical allocation remains exactly 16+8×length; bounds/integrality checked before address conversion; fallback import produces the identical source error. Guest alias writes go through the checked host array on the same private backing, not the caller's data. Other handles, guest-created arrays, main, invalid/empty/exotic inputs, oversized valid arrays and all active runs go through the prior host checks. No change to one-million-element language limit. Meter and touched array payload scrubbed after return or errors, reentry denied; no raw WASM memory in public runtime API. NaN, signed-zero, infinities and value semantics verified; raw NaN payload identity is not a language guarantee.
- **Security:** logical allocation is not total RSS or CPU cap, option builds can add one fixed memory page; code accepted by the host must come from the trusted compiler. The modes do not validate arbitrary hand-written WASM/IR, grant file/network access, or bypass the previous depth, output, allocation or active cancellation checks.

## Dev.6 measured effects, not a universal ranking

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

QA additionally checks exact adjacent allocation/fuel failure boundaries (32783/32784 allocation bytes, 20485/20486 fuel steps for 4096 RMS), nested calls/aliases, source errors, IEEE cases, old artifacts, live cross-worker cancellation, package runner and browser build. Linux x64 tested; no claim that these experiments ran physically on macOS/Windows. Main public v0.2.0 unchanged. Dev.7 adds exact depth specialization and guarded proof below. Next hypothesis: safe versioned typed bulk boundary for realistic local components; no application rewrite yet.

## Dev.7: exact call depth and guarded bounded reduction

### Inline depth (Lab06)

The optional depth counter is exact: i32 at offset24 of the same fixed unshared 64KiB page. Root starts at one, just as the old host counter did. Every source user-function call keeps its original source-located MAX_CALL_DEPTH=256 check and its enter/exit increment/decrement. Native builtin calls do not add frames. Fail-closed if counter uninitialized, zeroed after all returns/traps; fresh invocation starts at one. No raw memory in the public runtime API. A depth-only artifact may allocate one page; if meter/buffer already use one, all three exports identify that same page. This opt-in replaces enter/exit host transitions, not source calls or fuel; previous enter/exit never polled cancellation, and all original source-step and active array-access checks remain. No ABI or bytecode changes without opt-in.

### Proved loop (Lab07)

This is conservative code cloning, neither a general inliner nor a general loop optimizer. It is considered only when structured flow, inline meter, linear buffer, inline depth and inline checked integer arithmetic are all selected. Metadata provenLoops lists compile-time eligible loops and exact costs; it does not promise a fast path at runtime. Unsupported combinations/CFGs preserve the original loop.

At compile time only a flat canonical checked-int induction condition i<n, straight-line body and final i=i+1 are accepted. Bound/handle cannot change; same handle read-only array accesses use exactly the current induction index; source stores only update primitive f64 locals (apart from the induction trailer). Only primitive f64 constant/load/store and ordered +,-,*,/,unary minus are supported. Any allowed leaf call is a bounded fully straight-line f64 expression with f64 parameters and final return, no other calls/locals/effects. No print, callback, writes, conversions, remainder, arbitrary int arithmetic, branches, other handles or possibly trapping operations in the specialization.

At runtime, the fast path requires all of: quiet flag, private buffer active, handle exactly zero, integral 0≤i<n≤actual length≤8188, valid depth below MAX_CALL_DEPTH whenever a pure leaf is inlined, and remaining i64 fuel large enough for every iteration including its leaf-call steps **plus the terminal false condition**. Numeric conversion and address math then fit the proven range. All original source-visible locals/fuel untouched before all guards; failed guards may use private scratch only. For a proven no-trap/no-effect iteration region, debit the exact full cost once, then use an i32 induction and direct bounded reads of the validated private input; synchronize final induction local. Leaf expression order and f64 operations retained, no reassociation. The initial proof guarantees old leaf depth would succeed. Source cannot introspect the private fuel/depth or memory; no callback occurs inside the region.

Any guard failure (including insufficient fuel, active signal/deadline/cancelFlag, invalid/empty/large input, depth limit, invalid shape) runs the old loop at its original source checkpoints. This preserves first error, source location, effects, exact checked integer overflow, IEEE NaN/signed-zero/infinity values, allocation/output caps and all active polling. Do not select proved mode expecting active or cold acceleration. The planner relies on trusted checked Melloku IR, not a validator/sandbox for arbitrary foreign IR or WASM.

To run the scoped input kernel (the CLI example's guest-created arrays use fallback; use callF64Array for true private host input):

~~~js
const {readFileSync}=require('node:fs');
const {compile}=require('./dist/src/compiler');
const {lower}=require('./dist/src/ir');
const {buildWasm,createWasmRuntime}=require('./dist/src/wasm');
const example='examples/f64-array-rms.mku';
const ir=lower(compile(readFileSync(example,'utf8'),example));
const artifact=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:'proved'});
const vm=createWasmRuntime(artifact,()=>{});
console.log(vm.callF64Array('rms',Float64Array.of(.25,-.25))); // 0.25
~~~

### Actual checked profiling

At 4096 values Lab05 → Lab06 replaced exactly 4096 depth enter and 4096 exit host transitions in quiet and active mode, retaining all original source fuel/access checks. Root depth at sqrt remained 1; active steps inside square observed depth2. In Lab07 the guarded quiet loop performs 4096 direct proven loads and inlined leaves, preserving 8193 ordered f64 arithmetic ops. Source step groups 20486→5 outside + one exact full-loop debit of 20481 = 20486 total. Repeated int/array/depth guards 4096 each→0 for the proved region. Active unchanged 20486 step_v1 imports and 4096 checked array access imports. With maxSteps=20484 the original path fails at real-rms.mku:8:3; 20485 proved loop then same terminating step failure at 13:3; 20486 success. Guard tests include maximum/invalid bounds, partial prefixes, IEEE signed zero/NaN/infinities, ordered nonassociative sums, depth limit, integer overflow and live worker cancellation. Counter instrumentation separate from timing, always disabled for benchmarks.

### Matched RMS results

Independent sequential paired runs, same Linux x64 Intel Xeon Platinum 8370C, Node v24.24.0 and fixed rustc1.85.1. Same real RMS source, deterministic typed inputs, matching output bit checks. Each series 7 balanced process groups, 1274 output bit patterns equal across controls, p50/p95 over 147 block means of µs per complete RMS (not individual latency). Input private copy/alloc/fuel/output/depth contract and scrub included on Melloku. JS direct/no copy, JS typed copy and Rust Vec copy same math and order, not generic VM execution limits or explicit scrub. Cloud measurements noisy; do not combine separate series or make universal claims.

| 4096 quiet, separate paired series | Prior p50/p95 µs | Opt-in p50/p95 µs | Paired median wins |
|---|---:|---:|---:|
| Lab06 inline depth vs host depth | 189.241 / 463.535 | 92.149 / 259.119 | 7/7 |
| Lab07 proved vs checked loop | 151.601 / 428.963 | 7.173 / 130.704 | 7/7 |

At 256, quiet Lab06 12.795→6.522 µs p50 and Lab07 14.031→4.474 (7/7 each). Lab07 4096 p50 decreases 95.27%, p95 −69.53%; measured Rust private-copy 5.953 µs p50 (~1.20× ratio), JS direct 4.741 and copy 131.003 (very noisy). Rust p95 87.504 versus 130.704 for the proved Melloku mode. This is a narrow guarded case, not faster than Rust/JS generally. The comparable compiler/JIT startup and full application workloads differ.

Lab06 active RMS 884.991→732.866 µs p50, 6/7 wins, p95 −2.73%; Lab07 active 1033.482→777.818 observed p50 but **never executes fast proof**, identical instrumented source/access groups, thus not a causal active proof optimization. Lab07 quiet cold 39.709→54.565 ms p50, active 46.904→49.193 ms; no cold win. Cold includes source read, compile, build/instantiate and first prepared input/copy, excludes process start and module loading. Module size Lab06 1962→2089 bytes and Lab07 2089→2310, same fixed 64KiB page. Prior raw result data retained, no RSS/energy/GPU claims.

### Whole-file PCM16 (real local file operation, synthetic test fixture)

File benchmark generates and removes deterministic synthetic mono PCM16 WAV 48000Hz, 65536 frames/131116 bytes including 44-byte header; 16 windows ×4096. Reads real local file, checks fixed-format header, decodes int16 to f64, private copy for Melloku/Rust/JS-copy and computes all RMS values. No outside media, user recordings, or real Lumina integration. Warm includes file read/cache and decoding, excludes compilation/process creation; p50/p95 ms per full file. All modes check same data/ordered results; 784 exact window results per independent 7-group run. Rust/JS lack the generic VM budget and explicit scrub.

| Lab06 file-level, warm | Prior host depth p50/p95 ms | Inline depth p50/p95 ms |
|---|---:|---:|
| Quiet | 5.219 / 9.749 | 3.212 / 5.548 |
| Active | 15.242 / 23.830 | 13.677 / 23.639 |

Quiet 7/7, active only 4/7 paired wins. Lab07 file-level repeated the same benchmark once without adjusting workload; both raw series retained:

| Mode | Series 1 p50/p95 ms | Repeat p50/p95 ms |
|---|---:|---:|
| Lab06 quiet | 6.133 / 15.296 | 11.396 / 22.403 |
| Lab07 quiet | 4.118 / 12.941 | 9.251 / 22.221 |
| Lab06 active | 19.128 / 37.874 | 34.835 / 64.810 |
| Lab07 active | 22.605 / 68.671 | 33.541 / 95.366 |
| JS direct | 2.829 / 10.354 | 5.346 / 14.219 |
| JS copy | 3.758 / 12.299 | 6.808 / 18.556 |
| Rust copy | 0.161 / 2.284 | 0.452 / 8.077 |

Quiet whole-file p50 −32.85% first and −18.82% repeat, 4/7 and 6/7 paired process wins (10/14 total) but repeat p95 only −0.81%; moderate noisy end-to-end benefit, not the kernel's 95%. Active first p50 +18%, p95 +81%, repeat p95 +47% despite p50 −3.7%: NO-GO for active/default, cold active also worse. Absolute numbers across these independent runs not comparable (different cloud variability across all controls). No claims about real media decode/UI/video/GPU or physical Windows/macOS. Next useful work: a genuine geometry kernel and safe typed bulk boundary for practical programs.

### Reproduce dev.7

Original source and per-worker data: [Lab06 RMS](../benchmarks/inline-depth-result.json), [Lab06 PCM](../benchmarks/windowed-pcm-result.json), [Lab07 RMS](../benchmarks/proof-loop-result.json), [Lab07 PCM run 1](../benchmarks/proof-windowed-pcm-result.json), [Lab07 PCM repeat](../benchmarks/proof-windowed-pcm-repeat.json), [baseline hot counters](../benchmarks/hot-baseline-quiet.json), [proved hot counters](../benchmarks/hot-lab07-quiet.json). Rust reference source original; separately installed rustc only, no toolchain bundled.

~~~sh
node --test dist/test/wasm-inline-depth.test.js dist/test/wasm-proven-loop.test.js
node benchmarks/inline-depth-counters.cjs lab06-quiet
node benchmarks/proof-hot-counters.cjs lab07-quiet
node benchmarks/proof-hot-counters.cjs lab07-active
RUSTC=rustc node benchmarks/inline-depth-rms.cjs > depth-local.json
RUSTC=rustc node benchmarks/windowed-pcm.cjs > pcm-local.json
RUSTC=rustc node benchmarks/proof-loop-rms.cjs > proof-local.json
RUSTC=rustc node benchmarks/proof-windowed-pcm.cjs > proof-pcm-local.json
RUSTC=rustc node benchmarks/proof-windowed-pcm.cjs > proof-pcm-repeat.json
~~~

The proved loop is an experimental narrow specialization, not general array/vector/IO support. Preserve existing default checks; apply only where a real targeted workload and equal semantics justify it.
