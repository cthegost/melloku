'use strict';
// node --expose-gc benchmarks/wasm-lifetime.cjs [compiled src directory]
const path=require('node:path');
const src=path.resolve(process.argv[2]||'dist/src');
if(typeof global.gc!=='function')throw new Error('Run with --expose-gc');
const {compile}=require(path.join(src,'compiler'));
const {lower}=require(path.join(src,'ir'));
const {buildWasm,createWasmRuntime}=require(path.join(src,'wasm'));
const source='fn render(i:int):int {let s="id:"+to_string(i); return string_length(s);} fn main():int{return 0;}';
const vm=createWasmRuntime(buildWasm(lower(compile(source,'lifetime.vibe'))),()=>{});
let checksum=0;
function batch(start,count) {
  for(let i=start;i<start+count;i++)checksum+=vm.callInt('render',[i]);
}
function heap() {global.gc();global.gc();return process.memoryUsage().heapUsed;}
batch(0,20000);
const baseline=heap(),samples=[];
for(let i=0;i<5;i++){batch(20000+i*50000,50000);samples.push(heap());}
if(checksum!==2318890)throw new Error('Unexpected lifetime checksum: '+checksum);
console.log(JSON.stringify({node:process.version,warmupCalls:20000,calls:250000,checksum,baseline,postGC:samples,delta:samples.at(-1)-baseline}));

