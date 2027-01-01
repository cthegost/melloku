# Melloku — development candidate (unreleased)

**Dev.20: native project workflow and atomic output.** A validated manifest can build a standalone executable, test its exact result alongside AST/WASM, and publish a new UTF-8 report only after the guest completes successfully. [Try the multi-module native project](docs/native-project-output.md). Older ABI and portable defaults are unchanged.

**Dev.19: native indexed collections.** The opt-in `cli-collections-v1` ABI implements existing nominal record vectors and insertion-order AVL maps, with exact capacity budgets and checked mutable aliases. [Indexed multi-module frame report](docs/native-cli-collections.md). No default or previous ABI changes.

**Dev.18: native nominal data.** The opt-in `cli-data-v1` ABI implements immutable nested records, payload-carrying enums and exhaustive match on the existing stream runtime. [Runnable multi-module frame audit](docs/native-cli-data.md). No old ABI/default changes.

**Dev.17: native file-based utilities.** The opt-in `cli-stream-v1` ABI implements bounded buffered reads from one host-granted regular file. [Build the frame-log report](docs/native-cli-stream.md), with strict Unicode, stable retained strings and no ambient file access. Previous native formats and defaults are unchanged.

**Dev.16: parse and format text in native tools.** The opt-in `cli-text-v2` ABI implements scalar-indexed slicing, substring search, concatenation and int/bool formatting. A [runnable log parser](docs/native-cli-text-v2.md) now analyzes actual fields. No default changes.

**Dev.15: compile a small text CLI to a standalone native executable.** The [frame audit](docs/native-cli-text.md) accepts a Unicode clip label and durations, checks the frame budget and reports slow or rejected samples. Linux x64 verified. This is a bounded literal/argument ABI, not a native implementation of the whole text and record library.

**Dev.14: projects that check, test and build from one manifest.** Run `node dist/src/cli.js project test examples/options-frame-report/melloku.json` to check a real two-module tool on AST and WASM. A project declares its exact source graph and builds a relocatable, reproducible runnable package. [Commands and limits](docs/project-workflow.md).

**Dev.13: practical CLI capabilities.** Explicit guest arguments after `--` via `io::arg_count` / `io::arg`; `--output FILE` stages budgeted print output with a bounded UTF-8 buffer and atomically publishes a new file without overwriting. The [filtered frame report](docs/cli-capabilities.md) works through source CLI and independent WASM packages. No ambient guest filesystem or native text/argument ABI.

**Dev.12: a bounded string-key record map.** `map<Clip>` preserves insertion order and uses a deterministic balanced index rather than a guest linear scan or an uncontrolled hash collision chain. Checked index/get/set and stable insertion slots work in AST/IR/portable WASM. The [indexed clip report](docs/record-maps.md) is verified against the previous vector report on identical inputs. No native map/text ABI or general generic system.

**Dev.11: typed growable collections.** `vec<Frame>` holds immutable records with checked get/set/push/pop/len, optional initial capacity, cumulative allocation accounting and the existing fuel/cancel contract. The two-module [grouped clip report](docs/record-vectors.md) processes an unknown number of CSV-like TSV groups without parallel arrays. AST/IR/portable WASM, not native AOT or a general generic type system.

**Dev.10: write a real streaming command-line tool.** Typed results now carry application records; `io::has_line()` distinguishes EOF from invalid input, `text::find` returns a Unicode scalar offset, and `--input FILE` grants bounded, buffered read access to a single file. Try `node dist/src/cli.js run examples/frame-report/main.mku --input examples/frame-report/frames.tsv`. Interpreted and portable WASM; C17 text apps are not supported. [Example, measurements and remaining gaps](docs/application-core.md).

**A small, statically typed programming language with checked integers, explicit resource limits, and more than one execution backend.**

**Dev.9:** a real, opt-in C17 native typed array entry ABI (MELLOKU_NATIVE_ABI=f64-array-v1, stock only). Exactly one f64_array input/output with checked private copies, bounded raw binary64 file runner and atomic new-file publication. Existing int entry ABI, native stock/S1 and WASM defaults are unchanged. Linux x64 verified; macOS targets are available build paths but this ABI has not been physically verified there; Windows remains unsupported. On matched full ROI files, native 4096 p50 1.212/0.754ms vs dev.8 WASM 2.559/1.570ms (9/10 paired wins), 32768 14.492/15.305 vs 28.771/28.231ms (9/10). Rust controls still faster on p50; direct JS results mixed; no language-wide or production-app speed claim. [Exact contract, example, verification and both final series](docs/native-bulk-lab11.md).

**Dev.8:** typed WASM result `callF64ArrayResult(name,input):Float64Array` for exactly one f64_array input and output, budgeted private copies in and out. Optional `buffer:'linear-wide'` uses a fixed 384 KiB private arena for bounded quiet workloads; prior defaults and ABI remain unchanged. The public fractional ROI batch at 1024 pairs measured 790.72→118.86 µs quiet p50 in one matched Lab09 series, with 6/7 paired wins (JS copied 64.09, Rust copied 13.36 µs; different generic budgets). No active/cold/default or real application speed claim. [Contract, limits and both experiment series](docs/ROI-BULK.md).
 
**Dev.7:** two further checked, opt-in WASM experiments: exact inline call depth and a guarded, proof-based bounded read-only reduction. No new syntax, no default/ABI change. In one matched quiet RMS4096 test the proved loop reached 7.17 µs p50 vs 5.95 µs for Rust private copy, retaining exact fuel and source errors. That is a narrow workload, not a language-wide win; active falls back, cold regresses, and two file-level series showed a noisier benefit. [Exact contract, limitations and full data](docs/WASM-PERFORMANCE.md).

**Dev.6:** three checked, opt-in WASM performance modes: structured control flow, exact inline fuel, and a private scoped binary64 buffer. Existing default codegen and language are unchanged. [Contracts, matched benchmarks, active/cold regressions, reproduction](docs/WASM-PERFORMANCE.md).

**Dev.5:** nominal tagged enum with unit/single primitive payload, statically exhaustive match and typed binding in AST/IR/WASM; try `node dist/src/cli.js wasm examples/enum-roi.mku`. Native enum graph rejected.

**Dev.4:** dense fixed-length typed `f64_array` and an opt-in single-call WASM numeric bridge with checked private buffer copy. Try `node dist/src/cli.js wasm examples/f64-array-rms.mku`. At dev.4 native rejected array graphs; dev.9 provides the separate explicit typed bulk ABI. The default native int ABI still rejects f64_array graphs.

**Dev.3:** nominal flat immutable structs, field access and typed constructors in AST/IR/WASM. Try `node dist/src/cli.js wasm examples/record-roi.mku`. Native rejects record graphs explicitly.

**Dev.1 type increment:** added distinct IEEE binary64 f64, explicit int conversions and typed numeric WASM host calls. Dev.2 additionally supports internal native f64 arithmetic with typed stack slots; public native ABI remains int and float formatting is rejected. Try `node dist/src/cli.js wasm examples/roi-overlap.mku`.

This is a source-available development candidate based on the published MIT-licensed v0.2.0. Not a stable release, general-purpose sandbox, or a published npm package. [Release downloads](https://github.com/cthegost/melloku/releases/tag/v0.2.0) [Russian quick start](README.ru.md) · [Language reference](docs/LANGUAGE.md) · [Detailed specification (Russian)](SPEC.md)

## Quick start (no dependency installation required)

Clone this repository or extract the source archive from the release, open its root, and use an existing Node.js installation. The archive includes JavaScript compiled from this exact source and has no external runtime dependencies. npm is needed only for convenient scripts. Node 24 LTS is recommended; the minimum tested runtime is Node 20 (now end of support). The npm manifest retains `private: true`; nothing is published on npm.

~~~sh
npm run melloku -- run examples/hello.mku
# Hello, Melloku!
npm run melloku -- run examples/checked-squares.mku
# 385
npm run melloku -- wasm examples/checked-squares.mku
# 385
npm run melloku -- check examples/checked-squares.mku
~~~

Or invoke the included CLI directly: node dist/src/cli.js run examples/hello.mku.

Agent/editor checks: `npm run --silent melloku -- check --json examples/hello.mku` returns one versioned result without running the program. See [the JSON contract](docs/CHECK-JSON.md).

A program starts at fn main():int. Source files are UTF-8. Use **.mku** for newly written programs; previous .vibe sources and exact import paths still work.

~~~melloku
fn sum_squares(n:int):int {
  if (n<0) { return 0; }
  let i=1;
  let total=0;
  while (i<=n) {
    total=total+i*i;
    i=i+1;
  }
  return total;
}
fn main():int { print(sum_squares(10)); return 0; }
~~~

Create a self-contained Node-hosted WebAssembly package (new output directory required):

~~~sh
npm run melloku -- build-wasm examples/checked-squares.mku demo-wasm
node demo-wasm/run.cjs
# 385
~~~

## What's included

- Static type checking for integers, binary64 floats, booleans, strings, fixed-length integer and binary64 arrays, and flat immutable nominal records (AST/IR/WASM).
- Functions, recursion, local variables, if/else, while, exact-path imports, input/output and Unicode scalar string functions.
- Arithmetic checks in the exactly representable signed range ±(2^53−1); errors for overflow and division by zero.
- AST interpreter (default), typed IR (experimental API), WebAssembly with a checked JavaScript host, and optional C17 AOT packages for a restricted computation subset.
- Execution budgets: source step fuel, logical allocations, output bytes, call depth, deadline and cancellation; these are language/runtime controls, **not an OS sandbox**.

The language supports acyclic nominal immutable structs and enums in AST/IR/WASM (nested since dev.10), but does not yet have native structs, arbitrary generic collections, generic enums, exceptions, arbitrary FFI, full native strings/input, or a full standard library. The desktop/game examples are not part of the compiler's platform support.

## Experimental native AOT

Native builds need an existing system C17 compiler and suitable SDK. There is no automatic toolchain installation, shell-flags injection, or cross-OS target. Use a new destination directory.

~~~sh
npm run melloku -- build-native examples/checked-squares.mku sum_squares demo-native
./demo-native/program run 10
# RESULT 385

MELLOKU_NATIVE_OPTIMIZATION=s1 npm run melloku -- build-native examples/checked-squares.mku sum_squares demo-native-s1
./demo-native-s1/program run 10
~~~

AOT defaults to **stock**; S1 is a separate opt-in optimization with checked static integer proofs and exact fuel accounting. With a deadline or cancel flag, the polled path is used. The default native int ABI accepts selected integer exports with int/bool/int_array and internal f64 computations. Dev.9 adds an explicit stock-only f64-array-v1 entry ABI, including safe binary64 file input/output for fixed arrays, not full-language strings/input or arbitrary FFI. New ABI usage and ownership/limits: [native bulk file contract](docs/native-bulk-lab11.md). Untrusted hand-written IR/C is outside the contract.

Tested native targets: macOS ARM64 (darwin-arm64), x86-64 on Apple Silicon via Rosetta (darwin-x64), and real Debian Linux x86-64 (linux-x64). This does **not** certify physical Intel Mac hardware, older OS versions, all Linux distributions, Windows, Linux ARM64, 32-bit x86, or desktops built using another host API. For the dev.9 bulk ABI specifically, only Linux x64 was executed. macOS build targets retain the existing target selection but are unverified for this ABI. Default target is the current Node architecture. On macOS an explicit other Mac architecture can be selected with MELLOKU_NATIVE_TARGET given an appropriate SDK. Linux uses system GCC and requires compatible runtime libraries. Cross-OS compilation is rejected. Built target.json includes target, mode, compiler argv/version, binary SHA256 and input hashes; it is not a signature.

## Backward compatibility

The npm run vibe script remains a **local** alias. We do not install a global vibe command. Old .vibe files, VIBE_* environment aliases, WASM ABI v1 imports vibe and exports vibe_*, and existing metered packages remain supported. New MELLOKU_* aliases work too. Conflicting old/new environment values are errors, never silently preferred. Older, pre-metering artifacts are intentionally rejected.

## Performance

Dev.9 full local file processing (read, decode, validation, private copy-in, checked compute, independent copy-out, atomic write and cleanup) was measured in two final paired series, not a microbenchmark. At 32768 ROI pairs, native 14.492/15.305 ms vs current WASM 28.771/28.231 ms, 9/10 paired wins (roughly 50%/46% lower). Audited exact-budget JS control also slower; direct copied JS comparative results mixed, Rust controls retain lower median p50. Active polling, cold process startup and noisy tails reported separately. [Both final series, scope and raw data](docs/native-bulk-lab11.md).

Dev.8 typed array result enables complete per-record ROI batch output, not merely a reduction. Lab08 and Lab09 use independent matched series: [full geometry measurements, capacity cutoff, active/cold regressions, raw data](docs/ROI-BULK.md). The wide arena is strictly opt-in; its fixed 384 KiB per instance and host fallback above capacity are intentional. Existing JS/Rust geometry is still faster.

Dev.7 experiments remain opt-in. Inline depth reduced quiet RMS4096 p50 by 51.3% in its own matched series, preserving active checks. The proved loop then reduced quiet RMS p50 by 95.27% in a separate matched series (151.60→7.17 µs; Rust private-copy control 5.95 µs, no general VM-budget contract). Do not combine independent series or generalize. Whole-file PCM16 quiet p50 fell 32.85% and 18.82% in two retained trials (10/14 paired worker wins, noisy p95); active/cold gains are not established. [Measured data, exact preconditions, fallback and reproducibility](docs/WASM-PERFORMANCE.md).

Dev.6 WASM experiments on the same dense audio RMS kernel yielded paired quiet p50 reductions of 14.1% (structured flow), 39.1% (inline fuel), and 54.1% (private buffer) at 4096 samples in **separate runs**. Do not multiply the ratios or compare absolute timings across runs. Active cancellation/deadline modes keep their checks and showed regressions in the latter two experiments. Cold startup did not convincingly improve. Rust and JS controls lack the full Melloku VM budget and remain faster in this workload. See [the full measurements and exact opt-in contract](docs/WASM-PERFORMANCE.md).

A historical matched test on a Mac M1 Pro used the same integer arithmetic kernel, input seeds, overflow checks and fuel budget for Melloku's previous VIBE S1, JavaScript and Rust controls. The original measurements and a reproduction harness are in [benchmarks/matched](benchmarks/matched/README.md).

A fresh RC strict rerun on that same arm64 class of hardware (30 paired processes × 7 timed samples after 3 warm-ups, 210 per mode) measured:

| Checked mode | p50 ms | p95 ms |
|---|---:|---:|
| Melloku native stock | 2.5965 | 2.7240 |
| Melloku native S1 (opt-in) | 1.4060 | 1.5050 |
| JavaScript control | 1.9970 | 2.0898 |
| Rust control | 1.4978 | 1.5824 |

In this one benchmark S1 was lower than Rust in 29/30 paired series. Active deadline/cancel polling is separate: S1 p50 34.341 ms vs Rust 21.831 ms (Rust faster). All 840 quiet and 84 polled checksums and 23 independent boundary cases passed. [Fresh raw results, methodology and caveats](benchmarks/rc-validation/README.md).

This one workload is not evidence that the whole language is generally faster than Rust or JavaScript; use current hardware and the included reproduction instructions before drawing conclusions.

## Build and test from source

Use the source ZIP (it includes package-lock.json; npm pack excludes lock files by convention) and an existing supported Node and npm. The release .tgz is a precompiled runtime package for an isolated local install, not a published npm package. The exact development dependency versions (TypeScript 7.0.2 and Node type definitions 26.6.11) are pinned by the lock file. No runtime third-party packages are bundled or required.

~~~sh
npm ci
npm run build
npm test
npm run smoke
# Optional real native smoke on a supported host with C17 compiler:
npm run smoke -- --native
~~~

The published v0.2.0 RC contained 168 regression-test definitions. Dev.9 contains 272 regression-test definitions; fresh Linux x64 full dev.9 verification passed 269, with three existing platform/asset skips and zero failures. The release-specific version assertion was updated in source and compiled test; runtime/implementation is byte-identical to Lab11. Seven typed-native focused tests, portable and native stock/S1 smoke, browser build/syntax and legacy compatibility passed. Two original 3D asset checks are skipped when the omitted third-party asset pack is absent; the Mac-only cross-target test is additionally skipped on Linux. No fake assets or fake passes. See [release notes](RELEASE_NOTES.md) for precise scope; physical macOS/Windows and browser GPU were not rerun.

An original asset-free Crystal Runner browser example can be built with npm run build:game after dev dependency installation. The tower defense rules/test modules are included as computation fixtures only: external models, full tower renderer, old app bundles, audio files, and website are excluded. There is no complete tower-defense app distribution.

## License and release status

This unreleased candidate uses the **[MIT + No Claude License, version 1.0](LICENSE)** for Melloku-owned code and documentation, copyright (c) 2026 cthegost. It is source-available, not OSI Open Source. The public v0.2.0 remains available under its original [MIT license](https://github.com/cthegost/melloku/blob/v0.2.0/LICENSE). Section 2 identifies the excluded parties and the independent-user exception; this is not a blanket prohibition on an independent developer choosing a particular editor or assistant. Third-party components remain subject to their own terms; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Previous release (not this candidate): [cthegost/melloku](https://github.com/cthegost/melloku), version v0.2.0. The manifest retains `private: true` to prevent accidental npm publishing. See [RELEASE-STATUS.md](RELEASE-STATUS.md), [security](SECURITY.md), and [contributing](CONTRIBUTING.md). No published npm package, registered trademark or distributed native binary is implied by this release.
