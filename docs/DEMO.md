# Demo transcript

Commands below use the extracted source tree; no network install needed for the precompiled compiler. Verified actual output of the same original integer example under AST, WASM and experimental native stock/S1. Use a fresh output directory for package commands.

~~~sh
npm run melloku -- run examples/checked-squares.mku
# 385
npm run melloku -- wasm examples/checked-squares.mku
# 385
npm run vibe -- wasm examples/gcd.vibe
# 21
npm run melloku -- build-wasm examples/checked-squares.mku demo-wasm
node demo-wasm/run.cjs
# 385
MELLOKU_NATIVE_OPTIMIZATION=s1 npm run melloku -- build-native examples/checked-squares.mku sum_squares demo-native
./demo-native/program run 10
# RESULT 385
~~~

A native command needs supported host and installed system compiler; see README. No reliance on game assets, network or audio. A local package install exposes a project-local bin named melloku only; no global installation required.
