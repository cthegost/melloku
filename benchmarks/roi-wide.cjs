'use strict';
// Matched complete per-record ROI scores, not aggregate-only or user media.
// Original public roi-overlap.mku fixture, pseudo-video frame coordinates.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['linear-vm','wide-vm','linear-active','wide-active','js-direct','js-copy','rust-copy'],sizes=[256,512,1023,1024,2048,4096,5119,5120],N=7;
const stats=a=>{const s=[...a].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};};
const bitView=new DataView(new ArrayBuffer(8));function bitString(a){return Array.from(a,x=>{bitView.setFloat64(0,x,false);return bitView.getBigUint64(0,false).toString(16).padStart(16,'0')}).join(',');}
function fixtures(round,size){
 let seed=38193+size+round;const r=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 const rows=[];
 for(let j=0;j<N;j++){
  const p=new Float64Array(size*8);
  for(let i=0;i<size;i++){
   const x=(r()%15360)/8-32,y=(r()%8640)/8-32,w=(r()%3072)/8+8,h=(r()%2048)/8+8;
   let bx,by,bw,bh;switch((i+j)%5){
    case 0: bx=x+w*.375;by=y+h*.125;bw=w*.75;bh=h*.5;break; // partial
    case 1: bx=x-8;by=y-8;bw=w+16;bh=h+16;break; // contained
    case 2: bx=x+w+1;by=y;bw=w;bh=h;break; // disjoint
    case 3: bx=x+w;by=y;bw=w;bh=h;break; // touching
    default: bx=x+(r()%2048)/8-128;by=y+(r()%1024)/8-64;bw=(r()%1536)/8+1;bh=(r()%1024)/8+1;
   }
   p.set([x,y,w,h,bx,by,bw,bh],i*8);
  }
  rows.push(p);
 }
 return rows;
}
function writeFixtures(dir,round){for(const size of sizes){
 const rows=fixtures(round,size),buf=Buffer.alloc(N*size*8*8);let off=0;
 for(const a of rows)for(const x of a){buf.writeDoubleLE(x,off);off+=8;}
 fs.writeFileSync(path.join(dir,size+'.bin'),buf);
}}
function readFixtures(dir,size){const b=fs.readFileSync(path.join(dir,size+'.bin'));assert.equal(b.length,N*size*8*8);let off=0;return Array.from({length:N},()=>Float64Array.from({length:size*8},()=>{const v=b.readDoubleLE(off);off+=8;return v;}));}
if(process.argv[2]==='--worker'){
 const mode=process.argv[3],dir=process.argv[4],{createRoiBatchRuntime,scoreJs}=require('../examples/roi-batch-host.cjs');
 const rows=Object.fromEntries(sizes.map(s=>[s,readFixtures(dir,s)])),isVm=mode.includes('vm')||mode.includes('active');
 const t=process.hrtime.bigint(),rt=isVm?createRoiBatchRuntime(mode.endsWith('active')?{signal:new AbortController().signal}:{},mode.startsWith('wide')?'linear-wide':'linear'):null;
 if(rt)assert.deepEqual(rt.proof,[]);
 const f=isVm?a=>rt.score(a):a=>scoreJs(a,mode==='js-copy');
 const first=f(rows[1024][0]),coldMs=Number(process.hrtime.bigint()-t)/1e6;
 assert.equal(bitString(first),bitString(scoreJs(rows[1024][0])));
 const checks={},samples={};let sink=0;
 for(const size of sizes){
  const data=rows[size];checks[size]=[];
  for(const a of data){const out=f(a),ref=scoreJs(a);assert.deepEqual(out,ref);checks[size].push(bitString(out));}
  samples[size]=[];const reps=size===256?2:1;
  for(let pass=0;pass<12;pass++){
   const start=process.hrtime.bigint();let sub=0;
   for(let j=0;j<reps;j++){const out=f(data[(pass+j)%N]);sub+=out[0]+out[out.length-1];}
   const us=Number(process.hrtime.bigint()-start)/1000/reps;sink+=sub;if(pass>=3)samples[size].push(us);
  }
 }
 console.log(JSON.stringify({checks,samples,coldMs:isVm?coldMs:null,maxRSS_KiB:process.resourceUsage().maxRSS,proof:rt?.proof,sink}));return;
}
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-roi-batch-'));
try{
 const rust=process.env.RUSTC||'rustc',bin=path.join(dest,'roi-rust'),version=spawnSync(rust,['--version'],{encoding:'utf8'});assert.equal(version.status,0,version.stderr);
 const comp=spawnSync(rust,['--edition=2021','-C','opt-level=3','-C','target-cpu=x86-64','-C','codegen-units=1',path.join(root,'benchmarks/roi-wide.rs'),'-o',bin],{encoding:'utf8',timeout:120000});assert.equal(comp.status,0,comp.stderr);
 const time=fs.existsSync('/usr/bin/time'),workers=[];
 for(let round=0;round<7;round++){
  writeFixtures(dest,round);const group={};
  for(let i=0;i<names.length;i++){
   const name=names[(i+round)%names.length],exe=name==='rust-copy'?bin:process.execPath,args=name==='rust-copy'?[dest]:[__filename,'--worker',name,dest];
   const r=spawnSync(time?'/usr/bin/time':exe,time?['-f','MAXRSS_KIB=%M',exe,...args]:args,{encoding:'utf8',timeout:120000,maxBuffer:32*1024*1024});
   assert.equal(r.status,0,r.stderr);
   if(name==='rust-copy'){
    const checks=Object.fromEntries(sizes.map(s=>[s,[]])),samples=Object.fromEntries(sizes.map(s=>[s,[]]));
    for(const line of r.stdout.trim().split('\n')){const [key,x,y,z]=line.split(' ');if(key==='CHECK')checks[Number(x)][Number(y)]=z;else if(key==='S')samples[Number(x)].push(Number(y));}
    group[name]={checks,samples,maxRSS_KiB:null};
   }else group[name]=JSON.parse(r.stdout);
   const max=/MAXRSS_KIB=(\d+)/.exec(r.stderr);if(max)group[name].maxRSS_KiB=Number(max[1]);
  }
  for(const name of names)for(const size of sizes){
   assert.equal(group[name].checks[size].length,N);
   assert.equal(group[name].samples[size].length,9);
   assert.deepEqual(group[name].checks[size],group['js-direct'].checks[size]);
   for(const bits of group[name].checks[size])assert.equal(bits.split(',').length,size);
  }
  // Verified exact per-element bit patterns above; retain digest rather than
  // duplicate all ~1M text bit patterns in the public report. Raw fixtures
  // are deterministic and ephemeral; reproducible from this harness.
  for(const name of names){group[name].checkDigests=Object.fromEntries(sizes.map(s=>[s,crypto.createHash('sha256').update(group[name].checks[s].join('\n')).digest('hex')]));delete group[name].checks;}
  workers.push(group);
 }
 const summary={};for(const size of sizes){const tab={};for(const k of names)tab[k]=stats(workers.flatMap(w=>w[k].samples[size]));for(const mode of ['vm','active'])tab['wideBeatsLinear_'+mode]=workers.filter(w=>stats(w['wide-'+mode].samples[size]).p50<stats(w['linear-'+mode].samples[size]).p50).length;summary[size]=tab;}
 const coldMs=Object.fromEntries(names.filter(n=>n.includes('vm')||n.includes('active')).map(k=>[k,stats(workers.map(w=>w[k].coldMs))]));
 const rssKiB=Object.fromEntries(names.map(k=>[k,workers.every(w=>w[k].maxRSS_KiB!==null)?stats(workers.map(w=>w[k].maxRSS_KiB)):null]));
 console.log(JSON.stringify({scope:'Previously public anonymized roi_overlap kernel, packed fractional frame rectangles, full per-record output f64 scores. Same data, validation and arithmetic order in all modes; both VM modes use one typed batch invocation, private input snapshot and budgeted independent copy-out and exact same aggregate execution/fuel/allocation/output limits. Wide uses six fixed pages, input slot up to 40956 and one guest slot up to 8192 f64 values. Beyond 5119 packed ROI, original host fallback. JS/Rust copied controls do private data copy and produce independent output but lack generic guest fuel/alloc/output caps. Both VM modes preserve active checks when signal set; proof metadata empty (stride/side-effect/branch loop not eligible). Geometry component only, not a measured Lumina pipeline.',method:'7 balanced sequential process groups, N=7 deterministic fixtures per size/group; exact output bit strings compared then SHA256 digest saved, raw fixture files ephemeral. Warm 3 blocks +9 measured, 2 repeats at 256, one at all other sizes; µs per whole batch including validation, calls, output array allocation, batch private copy and copy-out. Cold VM includes compilation, VM setup and first prepared 1024 batch, excludes process/module startup and fixture reading. MaxRSS KiB is full worker process peak from /usr/bin/time or Node resourceUsage fallback, not incremental per-call heap. Linux cloud noisy.',environment:{node:process.version,rust:version.stdout.trim(),platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model,timeCommand:time},sizes,verifiedFixtureArrays:7*N*sizes.length*7,verifiedOutputElements:7*N*sizes.reduce((a,b)=>a+b,0)*7,summary,coldMs,rssKiB,workers},null,2));
}finally{fs.rmSync(dest,{recursive:true,force:true});}
