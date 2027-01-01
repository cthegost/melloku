# Build an executable that parses text (dev.16)

An executable can now do something useful with the *contents* of its
arguments instead of accepting only whole fields. The included frame-log
tool splits scene names and measurements, counts bad samples, and formats
a report without Node at runtime. Try it from this checkout:

    MELLOKU_NATIVE_ABI=cli-text-v2 node dist/src/cli.js build-native examples/argv-log-summary.mku main /tmp/mku-log
    /tmp/mku-log/program run -- 16 'Камера🎬=25' 'עברית=12' '街角=skip' 'bad-record'

Use a fresh destination. Output:

    Камера🎬=25ms;slow=true
    עברית=12ms;slow=false
    accepted=2;slow=1;skipped=1;rejected=1
    mean_ms=18

The regular source and packaged WASM backends run the same source. The program
takes argv, **not** an unbounded stdin stream. It does not grant filesystem access.

## What v2 means

- Separate **opt-in stock C17 ABI**, `() -> int` public entry, existing
  [v1 CLI flags, limits and failure protocol](native-cli-text.md). It adds
  lowering for already type-checked operations, not different language syntax.
  v1, integer-native, S1, bulk binary64 and WASM keep their former behavior.
- Immutable string concatenation with `+`. `string_slice(s,start,end)` uses
  checked half-open Unicode scalar indices. Empty and full slices work; a
  negative index, inverted interval or end past the scalar count traps.
  `text::find(haystack,needle)` returns the first scalar offset or -1; an
  empty needle returns 0. No implicit normalization or grapheme splitting.
  `to_string` accepts checked int and bool; f64 formatting is explicitly
  rejected. NUL inside a literal is data; the POSIX OS cannot pass NUL in argv.
- Each concat, slice and conversion pays **16 + 2 × UTF-16 code units** for
  its result, including empty/identity results. Logical allocation is
  cumulative, not a resident-memory ceiling. Find does not spend guest string
  allocation. Handles, spans and backing storage are invocation-local:
  freeing/moving the handle table does not move retained bytes. Owned data
  remains valid across calls and until termination, then is released on both
  normal return and trap. There is no GC and repeated *nonadjacent*
  concat is not a general-purpose string builder.
- A slice references its immutable backing rather than copying the bytes.
  When concatenating adjacent slices from the **same backing and in the
  original order**, v2 can join them as a single span. Other concatenations
  allocate and copy. Comparison is by value, not handle. Expensive scans
  poll for cancellation/deadlines; source locations and resource charges
  remain present even on the cheap path.
- Only Linux x86-64 was exercised for this change. Do not equate the macOS
  native build path with testing on hardware. Windows native is still absent;
  use portable WASM there. No package registry publication or tag.

## What would make larger application ports credible?

1. **Native bounded text input.** Add a host-granted regular file or pipe with
   explicit line and total caps, no ambient guest open, strict incremental
   Unicode decoding, cancellation, CRLF/EOF and malformed-tail tests.
   Validate the same multi-megabyte log on native and portable, including
   wall time, peak RSS and first-output latency. A temporary file held entirely
   in memory is not a streaming implementation.
2. **Native domain data.** Bring the existing checked record + enum semantics
   to one typed native representation before vectors/maps. Exercise a
   grouped, multi-module report including allocation failure and lifetime
   tests. Make growth/lookup costs and aliasing visible; don't imitate Rust
   syntax as a substitute for matching its data layout or measured behavior.
3. **Project and deployment support.** Integrate an explicitly selected
   native target into project builds. Run real macOS and Windows test jobs;
   test artifact handling and deterministic dependency resolution before
   proposing a portable native distribution.
4. **Gate any app rewrite with a real workload.** Compare an actual module
   at the same input/output boundary against the existing implementation
   (JS/Rust or another available implementation), with the same output,
   overflow behavior and copy policy. Record warm throughput, full startup
   and peak memory separately; keep the old path if the new one loses.
   No fresh matched Blood result is available.

The source currently supports more language features on AST/IR/WASM than
in native C17. This increment does not implement ownership types, a GUI or
network runtime, a package registry, or a full production language.

## Results (Linux x86-64, GCC 14.2, Node 24.24)

1. **Real command, same source and output:** a batch of 128 arguments
   (2,090 UTF-8 bytes) yielded 2,865 output bytes, 99 accepted, 56 slow,
   6 skipped, 22 rejected, mean 19 ms. SHA-256 of stdout:
   `08843e32a4353d048989fa66444a18ee043d562ff467bac7ab7bba877edabf32`.
   Every sample matched an independent Python implementation and the AST.
   The standalone native process took **1.707 ms** median vs **175.189 ms**
   portable WASM launched by Node (13/13 alternating pairs). Median per-process
   peak RSS: 896 vs 41,952 KiB; the native measurement is near the Linux
   accounting floor. This includes process startup and stdout; it is **not**
   warm throughput and not a comparison against Rust, Blood or a JS application.
   [Raw runs, build cost and methodology](../benchmarks/native-cli-text-v2-linux-result.json).
2. **Isolate the optimization:** same compiler, native program, flags and
   checked budgets; a temporary control build materializes partial slices
   and adjacent concatenations. On 9,600 split/rejoin operations on 32 UTF-8
   records, span reuse took **20.120 vs 43.720 ms** median (9/9 pairs),
   peak RSS **2,432 vs 19,968 KiB**. Both need exactly 37,226,422 logical
   allocation bytes; one byte less yields the same error. Output is identical.
   This intentionally targets adjacent slices; unrelated concatenations
   still copy. [Raw runs and controls](../benchmarks/native-cli-text-v2-views-linux-result.json).
3. **Search safety:** long needles use linear-time Two-Way byte search with
   constant extra space and polling, then convert the offset to a scalar index.
   An independent byte-search oracle passed 5,479,528 cases including exhaustive
   small alphabets, randomized bytes and seven 16 MiB/4 MiB adversarial cases.
   The end-to-end suite also exercises mixed scripts, NUL, high scalar values,
   immutable aliases across growth, ranges, output/heap/fuel/refusal boundaries
   and pre-cancelled/zero-time runs.
4. **Legacy:** 25 existing graphs matched AST, IR and execution results, and
   five model-only entry rejections matched. 2,400 old WASM byte streams
   and metadata compared equal; 89 old native C outputs and 271 admission
   errors matched. Four old packages (stock int, S1 int, f64 bulk, cli-text-v1)
   matched byte-for-byte, including executable, license and requested headers.

Run from a built checkout on Linux x86-64:

    python3 benchmarks/native-cli-text-v2.py
    python3 benchmarks/native-cli-text-v2-views.py
    gcc -std=c17 -O2 -I support/native test/fixtures/native-text-search-oracle.c -o /tmp/mku-find-check
    /tmp/mku-find-check
    npm test
