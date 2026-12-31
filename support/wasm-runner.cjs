'use strict';
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runWasm } = require('./wasm/host');
const { executionOptionsFromEnv } = require('./runtime/limits');
const { withLineInput } = require('./input');
const { withOutput } = require('./output');
const { parseRunOptions } = require('./run-options');
try {
  const metadata=JSON.parse(readFileSync(join(__dirname,'program.json'),'utf8'));
  if (metadata.version !== 1) throw new Error('Unsupported VIBE WASM package version');
  const artifact={bytes:readFileSync(join(__dirname,'program.wasm')),locations:metadata.locations,strings:metadata.strings,functions:metadata.functions,records:metadata.records,enums:metadata.enums,inlineMeter:metadata.inlineMeter,linearBuffer:metadata.linearBuffer,wideLinearBuffer:metadata.wideLinearBuffer,inlineDepth:metadata.inlineDepth};
  const config=parseRunOptions(process.argv.slice(2)),options=executionOptionsFromEnv(process.env);
  withLineInput(config.input,read=>withOutput(config.output,options,write=>runWasm(artifact,write,read,options,config.guestArgs)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode=1;
}
