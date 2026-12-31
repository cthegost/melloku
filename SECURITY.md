# Security and limitations

Melloku is experimental; this development candidate is not a published release. No dedicated vulnerability reporting endpoint is claimed. Please contact the project owner privately before sharing a security report; do not post exploit details or sensitive information in a public issue. Include a minimal source example, command, full diagnostic, platform, Node version and expected/actual behavior. Do not include production secrets, customer data or unrelated files.

Language limits (fuel, call depth, logical allocations, output bytes, deadline and cancellation) are defense-in-depth for the checked runtime. They do not provide OS memory/CPU isolation, security against hostile host callbacks, or a guarantee against blocking I/O, OOM or system signals.

Dev.6 structured lowering is conservative; inline fuel and private linear input buffer are opt-in implementation strategies, not relaxed budgets. Active signal, cancel flag or deadline retains the original polling/access checks. The fixed, unshared backing is internal to the trusted WASM compiler/runtime; it is not raw memory access for programs. See the [exact contract](docs/WASM-PERFORMANCE.md). The host guard is not a validator/sandbox for arbitrary third-party WASM.

Dev.7 optional inline call depth preserves the same exact limit and first source error. The proved loop is enabled only for a conservative statically no-trap read-only region with runtime-validated bounded indices, private buffer, depth and sufficient exact fuel; the original loop executes when any guard fails. Active polling is never bypassed. The proof planner is not a verifier for hand-written IR or arbitrary WASM; see [full contract](docs/WASM-PERFORMANCE.md).

Dev.8 typed result calls reserve both independent output allocation and raw binary bytes against the original invocation limits before exposing a result, validate scoped handles, retain no shared/pointer escape and preserve pre/post-copy cancellation checks. The optional fixed 384 KiB arena has disjoint input and first guest-array slots; active/oversized cases keep original host representation and polling. Owned private WASM regions and headers are scrubbed on return/error, not a guarantee of zeroization of arbitrary JS heap or caller-owned copies. The logical allocation cap is not a process memory cap. [Contract](docs/ROI-BULK.md).

Native AOT accepts typed, checked IR produced by Melloku; it is not a verifier of hand-written IR or arbitrary C. Native output runs as a normal process with the current user's privileges. Only use trusted source with appropriate process isolation. No network restrictions or total heap cap are provided by the language.

Project-owned candidate code uses MIT + No Claude 1.0 (see LICENSE). License terms are not a technical security boundary. The npm package remains unpublished and marked private. No public bug-bounty claims.
