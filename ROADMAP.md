# Roadmap

**Native project gate (dev.20):** validated manifest build/test-native and explicitly granted atomic no-overwrite output; existing portable defaults remain. [Usable CLI workflow and concrete readiness roadmap](docs/native-project-output.md). Next: one real product component, physical/VM Windows & macOS evidence, separately versioned narrow typed native FFI, and lifetime/long-running workload design.

**Native collection gate (dev.19):** checked vec/map mutable aliases, exact capacity and entry budgets, insertion order and UTF-16 AVL comparison. [ABI and next acceptance criteria](docs/native-cli-collections.md). Next: native project entry and atomic output, cross-platform/run testing, lifetime and application ecosystem.

**Native value gate (dev.18):** checked immutable struct/enum and exhaustive match on native file CLI. Payload arena with small fixed-size typed slots. [ABI and next acceptance criteria](docs/native-cli-data.md). Next: native record vectors/maps, project output/packaging, cross-platform and lifetime tests.

**Native stream gate (dev.17):** explicitly granted bounded regular-file input, immutable retained lines and strict UTF-8. [Contract and next acceptance criteria](docs/native-cli-stream.md). Next: checked native records/enums, vectors/maps, project-native builds, atomic output and cross-platform validation.

**Native text gate (dev.16):** checked slicing/search/formatting and span reuse shipped as a separate opted-in ABI. Next: bounded native file/pipe input with strict Unicode and first-output/RSS measurements, then record/enum lowering, collections, project-native builds and cross-platform validation. [Acceptance criteria](docs/native-cli-text-v2.md).

**Native CLI gate (dev.15):** validated UTF-8 argv, immutable text, checked parsing and line output now work for standalone native tools. Next candidates are streaming input and aggregate ownership; select one using a real file-processing benchmark and parity tests. Local project check/test/build landed in dev.14. [What works today](docs/native-cli-text.md).

**Application gate (dev.13):** real parameterized frame reporting and explicit atomic text output now work in source CLI/portable WASM. Next: deterministic local project manifest, scoped module exports, project test discovery and reproducible dependency workflow. Native text/aggregate/argument ABI remains a separate compatibility gate. [Capability contracts and acceptance criteria](docs/cli-capabilities.md).

**Application gate (dev.12):** bounded string-key maps enable indexed grouping. See [the matched report and next project-tooling contracts](docs/record-maps.md). Next focus: bounded host arguments, atomic user-supplied output, reproducible local project manifest/exports, project tests. Native string/aggregate ABI requires a separate compatibility gate.

**Application gate (dev.11):** a typed growable collection and a real report with dynamic groups now pass on AST/IR/WASM; exercise ownership and allocation limits. Next: practical key/record lookup under the same budgets (linear grouping does not scale to arbitrary cardinality), checked host arguments/output and test/package workflows. Do not equate collection support with generic Rust-like types or native ABI completeness.

**Application gate (dev.10):** one working data-processing CLI with an explicitly granted input file, multi-file domain types and tests. Next priorities: a measured general collection for records, safe host argument and output-file APIs, module-scoped exports and a verifiable package/test workflow. Native strings/aggregates need a separately versioned ABI, not an implicit fallback. See [the audit](docs/application-core.md).

0.2.1-dev.9 is a development candidate, not a stable release. Current scope: typed AST, IR/WASM, checked integer subset AOT with stock and opt-in S1, macOS arm64/x64 and Linux x64 native target selection, backward compatibility with VIBE.

Dev.6 includes opt-in structured WASM control lowering, exact inline fuel and a bounded private f64 array buffer. Dev.7 adds exact inline call depth and a proof-guarded bounded read-only reduction. Narrow quiet RMS approaches a native control; both file-level repeats and active/cold costs are disclosed, no default switch. [Measurement details](docs/WASM-PERFORMANCE.md). Dev.8 adds a copied typed array result API, public packed fractional ROI batch and bounded opt-in six-page quiet arena. Real geometry benchmark still trails JS/Rust; prioritize proven strided loops or versioned native numeric/array ABI rather than arbitrary application rewrites. [Constraints and measured ROI results](docs/ROI-BULK.md).

Dev.9 adds the explicit stock native f64-array-v1 entry ABI and bounded file runner, Linux x64 verified, macOS untested, default unchanged. Full local ROI file processing improves over current WASM with the same checked resource semantics; Rust copied/budgeted controls stay faster and direct JS is mixed. Next validate a real component on target hardware and consider broader versioned native signatures/types, not automatic application rewrites. [Contract and both measured series](docs/native-bulk-lab11.md).

Next research / engineering tasks, not commitments:
- Expand native support to strings, input and real main; preserve exact Unicode, limits and diagnostics.
- Validate a real Windows x64 toolchain/runner with platform clock, cancellation, binary I/O and safe compiler launch. 32-bit targets remain out of current scope.
- Measure interruptible execution and memory without weakening safety; prioritize matched tests over broad performance claims.
- Expand language features: richer collections, user-defined structures, error handling, modules and host APIs.
- Cross-platform CI, package release verification, documentation, editor grammar (no VS Code plugin installed yet).

The asset-free Crystal Runner example is optional; tower-defense rules are included only as test fixtures. No generated game/application/site or third-party assets are released here.

## Practical language growth (sequenced experiments, not claims of support)

1. **f64 (dev.1 + dev.2)**: AST/IR/WASM, numeric host and typed native C17 internal slots under the existing int entry. Next: versioned numeric native ABI without replacing
   the existing run/bench runner. Disable FP contraction/fast math and reject
   unsupported formatting rather than making it differ silently.
2. **Value structs (dev.3)**: flat nominal immutable fields and constructors in AST/IR/WASM. Next: nested records, explicit native layout and versioned ABI, tagged enums with exhaustive match and user-defined Option/Result (dev.5, flat primitive payloads). Next generic/nested payloads and native layout before exceptions. No aliasing guesses.
3. **Typed collections (dev.4)**: fixed dense f64_array and explicit one-call copied input bridge with limits. Dev.8 adds budgeted independent typed array result transfer; no raw views. Dev.9 implements checked native f64 typed storage and narrow copied file ingress/output ABI. Next: broader versioned data layout and interop, then generic vectors/maps and ownership rules. Keep step limits and lifetime isolation.
4. **Native strings/I/O**: same UTF-8/Unicode rules and explicit allocation/output
   caps; filesystem/network/time via explicit host capabilities. No trusted pointer
   access from untrusted source.
5. **Explicit errors/Result**, module namespaces, visibility and deterministic
   dependency fingerprints, incremental checker. Existing relative imports stay.
6. **FFI**: explicit signatures, versioned data layout and ownership; build/package
   reproducibly for Linux/macOS, then actual Windows x64 tests. No UI toolkit rewrite.
   Compare a real component against original program output/side effects, latency,
   memory, cancellation and startup. Integrate only after a measured improvement
   or demonstrable correctness/development benefit on target hardware.
