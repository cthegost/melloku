# Proposed CI, not an enabled workflow

This is a design proposal, not an enabled workflow. Use pinned, reviewed GitHub Actions revisions and a lockfile; set permissions to read-only by default and do not request credentials.

Suggested matrix:
- Real Linux x64 + Node 24 LTS + existing compiler or explicitly installed system GCC in CI.
- macOS arm64 + Node 24 LTS + Apple clang.
- Physical macOS x64 only where a verified runner actually exists. Rosetta x64 may be a separate labelled test. Never call it physical Intel.
- Windows x64 AST/IR/WASM only after real Windows QA; native Windows is not implemented. Do not mark Windows native supported from cross-build results.

For each supported target: npm ci, npm run build, npm test, npm run smoke, optional npm run smoke -- --native for supported native hosts with a suitable compiler; fail on unexpected skipped tests. Check explicit two asset-test skips (optional external pack omitted) and the Linux Mac-only skip; publish artifacts only on separate approved pipeline after inspection. Use npm pack --dry-run --ignore-scripts and temporary local package smoke; no auto release, publish, credentials or workflows here. A CI run must record Node/compiler versions and checksums, never secrets.
