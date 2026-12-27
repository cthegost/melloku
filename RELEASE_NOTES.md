# Melloku 0.2.0 pre-release notes

- Public-facing name Melloku; preferred file extension .mku. Legacy .vibe, local vibe CLI, VIBE_* environment names and WASM ABI v1 retained.
- Checked arithmetic/limits (P0/P1), static types, AST/IR/WASM. Experimental native C17 AOT: macOS arm64, macOS x64 via actual Rosetta, real Linux x64. Stock default, S1 opt-in (safe-int range proofs and exact fuel); no Windows/IA32 native guarantee.
- This lean export removes third-party models and full tower renderer/app/site, dependency payloads, private repository metadata and build dumps. A small original checked-squares demo works with AST, WASM and native subset. Crystal Runner source is included without external media. The two asset checks skip only when no GLB model pack is included; other test definitions remain.
- No universal Rust/JavaScript speed claim. See matched benchmark evidence.
- First GitHub source pre-release, MIT License for Melloku project code (copyright (c) 2026 cthegost). The npm package is private and unpublished.

## Verified source and runtime scope

| Stage | Result |
|---|---|
| Original private Melloku project | Mac full 168/168 and real Linux 167/168 (one platform-only skip) before lean export |
| Mac ARM64, existing Node 24.16.0 | Clean local source build with exact existing TypeScript 7.0.2, 166/168 runtime tests, two explicit omitted-model skips, zero failures |
| macOS x64 via real Rosetta, existing Node 20.11.1 | 166/168 runtime tests, two explicit omitted-model skips, zero failures |
| Linux x86-64 Debian 13.7 Node 24.24.0, provided compiled runtime | 165/168 tests, two asset skips + one Mac-only cross-target skip, zero failures |

Portable demo and native stock/S1 smoke on Mac arm64 and Rosetta x64 passed. Linux portable and native stock/S1 smoke passed, and local npm aliases worked with both file extensions. Independent clean Linux TypeScript source compilation remains **unverified**: one isolated lockfile installation failed because the package registry host could not resolve (EAI_AGAIN); no retry/install/update performed. Mac source compilation was independently tested. The downloadable runtime tarball has been tested by local offline installation on Mac and Linux. Verify release asset SHA-256 values using SHA256SUMS.txt. The release archive contains no node_modules, toolchain, native binaries, media assets or .git history. This release supplies source and precompiled JavaScript, not native binaries or an npm registry install.

Fresh RC matched performance measurement: quiet p50/p95 S1 1.4060/1.5050 ms vs checked Rust 1.4978/1.5824 ms on one checked kernel (29/30 paired series). Active polling p50 S1 34.341 ms vs Rust 21.831 ms: Rust faster. [Raw measurements](benchmarks/rc-validation/README.md), no universal speed claim.
