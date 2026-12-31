'use strict';
// Linux reproduction: node benchmarks/atomic-output.cjs /path/to/verified/dev12
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
const {withOutput}=require('../dist/src/output');
assert.ok(process.argv[2],'Supply the exact verified dev.12 checkout');
const root=path.resolve(__dirname,'..'),prev=path.resolve(process.argv[2]),cli=path.join(root,'dist/src/cli.js'),oldCli=path.join(prev,'dist/src/cli.js'),node=process.execPath;
assert.equal(JSON.parse(fs.readFileSync(path.join(prev,'package.json'))).version,'0.2.1-dev.12');
const d=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-atomic-output-')),env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function hash(x){return createHash('sha256').update(x).digest('hex');}
function median(a){return [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];}
function child(args,stdio=['ignore','pipe','pipe']){const p=spawnSync(node,args,{encoding:'utf8',env,stdio,timeout:65000,maxBuffer:1024*1024});assert.ifError(p.error);assert.equal(p.status,0,p.stderr);return p.stdout;}
const out={method:'Component: same UTF-8 lines and bytes, rotated 11 timed pairs after two warm pairs, actual synchronous file write calls counted; each file opened exclusively, fsync data in both modes. Candidate adds private staged file + exclusive hard-link commit; direct control writes the final file line-by-line. Cold: two actual verified CLI/portable programs, identical prior dev12 source/fixture/output, old stdout redirected to exclusively created file and fsynced by parent, new --output performs fsync and atomic commit inside child. Warm OS cache/filesystem, one warm + seven rotating paired blocks. Includes target startup/parse/VM/file work; output asserted each time. No generic language speed or crash-durable directory claim.',node:process.version,os:os.platform()+' '+os.arch(),cold:[]};
try{
 const lines=Array.from({length:12000},(_,i)=>'clip-'+String(i).padStart(6,'0')+'\t🎥 кадр 0123456789-abcdefgh-0123456789\n'),expected=Buffer.from(lines.join('')),samples={per_line:[],buffered_atomic:[]};
 function direct(file){const fd=fs.openSync(file,'wx',0o600);try{for(const text of lines){const bytes=Buffer.from(text);let i=0;while(i<bytes.length){const n=fs.writeSync(fd,bytes,i,bytes.length-i,null);assert.ok(n>0);i+=n;}}fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 function atomic(file){withOutput(file,undefined,write=>{for(const text of lines)write(text);});}
 for(let i=-2;i<11;i++)for(const key of i%2?['buffered_atomic','per_line']:['per_line','buffered_atomic']){
  const file=path.join(d,'component'),orig=fs.writeSync;let writes=0,ms;
  fs.writeSync=function(...args){writes++;return orig.apply(this,args);};
  try{const t=performance.now();(key==='per_line'?direct:atomic)(file);ms=performance.now()-t;}finally{fs.writeSync=orig;}
  assert.deepEqual(fs.readFileSync(file),expected);fs.unlinkSync(file);
  if(i>=0)samples[key].push({ms:+ms.toFixed(3),write_calls:writes});
 }
 out.component={lines:lines.length,bytes:expected.length,sha256:hash(expected),p50_ms:Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,median(v.map(x=>x.ms))])),p50_write_calls:Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,median(v.map(x=>x.write_calls))])),samples};
 const program=path.join(prev,'examples/indexed-frame-report/main.mku'),oldPkg=path.join(d,'old-pkg'),pkg=path.join(d,'new-pkg');
 child([oldCli,'build-wasm',program,oldPkg]);child([cli,'build-wasm',program,pkg]);for(const n of ['program.wasm','program.json'])assert.deepEqual(fs.readFileSync(path.join(oldPkg,n)),fs.readFileSync(path.join(pkg,n)));
 for(const count of [512,8192]){
  const data=path.join(d,'data'),input=[],expectedRows=[];
  for(let i=0;i<count;i++){const name=(i%3===0?'🎥клип-':'clip-')+String(i).padStart(5,'0'),n=i%50;input.push(name+'\t'+n);expectedRows.push(name+'\t1\t'+Number(n>16)+'\t'+n);}
  fs.writeFileSync(data,input.join('\n')+'\n');const report=Buffer.from(expectedRows.join('\n')+'\nrejected=0\n');
  const modes={'dev12-cli-stdout-file':[oldCli,'run',program,'--input',data],'dev13-cli-atomic':[cli,'run',program,'--input',data],'dev12-portable-stdout-file':[path.join(oldPkg,'run.cjs'),'--input',data],'dev13-portable-atomic':[path.join(pkg,'run.cjs'),'--input',data]},keys=Object.keys(modes),s=Object.fromEntries(keys.map(k=>[k,[]]));
  for(let i=-1;i<7;i++)for(let j=0;j<keys.length;j++){
    const key=keys[(i+1+j)%keys.length],file=path.join(d,'cold'),t=performance.now();
    if(key.includes('-atomic'))assert.equal(child([...modes[key],'--output',file]),'');
    else{const fd=fs.openSync(file,'wx',0o600);try{child(modes[key],['ignore',fd,'pipe']);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
    const ms=performance.now()-t;assert.deepEqual(fs.readFileSync(file),report);fs.unlinkSync(file);
    if(i>=0)s[key].push(+ms.toFixed(3));
  }
  out.cold.push({rows:count,output_bytes:report.length,sha256:hash(report),p50_ms:Object.fromEntries(keys.map(k=>[k,median(s[k])])),samples_ms:s,wins:{cli:s['dev12-cli-stdout-file'].filter((v,i)=>v>s['dev13-cli-atomic'][i]).length,portable:s['dev12-portable-stdout-file'].filter((v,i)=>v>s['dev13-portable-atomic'][i]).length}});
  console.error(count,'rows',out.cold.at(-1).p50_ms);
 }
 process.stdout.write(JSON.stringify(out,null,2)+'\n');
}finally{fs.rmSync(d,{recursive:true,force:true});}
