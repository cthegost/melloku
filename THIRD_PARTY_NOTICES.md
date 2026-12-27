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

Native AOT invokes separately installed system clang or GCC and uses platform libraries. No compiler or native output binary is included in this release source/runtime tarball; users need the relevant platform libraries/toolchain, and any separate future native binary release requires its own applicable runtime licensing/notice review. Generated native artifacts can incorporate Melloku runtime templates from this candidate. The owner selected MIT for Melloku code; retain applicable copyright/license notices for copies or substantial portions of that code. Third-party libraries and separately installed tools retain their own terms. A user’s own source is not automatically licensed by Melloku.

Melloku project code: MIT (copyright (c) 2026 cthegost; see LICENSE). GitHub distributes only the source/runtime scope described here. No npm registry publication.
