'use strict';
// node benchmarks/structured-rms.cjs > results.json
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['dispatch','structured','js-direct','js-copy','rust-copy'],sizes=[256,4096];
const stats=(a)=>{const s=[...a].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};};
const view=new DataView(new ArrayBuffer(8));function bits(x){view.setFloat64(0,x,false);return view.getBigUint64(0,false).toString(16).padStart(16,'0');}
if(process.argv[2]==='--worker'){
const mode=process.argv[3],round=Number(process.argv[4]);
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const p=path.join(root,'examples/f64-array-rms.mku'),ir=lower(compile(fs.readFileSync(p,'utf8'),p));
const art=mode==='dispatch'||mode==='structured'?buildWasm(ir,{controlFlow:mode}):null;
const rt=art?createWasmRuntime(art,()=>{}):null;
if(mode==='structured')assert.deepEqual(art.controlFlow,{structured:['square','rms','main'],fallback:[]});
function js(a){let sum=0;for(let i=0;i<a.length;i++){const x=a[i];sum+=x*x;}return Math.sqrt(sum/a.length);}
const f=mode==='js-direct'?js:mode==='js-copy'?a=>js(new Float64Array(a)):a=>rt.callF64Array('rms',a);
const samples={},checks={};let sink=0;
for(const size of sizes){
 let seed=round+19551+size;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%2049-1024)/1024;};
 const fixtures=Array.from({length:13},()=>Float64Array.from({length:size},()=>n()));checks[size]=fixtures.map(a=>bits(f(a)));
 for(let i=0;i<fixtures.length;i++)assert.equal(checks[size][i],bits(js(fixtures[i])));
 samples[size]=[];const reps=size===256?64:16;
 for(let pass=0;pass<27;pass++){let block=0;const t=process.hrtime.bigint();for(let j=0;j<reps;j++)block+=f(fixtures[(pass+j)%fixtures.length]);const us=Number(process.hrtime.bigint()-t)/1000/reps;sink+=block;if(pass>=6)samples[size].push(us);}
}
console.log(JSON.stringify({samples,checks,sink,wasmBytes:art?.bytes.length,flow:art?.controlFlow}));return;
}
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-structured-rust-'));
try{
 const rust=process.env.RUSTC||'rustc';
 const version=spawnSync(rust,['--version'],{encoding:'utf8'});assert.equal(version.status,0,version.stderr);
 const bin=path.join(dest,'rms-rust'),args=['-C','opt-level=3','-C','target-cpu=x86-64','-C','codegen-units=1',path.join(root,'benchmarks/structured-rms.rs'),'-o',bin];
 const compiled=spawnSync(rust,args,{encoding:'utf8',timeout:120000});assert.equal(compiled.status,0,compiled.stderr);
 const workers=[];
 for(let round=0;round<5;round++){
  const group={};
  for(let i=0;i<names.length;i++){
   const k=names[(i+round)%names.length],r=k==='rust-copy'?spawnSync(bin,[String(round)],{encoding:'utf8',timeout:120000}):spawnSync(process.execPath,[__filename,'--worker',k,String(round)],{encoding:'utf8',timeout:120000});
   assert.equal(r.status,0,r.stderr);
   if(k==='rust-copy'){
     const samples={256:[],4096:[]},checks={256:[],4096:[]};
     for(const line of r.stdout.trim().split('\n')){const [tag,size,i,val]=line.split(' ');if(tag==='CHECK')checks[size][Number(i)]=val;else if(tag==='S')samples[size].push(Number(i));}
     group[k]={samples,checks};
   }else group[k]=JSON.parse(r.stdout);
  }
  for(const name of names)for(const size of sizes){assert.equal(group[name].samples[size].length,21);assert.deepEqual(group[name].checks[size],group['js-direct'].checks[size]);}
  workers.push(group);
 }
 const summary={};for(const size of sizes){const tab={};for(const k of names)tab[k]=stats(workers.flatMap(w=>w[k].samples[size]));tab.structuredBeatsDispatchWorkerMedian=workers.filter(w=>stats(w.structured.samples[size]).p50<stats(w.dispatch.samples[size]).p50).length;summary[size]=tab;}
 console.log(JSON.stringify({scope:'Actual Melloku f64_array RMS, same source and checked runtime options, dispatch vs structured with probe disabled; same dense input and private copy. JS-direct control without copy; JS-copy and Rust-copy perform private input copy too, but do not implement general Melloku fuel/deadline/exception semantics. Identical exact binary64 outputs over deterministic bounded inputs. Not a complete audio app or language-wide ranking.',method:'5 fresh process groups in cyclic mode order; equal input data for every mode, 13 fixtures/size/group, bitwise result comparison. 6 warm blocks, 21 measured blocks, 64 repeated batches at 256 samples and 16 batches at 4096; each sample is mean microseconds per RMS batch. No compiler/setup/startup in timing, same host, no parallel runs. Rust uses opt-level=3 target-cpu=x86-64 codegen-units=1 and black_box around private Vec copy. Node direct and copied typed array controls. p95 over block means, not individual latency.',environment:{node:process.version,rust:version.stdout.trim(),platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},unit:'µs per complete RMS batch',verifiedInputs:5*13*(256+4096),verifiedFixtureResults:5*13*2*5,summary,wasmSizes:{dispatch:workers[0].dispatch.wasmBytes,structured:workers[0].structured.wasmBytes},workers},null,2));
}finally{fs.rmSync(dest,{recursive:true,force:true});}
