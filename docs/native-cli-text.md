# A bounded native CLI that accepts text (dev.15)

Build a small tool once and run it without Node on the matching target.
This opt-in path uses stock C17 code generation; it does not change Melloku
syntax, existing numeric packages, or the default native ABI.

    MELLOKU_NATIVE_ABI=cli-text-v1 node dist/src/cli.js build-native examples/argv-frame-audit.mku main /tmp/mku-frame-audit
    /tmp/mku-frame-audit/program run -- 16 "🎬 Сцена А" 12 23 пропуск 17 9

Use a fresh destination. The input is a threshold in milliseconds, a clip label,
and measured frame durations. The example prints four accepted frames, two
slow frames, a peak of 23 ms, an integer mean of 15 ms, one skipped frame and
a recommendation to investigate slow frames. It does not open a file.
For the same text report on the interpreted or portable backend:

    node dist/src/cli.js run  examples/argv-frame-audit.mku -- 16 "🎬 Сцена А" 12 23 пропуск 17 9
    node dist/src/cli.js wasm examples/argv-frame-audit.mku -- 16 "🎬 Сцена А" 12 23 пропуск 17 9

## Contract

- The selected export takes no formal parameters and returns int. Only print
  writes to stdout. As with the source CLI, a successful run exits 0 and does
  not print the returned integer. A guest trap exits nonzero and includes
  its source location. The old int-native RESULT/bench protocol is unchanged.
- Launch syntax: `program run [--fuel N] [--allocation N] [--output N]
  [--timeout-ms N] [--cancel] -- [ARGS...]`. The separator is required, even
  with no arguments. Everything after it is guest data. Here `--output` means
  a **byte budget**, not a destination path. The default limits match stock
  native. Target selection and compiler flags are unchanged.
- At most 128 arguments totaling 65,536 bytes of valid scalar UTF-8. Invalid
  UTF-8 is refused before guest entry. OS argv cannot carry embedded NUL;
  literals and print are length-delimited and can contain NUL. Escaping
  user-supplied values is the caller's job when constructing shell commands.
- Literals and arguments are immutable. They pass through locals, calls and
  returns as opaque indices. A private argument snapshot and literal metadata
  retain byte length, scalar count and UTF-16 length. Equality compares bytes;
  no interning or Unicode normalization is assumed. `string_length` counts
  scalars. Each `io::arg(i)` costs exactly `16 + 2 * UTF16_units` of logical
  allocation, even for repeated reads. UTF-8 output plus newline is charged
  before the first byte of a line is written. As on the other engines, text
  written before a later failing print is not rolled back.
- Supports `io::arg_count`, `io::arg`, `string_length`, `==`, `!=`,
  `print` (strings, ints and bools), `is_int`, and `parse_int`. Parsing
  accepts optional minus and ASCII digits, checks syntax before the safe
  integer range and canonicalizes negative zero. Existing stock scalar
  helpers and int arrays still work. No raw pointer or ambient file, network,
  environment or stdin capability is added.
- This is **not** a general-purpose native string heap. Concatenation, slicing,
  find, number-to-string, records, enums, maps, vectors, file reports and
  non-stock optimizations are not supported here. The compiler rejects them
  before creating a package. Use AST/WASM for those programs. Project build
  continues to produce a WASM package; build-native is a separate command.
- Linux x64 tested; no physical macOS/Windows results for this change.
  Windows is not an existing native target. No binary distribution or tag.

## What was measured

[One reproducible Linux result](../benchmarks/native-cli-text-linux-result.json):
128 command-line arguments; the full UTF-8 report (114 accepted, 75 slow, 8
skipped, 4 rejected) compared with independent expected output on every sample.
Both formats are already built. On this host the dev.14 portable package
needed **150.387 ms** median from process spawn to exit; dev.15 native needed
**5.019 ms** (13/13 alternating pairs). A single build measured 339.054 ms
for portable and 734.705 ms for native. Run:

    node benchmarks/native-cli-text.cjs /path/to/clean/dev14

This is a short-lived CLI: avoiding Node startup is part of the observed gain.
It does not establish a faster parser than Rust, Blood, or warm WASM.
Build times and cold process medians are host-dependent. For larger pipelines
the next question is measured streaming/text ownership, not more speed claims.

## Compatibility evidence

On Linux x64, 24 existing example/benchmark entry graphs generated identical
AST and IR and identical execution outcomes on dev.14 and dev.15. All 2,304
old WASM artifacts (24 entries, 96 option combinations each) matched both
bytes and metadata. Across 213 legacy native entry/mode combinations, all 75
accepted C outputs matched byte-for-byte; the 138 rejected combinations
produced the same diagnostic. Three rebuilt executables (stock int, S1 int,
and bulk f64) were byte-identical with the same compiler.
