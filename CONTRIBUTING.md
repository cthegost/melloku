# Contributing

To develop or review this pre-release, use an existing supported Node/npm, check the exact lock file, run npm ci, npm run build, npm test, and npm run smoke. Do not update lock versions simply to make a local build pass. On a supported system with a compiler, run npm run smoke -- --native.

- Explain intended language semantics in SPEC.md before changing an implementation that differs between AST/IR/WASM/native.
- Add deterministic regression tests for diagnostics, evaluation order, integer boundaries, resource budgets and old/new compatibility where relevant.
- Separate throughput, cold startup, compilation and memory; include exact toolchain versions, workload checksums, raw measurements and matched controls before claiming a performance improvement.
- .mku for new examples; preserve .vibe, old CLI/env and ABI v1 compatibility.
- Do not add dependency or syntax changes unnecessarily. Do not commit credentials, private paths, user content, unlicensed assets, compiled app bundles or node_modules.
- Two asset-only test definitions are explicitly skipped when the third-party pack is omitted; do not turn skips into claimed passes or hide meaningful failures.

The project-owned code in this candidate uses MIT + No Claude 1.0 (see LICENSE). Preserve applicable third-party notices; include only contributions you may license under these terms. Use GitHub issues and proposed patches for non-security topics. The npm package remains marked private.
