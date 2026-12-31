'use strict';
// node benchmarks/f64-roi.cjs > result.json
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),os=require('node:os'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['js','melloku'];
const avg=(d)=>{const s=[...d].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};};
if(process.argv[2]==='--worker'){
const round=Number(process.argv[3]),{compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
let seed=round+53591;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%10000/8;};
const fixtures=Array.from({length:256},()=>[n(),n(),n()+0.125,n()+0.125,n(),n(),n()+0.125,n()+0.125]);
const f=path.join(root,'examples/roi-overlap.mku');
const tInit=process.hrtime.bigint(),rt=createWasmRuntime(buildWasm(lower(compile(fs.readFileSync(f,'utf8'),f))),()=>{});
const setupMs=Number(process.hrtime.bigint()-tInit)/1e6;
function js([x,y,w,h,bx,by,bw,bh]){const dx=Math.max(0,Math.min(x+w,bx+bw)-Math.max(x,bx)),dy=Math.max(0,Math.min(y+h,by+bh)-Math.max(y,by));return dx*dy/(w*h);}
const fns={js,melloku:(a)=>rt.callNumeric('roi_overlap',a)};
for(const a of fixtures)assert.equal(fns.js(a),fns.melloku(a));
const samples={js:[],melloku:[]};let sink=0;
for(let pass=0;pass<33;pass++)for(let i=0;i<2;i++){
 const name=names[(pass+i+round)%2],fn=fns[name];const t=process.hrtime.bigint();for(let j=0;j<16;j++)for(const a of fixtures)sink+=fn(a);const us=Number(process.hrtime.bigint()-t)/1000/(16*fixtures.length);if(pass>=8)samples[name].push(us);
}
console.log(JSON.stringify({samples,verified:fixtures.length,sink,setupMs,rssKiB:process.resourceUsage().maxRSS}));return;
}
const workers=[];for(let i=0;i<8;i++){const r=spawnSync(process.execPath,[__filename,'--worker',String(i)],{encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr);workers.push(JSON.parse(r.stdout));}
console.log(JSON.stringify({description:'Actual new Melloku f64 ROI overlap function; JS direct Math.min/Math.max control. Bounded finite rectangles, positive width/height. All answers exactly identical. Not an extracted Lumina pipeline or a complete app; JS lacks Melloku runtime execution limits.',environment:{node:process.version,platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},method:'8 new processes; within each alternate the algorithms every measured block, 8 warm blocks and 25 measured, 4096 calls/block. Fixtures allocated before timing, one normal typed wasm host call per classification. µs per ROI averaged for each block; p95 is of block means, not individual latency. Not a cross-language generic performance claim.',unit:'µs per call',summary:Object.fromEntries(names.map(n=>[n,avg(workers.flatMap(w=>w.samples[n]))])),workerMedianWins:workers.filter(w=>avg(w.samples.melloku).p50<avg(w.samples.js).p50).length,verified:workers.reduce((n,w)=>n+w.verified,0),workers},null,2));
