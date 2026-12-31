import type { Program } from './compiler';
import { run } from './runtime';
import { executionOptionsFromEnv } from './runtime/limits';
import { standardLibrary } from './stdlib';
import { withLineInput } from './input';
import { withOutput } from './output';
import type { RunOptions } from './run-options';
import { lower } from './ir';
import { buildWasm, runWasm, wasmBuildOptionsFromEnv } from './wasm';
import { packageWasm } from './wasm/package';
import { buildNative, nativePackageOptionsFromEnv } from './native/package';

// Only execution commands load runtimes and backend code. The check path never imports this module.
export function execute(command:string, program:Program, args:string[],runOptions?:RunOptions):void {
  if(command==='run'||command==='wasm'){
    const config=runOptions!,options=executionOptionsFromEnv(process.env);
    withLineInput(config.input,read=>withOutput(config.output,options,write=>{
      if(command==='run')return run(program,standardLibrary(write,read,config.guestArgs),options);
      return runWasm(buildWasm(lower(program),wasmBuildOptionsFromEnv(process.env)),write,read,options,config.guestArgs);
    }));
  }
  else if (command === 'build-wasm') { packageWasm(buildWasm(lower(program),wasmBuildOptionsFromEnv(process.env)),args[2]!); console.log(`Built: ${args[2]}`); }
  else if (command === 'build-native') { buildNative(lower(program),args[2]!,args[3]!,nativePackageOptionsFromEnv(process.env)); console.log(`Built native: ${args[3]}`); }
}
