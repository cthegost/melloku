'use strict';
// Correctness-only oracle, never part of timed controls. Depends solely on the
// explicitly supplied already-built Melloku project and included workload.
const fs=require('node:fs'),path=require('node:path');
const [project,file,seed,fuel]=process.argv.slice(2);
const dist=path.resolve(project,'dist/src');
const {compile}=require(path.join(dist,'compiler')),{lower}=require(path.join(dist,'ir'));
const {buildWasm,createWasmRuntime}=require(path.join(dist,'wasm'));
try {
 const ir=lower(compile(fs.readFileSync(file,'utf8'),'work1.vibe'));
 const vm=createWasmRuntime(buildWasm(ir),()=>{throw Error('unexpected output')},undefined,{maxSteps:Number(fuel)});
 console.log(vm.callInt('work',[Number(seed)]));
}catch(e){console.log(e instanceof Error?e.message:String(e));}
