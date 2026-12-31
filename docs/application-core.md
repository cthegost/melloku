# A real program before a longer feature list (dev.10)

A frame-time report is a small example of a program one might actually port: untrusted rows arrive until EOF, valid and malformed rows have different domain types, and the final totals must match. The input is exported measurements, not live Lumina/video decoding. No claim is made about the speed of rendering or an entire application.

From the checkout (Node 20+), without downloading anything when using the checked-in CLI:

```sh
node dist/src/cli.js check --json examples/frame-report/main.mku
node dist/src/cli.js run examples/frame-report/main.mku --input examples/frame-report/frames.tsv
node dist/src/cli.js wasm examples/frame-report/main.mku --input examples/frame-report/frames.tsv
node dist/src/cli.js build-wasm examples/frame-report/main.mku ./frame-package
node ./frame-package/run.cjs --input examples/frame-report/frames.tsv
```

All three execution paths print `frames=3 rejected=3 slow=1 total_ms=60`. Name and duration are separated by a tab. No header. Integer durations from 0 to 600000 ms are accepted; more than 16 ms counts as slow. A final unterminated record is valid. An invalid row is counted and skipped, but malformed UTF-8 produces a source-located execution error. The imported model module defines `Row.Valid(Frame)`; a result carries checked data rather than a second parsing pass by the caller.

## What changed and where it stops

- The previous default reader issued a system call per byte. We kept that behaviour for interactive/shared stdin so running one command cannot swallow another command's input. Explicitly granting a regular file via `--input` permits a private 32 KiB buffer. No implicit directory access, guest file-open, or write primitive. Lookahead is idempotent and preserves the next line. Peeking shared stdin may read one byte; callers who peek then exit have explicitly consumed that byte. Reading a plain line never prefetches the next. At most 1 MiB per line, measured before stripping a CR on CRLF. LF alone is one empty row. A trailing bare CR remains part of the row. UTF-8 is strict and BOM is preserved. The host checks cancellation/deadlines around reads, but no synchronous runtime can interrupt a blocked interactive OS read before it returns.
- In the embedded JS API an existing callable reader still works unchanged. To expose EOF, attach a synchronous `hasLine():boolean` property to it. An omitted or broken capability is reported; thrown errors never mean normal EOF. Node's wasm runner remains self-contained when copied away from the source checkout.
- `text::find(haystack,needle)` returns a Unicode scalar index compatible with `string_slice`, not a UTF-16 or UTF-8 offset. Empty needle returns 0; missing returns -1. No Unicode normalisation. New built-ins are qualified, leaving user functions named `find` and `has_line` available. This is not a general namespace/import alias system.
- Immutable `struct` fields and single enum payloads can hold other nominal immutable records or enums. Typed constructors preserve declaration and argument order. The compiler checks the cross-file dependency graph and rejects recursive definitions and mutable array members. Runtime representation shares immutable child values, so no deep copy or hidden deep charge: allocating a child pays its existing fee, allocating the parent pays its own. No host array of records, automatic serialisation, generic Result, native text/record ABI or unchecked foreign calls.
- Bounded input buffering is **not** a bounded whole-process heap: WASM's current host handle table and logical allocation budget are per invocation. Very large jobs need a resettable streaming host API/handle lifetime work; limits are deliberately not raised by this feature.

## Benchmark and portability

See [raw timings, fixtures and controls](../benchmarks/frame-report-linux-result.json) and the [reproduction script](../benchmarks/frame-report.cjs). Run `node benchmarks/frame-report.cjs /path/to/verified/dev9` after building; supply RUSTC if it is not on PATH. The shared old/new benchmark sums line lengths with identical source and bytes, dev.9 using redirected stdin and dev.10 using an explicitly owned file. It measures the opt-in I/O path, not acceleration for all old code. The different full-app benchmark includes parsing, data types, errors, formatting and stdout. Fresh processes, rotated variants, one warm OS-cache pass and seven timed paired blocks; raw times reported, no guarantees. Byte-for-byte output checked each time. Ordinary Node and Rust controls do not emulate guest budgets or generic checked execution; JS reads the entire fixed test file and Rust streams. No native Melloku comparison on this app: it is not supported there. Tests ran on Linux x64; Mac and Windows were not run for this candidate.

Linux x64 / Node 24.24 / Rust 1.85.1, cold wall medians in milliseconds:

| 8192 rows | Before | After |
|---|---:|---:|
| Same fixed-count sum, AST CLI: dev.9 stdin → dev.10 file | 1011.4 | 358.0 |
| Same sum, WASM CLI: dev.9 stdin → dev.10 file | 1251.8 | 476.0 |

All seven paired 8192-row comparisons favored the opt-in file reader in both backends. On the 512-row fixed-count AST input it was effectively tied (269.4 vs 269.4 ms). On the separate new 8192-row report, the AST CLI took 692.4 ms, compiling WASM CLI 579.2 ms, prebuilt WASM package 528.0 ms, direct Node 312.7 ms and the prebuilt Rust control 7.4 ms. This result supports the specific file I/O optimisation, **not** rewriting a Node/Rust program for speed.

## Which gaps block the next real ports?

| Porting need | Current result | Next acceptance test |
|---|---|---|
| Small stream transformation | Real report now runs from source and packaged WASM | Port another real log or CSV format including quoted fields and invalid rows; compare output to reference |
| Application data | Acyclic nominal composition and exhaustive results | Bounded growable collection of typed records with clear allocation/copy rules; group rows by clip without parallel arrays |
| Errors and host I/O | Domain errors explicit; host errors trap with locations; one read capability and stdout | Checked command-line arguments and explicit output capability with filesystem error results |
| Reusable libraries and tools | Exact relative imports, type checker with JSON diagnostics, WASM packaging | Module-scoped names/private exports, a package manifest and one-command project test runner |
| Native app port | Integer/float numerical kernels, selected typed bulk entry only | Versioned native text/record boundary, same output/error/fuel across native and WASM before recommending native rewrites |
| Broader use | No generic collections, stable FFI or full desktop SDK; measured example only | Port a genuine isolated user module on target hardware and compare correctness, time, peak memory and distribution cost |
