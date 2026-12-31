# Security and limitations

Melloku is experimental; this development candidate is not a published release. No dedicated vulnerability reporting endpoint is claimed. Please contact the project owner privately before sharing a security report; do not post exploit details or sensitive information in a public issue. Include a minimal source example, command, full diagnostic, platform, Node version and expected/actual behavior. Do not include production secrets, customer data or unrelated files.

Language limits (fuel, call depth, logical allocations, output bytes, deadline and cancellation) are defense-in-depth for the checked runtime. They do not provide OS memory/CPU isolation, security against hostile host callbacks, or a guarantee against blocking I/O, OOM or system signals.

Native AOT accepts typed, checked IR produced by Melloku; it is not a verifier of hand-written IR or arbitrary C. Native output runs as a normal process with the current user's privileges. Only use trusted source with appropriate process isolation. No network restrictions or total heap cap are provided by the language.

Project-owned candidate code uses MIT + No Claude 1.0 (see LICENSE). License terms are not a technical security boundary. The npm package remains unpublished and marked private. No public bug-bounty claims.
