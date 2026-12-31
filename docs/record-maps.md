# A deterministic record index for real grouped applications (dev.12)

A growing record vector from dev.11 works well for sequential data, but its frame report searched each known clip by scanning the vector. The resulting O(rows × distinct clips) guest work was visible as clip count increased. Dev.12 adds a string-key `map<Record>` so the guest can search once, then use a stable slot for updates.

```melloku
struct Clip { frames:int; total:int; }
fn main():int {
  let clips=map::new<Clip>();
  map::set(clips,"Intro",Clip(1,16));
  let i=map::index(clips,"Intro");
  if(i>=0){
    let before=map::get_at(clips,i);
    map::set_at(clips,i,Clip(before.frames+1,before.total+32));
    print(map::key_at(clips,i));
    print(map::get_at(clips,i).total);
  }
  return 0;
}
```

## Explicit contract

- `map<Record>` is a mutable reference collection of immutable nominal records. The record type is statically checked when inserting or passing the collection. Assignment, arguments and returns share the map, not a deep copy. The old value still exists if a guest retains a reference after an update. No general generic functions, primitive or enum map values, nested mutable members, map equality or deletion in this increment.
- `map::new<Record>()` creates an empty map. `map::len(m)` returns the number of distinct keys. `map::has(m,key)`, `map::index(m,key)` (zero-based slot or -1) and `map::get(m,key)` (source-located trap on missing) query it. `map::set(m,key,record)` inserts or updates and returns the stored record. `map::get_at`, `map::set_at` and `map::key_at` access a checked stable zero-based slot. `set_at` never changes the independently stored key. New keys append, so enumeration by slots is first-seen order, independent of tree rotations. A repeated key updates its earlier slot.
- Keys are exact strings, case-sensitive, no normalisation; empty strings, Unicode and repeated prefixes are supported. Keys are limited to 4096 UTF-16 code units (an emoji may use two). Maps have at most 65,536 distinct entries; updates to an existing key remain valid at that cap. The example's compared inputs fit these explicit limits; the old vector report remains available for a different key domain.
- The deterministic index is an AVL tree over exact UTF-16 code-unit ordering, not a guest-visible sort or hash table. The height is O(log distinct keys), so deliberately colliding hashes cannot create a chain. A one-entry recent-hit cache helps runs of nearby identical keys; it does not affect output order. For 65,536 common-prefix keys, measured structural heights were 17 for sorted/reverse inserts and 19 for the deterministic shuffle. Tests verify every link, balance factor, slot, cap and hit, plus 4096-unit common-prefix keys.
- Construction charges a fixed 24 logical bytes; each new node/ordered slot charges 64. No new entry charge on update or repeated lookup; key and record references are reused. The node is reserved before insertion and traversal/rotations have no external callbacks. Failed reservation leaves existing slots intact. Cancellation/deadline is polled during traversal, around mutation, and surrounding guest code. The tree depth/key length are bounded. As with other existing builtins, source fuel counts guest statements, **not** individual host string comparisons/AVL rotations. Logical bytes are not process RSS; arrays, object layout and retained WASM record/string handles have extra costs.
- WASM imports are versioned and appended only for programs that use maps; keys/values retain existing scoped handles rather than making new handles on every indexed read. Map handles cannot cross the public numeric host exports and reset between invocations, including traps. Native C17 explicitly rejects maps. Keep using portable WASM for this application; macOS/Windows physical runs for this candidate are not verified.

## Run the same frame report

```sh
node dist/src/cli.js run examples/indexed-frame-report/main.mku --input examples/indexed-frame-report/frames.tsv
node dist/src/cli.js wasm examples/indexed-frame-report/main.mku --input examples/indexed-frame-report/frames.tsv
node dist/src/cli.js build-wasm examples/indexed-frame-report/main.mku ./indexed-package
node ./indexed-package/run.cjs --input examples/indexed-frame-report/frames.tsv
```

All paths produce the same grouped report as dev.11. The Clip record fields, per-row validation, totals, malformed-row counter and first-seen output order stay the same. In the new program each valid row performs one key lookup, then get/set by stable slot when present. New groups are inserted by key. Tree comparisons are bounded independently of a guest-controlled hash function.

## Reproducible performance gate

The [reproduction script](../benchmarks/indexed-frame.cjs) accepts a verified dev.11 checkout and compares its actual old CLI/portable runner with the new indexed report CLI/portable runner on the same fixtures, not a deliberately slowed mock baseline. It verifies all stdout bytes every run. Direct Node/Rust controls use ordinary hash indexes and separate first-seen storage; they do not implement Melloku's generic fuel and memory contract. Node materialises the file; Rust streams. Cold wall time includes target startup/loading, and child peak RSS is a coarse high-water measurement. The separate untimed source-step audit instruments the host meter and verifies output. See [raw timings](../benchmarks/indexed-frame-linux-result.json).

Measured on Linux x64 (Node v24.24.0, rustc 1.85.1 (4eb161250 2025-03-15)), 4096 rows per file, seven paired cold blocks per fixture. Medians in milliseconds; paired wins are new < old:

| Distinct clips / distribution | CLI old → new (wins/7) | Portable old → new (wins/7) | Source steps old → new | Direct Node / Rust ms |
|---|---:|---:|---:|---:|
| 8 / uniform | 501.9 → 496.8 (4/7) | 227.5 → 238.3 (5/7) | 121,402 → 66,400 | 221.7 / 4.7 |
| 64 / uniform | 748.5 → 561.3 (7/7) | 338.6 → 215.9 (6/7) | 509,745 → 66,657 | 225.7 / 3.1 |
| 256 / uniform | 1975.9 → 618.4 (7/7) | 402.7 → 329.6 (5/7) | 1,853,539 → 67,555 | 253.7 / 2.7 |
| 64 / hot-90-percent | 742.9 → 597.8 (5/7) | 349.5 → 418.4 (2/7) | 123,469 → 66,657 | 192.4 / 4.8 |

The strongest speed result is the uniform 256-group interpreted report: 1975.9 → 618.4 ms, all seven paired wins, with 27.4× fewer guest source steps (not 27× less CPU time). Portable gains are smaller and noisy; on eight groups the median does not improve, and the skewed portable fixture regresses. Peak RSS on uniform 256 groups rose from 53.8 to 57.4 MiB (CLI) and from 50.8 to 52.8 MiB (portable); this is not a memory reduction and includes runtime/startup costs. Direct Node/Rust remain faster on the large fixture; no blanket language-performance or video processing claim. The old vector report remains supported. Full raw samples and hashes are linked above.

## Next practical project work

Now a small streaming application has reasonable domain types, mutable typed containers and an index. The next acceptance gates should improve usage rather than keep adding unrelated syntax:

1. **Host arguments:** an explicit CLI -- separator and a checked read-only argument capability (count, index, limits on number and total UTF-8 bytes). Preserve every existing command and flag, including --input FILE, test JSON check mode and the independent portable runner. No ambient env or arbitrary file access.
2. **Explicit output capability:** a host-selected path, not a guest filesystem primitive; bounded output bytes shared with stdout, temporary owned file, atomic no-overwrite publication, failures and cancellation leave prior files untouched. A testable command should process an input and independently verify the complete generated report. Retain the current stdout default. Existing native bulk file runner gives a separate precedent, not a text implementation.
3. **Project manifest and module exports:** deterministic local manifest with entry point, exact import resolution, checked paths and reproducible dependency fingerprints. Initially local dependencies only; no implicit network installation. Add scoped imports/private exports without changing old flat exact-import behaviour by default. A one-command test runner should discover only declared test files and report source-located failures reproducibly.
4. **Native text/aggregate ABI:** separately versioned and explicitly supported. Prove matching values, bounds, fuel/cancel/output and ownership across native and WASM before suggesting application rewrites. A full desktop or system SDK, package registry and generic type system remain later goals.
