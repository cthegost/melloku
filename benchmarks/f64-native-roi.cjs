'use strict';
// node benchmarks/f64-native-roi.cjs > results.json
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['js','wasm','native'];
const source=fs.readFileSync(path.join(root,'examples/roi-overlap.mku'),'utf8')+`
fn work(seed:int):int {
  let i=0;let total=0;
  while(i<4096) {
    let ax=to_f64((i*37+seed)%1000)*0.125;
    let ay=to_f64((i*13+seed)%800)*0.125;
    let bx=to_f64((i*17+seed)%900)*0.125;
    let by=to_f64((i*11+seed)%700)*0.125;
    total=total+to_int(roi_overlap(ax,ay,47.375,30.125,bx,by,39.625,21.875)*1000000.0);
    i=i+1;
  }
  return total;
}
`;
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
function oracle(seed){let total=0;for(let i=0;i<4096;i++){
 const ax=((i*37+seed)%1000)*0.125,ay=((i*13+seed)%800)*0.125,bx=((i*17+seed)%900)*0.125,by=((i*11+seed)%700)*0.125;
 const dx=Math.max(0,Math.min(ax+47.375,bx+39.625)-Math.max(ax,bx)),dy=Math.max(0,Math.min(ay+30.125,by+21.875)-Math.max(ay,by));
 total+=Math.trunc(dx*dy/(47.375*30.125)*1000000.0);
}return total;}
function stats(a){const s=[...a].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};}
if(process.argv[2]==='--worker'){
 const k=process.argv[3],seed=Number(process.argv[4]);
 const runtime=k==='wasm'?createWasmRuntime(buildWasm(lower(compile(source,'native-roi.mku'))),()=>{},undefined,{maxSteps:50000000}):null;
 const calc=k==='js'?oracle:s=>runtime.callInt('work',[s]);const samples=[];
 for(let i=0;i<30;i++){const s=seed+i,t=process.hrtime.bigint(),value=calc(s),ms=Number(process.hrtime.bigint()-t)/1e6;if(i>=6)samples.push({seed:s,ms,value});}
 console.log(JSON.stringify(samples));return;
}
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-native-roi-bench-'));
try{
 const {buildNative}=require('../dist/src/native/package'),pkg=path.join(dest,'pkg');
 buildNative(lower(compile(source,'native-roi.mku')),'work',pkg,{optimization:'stock'});
 const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]],workers=[];
 for(let n=0;n<6;n++){const group={},seed=12+31*n;
 for(const i of orders[n]){
  const mode=names[i],r=mode==='native'?spawnSync(path.join(pkg,'program'),['bench',String(seed),'6','24'],{encoding:'utf8',timeout:120000}):spawnSync(process.execPath,[__filename,'--worker',mode,String(seed)],{encoding:'utf8',timeout:120000});
  assert.equal(r.status,0,r.stderr);
  group[mode]=mode==='native'?r.stdout.trim().split('\n').map(l=>{const [seed,ms,value]=l.split(' ').map(Number);return {seed,ms,value};}):JSON.parse(r.stdout);
  assert.equal(group[mode].length,24);for(const sample of group[mode])assert.equal(sample.value,oracle(sample.seed));
 }workers.push(group);}
 const result={description:'Melloku native f64 internal computation vs identical Melloku source in WASM vs direct JS control. 4096 fractional ROIs, integer projection to a sum. Same stock semantics, per-run 50M step allowance for WASM/native; budgets not exhausted, no deadline or cancellation configured. JS is the unmetered incumbent control, not equal-runtime guarantees. All results checked with oracle. No actual Lumina source/video or app migration.',unit:'ms per full batch of 4096 ROIs',environment:{node:process.version,platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},method:'6 groups in all mode permutations; fresh process per mode/group; identical seeds, 6 warm batches then 24 measured batches each. Native uses existing runner bench around invoke, WASM and JS use hrtime around the calculation. Process startup, compiler initialization and output formatting outside timed samples. No parallel runs. p95 over actual batch durations.',summary:Object.fromEntries(names.map(k=>[k,stats(workers.flatMap(w=>w[k].map(s=>s.ms)))])),pairedNativeVsJS:workers.filter(w=>stats(w.native.map(s=>s.ms)).p50<stats(w.js.map(s=>s.ms)).p50).length,verifiedChecksums:6*24*3,workers};
 console.log(JSON.stringify(result,null,2));
}finally{fs.rmSync(dest,{recursive:true,force:true});}
