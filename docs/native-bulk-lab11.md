# Lab11 / dev.9 — compiled native typed-array file ABI (opt-in development candidate)

An original C17 lowering increment from published dev.8, included as an explicit opt-in in the dev.9 development candidate, not a handwritten
C reimplementation of the public ROI algorithm, not a native application
rewrite and not a tagged release. The existing typed Melloku IR graph for
examples/roi-overlap-batch.mku is lowered to actual native machine code
by the existing fixed compiler launcher. The old int entry ABI, stock/S1
emission, runtime/runner headers and WASM modes remain unchanged.

## Try it locally

Use an existing supported C17 compiler and the checked CLI; no automatic
toolchain installation or global package install. The opt-in ABI has been
executed on Linux x64; macOS targets are existing build paths, not tested
for this increment, Windows not supported. The C17 compiler uses strict
binary64 (no fast-math, FP contraction off).

~~~sh
npm run build
MELLOKU_NATIVE_ABI=f64-array-v1 node dist/src/cli.js build-native examples/roi-overlap-batch.mku roi_overlap_batch demo-native-bulk
# A raw file with one packed ROI pair (8 little-endian binary64 values)
node -e 'const b=Buffer.alloc(64);[0,0,2,2,0,0,1,1].forEach((v,i)=>b.writeDoubleLE(v,8*i));require("fs").writeFileSync("roi.f64",b,{flag:"wx"})'
./demo-native-bulk/program run --roi-pairs -- roi.f64 result.f64
node -e 'console.log(require("fs").readFileSync("result.f64").readDoubleLE(0))'
# 0.25
~~~

Both the package destination and output file must be new; choose fresh
paths. MELLOKU_NATIVE_ABI=int-v1 or unset is the exact prior default.
Legacy VIBE_NATIVE_ABI alias supported; conflicting values rejected.
The bulk ABI deliberately supports **stock only**; S1 request rejected,
not silently applied. The package metadata records the explicit entry ABI,
actual architecture/compiler and hashes of the new support headers.
No native binaries or development dependencies shipped in this lab.

## Native boundary and checked semantics

The selected public signature must be exactly f64_array -> f64_array
with one argument. Selected transitive checked IR supports existing native
numeric/bool/int_array/f64 subset and now fixed dense f64_array values,
including internal user calls and recursive array returns. Handles are typed
numeric slots, resolved from their own invocation-local table; no guest
pointer, shared writable view or raw address escapes. Strings, records,
enums, arbitrary FFI, f64 formatting and unsupported selected operations
(even unreachable ones) still reject with explicit diagnostics. This is
not a general native ABI for every type.

The separate VBulkCtx embeds the unchanged old VCtx as first member,
with a private f64 array table and pending independent result. The host
caller must supply a valid stable unshared double buffer/length. The file
runner owns its decoded buffer. A fresh heap-owned context outside the
setjmp frame handles each invocation. Original shared mutable guest aliases
remain visible within the invocation, typed handles do not escape.
Input copy is private. Output copy is independently owned even when the
guest returns its input alias.

- Fixed lengths 0..1,000,000 f64 values. New guest elements binary64 +0.
  Negative or out-of-range length and index are diagnosed at source
  positions, no pointer arithmetic before validation. IEEE comparisons,
  signed zero/subnormal/NaN/Inf preserved as in existing typed native
  arithmetic; NaN payload not guaranteed. No reassociation or FP contraction.
- Input reserves 16+8×N logical allocation, each guest allocation
  16+8×M, independent result copy 16+8×M and binary output 8×M in the
  same output budget as existing text. Reserve before allocate/transfer.
  For one packed ROI file of R pairs, no other arrays:
  total logical allocation = 48+80×R; binary output = 8×R.
- Original source fuel and depth including root (256) remain exact.
  Native poll/check before each eligible source step and f64 array
  operations; active cancellation/deadline never disables checks.
  Copy-in/copy-out check cancellation before and after transfer.
  CLI --fuel N --allocation N --output N --timeout-ms N --cancel.
  --cancel is a pre-cancelled invocation; trusted C embedding helper
  accepts a stable _Atomic int32_t pointer for live cancellation (tested).
  Timeout is guest invocation deadline, not a promise to interrupt OS file
  IO, decoding/schema validation or publication. Input byte length and
  output lengths separately bounded. No OS security sandbox or process
  heap guarantee.
- Original source-located errors preserved for normal typed operations.
  The result pointer is not detached from heap-owned pending storage until
  all checks succeed. On trap, cleanup releases all f64 allocations and
  unexposed pending result; f64 backing storage is wiped by volatile writes
  before free. Old int array cleanup unchanged. The file runner also wipes
  its owned decoded input and independent output copies. No guarantee of
  secure erasure of allocator/OS/caller-owned memory.
- Trusted C embedding helper can repeatedly invoke with independent contexts;
  free the returned owned result once with bulk_release. No shared
  mutable VM instance or guest raw pointer. This is not a verifier for
  hand-crafted IR, hostile arbitrary C, untrusted host pointers or callbacks.

## Raw local file runner

Read an exact bounded regular-file snapshot (max 8,000,000 bytes), little-endian
binary64, byte length divisible by 8. Input files are not modified; directory,
FIFO, truncated/oversized/malformed raw bytes fail safely, no stream/network
or cryptographic format. Optional --roi-pairs validates the public
geometry fixture schema: eight fields per record, finite bounded
coordinates ±10,000,000, extents at least 1/8 pixel, like prior JS adapter.
These are host-specific checks, not new language semantics. Generic raw
array calls permit all f64 IEEE values. Native guest int/bool print remains
stdout, binary output separate file sharing invocation output budget.

A successful full result is copied out before file publication. Staged
output is mode 0600, closed, then a same-directory POSIX hard link creates a
**new** output path, never overwriting an existing file or symlink. Guest
trap/invalid input does not publish output. Link unsupported or OS I/O error
fails closed; temporary cleanup best effort with explicit warning on
unlink failure. Atomic name publication is not crash durability/fsync,
filesystem isolation, or a guarantee against hostile external file races.
Do not use as a general security sandbox.

## Matched benchmarking plan

Actual native compiled Melloku with this ABI, published dev.8 WASM quiet
wide batch, direct copied JS/Rust controls, and fixed-ROI budgeted/active
JS/Rust controls. Budgeted controls emulate exact caller/leaf statement
fuel, checked accesses/integers, logical allocation and binary output caps
on the valid public ROI fixture, not a general independent VM verifier or
source-diagnostic system. Audit native and WASM debit counts
against JS/Rust quiet+active controls for every group's 1024 fixture before
timing. Direct copied controls retain host schema validation, complete
independent copies and output, no generic fuel/alloc/output caps (and no
extra Melloku compiler loaded by ordinary JS workers); practical comparison
rather than artificially executing disabled-budget closures.

Resident file timings include complete file read/decode/schema validation,
private copy-in, checked compute, own result copy-out, atomic write/link,
and owned buffer cleanup. Same OS/disk/cache, no fsync; no video decoder
or real media/app source. Separate cold wall times include one fresh child
process and first file; C/Rust native binaries already compiled, Node modes
load their applicable JS code/WASM setup. No universal cross-language claim
from process startup or this one ROI workload.

## Final reproducible matched results

Two independent rotating series (A/B), five paired process groups per series
(ten total), three deterministic separate files per size per group, two
warm blocks and five measured blocks. Same public ROI input bytes, complete
verified output file for every fixture and for cold process trial. 1,080
complete fixture arrays, 14,653,440 binary64 output values matched
**byte-for-byte**, and 368,640 cold output values also matched. Ten independent
audit fixture comparisons against checked host-metered WASM: exact same
native/JS/Rust budgeted quiet/active consumed fuel 16,882..16,921 at
1024 ROI, logical allocations 81,968 bytes, binary output 8,192 bytes.
No aggregate-only shortcut. Original file and actual output copies verified,
not throughput extrapolated across laboratories.

Linux x64 Intel Xeon Platinum 8370C; Node v24.24.0, GCC14.2 C17 -O3
strict -ffp-contract=off, generic x86-64; Rust1.85.1 -C opt-level=3
generic x86-64. Actual native compiled package binary 42,064 bytes;
one measured native build 2.63s (not a paired compilation benchmark).
Resident includes full file processing but excludes process/compile start.
OS page cache included, no fsync. Host implementation differences and
guest safety costs remain real. Peak process RSS was not measured.

### Resident quiet file processing p50 milliseconds (A / B)

Parentheses are paired process median wins for native quiet against that
column, across both series (out of ten). JS/Rust budgeted controls use exact
kernel source budget and check accounting, while copied controls omit
generic budgets (but perform same schema and complete private copies).
WASM dev.8 input capacity fallback above 5119 pairs is intentional; compare
whole file and actual prior supported path.

| ROI pairs | Native quiet | WASM quiet (wins) | JS budget (wins) | Rust budget (wins) | JS direct-copy (wins) | Rust direct-copy (wins) |
|---:|---:|---:|---:|---:|---:|---:|
| 1024 | 0.129 / 0.134 | 0.620 / 0.649 (9/10) | 1.167 / 1.186 (9/10) | 0.055 / 0.051 (0/10) | 0.840 / 0.653 (9/10) | 0.049 / 0.055 (0/10) |
| 4096 | 1.212 / 0.754 | 2.559 / 1.570 (9/10) | 3.656 / 3.023 (8/10) | 0.574 / 0.452 (1/10) | 1.198 / 1.526 (6/10) | 1.045 / 0.416 (2/10) |
| 16384 | 6.235 / 6.009 | 12.450 / 15.830 (10/10) | 9.864 / 8.740 (10/10) | 4.534 / 2.627 (3/10) | 4.834 / 8.937 (5/10) | 2.542 / 2.724 (2/10) |
| 32768 | 14.492 / 15.305 | 28.771 / 28.231 (9/10) | 27.958 / 25.930 (8/10) | 5.780 / 8.850 (0/10) | 17.847 / 19.485 (6/10) | 10.341 / 6.809 (1/10) |

At 4096 pairs native vs own WASM p50 1.212/0.754ms vs 2.559/1.570ms,
roughly 53%/52% lower, 9/10 wins. At 32768 native 14.492/15.305ms vs
28.771/28.231ms, roughly 50%/46% lower, 9/10 wins. Native also consistently
improves against the fixed-ROI exact-budgets JS control. Against the
direct copied JS implementation the small 1024 case favors native,
but the 4096 and 32768 paired wins are only 6/10, 16384 5/10.
Rust copied and budgeted median p50 remained lower at all measured sizes.
This is meaningful native file throughput for Melloku, not a proven
speed-led replacement of optimized JS/Rust components.

### Resident quiet p95 milliseconds (A / B)

| ROI pairs | Native | WASM | JS budget | Rust budget | JS direct-copy | Rust direct-copy |
|---:|---:|---:|---:|---:|---:|---:|
| 1024 | 1.885 / 1.746 | 2.638 / 2.094 | 4.245 / 2.860 | 0.390 / 1.159 | 10.136 / 10.315 | 0.205 / 0.993 |
| 4096 | 4.225 / 6.458 | 23.493 / 9.554 | 11.210 / 9.517 | 2.902 / 1.501 | 5.368 / 10.937 | 5.273 / 6.353 |
| 16384 | 10.381 / 14.332 | 96.835 / 26.731 | 17.544 / 13.737 | 8.889 / 13.952 | 13.935 / 18.897 | 8.158 / 11.860 |
| 32768 | 31.159 / 27.684 | 44.153 / 123.508 | 46.641 / 48.359 | 13.374 / 18.574 | 37.863 / 78.355 | 28.171 / 19.448 |

### Resident active deadline (60s) file p50 milliseconds (A / B)

| ROI pairs | Native active | JS active (wins) | Rust active (wins) |
|---:|---:|---:|---:|
| 1024 | 2.806 / 1.822 | 3.189 / 3.745 (8/10) | 1.187 / 1.503 (2/10) |
| 4096 | 10.397 / 7.039 | 11.796 / 10.307 (7/10) | 5.668 / 6.213 (1/10) |
| 16384 | 32.961 / 38.259 | 55.849 / 46.540 (8/10) | 27.170 / 26.817 (1/10) |
| 32768 | 75.269 / 76.704 | 94.652 / 114.586 (9/10) | 61.878 / 46.675 (1/10) |

Native retains each source-step and array-poll check. JS/Rust active controls
poll a nonexpiring deadline with the audited same per-kernel budgets.
This is not a disabled-cancellation speed mode. Native active is much
slower than native quiet; generally lower than JS active here, but Rust
active is faster on aggregate; no universal active speed claim.

### Fresh child process, first 4096-pair file, milliseconds (A / B)

| Mode | cold p50 | cold p95 |
|---|---:|---:|
| native-quiet | 7.992 / 13.344 | 11.691 / 24.249 |
| native-active | 11.715 / 19.802 | 17.964 / 35.792 |
| wasm-quiet | 312.520 / 324.601 | 570.584 / 785.606 |
| js-budget | 212.466 / 277.178 | 460.767 / 381.776 |
| js-active | 335.906 / 300.368 | 411.890 / 504.238 |
| rust-budget | 11.127 / 11.531 | 29.472 / 18.007 |
| rust-active | 25.278 / 19.758 | 65.026 / 35.250 |
| js-copy | 227.722 / 236.529 | 336.509 / 415.383 |
| rust-copy | 11.736 / 8.058 | 19.716 / 21.516 |

The cold trial includes native process startup with precompiled binaries;
ordinary JS modes do **not** load the Melloku compiler, WASM does.
Do not treat this as kernel latency or cold compiler throughput. The
absolute startup and p95 numbers are noisy under cloud scheduling.
Native cold vs Rust is inconsistent; greater Node startup is a different
runtime architecture, not proof native beats the JS language.

An earlier diagnostic run used ordinary JS imports that unnecessarily
loaded Melloku compiler modules, and direct copied controls used a
disabled-budget scaffolding. Those were corrected to independent direct
copied loops with no compiler on ordinary JS path. Both complete paired
series were then rerun, with exact budget audit and full file bytes.
Only the corrected runs above support final conclusions; the earlier raw
diagnostic JSON is retained separately in QA, not part of the proof.

## Verification and release recommendation

Fresh Linux x64 269 PASS /272, three existing platform/asset skips,
zero failures. Seven focused typed-native tests verify actual CLI,
source-located step/allocation/output/depth errors, shared text+binary
budget, f64 values/aliasing, maximum 1M result, raw validation/no overwrite
and no partial output, live atomic cancellation in C embedding and reuse
after traps. UBSan embedding test clean. Additional ASan+UBSan actual
native program 5/5 success/trap/cancel/output/deadline cases passed
with leak detection disabled: initial LeakSanitizer refused cloud
ptrace container (not a reported leak); **LSan unverified**. Logs retain
both attempts. Do not claim leak-free or all-platform testing.
Portable, Linux stock/S1 native smoke passed; browser bundle build/syntax
passed, no physical browser/GPU. 960 prior WASM artifacts exact bytes and
metadata and equal runtime behavior; 60 old accepted native C artifacts
and 34 old rejection diagnostics exact; four native packages (integer/f64
internal × stock/S1) source/old headers/ELF/target metadata byte-exact.
Prior defaults and existing runtime headers untouched.

**GO:** a bounded and useful explicit native typed file ABI experiment,
worth a reviewed opt-in development-branch increment if selected. Real
native whole-file speedup compared with Melloku dev.8 WASM and this
kernel's budgeted JS control in two paired runs, no fabricated profiler
claims. It allows writing complete numerical components in Melloku rather
than forcing integer projections or loops of scalar calls.

**NO-GO:** change default native ABI, claim generically faster than Rust/JS,
automatically port production applications from optimized JS/Rust, claim
macOS/Windows or full desktop app readiness. No production integration,
no public release or tags from this lab. Additional work would need an
explicit product-specific component and target hardware evidence.

Reproduce with existing Node, GCC and Rust:
npm run build; node --test dist/test/native-bulk.test.js;
RUSTC=rustc node benchmarks/native-bulk-file.cjs. No global installation.
Lab11 public dev.8 exact base commit 975065945afe66311ff2cdc69ff86e619a4263cb/tree
4789935e277635693ce4110ca4ab20ab46fdc775.
