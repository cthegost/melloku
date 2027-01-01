# A typed, multi-module native file report (dev.18)

This increment compiles the existing checked nominal structures and tagged
values instead of rejecting them at the native backend. It adds no new guest
syntax and changes none of the existing interpreter or WASM ABI.

    printf 'Камера🎬=25\nעברית=12\n街角=skip\nbad-record' > /tmp/frames.txt
    MELLOKU_NATIVE_ABI=cli-data-v1 node dist/src/cli.js build-native examples/typed-frame-report/main.mku main /tmp/mku-typed
    /tmp/mku-typed/program run --input /tmp/frames.txt --

Use a fresh destination. The example uses two source modules: a model parses
a raw UTF-8 frame record into a `Row` enum (valid, skipped, or typed invalid
reason); a valid record contains a scene name and a nested `Timing` value
with integer duration, f64 utilization and a boolean. Exhaustive matches
aggregate rejected reasons and use the exact f64 measurements as input to
checked integer reporting. The same source runs through AST and WASM.

## Contract

- Separate **opt-in stock C17 CLI ABI**, `() -> int` public entry. All
  [cli-stream-v1](native-cli-stream.md) file/argument, text and scalar
  capability limits still apply. The runner does not grant stdin, arbitrary
  files, network or any extra host capability. Numeric/default, S1,
  f64-array-v1, cli-text-v1/v2 and cli-stream-v1 remain separate.
- Existing nominal `struct` and `enum` declarations (up to 32 fields
  or variants), immutable field reads, constructor argument evaluation
  order, by-value type semantics and aliasing, function parameters/returns,
  exhaustive `match` with and without payloads, and nested acyclic schemas.
  Primitive fields/payloads include int, bool, string and IEEE binary64 f64,
  preserving signed zero, NaN and infinity. Raw f64 printing and f64
  `to_string` are still rejected, use explicit checked conversion.
  Mutable arrays in immutable values are not supported; maps/vectors are
  **not** yet available in native. Existing int arrays work as before.
- Checked source type analysis rejects incorrect nominal members and
  payloads, nonexhaustive matches, same-layout foreign types, recursive
  value declarations, mutable fields and unsupported operations. Only the
  selected entry's transitive graph and required immutable schema closure
  are emitted. Native caps (64 reachable functions, 20,000 instructions,
  2,048 per function, 256 frame values, 4 MiB generated C) remain; at most
  4,096 reachable native data schemas. This is a trusted checked IR
  codegenerator, not a verifier for hand-built IR or arbitrary C.
- Native descriptors encode record vs enum, nominal identity, exact field
  count/variant and primitive or nested type IDs. Guest handles are checked
  integer indices, never exposed pointers. Construction validates primitive
  and nested handle types. Reads check nominal ID, bounds, tag and payload
  presence. Exhaustive match uses the existing checked IR control-flow
  lowering: evaluate the scrutinee once, take the right source arm, keep
  the original source-step fuel and diagnostic locations.
- A record construction charges **16 + 8 × field count** logical bytes;
  an enum construction charges **16 (no payload) or 24 (one payload)**.
  Aliases, assignment, field reads, match dispatch and function arguments
  do not charge a second allocation for an existing value. Constructor
  arguments are evaluated before their enclosing value allocation.
  Constructors poll before allocation and before returning; normal fuel,
  cancellation, deadline, output and call-depth checks remain.
- Representation: append-only directory of immutable value metadata plus
  a packed, eight-byte typed payload array, grown geometrically. Typed union
  slots preserve f64 values without treating them as int. All nested values
  remain handles; neither array realloc invalidates previously allocated
  indices. No object-sized fixed 32-field allocation is required for a small
  record/variant, and no separate allocator call is needed for each object.
  Only after the payload is copied is the new object handle published.
  Allocation failure/guest trap frees both arrays and the inherited stream,
  text and numeric state. Offsets and record/enum descriptors are private.
- Logical cumulative allocation is not the measured RSS or a hard resident
  memory ceiling (geometric spare capacity/metadata and other guest state
  remain). All values stay alive until invocation exit; no GC, reference
  counting or static escape elimination yet. Native handle IDs are scoped
  to a single run, never an externally callable aggregate ABI.
- Linux x64 tested for this increment. Native macOS build paths exist but no
  physical Mac verification; Windows native remains unavailable. No native
  binaries, publication tags, npm distribution or production-ready label.

## Next implementation gates

1. Native record vectors and maps matching the existing checked bound,
   growth/lookup and mutation semantics. Preserve immutable element
   identity/ownership, use indexed lookup, exercise the grouped and indexed
   multi-module reports and allocation-failure cases.
2. Native project package entry, explicit atomic output with failure cleanup
   and no-overwrite publication, actual macOS/Windows CI.
3. Improve lifetime management and bounded storage reuse for long-lived
   application workloads. Then benchmark real modules against direct JS
   and Rust with matched input/output and ownership, cold/warm timing and
   peak memory. Do not equate this scoped CLI backend with a general-purpose
   native platform or claim Rust/Blood performance without comparisons.

## Results (Linux x64, GCC 14.2, Node 24.24)

The practical typed report processed 32,768 mixed valid, skipped and invalid
records, 2,995,206 bytes of UTF-8 data with the same fixture as the stream
benchmark. Independent Python oracle output matched every measured process:
25,797 accepted, 14,113 slow, 1,650 skipped, 1,425 missing delimiter,
2,149 nonnumeric, 1,747 out of range; mean 19 ms, peak 46 ms, mean utilization
1,231 per mille, 2,273,523 label scalars. SHA-256 of stdout:
`085fa6b29e83ee552cded0020ddb6ddbc20494e398bff986e3752d0e17d7873d`.

| Path | Median wall ms | Median peak RSS KiB | Median first stdout ms |
| --- | ---: | ---: | ---: |
| AST + source compile | 899.230 | 58,492 | 197.230 |
| Packaged WASM + Node | 513.625 | 83,256 | 138.699 |
| Direct JS control + Node | 204.710 | 48,740 | 99.882 |
| Standalone native | 40.596 | 11,648 | 2.050 |

Two warmup series and nine rotating-order timed series; the native run was
faster than both portable and direct JS in every series (substantial cloud
timing variation). Wall includes process creation, startup, file parsing,
typed report and exit, warm filesystem. First output measures the intro
header, not completion latency. WASM/native prebuilt; one build took
371.351/2,677.508 ms respectively. Direct JS control produces the identical
oracle output but does **not** implement guest metering or use the same
nominal representation. This is not a warm VM throughput comparison nor
evidence of language-wide superiority. Rust/Blood compilers unavailable.
[Raw measurements](../benchmarks/native-cli-data-linux-result.json).

Compatibility and validation:

- All 27 old executable graphs and five model-only admission failures matched
  AST/IR structures and execution. All 2,592 old WASM artifacts (bytes and
  metadata), 666 old native entry/mode combinations (123 emitted C, 543
  rejection diagnostics), and six complete rebuilt old native packages
  (ELF, metadata, headers, license) were identical.
- Full test suite: 337 pass, three existing platform/asset skips, no
  failures. Eight new native/AST/IR/four-mode-WASM groups test exact fuel,
  budgets, source locations, maximum field/variant numbers, recursion and
  IEEE mixed payloads. Build and game/standalone WASM smoke pass.
- 100 independent seeded data cases each matched the native executable and
  ASan/UBSan recompiled executable; four also matched AST. 27 C helper
  wrong-handle/type/bounds/payload calls were rejected without changing
  existing stored data or budget. Nine sanitized guest traps plus all 13
  injected direct allocator failures returned errors with zero outstanding
  allocations in the wrapper. LeakSanitizer disabled on this restricted
  host; no global leak-absence claim.

To reproduce on Linux x64 after `npm run build`:

    python3 benchmarks/native-cli-data.py
    python3 scripts/check-native-data.py

## Isolate nominal-value storage

The same generated C17 program, compiler flags, input/report and budget were
used in an A/B control. The temporary per-object control kept the same
nominal handle table and exact type/tag/count semantics, replacing the shared
payload arena with individually allocated nonempty payloads. Both need
15,323,266 logical allocation bytes exactly; one byte less produces identical
failure and preceding output. Eleven alternating timed pairs and independent
output verification agree.

GNU linker instrumentation in separate untimed runs counted direct malloc
calls **84,480 → 118** (~716× fewer); the shared arena does use 16 additional
realloc calls (47 vs 31), with calloc unchanged. Median peak RSS
12,928 → 11,648 KiB on this specific fixture. Median wall 62.653 → 60.498 ms,
only five of eleven paired wins with noisy timings: **no reliable speedup
claim** for this isolated change. The demonstrated win is the dramatic
reduction in individual allocations while retaining identical semantics.

    python3 benchmarks/native-cli-data-arena.py

[Raw runs and exact allocation boundary](../benchmarks/native-cli-data-arena-linux-result.json).
