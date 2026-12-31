# A parameterised command-line tool with explicit output (dev.13)

The record/enum/vector/map report examples can now receive custom arguments and produce an actual saved report. The host grants exactly the chosen input file and optional output destination. Guest strings cannot grant further file or environment access.

## Try it

From the checkout:

```sh
node dist/src/cli.js run examples/options-frame-report/main.mku --input examples/options-frame-report/frames.tsv -- 20 "🎥 тест"
node dist/src/cli.js wasm examples/options-frame-report/main.mku --input examples/options-frame-report/frames.tsv --output report.tsv -- 20 "🎥 тест"
node dist/src/cli.js build-wasm examples/options-frame-report/main.mku ./report-package
node ./report-package/run.cjs --output other-report.tsv --input examples/options-frame-report/frames.tsv -- 20 "🎥 тест"
```

The optional first guest argument is the integer timing threshold (default 16 ms); additional arguments are exact clip names to include. Empty selection includes all clips. The checked integer parser rejects malformed thresholds, and names are subject to the map key bound. The selected example prints or saves exactly:

```text
threshold_ms=20
🎥 тест	2	1	32
rejected=3
skipped=3
```

The second through fourth columns are valid frames, frames exceeding the threshold, and total milliseconds. Malformed input rows are counted before applying the selection. Valid unselected rows are counted as skipped. This is a report of supplied timings, not a video decoder, and names/thresholds are synthetic. To rerun with a file destination, choose a **new output path** or move the previous report yourself.

## Host argument contract

- Source CLI `run FILE` / `wasm FILE` and the independent portable runner accept --input and --output in either order (each at most once), then an optional first -- followed by arbitrary guest strings. Every token after that separator is data, including an option-looking string, an empty string, another --, or a filename. Unknown pre-separator flags and a missing path (including a bare host flag where the path is required) are rejected; use an explicit relative path such as ./--input for a file actually named like a flag. the old portable runner used to ignore undocumented stray positional tokens, which are now rejected rather than silently discarded.
- `io::arg_count():int` is zero without explicit arguments. `io::arg(index:int):string` uses zero-based checked indexing and reports a source-located error on missing or negative index. Maximum 128 arguments and 65,536 bytes of UTF-8 total, using valid Unicode scalar sequences. The validation applies to decoded host strings; command-line byte-to-string decoding itself follows Node/OS argv behaviour. The embedding API rejects unpaired surrogates. No implicit script name, environment, paths, or OS argument access.
- Embedded AST/IR hosts may pass an optional argument array as the third parameter of standardLibrary; createWasmRuntime/runWasm accept it as the fifth optional parameter. The host validates and copies to an immutable snapshot. Argument lookup charges the existing per-read logical string allocation, including repeated calls; count is a checked numeric operation. Old hosts which pass neither array nor arguments behave as before on old programs. Optional versioned imports are appended only to programs using argument functions. Native AOT rejects these guest argument functions (its separate experimental numeric entry ABI is unchanged).

## Explicit atomic output

- With no --output, the existing print stream goes to stdout and errors go to stderr (including any earlier printed lines before a trap). With --output, stdout is silent for program output; the same print operations and UTF-8 byte budget apply to the staged file. The guest does not see or choose the destination path. Source compilation errors, invalid arguments/input, runtime traps, fuel/allocation/output limits and cancellation/deadline before publication do not publish partial output.
- Host resolves the user-supplied parent directory, checks existing final targets including dangling symlinks, creates a private randomly named sibling staging directory and an exclusive regular file (mode 0600 on POSIX), and encodes into a 32 KiB reusable buffer. The encoder cannot split surrogate pairs and handles partial writes. The guest's existing budget checks each print; host cancellation/deadline also guards file flush and commit. Data is fsynced, then file/parent/staging identities checked.
- The commit is an exclusive, same-filesystem hard link: if another process creates a final file, directory or symlink before the link, the publish fails instead of replacing it. The private link and directory are removed afterwards. No rename/copy overwrite fallback. Unsupported filesystems fail safely. If cleanup itself fails following a committed publication, that failure is reported as such, rather than claiming the report was never published.
- This is atomic visibility/no-overwrite, **not** a durable multi-file transaction or OS sandbox. No directory fsync guarantee. A hard kill, machine crash or filesystem failure can leave private staging; normal language errors and cancellation clean up. Output directory is trusted, selected by the host; parent symlinks are resolved before staging and identities rechecked, but hostile replacement of ancestors by a same-OS-user process cannot be fully excluded with Node pathname APIs. Linux x64 tested; physical Mac/Windows filesystems unverified. Hard links must be supported. No permission/ACL guarantee for non-POSIX filesystems.
- A normal guest return value (as before, ignored by the CLI shell status) is not a trap; only exceptions/limits/cancel suppress commit. This increment does not change semantics of main's integer return. Applications needing failure statuses should be designed with a separately versioned exit-code policy rather than silently changing old programs.

## Fair output measurement

[Reproduce](../benchmarks/atomic-output.cjs) the same Unicode lines and actual file write-call counts with fsync in both paths. The old per-line control writes directly to an exclusively created final file; the buffered candidate additionally stages and links without overwrite. The cold application benchmark runs the exact old dev.12 indexed-report source and fixture in both versions, verifies WASM artifacts and stdout bytes, redirects the old stdout to an exclusively created file (parent fsync), and uses the new --output capability with fsync and atomic commit. It includes startup, compilation/runner loading, parsing/grouping and filesystem time. See [raw samples and hashes](../benchmarks/atomic-output-linux-result.json). These are file-output measurements, not a blanket speed or hardware claim.

Linux x64 / Node v24.24.0, final measured results. The component wrote 684,000 identical bytes across 12,000 Unicode lines; per-line sync control used 12,000 actual write calls vs 21 with staging buffer. Median 18.35 → 6.00 ms, 11/11 paired wins. Both paths fsync the data; only new path atomically links the final name.
 
| Same application/fixture | Old CLI stdout → atomic file ms | Old portable stdout → atomic file ms |
|---|---:|---:|
| 512 grouped output rows | 228.2 → 196.5 (4/7) | 210.8 → 203.6 (4/7) |
| 8,192 grouped output rows | 451.2 → 409.7 (5/7) | 341.6 → 302.1 (5/7) |

Cold whole-process timings are variable; small fixtures do not establish a universal improvement. The specific bounded buffering reduces system calls substantially, while the new capability also gives atomic no-overwrite publication. Raw samples are linked above.

## Practical next acceptance gate

A small real application can now receive input, explicit options, validate and aggregate into typed records, and produce a safely committed output file. Remaining high-priority usage work:

1. Local project manifest with declared entry, deterministic exact imports, bounded path resolution, reproducible dependency hashes and separate private/exported module names. Preserve old flat mode until explicitly migrated; no ambient dependency network installs.
2. One-command project tests, declared test discovery and source-located failures; build artifacts should record source/dependency fingerprints and stable language/runtime compatibility.
3. Separately versioned native text/record/container/argument ABI with the same fuel, memory/output, ownership and cancellation contracts; test different platforms before suggesting rewrites.
4. Broader standard library, generic types, real desktop integration and stable package distribution remain later milestones. This candidate is not yet a full systems-language SDK.
