'use strict';
// node benchmarks/f64-array-rms.cjs > results.json
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['js','scalar','bulk'],sizes=[16,256,4096];
const stats=(a)=>{const s=[...a].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};};
if(process.argv[2]==='--worker'){
const round=Number(process.argv[3]),{compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const p=path.join(root,'examples/f64-array-rms.mku'),rt=createWasmRuntime(buildWasm(lower(compile(fs.readFileSync(p,'utf8'),p))),()=>{});
let seed=round+19321;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%2049-1024)/1024;};
function js(a){let sum=0;for(let i=0;i<a.length;i++){const x=a[i];sum+=x*x;}return Math.sqrt(sum/a.length);}
function scalar(a){let sum=0;for(let i=0;i<a.length;i++)sum+=rt.callNumeric('square',[a[i]]);return Math.sqrt(sum/a.length);}
const fns={js,scalar,bulk:a=>rt.callF64Array('rms',a)},orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]],samples={};let sink=0,verified=0;
for(const size of sizes){
 const buffers=Array.from({length:13},()=>Float64Array.from({length:size},()=>n()));for(const b of buffers){const ref=js(b);assert.equal(scalar(b),ref);assert.equal(fns.bulk(b),ref);verified+=size;}
 const reps=Math.max(2,Math.ceil(640/size)),group={js:[],scalar:[],bulk:[]};samples[size]=group;
 for(let pass=0;pass<27;pass++)for(const ix of orders[(round+pass)%6]){
   const k=names[ix],f=fns[k],t=process.hrtime.bigint();for(let j=0;j<reps;j++)sink+=f(buffers[(pass+j)%buffers.length]);const us=Number(process.hrtime.bigint()-t)/1000/reps;
   if(pass>=6)group[k].push(us);
 }
}
console.log(JSON.stringify({samples,verified,sink}));return;
}
const workers=[];for(let i=0;i<6;i++){const r=spawnSync(process.execPath,[__filename,'--worker',String(i)],{encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr);workers.push(JSON.parse(r.stdout));}
const summary={};for(const size of sizes){const tab={};for(const name of names)tab[name]=stats(workers.flatMap(w=>w.samples[size][name]));tab.bulkVsScalarWorkerMedianWins=workers.filter(w=>stats(w.samples[size].bulk).p50<stats(w.samples[size].scalar).p50).length;summary[size]=tab;}
console.log(JSON.stringify({description:'RMS of deterministic synthetic fractional digital sample buffers. Direct JS numeric control, old scalar WASM calls to the same square() function with JS reduction, new f64_array WASM RMS with one numeric result after copying entire Float64Array to a private guest buffer, allocation and guest loop counted. All three calculate same order/equivalent values for bounded valid inputs; many scalar calls get separate budgets while one bulk invocation shares a single budget, so this is a practical integration comparison, not a fully identical error/termination contract on arbitrary inputs. JS has no general Melloku execution limits. No real audio recording or TinyASR/Lumina runtime.',method:'6 fresh processes; per n, 13 prebuilt arrays, rotate all 6 orders, 6 warm blocks and 21 measured blocks of max(2,ceil(640/n)) RMS batches; µs per complete RMS batch; p95 across block means, not individual latency. Input creation outside timing; bulk private copy inside timing. Sequential workers, no parallel benchmarking.',environment:{node:process.version,platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},unit:'µs per entire RMS',verifiedSamples:workers.reduce((n,w)=>n+w.verified,0),summary,workers},null,2));
