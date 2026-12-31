# A growable collection for application records (dev.11)

Dev.10 could report frame totals, but could not express an unknown number of per-clip groups without separate indexed arrays or language workarounds. The next increment adds one useful nominal collection type, not a fully generic runtime.

```melloku
struct Frame { name:string; duration:int; }
fn retain(frames:vec<Frame>,frame:Frame):int {
  return vec::push(frames,frame);
}
fn main():int {
  let frames=vec::new<Frame>();
  retain(frames,Frame("Intro",16));
  let f=vec::get(frames,0);
  print(f.name);
  return vec::len(frames);
}
```

- `vec::new<Frame>()` or `vec::new<Frame>(capacity)`, where capacity is an optional nonnegative int up to 1,000,000, **not** populated length. Record type names resolve from the project, even in a different module. No arbitrary type parameter or new reserved identifier named `vec`.
- `vec::len(v):int`, `vec::get(v,index):Frame`, `vec::set(v,index,frame):Frame`, `vec::push(v,frame):int` (new length), `vec::pop(v):Frame` (last value, removes slot). Indices begin at zero; out-of-bounds index, empty pop, invalid capacity, exhausted limits and cancellation are source-located traps. A vector of another record type is not interchangeable even if the types happen to have identical fields. Use an application-level enum if an optional result is needed.
- The vector is a mutable reference, like the existing numeric arrays. Assignment, argument passing and return share the slots rather than copying the vector. Records remain frozen values; replacing a slot leaves other references to the old record unchanged. Cycles, vectors inside immutable structs/enums, vectors of vectors, vectors of primitive/enum values, whole-vector equality and arbitrary user-defined generic functions are not supported. No borrow checker or destructor claim.
- The initial charge is 16 + 8 × capacity logical bytes, then every newly allocated slot buffer costs 8 × its full capacity. Capacity grows 0→4, then doubles (capped at 1,000,000). Final slots and all earlier allocated buffers count toward the cumulative invocation allocation limit; pop clears its slot but does not refund budget or immediately shrink capacity. Ordinary insertion is amortized O(1); reallocation copies active references, not all record payloads. get/set/len/pop use O(1) checked slots. Exact and geometric capacity thresholds were tested with identical program output and ±1 budget byte. This metric is intentionally not a promise of physical heap usage: JS objects and WASM's current per-run handles have additional overhead, and overwritten records can remain live in the host table until an invocation finishes.
- All source fuel, call depth, output and active cancellation contracts remain. Capacity is charged before growth, and a failed reservation does not mutate length or slots. During the bounded copy, cancellation/deadline is polled each 4096 slots. WASM imports are versioned and appended only to artifacts using vectors; no old numeric/string/array/record/enum artifact needs the new imports. Public numeric host calls continue to reject object/vector parameters/results. All vector handles are dropped after a call, including failure. Native AOT rejects vector operations rather than silently using an inferior fallback.

## Real CLI

From the checkout:

```sh
node dist/src/cli.js run examples/grouped-frame-report/main.mku --input examples/grouped-frame-report/frames.tsv
node dist/src/cli.js wasm examples/grouped-frame-report/main.mku --input examples/grouped-frame-report/frames.tsv
node dist/src/cli.js build-wasm examples/grouped-frame-report/main.mku ./grouped-package
node ./grouped-package/run.cjs --input examples/grouped-frame-report/frames.tsv
```

The report accepts the dev.10 frame rows and produces one row per clip in first-seen order: name, valid frames, slow frames (>16 ms), total time. Malformed rows are counted separately. It updates immutable Clip values inside the vector and works for unknown clip names. The file path is the explicit host input capability added in dev.10. This is a linear search collection example, so worst-case time is O(rows × distinct clips). A typed hash-indexed lookup is the next realistic performance feature; do not make a blanket claim about large logs or the underlying video-processing application.

## Measurements

The [reproduction script](../benchmarks/grouped-frame.cjs) and [raw Linux timings](../benchmarks/grouped-frame-linux-result.json) exercise the **same report**, including parsing, grouping and exact stdout. Direct Node/Rust controls use first-seen vectors with linear lookup, not a hash map. Node reads the entire fixed test file, Rust streams and updates the aggregate in place. They do not emulate guest budgets. Cold elapsed time includes application startup; measured peak child RSS is OS-reported high-water memory, not exact vector memory. Mac/Windows target runs not performed. No equivalent native Melloku text execution exists. Separately, a resident compiled WASM capacity experiment verifies the logical allocations exactly and reports timing for identical guest operations with an empty growing vector versus explicitly reserved capacity.

Measured on Linux x64 (Node v24.24.0, rustc 1.85.1 (4eb161250 2025-03-15)), five cold paired blocks per fixture:

| 4096 input rows | 8 groups median ms | 64 groups median ms | 64 groups median peak RSS MiB |
|---|---:|---:|---:|
| melloku-cli-run | 557.1 | 710.2 | 54.2 |
| melloku-cli-wasm | 518.9 | 324.7 | 54.5 |
| melloku-portable-wasm | 348.7 | 334.7 | 52.0 |
| node-direct | 250.1 | 255.2 | 43.3 |
| rust-direct | 6.6 | 3.8 | 8.0 |

Timing across fixture group counts is noisy; this does not establish a cardinality speedup. The grouped report is a functionality milestone, **not an overall win against Node or Rust**. For 16,384 pushes of a single reused record, geometric growth needs exactly 262,152 logical bytes versus 131,112 after an exact capacity reservation (about half the cumulative charged storage). Resident WASM medians were 3.297 and 2.978 ms in the one alternating series; individual timings vary, no universal speedup claim. All benchmark runs verified full output or the precise return value.

RSS is a coarse child high-water measure (including launch/runtime and possible pre-exec overhead); the small Rust process's measurement can be dominated by that overhead. It is not a retained-heap or allocator microbenchmark.
