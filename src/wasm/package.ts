import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { WasmArtifact } from './index';

// A fresh directory prevents overwriting user files and keeps failure cleanup safe.
export function packageWasm(artifact:WasmArtifact,destination:string):void {
  mkdirSync(destination);
  try {
    mkdirSync(join(destination,'wasm')); mkdirSync(join(destination,'runtime')); mkdirSync(join(destination,'compiler'));
    writeFileSync(join(destination,'program.wasm'),artifact.bytes);
    writeFileSync(join(destination,'program.json'),JSON.stringify({version:1,locations:artifact.locations,strings:artifact.strings,functions:artifact.functions,records:artifact.records,enums:artifact.enums,controlFlow:artifact.controlFlow,inlineMeter:artifact.inlineMeter,linearBuffer:artifact.linearBuffer,wideLinearBuffer:artifact.wideLinearBuffer,inlineDepth:artifact.inlineDepth,provenLoops:artifact.provenLoops})+'\n');
    const dist=resolve(__dirname,'..');
    copyFileSync(resolve(dist,'../../LICENSE'),join(destination,'MELLOKU-LICENSE.txt'));
    for (const file of ['wasm/host.js','wasm/linear-buffer.js','runtime/limits.js','runtime/guest-args.js','runtime/conversion.js','runtime/strings.js','runtime/int-array.js','runtime/f64-array.js','runtime/record.js','runtime/record-vector.js','runtime/record-map.js','runtime/enum.js','compiler/diagnostics.js','input.js','output.js','run-options.js']) copyFileSync(join(dist,file),join(destination,file));
    copyFileSync(resolve(dist,'../../support/wasm-runner.cjs'),join(destination,'run.cjs'));
  } catch (error:unknown) { rmSync(destination,{recursive:true,force:true}); throw error; }
}
