'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const size=Number(process.argv[2]||1023),active=process.argv[3]==='active',wide=process.argv[4]==='wide';
const source=path.join(__dirname,'../examples/roi-overlap-batch.mku'),ir=lower(compile(fs.readFileSync(source,'utf8'),'roi-overlap-batch.mku'));
const artifact=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer:wide?'linear-wide':'linear',depth:'inline',loop:'proved'});assert.deepEqual(artifact.provenLoops,[]);
const data=new Float64Array(size*8);for(let i=0;i<size;i++)data.set([0,0,2,2,0,0,1,1],i*8);
const counts={},Instance=WebAssembly.Instance;
WebAssembly.Instance=new Proxy(Instance,{construct(target,[module,imports]){
 const vibe=Object.fromEntries(Object.entries(imports.vibe).map(([name,fn])=>[name,(...args)=>{counts[name]=(counts[name]||0)+1;return fn(...args);}]));
 return new target(module,{...imports,vibe});
}});
let vm;try{vm=createWasmRuntime(artifact,()=>{},undefined,active?{signal:new AbortController().signal}:{});}finally{WebAssembly.Instance=Instance;}
const out=vm.callF64ArrayResult('roi_overlap_batch',data);assert.equal(out.length,size);assert.ok(out.every(x=>x===.25));
assert.equal(counts.f64_array_get??0,active||size*8>(wide?40956:8188)?size*8:0);assert.equal(counts.f64_array_set??0,wide&&!active&&size*8<=40956?0:size);
console.log(JSON.stringify({size,active,wide,resultLength:out.length,allScores:.25,counts,proof:artifact.provenLoops,logicalInputAllocation:16+data.length*8,logicalGuestOutputAllocation:16+size*8,logicalCopyOutAllocation:16+size*8,rawOutputBudgetBytes:size*8},null,2));
