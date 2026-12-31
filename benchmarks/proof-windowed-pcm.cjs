'use strict';
// File-level synthetic PCM16 (not music or customer data). Includes real
// local file read, WAV validation, decoding, 16 private-window calls, RMS list.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),names=['lab06-quiet','lab07-quiet','lab06-active','lab07-active','js-direct','js-copy','rust-copy'],W=4096,N=16;
const bitsBuffer=new DataView(new ArrayBuffer(8));function bits(x){bitsBuffer.setFloat64(0,x,false);return bitsBuffer.getBigUint64(0,false).toString(16).padStart(16,'0');}
const stats=a=>{const s=[...a].sort((a,b)=>a-b);return {p50:s[Math.floor(s.length/2)],p95:s[Math.ceil(.95*s.length)-1]};};
function fixture(round){const b=Buffer.alloc(44+2*W*N);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);
 let seed=123456+round;for(let i=0;i<W*N;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;b.writeInt16LE((seed>>>16)-32768,44+i*2);}return b;}
function read(file){const b=fs.readFileSync(file);assert.equal(b.length,44+2*W*N);assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.toString('ascii',8,16),'WAVEfmt ');assert.equal(b.toString('ascii',36,40),'data');
 assert.equal(b.readUInt16LE(20),1);assert.equal(b.readUInt16LE(22),1);assert.equal(b.readUInt32LE(24),48000);assert.equal(b.readUInt16LE(34),16);
 const a=new Float64Array(W*N);for(let i=0;i<a.length;i++)a[i]=b.readInt16LE(44+2*i)/32768;return a;}
function rms(a){let sum=0;for(const v of a)sum+=v*v;return Math.sqrt(sum/a.length);}
if(process.argv[2]==='--worker'){
 const mode=process.argv[3],file=process.argv[4],vmMode=mode.startsWith('lab');
 const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
 const src=path.join(root,'examples/f64-array-rms.mku'),coldStart=process.hrtime.bigint();
 const rt=vmMode?createWasmRuntime(buildWasm(lower(compile(fs.readFileSync(src,'utf8'),src)),{controlFlow:'structured',meter:'inline',buffer:'linear',depth:'inline',loop:mode.startsWith('lab07')?'proved':'checked'}),()=>{},undefined,mode.endsWith('active')?{signal:new AbortController().signal}:{}):null;
 function run(f){const a=read(file),out=[];for(let i=0;i<N;i++)out.push(f(a.subarray(i*W,(i+1)*W)));return out;}
 const f=vmMode?a=>rt.callF64Array('rms',a):mode==='js-copy'?a=>rms(new Float64Array(a)):rms;
 const first=run(f),coldMs=Number(process.hrtime.bigint()-coldStart)/1e6,checks=first.map(bits);
 assert.deepEqual(checks,run(rms).map(bits));const samples=[];let sink=0;
 for(let pass=0;pass<12;pass++){const t=process.hrtime.bigint(),out=run(f),ms=Number(process.hrtime.bigint()-t)/1e6;if(pass>=3)samples.push(ms);assert.deepEqual(out.map(bits),checks);sink+=out.reduce((s,x)=>s+x,0);}
 console.log(JSON.stringify({checks,samples,coldMs:vmMode?coldMs:null,sink}));return;
}
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-proof-pcm-'));
try{
 const rust=process.env.RUSTC||'rustc',bin=path.join(dest,'pcm-rust'),wav=path.join(dest,'fixture.wav'),version=spawnSync(rust,['--version'],{encoding:'utf8'});assert.equal(version.status,0,version.stderr);
 const comp=spawnSync(rust,['--edition=2021','-C','opt-level=3','-C','target-cpu=x86-64','-C','codegen-units=1',path.join(root,'benchmarks/windowed-pcm.rs'),'-o',bin],{encoding:'utf8',timeout:120000});assert.equal(comp.status,0,comp.stderr);
 const workers=[];
 for(let round=0;round<7;round++){
  fs.writeFileSync(wav,fixture(round));const group={};
  for(let i=0;i<names.length;i++){const mode=names[(i+round)%names.length],r=mode==='rust-copy'?spawnSync(bin,[wav],{encoding:'utf8',timeout:120000}):spawnSync(process.execPath,[__filename,'--worker',mode,wav],{encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr);
   if(mode==='rust-copy'){const checks=[],samples=[];for(const line of r.stdout.trim().split('\n')){const [key,x,y]=line.split(' ');if(key==='CHECK')checks[Number(x)]=y;else if(key==='S')samples.push(Number(x));}group[mode]={checks,samples};}
   else group[mode]=JSON.parse(r.stdout);
  }
  for(const mode of names){assert.equal(group[mode].checks.length,N);assert.equal(group[mode].samples.length,9);assert.deepEqual(group[mode].checks,group['js-direct'].checks);}workers.push(group);
 }
 const summary=Object.fromEntries(names.map(k=>[k,stats(workers.flatMap(w=>w[k].samples))]));
 const cold=Object.fromEntries(names.filter(n=>n.startsWith('lab')).map(k=>[k,stats(workers.map(w=>w[k].coldMs))]));
 const wins=Object.fromEntries(['quiet','active'].map(m=>[m,workers.filter(w=>stats(w['lab07-'+m].samples).p50<stats(w['lab06-'+m].samples).p50).length]));
 console.log(JSON.stringify({scope:'Synthetic local mono PCM16 WAV file, 48000 Hz, 65536 frames, 16 windows × 4096; identical data, decoding and RMS order. Warm file-level entry includes actual file read/header check, decoding, one private input copy per Melloku/Rust/JS-copy window, RMS results list. Melloku exact execution/alloc/depth/output contract and scrub; Lab07 uses only guarded proved read-only loop, active falls back; control JS/Rust lack general guest budget/scrub. Cold Melloku additionally includes source read, compile, WASM build/instantiate; excludes process startup, preloaded module imports, fixture creation. Not a real-time audio app or benchmark of user media.',method:'7 balanced sequential process groups, different deterministic fixture per group, 3 warm + 9 measured whole-file iterations; each window result checked by bits, p50/p95 ms per full file.',environment:{node:process.version,rust:version.stdout.trim(),platform:os.platform(),arch:os.arch(),cpu:os.cpus()[0].model},fileBytes:44+2*W*N,verifiedWindows:7*7*N,summary,cold,wins,workers},null,2));
}finally{fs.rmSync(dest,{recursive:true,force:true});}
