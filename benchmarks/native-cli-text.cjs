'use strict';
// Matched end-to-end cold commands, warm filesystem. This tests deployment
// overhead, not a pure int or text kernel. No build time is hidden: it is
// separately reported, once per format. No JIT/daemon/Rust speed claim.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),a=require('node:assert/strict');
const {performance}=require('node:perf_hooks'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),before=process.argv[2]&&path.resolve(process.argv[2]);
if(!before)throw Error('Usage: node benchmarks/native-cli-text.cjs <verified-dev14-checkout>');
const versions=[before,root].map(dir=>require(path.join(dir,'package.json')).version);
a.deepEqual(versions,['0.2.1-dev.14','0.2.1-dev.15']);
const env={...process.env};for(const key of Object.keys(env))if(/^(VIBE|MELLOKU)_/.test(key))delete env[key];
const source=path.join(root,'examples','argv-frame-audit.mku'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-cli-abi-'));
const args=['16','Камера🎬',...Array.from({length:126},(_,i)=>i%17===0?'пропуск':i%31===0?'bad':String((i*23+1)%47))];
const sha=b=>createHash('sha256').update(b).digest('hex');
function run(bin,argv,extras={}){const t=performance.now();const r=spawnSync(bin,argv,{env:{...env,...extras},timeout:30000,maxBuffer:1048576});
 const ms=+(performance.now()-t).toFixed(3);a.ifError(r.error);a.equal(r.status,0,r.stderr.toString());return {ms,stdout:r.stdout};}
function cli(dir,args,extras){return run(process.execPath,[path.join(dir,'dist','src','cli.js'),...args],extras);}
try{
 const expected=cli(before,['run',source,'--',...args]).stdout;
 const durations=args.slice(2).filter(s=>/^\d+$/.test(s)).map(Number);
 const oracle=['clip',args[1],'threshold_ms',16,'frames',durations.length,'slow',durations.filter(n=>n>16).length,'peak_ms',Math.max(...durations),
   'mean_ms',Math.trunc(durations.reduce((x,y)=>x+y,0)/durations.length),'skipped',args.filter(s=>s==='пропуск').length,'rejected',args.filter(s=>s==='bad').length,
   'action','investigate slow frames',''].join('\n');
 a.equal(expected.toString(),oracle);
 const wasm=path.join(temp,'wasm14'),native=path.join(temp,'native15'),buildMs={
   portableDev14:cli(before,['build-wasm',source,wasm]).ms,
   nativeDev15:cli(root,['build-native',source,'main',native],{MELLOKU_NATIVE_ABI:'cli-text-v1'}).ms};
 const meta=JSON.parse(fs.readFileSync(path.join(native,'target.json'),'utf8'));
 const rows=[],call={
    portableDev14:()=>run(process.execPath,[path.join(wasm,'run.cjs'),'--',...args]),
    nativeDev15:()=>run(path.join(native,'program'),['run','--',...args])};
 for(let i=0;i<15;i++){
   const row={};for(const key of i%2?['nativeDev15','portableDev14']:['portableDev14','nativeDev15']){
      const r=call[key]();a.deepEqual(r.stdout,expected,key);row[key]=r.ms;
   }if(i>=2)rows.push(row);
 }
 const p50=Object.fromEntries(Object.keys(call).map(key=>[key,rows.map(r=>r[key]).sort((a,b)=>a-b)[6]]));
 console.log(JSON.stringify({version:1,platform:process.platform+'-'+process.arch,cpu:os.cpus()[0].model,node:process.version,compiler:meta.compiler.version,
   source:'examples/argv-frame-audit.mku',versions,arguments:args.length,inputJSONSha256:sha(JSON.stringify(args)),stdoutSha256:sha(expected),stdout:expected.toString(),
   measurement:'wall ms, spawn + runtime startup + guest parse/report + output + exit; warm filesystem; 2 paired warmups, 13 alternating pairs',
   buildMs,series:rows,p50,pairedNativeWins:rows.filter(r=>r.nativeDev15<r.portableDev14).length},null,2));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
