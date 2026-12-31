'use strict';
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runWasm } = require('./wasm/host');
const { executionOptionsFromEnv } = require('./runtime/limits');
const { withLineInput } = require('./input');
try {
  const metadata=JSON.parse(readFileSync(join(__dirname,'program.json'),'utf8'));
  if (metadata.version !== 1) throw new Error('Unsupported VIBE WASM package version');
  const artifact={bytes:readFileSync(join(__dirname,'program.wasm')),locations:metadata.locations,strings:metadata.strings,functions:metadata.functions,records:metadata.records,enums:metadata.enums,inlineMeter:metadata.inlineMeter,linearBuffer:metadata.linearBuffer,wideLinearBuffer:metadata.wideLinearBuffer,inlineDepth:metadata.inlineDepth};
  const args=process.argv.slice(2);
  if(args[0]==='--input'&&(args.length!==2||!args[1]))throw new Error('Usage: node run.cjs --input FILE');
  const inputPath=args[0]==='--input'?args[1]:undefined;
  withLineInput(inputPath,read=>runWasm(artifact,text=>process.stdout.write(text),read,executionOptionsFromEnv(process.env)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode=1;
}
