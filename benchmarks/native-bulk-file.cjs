'use strict';
// Two independent rotating, paired series. Full local-file pipeline, no
// extrapolating from a kernel-only clock or a language-wide speed claim.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),sizes=[1024,4096,16384,32768],N=3,groups=5,seriesCount=2;
const modes=['native-quiet','native-active','wasm-quiet','js-budget','js-active','rust-budget','rust-active','js-copy','rust-copy'];
assert.equal(os.platform(),'linux');assert.equal(os.arch(),'x64');assert.equal(new Uint8Array(new Uint16Array([1]).buffer)[0],1);
const stats=a=>{const s=[...a].sort((a,b)=>a-b);return {p50:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(.95*s.length)-1]};};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function run(exe,args,options={}){
 const r=spawnSync(exe,args,{encoding:'utf8',timeout:120000,maxBuffer:2*1024*1024,...options});
 assert.equal(r.status,0,JSON.stringify({error:r.error?.message,stderr:r.stderr,stdout:r.stdout?.slice(-1000),signal:r.signal}));return r.stdout;
}
function make(dir,seed){
 for(const size of sizes){
  let state=(seed+size+38193)>>>0;const r=()=>state=(Math.imul(state,1664525)+1013904223)>>>0;
  for(let row=0;row<N;row++){
   const b=Buffer.alloc(size*64);let off=0;
   for(let i=0;i<size;i++){
    const x=(r()%15360)/8-32,y=(r()%8640)/8-32,w=(r()%3072)/8+8,h=(r()%2048)/8+8;
    let bx,by,bw,bh;switch((i+row)%5){
     case 0:bx=x+w*.375;by=y+h*.125;bw=w*.75;bh=h*.5;break;
     case 1:bx=x-8;by=y-8;bw=w+16;bh=h+16;break;
     case 2:bx=x+w+1;by=y;bw=w;bh=h;break;
     case 3:bx=x+w;by=y;bw=w;bh=h;break;
     default:bx=x+(r()%2048)/8-128;by=y+(r()%1024)/8-64;bw=(r()%1536)/8+1;bh=(r()%1024)/8+1;
    }
    for(const v of [x,y,w,h,bx,by,bw,bh]){b.writeDoubleLE(v,off);off+=8;}
   }
   fs.writeFileSync(path.join(dir,`input-${size}-${row}.bin`),b);
  }
 }
}
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildNative}=require('../dist/src/native/package');
const {buildWasm,createWasmRuntime}=require('../dist/src/wasm'),{ExecutionBudget}=require('../dist/src/runtime/limits');
const src=fs.readFileSync(path.join(root,'examples/roi-overlap-batch.mku'),'utf8'),ir=lower(compile(src,'roi-overlap-batch.mku'));
const artifact=buildWasm(ir),js=path.join(root,'benchmarks/native-bulk-js.cjs');
function wasmAudit(file){
 const {readFile}=require('./native-bulk-js.cjs'),input=readFile(file);
 const counts={steps:0,allocation:0,output:0},orig={step:ExecutionBudget.prototype.step,reserve:ExecutionBudget.prototype.reserve,reserveBinaryOutput:ExecutionBudget.prototype.reserveBinaryOutput};
 ExecutionBudget.prototype.step=function(loc){counts.steps++;return orig.step.call(this,loc);};
 ExecutionBudget.prototype.reserve=function(bytes,loc){counts.allocation+=bytes;return orig.reserve.call(this,bytes,loc);};
 ExecutionBudget.prototype.reserveBinaryOutput=function(bytes,loc){counts.output+=bytes;return orig.reserveBinaryOutput.call(this,bytes,loc);};
 try{createWasmRuntime(artifact,()=>{}).callF64ArrayResult('roi_overlap_batch',input);}
 finally{Object.assign(ExecutionBudget.prototype,orig);}
 return [counts.steps,counts.allocation,counts.output];
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-native-bulk-'));
try{
 const dest=path.join(dir,'native-package'),t0=process.hrtime.bigint();buildNative(ir,'roi_overlap_batch',dest,{entryABI:'f64-array-v1'});
 const nativeBuildMs=Number(process.hrtime.bigint()-t0)/1e6;
 const nativeProgram=path.join(dest,'program'),cWorker=path.join(dir,'native-worker'),rustWorker=path.join(dir,'rust-worker');
 const cc=['-std=c17','-D_POSIX_C_SOURCE=200809L','-O3','-ffp-contract=off','-m64','-march=x86-64','-mtune=generic','-Werror=implicit-function-declaration','-I',dest,path.join(root,'benchmarks/native-bulk-worker.c'),'-o',cWorker,'-lm'];
 run('/usr/bin/gcc',cc,{env:{PATH:'/usr/bin:/bin',HOME:os.homedir(),LC_ALL:'C',TMPDIR:dir}});
 const rust=process.env.RUSTC||'rustc',rv=run(rust,['--version']).trim();
 run(rust,['--edition=2021','-C','opt-level=3','-C','target-cpu=x86-64','-C','codegen-units=1',path.join(root,'benchmarks/native-bulk-rust.rs'),'-o',rustWorker]);
 const meta=JSON.parse(fs.readFileSync(path.join(dest,'target.json'),'utf8'));
 function audit(file){
  const read=s=>s.trim().split(/\s+/).slice(1).map(Number);
  const a=wasmAudit(file),c=read(run(cWorker,['--audit',file]));
  const ja=read(run(process.execPath,[js,'--audit','js-budget',file])),ra=read(run(rustWorker,['--audit','rust-budget',file]));
  const jat=read(run(process.execPath,[js,'--audit','js-active',file])),rat=read(run(rustWorker,['--audit','rust-active',file]));
  for(const other of [c,ja,ra,jat,rat])assert.deepEqual(other,a,'step/alloc/output audit');
  return a;
 }
 function workerCommand(mode){
  if(mode.startsWith('native-'))return [cWorker,[dir,mode]];
  if(mode.startsWith('rust-'))return [rustWorker,['--worker',mode,dir]];
  return [process.execPath,[js,'--worker',mode,dir]];
 }
 function coldCommand(mode,input,output){
  if(mode.startsWith('native-'))return [nativeProgram,['run','--roi-pairs',...(mode==='native-active'?['--timeout-ms','60000']:[]),'--',input,output]];
  if(mode.startsWith('rust-'))return [rustWorker,['--once',mode,input,output]];
  return [process.execPath,[js,'--once',mode,input,output]];
 }
 const results=[];
 for(let series=0;series<seriesCount;series++){
  const workers=[];
  for(let round=0;round<groups;round++){
   make(dir,series*10009+round);const group={};
   const auditResult=audit(path.join(dir,'input-1024-0.bin'));
   for(let k=0;k<modes.length;k++){
    // Rotating order across groups, reverse in series two.
    const mode=modes[(series===0?k+round: modes.length-1-k+round+groups)%modes.length];
    const [exe,args]=workerCommand(mode),stdout=run(exe,args);
    const samples=Object.fromEntries(sizes.map(s=>[s,[]]));
    for(const line of stdout.trim().split('\n')){const [key,x,y]=line.split(/\s+/);assert.equal(key,'S');samples[Number(x)].push(Number(y));}
    for(const size of sizes)assert.equal(samples[size].length,5);
    const input=path.join(dir,'input-4096-0.bin'),output=path.join(dir,mode+'-cold.bin');
    const [ce,ca]=coldCommand(mode,input,output),start=process.hrtime.bigint();run(ce,ca);
    const coldMs=Number(process.hrtime.bigint()-start)/1e6;
    group[mode]={samples,coldMs};
   }
   for(const size of sizes){
    for(let row=0;row<N;row++){
     const file=mode=>path.join(dir,`${mode}-check-${size}-${row}.bin`);
     const ref=fs.readFileSync(file('js-copy'));assert.equal(ref.length,size*8);
     for(const mode of modes){const bytes=fs.readFileSync(file(mode));assert.deepEqual(bytes,ref,`${mode} ${size} ${row}`);(group[mode].checks??={})[`${size}/${row}`]=hash(bytes);fs.unlinkSync(file(mode));}
    }
   }
   const cold=mode=>path.join(dir,mode+'-cold.bin'),r=fs.readFileSync(cold('js-copy'));assert.equal(r.length,4096*8);
   for(const mode of modes){const bytes=fs.readFileSync(cold(mode));assert.deepEqual(bytes,r);group[mode].coldDigest=hash(bytes);fs.unlinkSync(cold(mode));}
   workers.push({group,audit:{steps:auditResult[0],allocation:auditResult[1],output:auditResult[2]}});
  }
  const summary={};
  for(const size of sizes){
   const tab=Object.fromEntries(modes.map(m=>[m,stats(workers.flatMap(w=>w.group[m].samples[size]))]));
   for(const other of modes.filter(m=>m!=='native-quiet'))tab['nativeQuietBeats_'+other]=workers.filter(w=>stats(w.group['native-quiet'].samples[size]).p50<stats(w.group[other].samples[size]).p50).length;
   for(const other of ['js-active','rust-active'])tab['nativeActiveBeats_'+other]=workers.filter(w=>stats(w.group['native-active'].samples[size]).p50<stats(w.group[other].samples[size]).p50).length;
   summary[size]=tab;
  }
  results.push({series,summary,coldMs:Object.fromEntries(modes.map(m=>[m,stats(workers.map(w=>w.group[m].coldMs))])),workers});
  console.error(`Completed matched series ${series+1}/${seriesCount}`);
 }
 console.log(JSON.stringify({scope:'Actual generated C17 Melloku f64-array-v1 package; one invocation per full packed public ROI file (not hand-written C ROI or production media). Native and JS/Rust budgeted controls audit exact source fuel, logical allocation and binary output bytes on real valid fixtures; generic caps/error positions/cross-thread cancellation are native/WASM features, controls emulate this fixed kernel only. Direct unmetered copied JS/Rust lack generic limits and use the validated fixed-size packed loop; retain host validation, input/output copies and cleanup. Ordinary JS modes load no Melloku compiler. WASM is current published dev.8 wide batch (host fallback above private cap).',method:'Two independent rotating series, five paired process groups each, three fixture files per size/group, two warm blocks + five measured blocks. Resident timing includes read/decode regular raw binary64 file, identical finite coordinate/extents validation, private snapshot, checked full output computation, independent copy-out, atomic no-overwrite write/link and owned buffer cleanup. Same local disk/OS cache, no fsync claim. JS/Rust controls use their language IO implementations and best-effort or volatile owned cleanup; WASM guest heap zeroization not claimed outside private arena. Separate cold wall times include one fresh child process at 4096 pairs (native compiled binary already built, Rust compiled binary, Node/WASM setup). Not an application/decoder performance claim. Full result files compared byte-for-byte before retaining hashes, 1024 audit exact against host-metered WASM. Resident output checks outside timing, controls not fake kernel-only measurements.',environment:{platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model,node:process.version,rust:rv,gcc:meta.compiler.version,cFlags:meta.compiler.argv,nativeBinaryBytes:meta.binary.bytes,nativeBuildMs,groups,seriesCount},sizes,modes,verifiedFullArrays:seriesCount*groups*N*sizes.length*modes.length,verifiedOutputElements:seriesCount*groups*N*sizes.reduce((a,b)=>a+b,0)*modes.length,coldVerifiedElements:seriesCount*groups*4096*modes.length,results},null,2));
}finally{fs.rmSync(dir,{recursive:true,force:true});}
