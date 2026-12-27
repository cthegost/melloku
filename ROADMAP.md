# Roadmap

0.2.0 is a candidate, not a stable release. Current scope: typed AST, IR/WASM, checked integer subset AOT with stock and opt-in S1, macOS arm64/x64 and Linux x64 native target selection, backward compatibility with VIBE.

Next research / engineering tasks, not commitments:
- Expand native support to strings, input and real main; preserve exact Unicode, limits and diagnostics.
- Validate a real Windows x64 toolchain/runner with platform clock, cancellation, binary I/O and safe compiler launch. 32-bit targets remain out of current scope.
- Measure interruptible execution and memory without weakening safety; prioritize matched tests over broad performance claims.
- Expand language features: richer collections, user-defined structures, error handling, modules and host APIs.
- Cross-platform CI, package release verification, documentation, editor grammar (no VS Code plugin installed yet).

The asset-free Crystal Runner example is optional; tower-defense rules are included only as test fixtures. No generated game/application/site or third-party assets are released here.
