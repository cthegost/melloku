import type { Program } from './compiler';
import { run } from './runtime';
import { executionOptionsFromEnv } from './runtime/limits';
import { standardLibrary } from './stdlib';
import { withLineInput } from './input';
import { lower } from './ir';
import { buildWasm, runWasm, wasmBuildOptionsFromEnv } from './wasm';
import { packageWasm } from './wasm/package';
import { buildNative, nativePackageOptionsFromEnv } from './native/package';

// Only execution commands load runtimes and backend code. The check path never imports this module.
export function execute(command:string, program:Program, args:string[]):void {
  if (command === 'run') withLineInput(args[3],read=>run(program,standardLibrary(text=>process.stdout.write(text),read),executionOptionsFromEnv(process.env)));
  else if (command === 'build-wasm') { packageWasm(buildWasm(lower(program),wasmBuildOptionsFromEnv(process.env)),args[2]!); console.log(`Built: ${args[2]}`); }
  else if (command === 'build-native') { buildNative(lower(program),args[2]!,args[3]!,nativePackageOptionsFromEnv(process.env)); console.log(`Built native: ${args[3]}`); }
  else if (command === 'wasm') withLineInput(args[3],read=>runWasm(buildWasm(lower(program),wasmBuildOptionsFromEnv(process.env)),text=>process.stdout.write(text),read,executionOptionsFromEnv(process.env)));
}
