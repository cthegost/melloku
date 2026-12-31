'use strict';
// Reproduce on Linux: RUSTC=/path/to/rustc node benchmarks/grouped-frame.cjs
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),{performance}=require('node:perf_hooks'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'dist/src/cli.js'),node=process.execPath;
const d=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-grouped-frame-')),rust=process.env.RUSTC||'rustc',rv=spawnSync(rust,['--version'],{encoding:'utf8'});
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function exec(bin,args){const p=spawnSync(bin,args,{encoding:'utf8',env,timeout:65000,maxBuffer:1024*1024});assert.ifError(p.error);assert.equal(p.status,0,p.stderr);return p.stdout;}
function execute(spec){return JSON.parse(exec('python3',[path.join(__dirname,'cold-resource.py'),spec.bin,...spec.args]));}
function median(a){return [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];}
function hash(x){return createHash('sha256').update(x).digest('hex');}
const out={method:'Linux cold elapsed and child max RSS (ru_maxrss, including process startup and runtime; wrapper startup excluded). Same warmed fixture/cache, one warm pass, five rotated paired blocks. Direct Node/Rust linear first-seen grouping, no guest resource contracts; Node materializes the file, Rust streams. No native Melloku text support. Direct controls are not optimised hash maps.',node:process.version,rust:rv.status===0?rv.stdout.trim():null,os:os.platform()+' '+os.arch(),grouped:[]};
function modes(a){return{bin:node,args:a};}
try{
 if(out.rust)exec(rust,['-O',path.join(__dirname,'grouped-frame-control.rs'),'-o',path.join(d,'rust-report')]);
 const program=path.join(root,'examples/grouped-frame-report/main.mku'),pkg=path.join(d,'pkg');exec(node,[cli,'build-wasm',program,pkg]);
 for(const [count,groups] of [[4096,8],[4096,64]]){
  const expected=new Map(),rows=[];let bad=0;
  for(let i=0;i<count;i++){const value=i*31%97;if(i%11===0){rows.push('missing-tab');bad++;}else if(i%13===0){rows.push('negative\t-1');bad++;}else{
   const group=(i*17)%groups, name=(group%5===0?'🎥сцена':'scene')+group;
   rows.push(name+'\t'+value);const c=expected.get(name)||[0,0,0];c[0]++;c[1]+=Number(value>16);c[2]+=value;expected.set(name,c);
  }}
  assert.equal(expected.size,groups);
  const bytes=rows.join('\r\n'),f=path.join(d,'data');fs.writeFileSync(f,bytes);
  const report=[...expected].map(([name,c])=>[name,...c].join('\t')).join('\n')+'\nrejected='+bad+'\n';
  const set={'melloku-cli-run':modes([cli,'run',program,'--input',f]),'melloku-cli-wasm':modes([cli,'wasm',program,'--input',f]),'melloku-portable-wasm':modes([path.join(pkg,'run.cjs'),'--input',f]),'node-direct':modes([path.join(__dirname,'grouped-frame-control.cjs'),f])};
  if(out.rust)set['rust-direct']={bin:path.join(d,'rust-report'),args:[f]};
  const keys=Object.keys(set),samples=Object.fromEntries(keys.map(k=>[k,[]]));for(let i=-1;i<5;i++)for(let j=0;j<keys.length;j++){
    const k=keys[(i+1+j)%keys.length],m=execute(set[k]);assert.equal(m.out,report,k);if(i>=0)samples[k].push({ms:m.ms,peak_rss_kib:m.peak_rss_kib});
  }
  out.grouped.push({rows:count,groups:expected.size,bytes:Buffer.byteLength(bytes),sha256:hash(bytes),report_sha256:hash(report),p50_ms:Object.fromEntries(keys.map(k=>[k,median(samples[k].map(x=>x.ms))])),p50_peak_rss_kib:Object.fromEntries(keys.map(k=>[k,median(samples[k].map(x=>x.peak_rss_kib))])),samples});
 }
 // Compare geometric allocation with an optional exact initial capacity on
 // the same real guest operation sequence; reused immutable record, not heap
 // profiling. Cap only bounds logical reserved allocation, never refunds.
 const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
 const ir=lower(compile('struct P{x:int;}fn collect(n:int,cap:int):int{let a=vec::new<P>(cap);let p=P(7);let i=0;while(i<n){vec::push(a,p);i=i+1;}return vec::len(a)+vec::get(a,n-1).x;}fn main():int{return collect(1,0);}','capacity.mku'));
 const artifact=buildWasm(ir),n=16384,growBytes=16+24+8*(32768-4),exactBytes=16+24+n*8;
 for(const [c,b]of [[0,growBytes],[n,exactBytes]]){
  assert.equal(createWasmRuntime(artifact,()=>{},undefined,{maxAllocationBytes:b}).callInt('collect',[n,c]),n+7);
  assert.throws(()=>createWasmRuntime(artifact,()=>{},undefined,{maxAllocationBytes:b-1}).callInt('collect',[n,c]),/allocation limit/);
 }
 const vm=createWasmRuntime(artifact,()=>{});const times={geometric:[],exact:[]};
 for(let i=-4;i<11;i++)for(const c of i%2?[n,0]:[0,n]){
  const t=performance.now();assert.equal(vm.callInt('collect',[n,c]),n+7);const ms=performance.now()-t;if(i>=0)times[c?'exact':'geometric'].push(+ms.toFixed(3));
 }
 out.capacity={method:'Resident compiled WASM invocations, exact same guest operation sequence, 4 warm blocks plus 11 alternating timed pairs; capacity is a logical allocation metric checked at exact ±1 budget, not RSS. One reused immutable record.',n,logical_bytes:{geometric:growBytes,exact:exactBytes},p50_ms:{geometric:median(times.geometric),exact:median(times.exact)},samples_ms:times};
 process.stdout.write(JSON.stringify(out,null,2)+'\n');
}finally{fs.rmSync(d,{recursive:true,force:true});}
