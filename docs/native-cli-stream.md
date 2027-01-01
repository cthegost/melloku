# A native tool with one explicit input file (dev.17)

Build the same checked source into a native executable; it needs no Node
runtime when launched on its matching target.

    printf 'Камера🎬=25\nעברית=12\n街角=skip\nbad-record' > /tmp/frames.txt
    MELLOKU_NATIVE_ABI=cli-stream-v1 node dist/src/cli.js build-native examples/stream-frame-summary.mku main /tmp/mku-stream
    /tmp/mku-stream/program run --input /tmp/frames.txt -- 16

Use a fresh output directory. With the four example records, the report is:

    frame audit
    accepted=2;slow=1;skipped=1;rejected=1
    mean_ms=18

The same guest program runs on the existing portable paths:

    node dist/src/cli.js run examples/stream-frame-summary.mku --input /tmp/frames.txt -- 16
    node dist/src/cli.js build-wasm examples/stream-frame-summary.mku /tmp/mku-portable
    node /tmp/mku-portable/run.cjs --input /tmp/frames.txt -- 16

## Capability and compatibility contract

- This separately versioned, opt-in **stock C17 ABI** extends
  [cli-text-v2](native-cli-text-v2.md) with `read_line()` and
  `io::has_line()`, with the same checked type signatures as AST/WASM.
  Numeric/default, S1, binary64 file ABI and both older CLI text ABIs are
  unchanged. The public entry is still `() -> int`.
- One host-only `--input FILE`, before mandatory `--` separating guest
  arguments. A duplicate or missing option value is rejected. Guest text,
  including an argument named "--input", never grants another capability.
  No guest path lookup, file-opening builtin, ambient stdin, arbitrary
  descriptors, writes to files, network access, or subprocess support.
  Without a grant the reader traps with Input is unavailable; lookahead
  traps with Input lookahead unavailable. The older portable CLI's default
  interactive stdin behavior is intentionally not added here.
- Only a regular file, opened read-only, nonblocking and close-on-exec;
  file type rechecked on the actual descriptor. A known FIFO, device,
  directory or missing path fails before guest execution. Like the
  portable API, a caller-selected symlink may resolve to a regular file.
  A supplied path hierarchy and filesystem are **trusted host inputs**;
  this is not an OS-level sandbox against an adversarial same-user
  replacement of path components or a malicious filesystem.
- Cap: **64 MiB total raw input bytes**. An initially oversized file is
  rejected before guest entry; a file that grows during the run cannot
  bypass the read cap (at most one extra sentinel byte is read to detect
  excess, and its content never reaches the guest). There is no snapshot
  or concurrent-writer consistency guarantee. No whole-file preload.
  A bounded 32 KiB ingress buffer and a geometrically grown at-most-1 MiB
  line assembly buffer handle cross-block records.
- Up to **1 MiB raw bytes per line before LF**; CR immediately before LF
  is stripped, and that CR counts toward the limit. CR at unterminated EOF
  stays. Empty lines are valid input; a final LF does not create an extra
  empty record. UTF-8 is strict scalar Unicode: invalid sequences,
  surrogates, overlong encodings and truncated multibyte tails trap.
  BOM and embedded NUL are preserved rather than silently removed.
- Lookahead is idempotent and indicates available bytes, not whether the
  next line is valid. Invalid UTF-8 or an oversized line fails at the
  attempted read, not at lookahead. EOF is sticky; reading after it traps.
  I/O errors never become false/EOF. Normal close/cleanup occurs on both
  return and language error, including failures during allocation.
- Existing CLI fuel, allocation, output byte budget and cancellation/
  deadline flags apply. A read charges exactly 16 + 2 × UTF-16 code units,
  including empty lines. Unicode validation precedes the logical charge.
  Budget and error locations match portable execution for shared
  capabilities within the native input limits. Previously printed output
  is not rolled back; native atomic output-file capability is still absent.
- Poll before/after system reads, during Unicode validation/copying, and
  during guest operations. Kernel or filesystem blocking cannot be
  interrupted portably by those polls; this does not promise a hard
  real-time upper bound on I/O syscalls. Normal invocation deadline starts
  after validating and opening the host grant.
- Each completed nonempty line goes into an invocation-local immutable
  arena page, never into a reused mutable view. Earlier handles survive
  scratch growth, later reads and function returns. Arena page packing
  avoids per-line byte-buffer malloc. It does **not** make total guest memory
  constant: immutable handles and their backing remain until run exit,
  plus the v2 descriptor table. Logical allocation limits are cumulative
  guest resource charges, not exact resident memory caps or a garbage collector.
- Linux x64 verified. macOS build paths exist but no physical verification
  here; Windows native remains unavailable. No native release binaries,
  npm publication, or tag are produced in this increment.

## Next implementation gates

1. Native records and enums with exact existing allocation and checked
   value semantics, then bounded vectors and maps; validate the real
   multi-module grouped frame report, not a toy benchmark.
2. Native project package entry and explicit atomic output capability,
   including failure cleanup and same-filesystem no-overwrite.
3. Cross-platform validation (macOS and Windows), deterministic project
   dependencies, and a sustained typed data workload with measured peak
   memory. Improve lifetime management before proposing arbitrary app ports.
4. Compare actual modules against existing JS/Rust equivalents on matched
   semantics, including throughput, startup and copy/ownership policy.
   Keep the existing implementation where Melloku loses; no language-wide
   performance or production-readiness claim.

## Results (Linux x64, GCC 14.2, Node 24.24)

An independently generated test log has 32,768 records (2,995,206 bytes),
Unicode scene paths, invalid numbers and delimiters, mixed LF/CRLF and a final
unterminated line. A Python oracle, AST, packaged WASM, native and a separate
direct JS reader agree byte-for-byte on the report: 25,797 accepted, 14,113
slow, 1,650 skipped, 5,321 rejected, mean 19 ms. SHA-256 of stdout:
`2ba479bc39ab8b806170eaff4880876c48ff51d051603297bdfa1857807a73ae`.

| Path | Median wall ms | Median peak RSS KiB | Median first stdout ms |
| --- | ---: | ---: | ---: |
| AST + source compile | 470.644 | 51,656 | 140.389 |
| Packaged WASM + Node | 351.497 | 68,216 | 115.426 |
| Direct JS control + Node | 216.428 | 48,580 | 145.586 |
| Standalone native | 30.791 | 7,296 | 1.215 |

Two warmup series and nine rotating-order timed series; the native run is
faster than the direct JS and portable runs in each series. Wall time includes
process creation, runtime startup, file read, parse/report and exit, with warm
filesystem; first output is the introductory report header. Native and WASM
artifacts were already built. One build took 986.846 ms native vs 164.211 ms
portable. Direct JS has strict Unicode and file/line checks on this test
but does **not** implement the guest fuel/allocation/deadline contract;
this is not equivalent runtime isolation or pure engine throughput.
No Rust or Blood comparator compiler was available. No language-wide speed claim.
[Raw measurements](../benchmarks/native-cli-stream-linux-result.json).

Compatibility and validation:

- All 26 prior executable entry graphs plus five model-only admission failures
  matched AST, IR and execution results/errors. All 2,496 original WASM
  artifacts and metadata matched. 511 old native entry/mode combinations
  matched (104 generated C outputs, 407 rejections); five complete old native
  packages including ELF files, headers, license and metadata were identical.
- The full build/test suite has 329 passes and three existing platform/asset
  skips, no failures. Game build and standalone WASM smoke pass.
- 374 deterministic tests execute the real native CLI against an independent
  byte/Unicode oracle at chunk boundaries and malformed/oversize input,
  including retained previous-line handles. ASan/UBSan fd auditing checks
  14 launches including four injected read failures, plus three pre-entry
  invalid file grants. A harness increases a regular file after opening:
  exactly 64 MiB reaches EOF, 64 MiB+1 traps, both descriptors closed.
  LeakSanitizer is disabled on this restricted host; descriptor closure
  and memory bounds were checked, not global leak absence.

To reproduce on Linux x64 after `npm run build`:

    python3 benchmarks/native-cli-stream.py
    python3 scripts/check-native-stream-oracle.py
    python3 scripts/check-native-stream-fds.py

## Isolate the arena optimization

The same C17 executable, compiler flags, log and guest semantics were rebuilt
with only one change in the temporary control: materialize each nonempty
retained line separately instead of packing line bytes into immutable pages.
Both builds satisfy exactly the same 6,888,990 bytes of logical allocation;
one byte less produces identical failure and preceding output. Eleven
alternating pairs and an independent output oracle agreed.

The separate GNU linker instrumentation counted **32,781 → 104 direct malloc
calls** (~315× fewer); calloc/realloc counts were unchanged (1/15). Measured
median wall time was 28.372 ms arena vs 29.071 ms per-line, 7/11 wins, high
variation: **no reliable speedup claim** from this control. Median peak RSS
7,296 vs 7,680 KiB; the allocator-call count, not a general memory/throughput
superiority claim, is the demonstrated benefit.

    python3 benchmarks/native-cli-stream-arena.py

[Raw runs, identical budget boundary and allocation counts](../benchmarks/native-cli-stream-arena-linux-result.json).
