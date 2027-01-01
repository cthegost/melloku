# dev.20: native projects and atomic output

- Manifest project build-native and test-native use the separately versioned cli-output-v1 ABI. Explicit --output-file grants bounded staged UTF-8 publication only on success, without replacing an existing target. [Workflow, limits and readiness plan](docs/native-project-output.md).

# dev.19: native record collections

- Separate cli-collections-v1 ABI extends native data/stream with checked mutable vec<Record> and map<Record>, exact growth and entry budget, deterministic insertion-order AVL indexing and UTF-16 lexical keys. [Example, contract and remaining gaps](docs/native-cli-collections.md).

# dev.18: native immutable nominal values

- Separate cli-data-v1 ABI extends previous stream ABI with typed records, nested enum payloads and exhaustive match, exact logical charges and compact immutable payload storage. [Example and limits](docs/native-cli-data.md).

# dev.17: bounded native file input

- Separate cli-stream-v1 ABI extends existing text operations with checked read_line and lookahead over an explicitly granted regular file. Buffered input is bounded; retained immutable lines use a per-run arena. [Tool, runtime contract and remaining gaps](docs/native-cli-stream.md).

# dev.16: native text processing

- A separate cli-text-v2 ABI can slice, find, concatenate and format checked int/bool values. The previous ABI still rejects unsupported operations. See [the runnable tool, reuse strategy and remaining language gaps](docs/native-cli-text-v2.md).

# dev.15: bounded native text CLI

- Opt in to a standalone argument-driven native executable with checked Unicode, numeric parsing, and budgeted output. The frame audit example, tests, and matched build/run measurements are in [the ABI guide](docs/native-cli-text.md). Existing native entry formats are unchanged.

# dev.14: explicit project workflow

- One manifest for checking a declared import graph, running deterministic dual-backend tests and building a standalone WASM package. Existing file CLI, project code license and native ABI are unchanged. [Details, caps, reproducibility and benchmark](docs/project-workflow.md).

# dev.13: explicit CLI arguments and atomic output capability

- Guest arguments only after --, validated bounded immutable snapshot, checked retrieval with exact string allocation; opt-in argument WASM imports.
- Host-selected --output FILE sends the existing budgeted print stream to a bounded 32 KiB UTF-8 staging buffer, syncs file data and commits via exclusive hard link; no overwrite, no guest file-open, trap/cancel cleanup.
- Verified filtered multi-module frame report and independent WASM runner. [Contract, limits, usage and measured I/O](docs/cli-capabilities.md). Native text/argument ABI not added.

# dev.12: deterministic indexed record maps

- String-key `map<Record>` with first-seen stable slots, bounded AVL lookup/insert and exact immutable nominal values. Caps on key length and distinct entries; cumulative logical entry charge. No deletion, map equality, mutable nested fields or native map exports.
- Indexed frame report preserves the previous output and bucket structure. [Matched cold CLI/portable measurements, exact fuel audit and portability limits](docs/record-maps.md).

# dev.11: bounded record vectors and grouped report

- Contextual `vec<Record>` type, `vec::new<Record>(optional_capacity)`, len/get/set/push/pop, mutable vector aliasing with immutable nominal values. Capacity bounded at 1,000,000; geometric growth paid cumulatively, no unchecked host handle escape.
- Grouped multi-module frame-time report with exact output across interpreted, WASM and packaged WASM executions; direct Node/Rust controls and exact capacity-budget tests. [Contract, limits and benchmark](docs/record-vectors.md). No native text/record-vector support.

# dev.10: streaming CLI programs and structured results

- Buffered opt-in file input with bounded lookahead and unchanged shared-stdin behaviour. Unicode scalar-aware substring search. Acyclic, immutable record/enum nesting across modules.
- New two-module frame report; interpreted, compiled WASM and independent portable WASM command all exercised. Does not add native text, generic collections, a package registry or a release. See [application readiness and limitations](docs/application-core.md).

# dev.9: Explicit native typed array file ABI (Lab11)

- New opt-in MELLOKU_NATIVE_ABI=f64-array-v1 (stock only), exact f64_array → f64_array entry and internal checked f64 arrays from original typed Melloku IR, not handwritten C geometry. Default native int-v1, existing stock/S1 emission, old runtimes and WASM defaults unchanged.
- Private copied ingress/result, same logical 16+8×N allocations, 8×N binary output bytes jointly with text, exact fuel/depth/source-located checks; active deadlines/cancel retain polling. Bounded regular raw binary64 file runner, optional ROI schema validation, complete new output file publication without overwrite, no OS sandbox/durable sync claim. Linux x64 executed; macOS build targets remain but bulk ABI unverified, Windows unsupported.
- Two final corrected matched whole-file series: native 4096 ROI 1.212/0.754 ms vs current WASM 2.559/1.570 (9/10 paired wins), 32768 14.492/15.305 vs 28.771/28.231 (9/10). Fixed kernel audited exact fuel/alloc/output JS control slower; optimized direct copied JS mixed, Rust controls faster by median. No universal speed claim, no production app rewrite. 14,653,440 full result values + 368,640 cold exact bytes, 10 matched audits. Initial diagnostic raw kept separately in QA; final fair direct controls and raw data [contract and both final runs](docs/native-bulk-lab11.md).
- Fresh Linux x64 dev.9 verification 269 PASS /272, 3 previous skip, zero failures; 7/7 typed-native-focused tests, portable/native stock/S1 smoke, browser bundle build/syntax. 960 old WASM artifacts exact bytes and metadata, 60 prior native stock/S1 C artifacts and 34 rejection diagnostics exact, 4 real old native packages source/headers/ELF/metadata byte-exact. Additional actual program ASan/UBSan 5/5 without LSan (cloud ptrace prevented leak testing). Version/lock/test assertion updated, no dependencies changed; source-only, no binary or npm publication.

# dev.8: Typed array result and bounded wide private WASM arena

- `callF64ArrayResult` accepts exact f64_array → f64_array signatures, validates scoped result handles, returns an independent copy, charges input/guest/result allocation and binary output bytes in the original shared output budget. Guest alias semantics, checked indices, exact integer/f64 semantics, cancellation and reentrant call guard remain.
- Optional `buffer:'linear-wide'` (six fixed pages, 384 KiB per instance) enables checked direct read/write for two disjoint private slots. Bound: 40956 input f64 values and 8192 values in first guest array; 5119 packed ROI supported, 5120 falls back. No default or old bytecode/metadata change.
- Public anonymized fractional ROI batch example, complete per-record bitwise outputs. Lab08 one-call bulk improved quiet 1023 ROI 2401.24→128.08 µs vs scalar VM (7/7); Lab09 final paired quiet 1024 790.72→118.86 (6/7), 4096 3686.92→1138.44 (7/7). Distinct runs, no compounded comparisons. JS/Rust copied controls remain faster; active/cold/oversized/default/app replacement NO-GO. [Exact contract and both series](docs/ROI-BULK.md).
- Fresh Linux x64 dev.8: 262 PASS /265, three existing platform/asset skips, zero failures; portable/native stock/S1 smoke and browser build/syntax. Exact 640 previous artifacts and runtime results compared with Lab08; current implementation matches verified Lab09. Version metadata and migration test updated, no dependencies changed.

# dev.7: Exact inline call depth and conservative guarded pure-loop proof

- Two further WASM opt-in modes, retaining the exact original checked/default behavior. Inline call depth uses the same limit and source-located errors. The proved loop accepts only a restricted no-effect/no-trap bounded read-only shape and runtime guards (incl exact full fuel); otherwise executes the unchanged checked loop. Active polling and existing checked integer/IEEE runtime semantics retained.
- In a paired quiet RMS4096 series proved 7.173 µs p50 vs checked 151.601 and Rust private-copy 5.953 µs. No language-wide claim; Rust/JS controls lack generic VM budget, p95 remains noisy, active falls back and cold regresses. Two separate PCM16 file-level trials, both retained: quiet p50 −32.85% and −18.82% (10/14 paired wins), active tail no-go. [Contract, raw paired measurements, reproduction](docs/WASM-PERFORMANCE.md).
- Dev.7 version metadata and lock/test assertion updated; no runtime dependency change. Fresh Linux x64 246 PASS /249 test definitions, three historical platform/asset skips, zero failures; portable, native stock/S1 and browser build/syntax. Nine old dev.6 default artifacts and all 32 Lab07 mode combinations per fixture byte-identical.

# dev.6: Checked opt-in WASM performance candidates

- Conservative structured control lowering with per-function fallback. Exact source steps and checked operations remain.
- Optional inline i64 fuel and optional private scoped f64 bulk input in fixed 64KiB memory, old default host paths and bytecode preserved. Active deadline/cancel keeps prior checks and is not an optimization target for these builds.
- Paired tests at 4096 RMS samples: 14.1%, 39.1%, 54.1% quiet p50 decreases in independent experiment series, not one compounded result; active/cold regressions and Rust/JS controls disclosed. See [contract and data](docs/WASM-PERFORMANCE.md).
- Verified fresh Linux x64 dev.6: 230 PASS / 233 test definitions, three historical platform/asset skips, zero failures. Updated only the release-specific version assertion in test source and compiled JS from the code-identical Lab05 implementation. 22/22 targeted groups, portable, native stock/S1 and browser build/syntax; prior nine programs byte-identical in default dev.5 and all eight Lab05 mode combinations.

# dev.5: Nominal tagged enum + exhaustive match

- Unit or single primitive payload variants; contextual enum/match syntax, static nominal membership and exhaustive arm checking.
- AST/IR/WASM with exactly-once scrutinee, arm scope, original metering, immutable values, budgeted allocations and invocation-local handles.
- User-defined Option/Result-like types; generic types and native enum graph explicitly unsupported.

# dev.4: Typed dense floating arrays

- Fixed-length f64_array with typed mutable guest reference semantics, checked indexing and original allocation limits.
- Explicit single-entry callF64Array host bridge with non-shared private Float64Array snapshot and one execution budget; numeric result only.
- AST/IR/WASM supported; native f64_array graph explicitly unsupported; previous scalar/record ABI unaffected.

# dev.3: Nominal immutable records

- Flat struct declarations, typed positional constructors, field access and value semantics in AST/IR/WASM.
- Explicit logical allocation charge, invocation-local handles, immutable aliasing, existing integer/numeric host ABI.
- Native selected record graph explicitly unsupported; native numeric dev.2 unchanged.

# dev.2: Native internal f64 (experimental)

- Typed stack/local layout in native graphs containing floats; exact literals, strict floating operations and explicit checked conversions.
- Legacy int native entry, stock/S1 for pure integer graphs; S1 falls back to stock when floats are present.
- Public f64 native ABI and float output formatting still unsupported; explicit diagnostics rather than coercion.

# dev.1: Experimental floating-point type

- Static `f64` type with binary64 semantics and explicit checked conversion, AST/IR/WASM.
- Native reachable f64 rejected before compilation; original int ABI remains supported.
- Typed numeric WASM calls, original integer host and legacy artifacts remain compatible.

# Unreleased changes

- Opt-in versioned JSON diagnostics for the existing checker, with no change to default frontend or runtime semantics.
- Project-owned code in this candidate is source-available under MITNC-1.0; the already published v0.2.0 remains MIT. No new release or registry package has been published.

## Melloku 0.2.0 pre-release notes (historical)

- Public-facing name Melloku; preferred file extension .mku. Legacy .vibe, local vibe CLI, VIBE_* environment names and WASM ABI v1 retained.
- Checked arithmetic/limits (P0/P1), static types, AST/IR/WASM. Experimental native C17 AOT: macOS arm64, macOS x64 via actual Rosetta, real Linux x64. Stock default, S1 opt-in (safe-int range proofs and exact fuel); no Windows/IA32 native guarantee.
- This lean export removes third-party models and full tower renderer/app/site, dependency payloads, private repository metadata and build dumps. A small original checked-squares demo works with AST, WASM and native subset. Crystal Runner source is included without external media. The two asset checks skip only when no GLB model pack is included; other test definitions remain.
- No universal Rust/JavaScript speed claim. See matched benchmark evidence.
- First GitHub source pre-release, MIT License for Melloku project code (copyright (c) 2026 cthegost). The npm package is private and unpublished.

## Verified source and runtime scope

| Stage | Result |
|---|---|
| Original private Melloku project | Mac full 168/168 and real Linux 167/168 (one platform-only skip) before lean export |
| Mac ARM64, existing Node 24.16.0 | Clean local source build with exact existing TypeScript 7.0.2, 166/168 runtime tests, two explicit omitted-model skips, zero failures |
| macOS x64 via real Rosetta, existing Node 20.11.1 | 166/168 runtime tests, two explicit omitted-model skips, zero failures |
| Linux x86-64 Debian 13.7 Node 24.24.0, provided compiled runtime | 165/168 tests, two asset skips + one Mac-only cross-target skip, zero failures |

Portable demo and native stock/S1 smoke on Mac arm64 and Rosetta x64 passed. Linux portable and native stock/S1 smoke passed, and local npm aliases worked with both file extensions. Independent clean Linux TypeScript source compilation remains **unverified**: one isolated lockfile installation failed because the package registry host could not resolve (EAI_AGAIN); no retry/install/update performed. Mac source compilation was independently tested. The downloadable runtime tarball has been tested by local offline installation on Mac and Linux. Verify release asset SHA-256 values using SHA256SUMS.txt. The release archive contains no node_modules, toolchain, native binaries, media assets or .git history. This release supplies source and precompiled JavaScript, not native binaries or an npm registry install.

Fresh RC matched performance measurement: quiet p50/p95 S1 1.4060/1.5050 ms vs checked Rust 1.4978/1.5824 ms on one checked kernel (29/30 paired series). Active polling p50 S1 34.341 ms vs Rust 21.831 ms: Rust faster. [Raw measurements](benchmarks/rc-validation/README.md), no universal speed claim.
