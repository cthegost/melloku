'use strict';
// node benchmarks/proof-loop-rms.cjs > results.json
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['lab06-quiet','lab07-quiet','lab06-active','lab07-active','js-direct','js-copy','rust-copy'],sizes=[256,4096];
const stats=(a)=>{const s=[...a].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};};
const view=new DataView(new ArrayBuffer(8));function bits(x){view.setFloat64(0,x,false);return view.getBigUint64(0,false).toString(16).padStart(16,'0');}
function fixtures(round,size){let seed=round+19551+size;const n=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%2049-1024)/1024;};return Array.from({length:13},()=>Float64Array.from({length:size},()=>n()));}
if(process.argv[2]==='--worker'){
const mode=process.argv[3],round=Number(process.argv[4]);
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const p=path.join(root,'examples/f64-array-rms.mku'),coldInput=fixtures(round,4096)[0];
function js(a){let sum=0;for(let i=0;i<a.length;i++){const x=a[i];sum+=x*x;}return Math.sqrt(sum/a.length);}
const isVm=mode.startsWith('lab06-')||mode.startsWith('lab07-'),start=process.hrtime.bigint();
const art=isVm?buildWasm(lower(compile(fs.readFileSync(p,'utf8'),p)),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:mode.startsWith('lab07-')?'proved':'checked'}):null;
const rt=art?createWasmRuntime(art,()=>{},undefined,mode.endsWith('-active')?{signal:new AbortController().signal}:undefined):null;
const f=mode==='js-direct'?js:mode==='js-copy'?a=>js(new Float64Array(a)):a=>rt.callF64Array('rms',a);
const first=f(coldInput),coldMs=Number(process.hrtime.bigint()-start)/1e6;
assert.equal(bits(first),bits(js(coldInput)));if(isVm)assert.deepEqual(art.controlFlow,{structured:['square','rms','main'],fallback:[]});
const samples={},checks={};let sink=0;
for(const size of sizes){
 const rows=fixtures(round,size);checks[size]=rows.map(a=>bits(f(a)));
 for(let i=0;i<rows.length;i++)assert.equal(checks[size][i],bits(js(rows[i])));
 samples[size]=[];const reps=size===256?64:16;
 for(let pass=0;pass<27;pass++){let block=0;const t=process.hrtime.bigint();for(let j=0;j<reps;j++)block+=f(rows[(pass+j)%rows.length]);const us=Number(process.hrtime.bigint()-t)/1000/reps;sink+=block;if(pass>=6)samples[size].push(us);}
}
console.log(JSON.stringify({samples,checks,sink,coldMs:isVm?coldMs:null,wasmBytes:art?.bytes.length,flow:art?.controlFlow}));return;
}
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-proof-rust-'));
try{
 const rust=process.env.RUSTC||'rustc';
 const version=spawnSync(rust,['--version'],{encoding:'utf8'});assert.equal(version.status,0,version.stderr);
 const bin=path.join(dest,'rms-rust'),args=['-C','opt-level=3','-C','target-cpu=x86-64','-C','codegen-units=1',path.join(root,'benchmarks/structured-rms.rs'),'-o',bin];
 const compiled=spawnSync(rust,args,{encoding:'utf8',timeout:120000});assert.equal(compiled.status,0,compiled.stderr);
 const workers=[];
 for(let round=0;round<7;round++){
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
 const summary={};for(const size of sizes){const tab={};for(const k of names)tab[k]=stats(workers.flatMap(w=>w[k].samples[size]));for(const mode of ['quiet','active'])tab['lab07BeatsLab06_'+mode]=workers.filter(w=>stats(w['lab07-'+mode].samples[size]).p50<stats(w['lab06-'+mode].samples[size]).p50).length;summary[size]=tab;}
 const coldMs=Object.fromEntries(names.filter(n=>n.startsWith('lab06-')||n.startsWith('lab07-')).map(k=>[k,stats(workers.map(w=>w[k].coldMs))]));
 console.log(JSON.stringify({scope:'Same real f64_array RMS, structured lowering, inline source fuel meter, linear buffer and inline depth both builds. Lab06-equivalent checked loop (prior artifact byte identical) versus Lab07 proved bounded pure reduction, exact fuel pre-debit only when full guard holds; active must fall back. Both quiet retain original default limits, no signal/deadline/cancelFlag configured; active has same non-aborted AbortSignal, old step and array checks in both. Each Melloku call includes private snapshot, checked reads, logical allocation/fuel, output/depth accounting and disposal; both scrub private page; Lab07 eliminates only checks proven redundant for the guarded no-trap read-only loop and preserves exact source-fuel debit and fallbacks. JS direct/no copy, JS typed copy and Rust private Vec copy controls lack general guest budget or explicit scrub. Same exact binary64 results.',method:'7 fresh process groups in cyclic mode order; equal input data for every mode, 13 fixtures/size/group, exact bits comparison. Warm: 6 warm blocks / 21 measured, 64 repeated batches at 256 and 16 at 4096; each sample is mean µs per whole RMS. Cold: milliseconds in first use of same prepared 4096 array, includes source read, compile+WASM construction, VM instantiation and first call/copy; excludes Node process startup/module imports and input fixture generation. No warm compiler state. Rust fixed compiler flags and copy, no cold comparison to different runtime initialization. Same host, no parallel runs. p95 over block means, not individual latency.',environment:{node:process.version,rust:version.stdout.trim(),platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},unit:'µs per complete RMS batch warm; cold ms',verifiedInputs:7*13*(256+4096),verifiedFixtureResults:7*13*2*7,summary,coldMs,wasmSizes:{lab06:workers[0]['lab06-quiet'].wasmBytes,lab07:workers[0]['lab07-quiet'].wasmBytes},workers},null,2));
}finally{fs.rmSync(dest,{recursive:true,force:true});}
