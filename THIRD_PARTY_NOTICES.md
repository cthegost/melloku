# Third-party notices and scope

The candidate source/runtime archive intentionally excludes all installed third-party node_modules, external 3D models, audio/media files, generated application/game bundles, git history, and other projects. The compiler runtime has **zero external npm runtime dependencies**. This file records the exact development dependencies in the pruned lock file, not a claim that every optional platform binary was inspected.

| Dependency | Version | Declared license | Use |
|---|---|---|---|
| TypeScript | 7.0.2 | Apache-2.0 | Development/check and build; user installs it separately using pinned lock |
| @typescript/typescript-* optional platform packages | 7.0.2 | Apache-2.0 | Platform TypeScript compiler; not included |
| @types/node | 26.6.11 | MIT | Development type definitions; not shipped |
| undici-types | 8.9.0 | MIT | Transitive dev types; not shipped |

Local installed TypeScript and macOS platform package contained license/NOTICE files; lock metadata also identifies optional remote packages, whose payloads are not included or claimed audited. Source compiler generated JS comprises project code; no TypeScript compiler or C compiler distribution is embedded. Development installation uses registry packages under their own license terms.

The private project additionally has a tower-defense experiment referencing Kenney [Tower Defense Kit](https://kenney.nl/assets/tower-defense-kit) and [Graveyard Kit](https://kenney.nl/assets/graveyard-kit) with local CC0 notice files (Graveyard upstream license verified through official asset page; Tower Defense official page blocked in the search tool, local notice states CC0). The 17 GLB binaries are **excluded** from this candidate because individual file provenance was not independently verified. Local attribution/license texts are retained as documentation in examples/tower-defense/assets/; no third-party graphics, renderer, full game, or binary distribution. Two historical model-specific tests skip when none of the models is supplied. Do not add models or a third-party renderer without a separate provenance/notice review. [CC0 deed](https://creativecommons.org/publicdomain/zero/1.0/).

The dev.6 WASM experimental implementations, fixtures, and matched benchmark harnesses (including the small Rust RMS reference) are original Melloku project work, with no external library or toolchain code copied into them. Rust is required only to reproduce the optional matched benchmark and is installed separately under its own terms; no rustup, Cargo, rustc, binary or external asset is bundled.

Native AOT invokes separately installed system clang or GCC and uses platform libraries. No compiler or native output binary is included in this release source/runtime tarball; users need the relevant platform libraries/toolchain, and any separate future native binary release requires its own applicable runtime licensing/notice review. Generated native artifacts can incorporate Melloku runtime templates from this candidate. This candidate uses MIT + No Claude 1.0 for Melloku-owned material: preserve the notice, grant and exclusions when distributing copies or substantial portions under these terms. The packaged WASM and native runners carry a MELLOKU-LICENSE.txt file for their Melloku runtime components. The same applies if those components are detached and redistributed. Third-party libraries and separately installed tools retain their own terms. A user’s own source is not automatically licensed by Melloku.

Melloku-owned code in this unreleased candidate: MITNC-1.0 (copyright (c) 2026 cthegost; see LICENSE). The previously distributed v0.2.0 remains MIT. No npm registry publication. The development-toolchain, CC0 notices and any third-party works above have not been relicensed. The frozen license text comes from [The Shop, MITNC-1.0](https://github.com/the-shop/mitnc/blob/main/versions/MITNC-1.0/LICENSE), with only the project copyright holder substituted.
