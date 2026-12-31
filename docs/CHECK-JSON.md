# Machine-readable checks (candidate, version 1)

Use `node dist/src/cli.js check --json main.mku`, or `npm run --silent melloku -- check --json main.mku`. The usual `check main.mku` still prints a human-readable result. The JSON flag is only valid on `check`; it can precede or follow the filename. The check reads the entry and its imports, validates them, and never executes the program or packages a backend.

A recognized JSON check writes one JSON record plus a newline to stdout. Exit status: 0 success, 1 failed, 2 invalid invocation. A success is `{"schemaVersion":1,"ok":true,"diagnostics":[]}`. Today the compiler stops at the first error; an array does not promise that it reports all errors at once.

Example failure when an imported module references an undefined variable:

```json
{"schemaVersion":1,"ok":false,"diagnostics":[{"code":"MK_UNKNOWN_NAME","severity":"error","message":"Unknown variable 'missing'","location":{"file":"/project/math.mku","line":2,"column":10}}]}
```

| Code | Meaning |
| --- | --- |
| MK_UNKNOWN_NAME | Unresolved variable or function |
| MK_TYPE | Type expectation or overload signature mismatch |
| MK_IMPORT | Import resolution/load failure or import cycle |
| MK_SOURCE | Other located source diagnostic (e.g. syntax or an invalid entry signature) |
| MK_INPUT | OS error reading the entry file; no source location |
| MK_USAGE | Invalid machine check invocation; no source location |
| MK_INTERNAL | Unexpected checker failure; not a user syntax error |

Read the stable code and optional location; don't match English text. Locations name the originating file including for dependencies (the import site for a missing import). Lines and UTF-16 columns are 1-based; a tab counts as one unit. No invented carets or source snippets for errors without locations. The document may include file paths or sensitive data from a program: keep diagnostics local unless the author permits sharing. The check loads only the frontend, not the execution backends. It uses the existing complete frontend on each invocation; this version has no cross-invocation cache.
