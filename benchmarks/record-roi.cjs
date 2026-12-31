'use strict';
// node benchmarks/record-roi.cjs > results.json
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),modes=['js','scalar','record'];
function stats(values){const s=[...values].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};}
if(process.argv[2]==='--worker'){
const round=Number(process.argv[3]),{compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const get=p=>fs.readFileSync(path.join(root,p),'utf8'),scalar=get('examples/roi-overlap.mku').split('fn main():int')[0];
const source=get('examples/record-roi.mku')+'\n'+scalar+`
fn scalar_bridge(ax:f64,ay:f64,aw:f64,ah:f64,bx:f64,by:f64,bw:f64,bh:f64):f64 {
  return roi_overlap(ax,ay,aw,ah,bx,by,bw,bh);
}`;
const vm=createWasmRuntime(buildWasm(lower(compile(source,'record-bench.mku'))),()=>{});
let seed=round+18336;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%1000/8;};
const fixtures=Array.from({length:256},()=>[rand(),rand(),rand()+0.125,rand()+0.125,rand(),rand(),rand()+0.125,rand()+0.125]);
function js(v){const a={x:v[0],y:v[1],w:v[2],h:v[3]},b={x:v[4],y:v[5],w:v[6],h:v[7]};const dx=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)),dy=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));return dx*dy/(a.w*a.h);}
const fn={js,scalar:v=>vm.callNumeric('scalar_bridge',v),record:v=>vm.callNumeric('classify',v)};
for(const a of fixtures)for(const mode of modes)assert.equal(fn[mode](a),js(a));
const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]],samples={js:[],scalar:[],record:[]};let sink=0;
for(let pass=0;pass<27;pass++)for(const ix of orders[(round+pass)%6]){
const mode=modes[ix],f=fn[mode],t=process.hrtime.bigint();for(let j=0;j<8;j++)for(const a of fixtures)sink+=f(a);const us=Number(process.hrtime.bigint()-t)/1000/(8*fixtures.length);if(pass>=6)samples[mode].push(us);
}
console.log(JSON.stringify({samples,sink,verified:fixtures.length}));return;
}
const workers=[];for(let i=0;i<6;i++){const r=spawnSync(process.execPath,[__filename,'--worker',String(i)],{encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr);workers.push(JSON.parse(r.stdout));}
console.log(JSON.stringify({scope:'Same fractional rectangle overlap. Both Melloku modes share one VM with identical safe execution limits. Scalars use the original function through one numeric bridge call; records use same number of internal computation calls with two immutable constructors, their explicit allocation charges and field accesses. JS creates ordinary objects from the same dense args and does direct arithmetic; does not provide equivalent execution limits. No native records support, not whole Lumina.',method:'6 distinct fresh processes; per-worker 6 warm blocks and 21 measured blocks, every order alternates; per block 2048 calls, timer divided by 2048. p95 over block means, not individual latency. 1536 verified fixtures.',environment:{node:process.version,platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},unit:'µs per classification',summary:Object.fromEntries(modes.map(k=>[k,stats(workers.flatMap(w=>w.samples[k]))])),pairedRecordVsScalar:workers.filter(w=>stats(w.samples.record).p50<stats(w.samples.scalar).p50).length,verified:workers.reduce((n,w)=>n+w.verified,0),workers},null,2));
