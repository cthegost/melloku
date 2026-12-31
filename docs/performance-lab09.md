# Lab09 — bounded private WASM arena (dev.8 opt-in experiment, not a tagged release)

Scope: the existing anonymized ROI overlap example from Lab08, not private
application sources and not a measured video-processing pipeline. One source
kernel, one full output per input rectangle pair. The old one-page cutoff
was directly observed at 1023/1024 records; 1023 used no host reads but
1023 host writes, 1024 used 8192 host reads and 1024 host writes.

## Contract

- Compile only with `buffer: 'linear-wide'` (or
  `MELLOKU_WASM_BUFFER=linear-wide`). Existing host/linear modes, default
  artifacts and result API retain their previous layout and defaults.
- Fix both initial and maximum WebAssembly memory to six 64 KiB pages
  (384 KiB per compiled instance, an extra 320 KiB over the old page).
  First five pages have the original meter/depth/input header, input data at
  byte 32 up to 40956 f64 values. The last page is exclusively a single guest
  allocation, up to 8192 f64 values. No allocator, pointer, shared writable
  view, grow instruction or mutable host object escapes the runtime.
- Only a quiet ordinary nonempty scoped input, backed by an unshared
  Float64Array, enables handle 0. Only its first eligible guest array
  (handle 1) can use the second slot, with length-plus-one header encoding
  (zero length is distinct from inactive). All later guest arrays, huge,
  exotic, empty or unscoped inputs and arrays revert to original host
  representations. Input/result backing is private, alias semantics within
  an invocation remain the same; guest allocation is zero-initialized.
- The compiler emits guarded length/get/set for these two handles only:
  handle equality, nonzero active flag, nonnegative integral index, index
  below the actual length before trapping float-to-address conversion.
  Invalid/other cases use the original host call and its exact original
  source error. Each source step, integer overflow and call depth limit
  remain unchanged. No floating-point reassociation.
- Signals, explicit deadline (timeoutMs), shared cancellation flag
  always keep original polling, original storage and host array operations;
  no deadline is disabled to run fast. No-default-switch. First guard skips
  all extra index checks for inactive calls. Original pure read-only
  proof extends only to the actual bound of this new input arena. ROI
  is not eligible: `provenLoops: []`.
- One logical invocation still reserves the exact same input payload,
  guest allocation (16 + 8×length each), independent copied result
  (16 + 8×length), and raw output bytes (8×length, shared output budget
  with text). Reservation precedes writes/copy; result exposure gated by
  cancellation checks. Both active headers, meter/depth header and all
  owned input/output bytes are cleared on return and every error in finally.
  There is no claim of erasing JS heap or data the caller intentionally
  retains. The fixed memory arena is a backing allocation, not part of the
  logical guest payload cap: no process RSS/OS memory guarantee.
- Trusted compiler/host only, same existing boundary; do not run
  untrusted arbitrary wasm artifacts. Host callbacks remain trusted.

## Final paired results

Linux x64 Xeon Platinum 8370C, Node v24.24.0, Rust 1.85.1,
generic x86-64 opt-level=3. 7 balanced sequential process groups; 7
deterministic fixtures per size/group. 2,744 complete arrays, 6,584,914
returned binary64 values checked bit-for-bit against reference, then hashed.
No aggregate-only shortcut. 63 measured batches per mode/size after warmup.
The µs timings include every input validation/snapshot/call/result
allocation and VM copy-out. JS-copy and Rust-copy validate and copy inputs,
produce independent result allocations (directly, not by an extra VM copy);
they lack generic guest fuel, allocation and output budgets. JS-direct
is also recorded separately in raw data. All numbers from a common paired
run, not ratios chained across labs.

| ROI pairs | Old quiet p50 µs | Wide quiet p50 µs | Change | Paired wins | p95 old → wide | JS copy p50 | Rust copy p50 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 256 | 55.23 | 50.66 | -8.3% | 3/7 | 1123.25 → 1784.90 | 31.33 | 3.48 |
| 512 | 77.23 | 58.02 | -24.9% | 6/7 | 2279.21 → 597.34 | 42.29 | 6.41 |
| 1023 | 164.05 | 110.85 | -32.4% | 6/7 | 1815.29 → 2138.41 | 79.09 | 16.17 |
| 1024 | 790.72 | 118.86 | -85.0% | 6/7 | 5654.07 → 3037.05 | 64.09 | 13.36 |
| 2048 | 1880.59 | 264.15 | -86.0% | 6/7 | 5920.85 → 2203.85 | 112.87 | 36.73 |
| 4096 | 3686.92 | 1138.44 | -69.1% | 7/7 | 9373.89 → 6326.26 | 415.63 | 84.48 |
| 5119 | 4947.35 | 1270.55 | -74.3% | 7/7 | 12264.98 → 4185.72 | 443.24 | 103.00 |
| 5120 | 4496.84 | 5589.17 | +24.3% | 2/7 | 12093.06 → 14852.42 | 338.70 | 107.35 |

The 1023/1024 old cliff is removed for the ordinary supported capacities;
there is an explicit new bounded cutoff at 5119/5120 ROI pairs (40952 /
40960 input values). Do not advertise unbounded direct memory. The final
1024 result has a real, repeatable quiet win with six of seven groups; both
read and write host crossings were eliminated (1024: 8192+1024 → 0+0).
4096 and 5119 win seven of seven groups. At 256 and 5120 the result is
not reliable or negative. p95 is noisy in this cloud, with high outliers.
For active runs, the exact 1024 counts remain 17414 source steps, 8192
host reads, 1024 host writes, one length, one div and one allocation.
Active p50/p95 are inconsistent or worse, especially 1024: 1970.67 →
2747.57 µs and 4828.03 → 15808.67 µs. No active speed claim.

Cold compilation/setup/first complete 1024 run p50 69.62 → 81.44 ms
(quiet), 138.25 → 114.17 ms (active, noisy and inconsistent). Not a cold-win
claim. Node peak full worker RSS p50 79,316 → 82,964 KiB quiet,
85,344 → 79,820 KiB active; this includes harness, code and fixtures.
Rust RSS not measured because /usr/bin/time was unavailable. Additional
fixed WASM reservation: 320 KiB per wide instance, not inferred from RSS.

Earlier diagnostic build, before the early active guard, independently
showed 1024 590.13 → 110.53 µs (7/7) and 4096 2349.14 → 497.18
(7/7), but active regressed. Those values do not describe the final
artifact and are not multiplied into the final results. The final
paired run was distinctly noisier and still corroborated the intended
quiet capacity benefit. Its full raw measurements and all counter
profiles are included; earlier diagnostic figures are for history only.

## Verdict

GO as an explicit experimental quiet batch mode within stated capacities,
not as a default and not for active/cold/oversized paths. NO-GO for
speed-led replacement of the currently working JS/Rust geometry component:
e.g. 1024 wide 118.86 µs vs JS copied 64.09 and Rust 13.36, so roughly
1.85× and 8.90× slower respectively. No claim that Melloku is faster than
Rust, JavaScript, or a production video application. Next experiment: sound disjoint
strided read/write loop proof for the actual ROI kernel, with exact
fuel, immutable bound, disjoint owned output, conditional leaf
arithmetic in source order, no traps, no interruption bypass; do not
assume eligibility by inspection alone. If proof fails, keep guards.

Reproduce from root: `npm run build`, `node --test dist/test/wasm-wide-buffer.test.js`,
`RUSTC=rustc node benchmarks/roi-wide.cjs`. Node and Rust must already
be available; no installs, private media or external service are needed.
Counter profile: `node benchmarks/roi-wide-counters.cjs 1024 quiet wide`,
repeat arguments 1023/1024/4096/5119/5120 and `quiet/active`,
`linear/wide`.

## Verification

Fresh full suite: 262 passed / 265 tests, three existing platform skips,
zero failures. Portable and Linux x64 stock/S1 native smoke passed;
browser bundle built and syntax checked (not a physical browser/GPU
test). Ten existing examples × all 64 old build-mode combinations
(640 artifacts) had identical bytecode and metadata compared with
Lab08, equal main behavior and typed calls for the RMS and ROI batch.
Eight targeted new tests passed, including rechecking in extracted archive.
