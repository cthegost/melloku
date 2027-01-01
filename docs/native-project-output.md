# A native project from manifest to validated output (dev.20)

The project manifest is now a practical workflow for both portable WASM and
a standalone native executable. This example includes a two-module frame
report with nominal types, enums, vectors and a map. Its declared cases
cover Unicode, NUL in a line, BOM, errors and empty input.

    node dist/src/cli.js project check examples/native-project-report/melloku.json
    node dist/src/cli.js project test-native examples/native-project-report/melloku.json
    node dist/src/cli.js project build-native examples/native-project-report/melloku.json /tmp/mku-native-project
    printf 'Камера🎬=25\nעברית=12\nКамера🎬=17\nbad-record' > /tmp/frames.txt
    /tmp/mku-native-project/program run --input /tmp/frames.txt --output-file /tmp/frame-report.txt --
    cat /tmp/frame-report.txt

Use **fresh** destination directory and file. Node and the C toolchain are
needed to build; the built executable needs neither Node nor sources on the
verified matching Linux target. For the existing portable workflow:

    node dist/src/cli.js project test examples/native-project-report/melloku.json
    node dist/src/cli.js project build examples/native-project-report/melloku.json /tmp/mku-portable-project
    node /tmp/mku-portable-project/run.cjs --input /tmp/frames.txt --output /tmp/portable-report.txt --

## Project workflow contract

- Existing schemaVersion 1 manifest: exact project-relative entry/modules,
  declared cases, no ambient module discovery. Existing validated source
  graph, size/symlink/relative import checks and logical source identifiers
  remain. No new schema field or implicit dependency installation.
- `project build` still builds the pinned portable WASM format.
  `project build-native` explicitly selects stock **cli-output-v1** for
  the matching host native target (no ambient optimization/entry-target
  overrides from environment). Existing `build-native <file> <export>
  <directory>` also accepts opt-in MELLOKU_NATIVE_ABI=cli-output-v1.
  Build destination must be new. No release binary distribution or
  npm publication. C/header/body identity verified across manifest roots
  and declaration order on the tested host/compiler.
- `project test` still checks declared cases on AST and WASM. New
  `project test-native` additionally builds one temporary native package,
  feeds each declared input line via a private file, and compares exact
  UTF-8 stdout plus the exact safe integer result. Checks bounded existing
  project test fuel/allocation/output budgets, optional execution deadline
  and a hard child process timeout (max 30 s). No shell or ambient stdin,
  no output-file publication during tests; temporary package/input is
  removed on normal return/failure.
- Native `program case ... -- [ARGS...]` is explicit verification mode:
  success prints reserved `RESULT <decimal integer>\n` on stderr, separately
  from guest stdout; a trap is nonzero and carries source diagnostics.
  No output-file grant in case mode. Ordinary `program run` still ignores
  the returned integer for process exit status, exits 0 on normal return
  (even nonzero/negative main result), and traps nonzero. Old executable
  command protocols unchanged.
- POSIX argv cannot represent NUL. Manifest tests containing NUL **args**
  fail clearly for native mode rather than silently truncating; existing
  in-memory portable tests remain valid. Embedded NUL in declared input
  lines, literals and output is data. Empty and BOM lines are preserved.

## Explicit atomic output-file capability

Native CLI syntax for the new ABI:

    program run [--fuel N] [--allocation N] [--output N] [--timeout-ms N] [--cancel] [--input FILE] [--output-file FILE] -- [ARGS...]

- `--output` remains the logical **byte budget**, not a pathname.
  `--output-file` is one optional, separate **host grant** before the
  mandatory separator. Missing/duplicate value fails; guest data after
  `--` cannot grant capabilities. Existing input caps, native type/runtime
  limitations and checked allocations/fuel remain.
- With no grant, print follows the earlier stdout protocol. With a grant,
  print writes length-delimited UTF-8 including LF into a private
  **32 KiB** bounded host buffer. Exact existing logical output byte charges
  are checked before a line's first byte is staged. Strings already
  validated as Unicode scalars are copied without re-encoding.
  Handles remain immutable; NUL and non-BMP characters preserved.
- Parent directory selected by the host is opened and pinned. Target
  basename and path are checked (path cap 4,096 bytes; no empty, "." or
  ".." final component). Existing destination including dangling symlink
  is refused before guest execution. Make an exclusive private staging
  directory (mode 0700) in that parent and a private exclusive regular
  file (mode 0600). Operations use directory-relative descriptors and
  inode identities, not arbitrary guest paths. Exclusive names retry a
  bounded 128 attempts; a collision never reuses or overwrites a directory.
- Handle partial writes and EINTR. Check interruption before/after
  bounded I/O and before publication. Flush the buffer, fsync the file,
  close it, recheck parent/staging/file identity, then make an **exclusive
  hard link** to the requested new filename. Destination creation by
  another writer (file or dangling symlink) wins; no overwrite-capable
  rename fallback. No partial output at destination on a guest trap, bad
  input, budget failure, pre-commit cancel or I/O failure.
- Hard-link creation is the commit boundary. Once it succeeds the file
  stays published; later cleanup errors report "Output published, but
  cleanup failed" and nonzero status, not rollback or false success.
  No post-commit cancellation check can turn a committed file into a claim
  that it was never published. Normal cleanup closes descriptors and
  unlinks only matching owned staging identities. Same-user adversarial
  namespace rewrites and malicious filesystem implementations are outside
  the trusted host path API's sandbox guarantees. No guest filesystem
  operations beyond explicitly granted one regular input and one new
  output. Kernel blocking I/O cannot be interrupted by user-space polling.
- Atomic visibility/no-overwrite does not mean full crash durability:
  file data is synced, parent directory is not fsynced. Hard kills, crashes
  or filesystem errors may leave staging or affect durable directory
  entries. No multi-file transaction guarantee. Requires same-filesystem
  hard links. Linux x64 verified; physical macOS not tested; Windows native
  still unavailable. Older ABI binaries/bytecode remain separate.

## A practical readiness boundary

This candidate can compile, test and execute substantial typed, multi-module
data-processing CLI programs with explicit file capabilities on Linux
x64. That is a useful **application component**, not a finished production
language or general GUI/system/game platform.

1. **Port one real product component:** choose a deterministic data/report
   or media-metadata operation in an existing app, for example Lumina's
   log/frame audit, with a file boundary and no GUI rewrite. Preserve
   existing JS implementation as control/fallback. Measure end-to-end cold,
   warm/repeated throughput, peak RSS, exact output and user-visible
   latency on actual input. Compare direct Rust only when its compiler
   and equivalent implementation are available. Keep whichever is better.
   Do not claim whole Lumina, MellowDeck or Spotify improvements from CLI
   microbenchmarks.
2. **Windows native target:** implement and verify an explicit PE x64
   target, pinned Windows C17 toolchain and real process launch (not a
   renamed ELF). Separate platform host layer: wide argv/path handling
   and strict scalar Unicode, monotonic timing, file descriptor/handle
   behavior, safe exclusive/no-overwrite atomic publication and reparse
   points. Run actual Windows tests for Unicode paths, cancellation,
   full file output + race/permission failure, deterministic manifests,
   matching measurements and generated binary architecture. Physical or
   authorized VM evidence before promising a downloadable Windows build.
   Test macOS arm64/x64 paths similarly.
3. **Native FFI:** separately version a narrow typed C ABI for primitive
   values and checked buffers, explicit copied input/output and ownership
   rules, no arbitrary pointers or ambient library loading from guest code.
   Define size, alignment, endianness, error/location protocol, cancellation,
   reentry/concurrency contract, and compatibility tests across target
   languages/toolchains. Only then consider a native module call boundary
   from a GUI/product rather than spawning a CLI. No current FFI promises.
4. **Long-running runtime/standard library:** cumulative allocation and
   invocation-local storage are suitable for bounded jobs; stress actual
   repeated workload, design lifetime/ownership and reclamation before
   long-running service claims. Deterministic dependencies, stable version
   policy, richer diagnostics, async I/O and broader ecosystem need their
   own verified increments. This remains an experimental opt-in native
   subset with conservative resource and capability contracts.

## Results (Linux x64, GCC 14.2, Node 24.24)

The practical manifest-built report processed 32,768 records (3,292,481
UTF-8 bytes), indexed 2,048 Unicode groups and counted 6,971 rejected
rows. All 33 runs including warmups produced the independent Python
oracle's exact 222,660 report bytes. SHA-256:
`e8cc2c527dd21fd609f94d5dad828646ab331816b519ccf955cc2a260e0a7ec0`.

| Path | Median wall ms | Median peak RSS KiB |
| --- | ---: | ---: |
| Portable WASM atomic file | 565.501 | 84,700 |
| Standalone native atomic file | **89.718** | **15,360** |
| Native stdout pipe (unmanaged diagnostic) | 86.288 | 15,360 |

Nine rotating-order timed series after two warmup series; native atomic
faster on 9/9 pairs (6.30× median wall). Both atomic paths use identical
data, exact output budget 222,660 bytes, 5M steps and 64 MiB logical
allocation; staged file, fsync, atomic link and cleanup included in
time. Each run verified byte-for-byte result, empty stdout and no staging
leftovers outside the timing interval. Prebuilt executables, warm filesystem,
wall includes runtime startup through exit. One native project build took
3,321.599 ms vs portable 282.296 ms; the unmanaged stdout control does not
have equivalent publication/durability semantics and is not a fair
atomic-output competitor. No broad language speed or warm VM throughput
claim. [Raw runs, exact oracle, limits](../benchmarks/native-cli-project-output-linux-result.json).

Validation:

- 29 earlier executable graphs and seven model-only admission failures
  matched AST/IR structures and execution. All 2,784 old WASM artifacts/
  metadata, 1,027 prior native C configurations (169 emitted, 858 rejects),
  eight complete old native packages and all 20 files of a rebuilt old
  manifest portable package matched byte-for-byte, with modes and metadata.
- Full suite 351 pass, three existing platform/asset skips, zero failures.
  Eight new output/project test groups and 2/2 declared cases of the real
  manifest passed on AST, WASM and native. Game build and standalone WASM
  smoke pass.
- Deterministic competitor injection at actual linkat verifies both
  regular file and dangling symlink are never overwritten, nonzero error
  status retained under independent O1 build. The new runner stores
  completion status outside the setjmp frame. Old ABI generation is
  unchanged.
- ASan/UBSan fault matrix: all four read and three write calls, one fsync,
  one link, all fourteen traced allocator failure points, and four close
  injection points; exact output on recoverable interrupted/short writes,
  no publication on precommit failure, cleanup, no remaining tracked
  allocations on injected exits. Actual late active cancellation and
  parent directory replacement refused publication. Explicit tests verify
  permissions, empty files, partial staged write failure, UTF-8/NUL and
  output byte boundary. LSan disabled due restricted host; no global leak
  absence claim.

Reproduce on Linux x64 after `npm run build`:

    python3 benchmarks/native-cli-project-output.py
    python3 scripts/check-native-output.py

## Isolate batched staging writes

A temporary native C17 control changes only the print path to flush the
same 32 KiB staging buffer after every guest print. Both have identical
file sync/link/cleanup, compiler flags, logical budgets and exact output
oracle. Exact output cap 222,660 succeeds; 222,659 fails with identical
source error, no destination/staging; collision preserves the prior file.

Separate GNU ld instrumentation counted **7 vs 2,050 successful explicit
write calls** for 32 KiB buffered vs per-print flush, both writing precisely
222,660 bytes (**293× fewer** calls in this fixture). Ten alternating timed
pairs after two warmup pairs without instrumentation: median 109.980 vs
121.731 ms, median peak RSS 15,360 KiB both; 8/10 buffered wins but high
host timing variation, so the demonstrated benefit is syscall-count
reduction, not a robust general speedup claim. No reduction in durability
or failure checks. [Raw runs, exact budget and syscall counts](../benchmarks/native-cli-output-buffer-linux-result.json).

    python3 benchmarks/native-cli-output-buffer.py
