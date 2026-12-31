# Dev.8 — typed result and bounded private batch

This describes dev.8’s WASM host API. Dev.9 adds a separate opt-in [native f64-array-v1 file ABI](native-bulk-lab11.md). Neither is a tagged release. Dev.8 made no
syntax, default lowering, existing numeric ABI or native AOT type change.

## Call contract (Lab08)

`createWasmRuntime(artifact,write,readLine?,executionOptions?)` exposes
`callF64ArrayResult(name,input):Float64Array` as a separate typed entry.
Exactly one f64_array argument and f64_array result are required; old
numeric calls still reject array returns. Input must be an unshared
Float64Array (visible window, 0..1,000,000 values); shared/detached buffers
are rejected. Scoped handles are validated and do not escape. Guest arrays
may alias/mutate within the invocation. The host input is a private copy;
returning input or another guest handle always returns a separate copy.
The same invocation budget charges 16+8×N logical input bytes,
16+8×M for the guest allocation when used, 16+8×M output-copy allocation
and 8×M binary output bytes jointly with text, plus exact source fuel.
Output and allocation reservations precede copying; cancellation/deadline
checks run before and after it; no result is exposed on error. Reentry is rejected, all handles
cleared in finally. No arbitrary WASM verifier, raw view, pointer, secure
erasure of caller/JS heap or native array ABI is claimed.

~~~js
const {createRoiBatchRuntime}=require('./examples/roi-batch-host.cjs');
const rt=createRoiBatchRuntime(); // explicit prior checked linear mode
const pairs=Float64Array.of(0,0,2,2,0,0,1,1);
console.log(rt.score(pairs)); // Float64Array(1) [0.25]
const wide=createRoiBatchRuntime({},'linear-wide'); // optional wide arena
console.log(wide.score(pairs)); // equal result, private copy
~~~

The example validates finite bounded coordinates and positive extents,
packed eight f64 fields per pair. This validation is example-specific;
the generic API preserves all IEEE values, including NaN/Inf/-0, without
guaranteeing specific NaN bits. The batch uses the original public
roi-overlap function; no private app code or data. No production app
integration or speed-led replacement is claimed.

## Lab08 matched results (separate run)

7 balanced sequential process groups, 7 deterministic fixtures per size,
3 warm blocks and 9 measured blocks, output bitwise checked before timing.
1,372 fixture arrays / 965,545 returned elements across modes; all matched.
Whole batch p50 µs includes validation, calls, output allocation and private
copy-in/out. Scalar calls each have their own budget, bulk shares exactly
one budget; JS/Rust copied controls validate/copy input, return independent
results but do not have generic guest resource caps.

| ROI pairs | Scalar VM quiet | Batch VM quiet | Notes |
|---:|---:|---:|---|
| 256 | 611.32 | 52.55 | 7/7 |
| 512 | 1134.08 | 85.10 | 7/7 |
| 1023 | 2401.24 | 128.08 | 7/7 |
| 1024 | 1313.81 | 643.44 | 6/7, input crossed 8188-value capacity |

At 1023: JS copied 73.79 µs, Rust copied 13.57 µs, batch still 1.74×
and 9.44× slower. At 1024 JS copied 43.69 µs, Rust copied 13.47 µs;
the previous checked private input mode fell back at this capacity.
Active batch improved against scalar in this trial but remained far from
native/JS performance; cold and p95 noisy. `provenLoops: []`, no
claimed proof/fusion. Full raw data:
[Lab08](../benchmarks/roi-batch-result.json), harness
[Node](../benchmarks/roi-batch.cjs) and [Rust](../benchmarks/roi-batch.rs).

## Lab09 wide buffer (separate run, explicit opt-in)

See [contract, raw measurements table, initial diagnostic and final paired
series, active/cold regressions and reproduction](performance-lab09.md).
Fixed six-page memory, no growing, 40956 f64 input cap and 8192 f64 first
guest output cap, same original checked fallback including active calls.
The Lab08 1023/1024 cliff moves to a precisely documented 5119/5120
record threshold. Runtime scrubs owned private slots and headers on
return/error. Extra fixed memory 320 KiB compared with a linear page.
No global/default speed promise, no unbounded memory or security isolation.
Final 1024 quiet p50 790.72→118.86 µs (6/7); JS copy 64.09, Rust copy
13.36. Two labs were independent runs; do not combine ratios. Whole
geometry component only, not a full application speed measurement.

Reproduce with existing Node/Rust and local development dependencies:
`npm run build` then `RUSTC=rustc node benchmarks/roi-batch.cjs` or
`RUSTC=rustc node benchmarks/roi-wide.cjs`. No global installation.
