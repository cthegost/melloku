# Native indexed application report (dev.19)

The next opt-in native ABI brings the existing record vectors and maps to the
standalone executable. The two-module example uses a string-keyed
`map<Slot>` as an index into a mutable `vec<Clip>`; updates preserve the
first-seen key order, and the final report walks stable map slots.

    MELLOKU_NATIVE_ABI=cli-collections-v1 node dist/src/cli.js build-native examples/collection-frame-report/main.mku main /tmp/mku-collections
    /tmp/mku-collections/program run --input /tmp/frames.txt --

Use a fresh destination and a UTF-8 frame log such as:

    Камера🎬=25
    עברית=12
    Камера🎬=17
    bad-record

This is the same checked language and source syntax as AST/IR/WASM, and the
new executable still only grants the explicit regular-file and argv input
capabilities of [cli-stream-v1](native-cli-stream.md).

## Contract and limits

- Separate **opt-in stock C17 ABI**, `() -> int` public entry. All prior
  text, scalar, nested nominal records/enums and file input capabilities of
  [cli-data-v1](native-cli-data.md) remain. Existing native ABIs and WASM
  defaults are unchanged. No f64 print or f64-to-string beyond the earlier
  supported subset; no generic vector of scalar values, map deletion,
  mutable record field, collection equality or guest pointer API.
- Supported existing operations:
  `vec::new<Record>(optional_capacity)`, len/get/set/push/pop;
  `map::new<Record>()`, len/has/index/get/set/get_at/set_at/key_at.
  Constructors use the declared nominal record type, not a compatible
  layout from a different declaration. Mutable aliases across assignment
  and function calls refer to the same run-local vector/map table slot.
  The immutable element records are handles into the inherited data arena.
  Slot replacement/pop does not mutate or invalidate a prior record handle.
  Arrays, vectors and maps cannot be stored as immutable record fields or
  enum payloads. Runtime helpers validate collection handles and nominal
  element types; raw indices or pointers cannot cross the CLI ABI.
- Vector maximum length/capacity **1,000,000**. Constructor logical charge
  16 + 8 × capacity. At size==capacity, reserve the entire new capacity
  (minimum 4, doubling up to cap) × 8, not the difference; pop never
  refunds charge. Growth copies only the initialized handle prefix in
  polled 4,096-slot chunks and keeps the old vector until the replacement
  is ready. Spare capacity is not guest-readable. Pending growth storage
  remains rooted for cleanup if a checked operation traps.
- Map maximum **65,536 distinct entries**, key length at most **4,096
  UTF-16 code units**. Logical constructor 24 bytes; a new distinct key
  reserves exactly 64 bytes; updates cost no new map-entry allocation.
  String and record construction charges are still paid by their existing
  operations. `index` returns -1 for a missing key; `get` traps.
  Insertion-order indices remain stable, replacing a key's value does
  not move its slot or replace the original immutable key token.
- Map uses an append-only slot array and deterministic balanced AVL links
  by integer slot, plus a recent-key cache (same as portable semantics).
  Traversal saves the insertion path before reserving/growing storage.
  After the append, bounded rotations commit the index without allocating,
  moving slots, or retaining a pointer invalidated by realloc. Failed
  traversal/reservation cannot leave a partial insertion.
- JavaScript/portable comparison is exact UTF-16 ordering, not locale
  normalization or Unicode scalar ordering. Both BMP-only strings can
  compare UTF-8 bytes directly (scalar order agrees with UTF-16 there);
  if astral scalars occur, compare transformed ranks placing U+10000
  through U+10FFFF between U+D7FF and U+E000. This is equivalent to
  lexicographic UTF-16 for valid scalar strings, including prefixes, NUL,
  combining marks and supplementary/private-use mixtures. At most 4,096
  units per key and a bounded AVL depth limit per comparison; traversal
  polls deadline/cancel. No collision-prone hashing or nondeterministic
  iteration. The comparator itself is bounded per key.
- Existing metering applies exactly: index operations, record field
  access, collection capacities, map key limits, fuel and call depth;
  effects before a later trap remain visible. Constructors and mutations
  preserve checked operation order. No allocation semantics are weakened
  by physical packed storage, memcpy, immutable token reuse or byte
  comparison. On return/trap, mutable storage, pending vector buffer and
  inherited immutable arenas all free. Logical allocation is cumulative,
  not a hard RSS cap; capacities and handles live for the invocation,
  not an automatic garbage-collected long-running server runtime.
- Linux x64 tested; no physical Mac/Windows verification. Windows native
  target absent. No npm publication, tags or released native binaries.
  No ambient guest file, network, stdin or output-file capability added.

## Next implementation gates

The language now has a substantial native data-processing CLI subset, but
not a finished application platform. Prioritize:

1. Native project package entry from a checked manifest and explicit,
   atomic no-overwrite output file (with trap cleanup).
2. Real macOS and Windows build/run testing, deterministic project artifacts
   and dependency workflow. Add new target(s) only with real binary and
   runtime evidence.
3. Improve lifetime management for longer workloads; measure peak retained
   objects, allocation rate, warm throughput and startup separately. Keep
   benchmarked old JS/Rust modules where the new implementation loses.
4. Production concerns remain: standard-library breadth, stable API/version
   policy, package/tooling ecosystem, diagnostics, real applications,
   asynchronous I/O, GUI/graphics integration and maintainability. Native
   collections do not imply these have been implemented.

## Results (Linux x64, GCC 14.2, Node 24.24)

The practical multi-module report processed 32,768 mixed valid/invalid
records (3,292,481 UTF-8 bytes), indexed 2,048 distinct Unicode clip keys,
and counted 6,971 rejected rows. Independent Python oracle output matched
all four paths in every series (222,660 bytes, stable first-seen order and
per-group counts/slow/total/peak). SHA-256 of stdout:
`e8cc2c527dd21fd609f94d5dad828646ab331816b519ccf955cc2a260e0a7ec0`.

| Path | Median wall ms | Median peak RSS KiB | Median first stdout ms |
| --- | ---: | ---: | ---: |
| AST + source compile | 1,293.360 | 69,428 | 166.168 |
| Packaged WASM + Node | 639.123 | 84,896 | 140.407 |
| Direct JS control + Node | 221.292 | 53,756 | 112.901 |
| Standalone native | 103.235 | 15,488 | 2.426 |

Two warmup series and nine rotating-order timed series; the native run was
faster in 9/9 pairs against AST/WASM and 8/9 against direct JS. Wall time
includes process creation, startup, file read, aggregate report and output/
exit, with warm filesystem. High host timing variation (native
76.242–329.500 ms), so not a universal language speed claim. First output
measures report header latency, not report completion. The native/WASM
artifacts were already compiled; one build took 2,877.351 / 318.993 ms.
Direct JS uses its own data representation and lacks the guest metering
contract. No Rust/Blood compiler comparator available.
[Raw measurements](../benchmarks/native-cli-collections-linux-result.json).

Compatibility and validation:

- All 28 earlier executable entry graphs plus six model-only admission
  failures matched AST/IR structures and execution. All 2,688 old WASM byte
  artifacts and metadata matched, all 836 legacy C-mode combinations
  matched (144 emitted C, 692 rejected), seven whole old native packages
  including executable, header, target metadata and license matched.
- Full suite 343 pass, three existing platform/asset skips, zero failures.
  Six new differential groups test all collection operations, checked
  access, error locations, exact logical charges, aliasing through growth,
  Unicode and hard caps; game build and standalone WASM smoke pass.
- 71 independent seeded collection oracles × ordinary C and ASan/UBSan,
  four AST reference runs, nine sanitized traps and 23 injected direct
  allocator faults passed with zero outstanding tracked allocations on
  those injected exits. Actual complete native map 65,536 and vector
  1,000,000 capacity succeeded and next insert/push trapped.
- Independent C helper tests: 100,000 UTF-16 oracle comparisons, three
  full AVL trees (sorted, reverse and permuted), stable slots and balance,
  exact map logical charges/limits, vector growth and retained aliases,
  12 invalid vector operations/failed budgets/cancellation. ASan/UBSan;
  LeakSanitizer disabled on this restricted host (not a global leak claim).

To reproduce on Linux x64 after `npm run build`:

    python3 benchmarks/native-cli-collections.py
    python3 scripts/check-native-collections.py

## Isolate the UTF-16 comparator optimization

A temporary scalar-ranked-only comparator control removes just the
BMP-only byte-comparison branch from the same generated C17 program.
Both builds produce the independent oracle's identical complete report,
require exactly 19,540,682 bytes of logical allocation, and fail equally
with one byte less. Eleven alternating timed pairs and two warmups:
fast-path median wall time 128.768 ms vs decoded-only 196.346 ms
(**1.52×**, 10/11 wins). Median peak RSS the same 15,488 KiB.
This does not compare the AVL against other general-purpose map designs.

A separate synthetic comparator kernel, 250,000 comparisons of 4,096
keys sharing 512 BMP scalars (1,540 bytes per key), had medians
78.048 vs 857.178 ms (**10.98×**, 11/11 wins) with an independent ordering
oracle. This intentionally favorable common-prefix case includes key
initialization and process startup, not all key workloads.
[Raw practical and kernel runs, exact budget and oracle](../benchmarks/native-cli-collections-comparator-linux-result.json).

    python3 benchmarks/native-cli-collections-comparator.py
