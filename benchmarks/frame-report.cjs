'use strict';
// Usage: node benchmarks/frame-report.cjs [path/to/dev9] ; optional RUSTC=...
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),{performance}=require('node:perf_hooks'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'dist/src/cli.js'),prev=process.argv[2]?path.resolve(process.argv[2],'dist/src/cli.js'):null;
const d=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-frame-report-')),rust=process.env.RUSTC||'rustc',rv=spawnSync(rust,['--version'],{encoding:'utf8'}),node=process.execPath;
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function execute(spec){const fd=spec.stdin?fs.openSync(spec.stdin,'r'):null;try{
 const start=performance.now();const p=spawnSync(spec.bin,spec.args,{stdio:[fd??'ignore','pipe','pipe'],encoding:'utf8',env,timeout:30000});const ms=performance.now()-start;
 assert.ifError(p.error);assert.equal(p.status,0,p.stderr);return {out:p.stdout,ms:+ms.toFixed(3)};
}finally{if(fd!==null)fs.closeSync(fd);}}
const result={method:'Cold wall time per fresh process; same file on warmed OS cache, 1 unmeasured pass + 7 rotated paired blocks. Includes CLI import/check/compile or prebuilt runner loading as labelled. Rust binary precompiled -O, JS reads full fixture, Rust streams; controls do not reproduce generic guest limits. No native Melloku measurement for text (unsupported).',node:process.version,rust:rv.status===0?rv.stdout.trim():null,os:os.platform()+' '+os.arch(),read:[],application:[]};
function group(set,expected){const keys=Object.keys(set),samples=Object.fromEntries(keys.map(k=>[k,[]]));for(let i=-1;i<7;i++)for(let j=0;j<keys.length;j++){
 const k=keys[(i+1+j)%keys.length],m=execute(set[k]);assert.equal(m.out,expected,k);if(i>=0)samples[k].push(m.ms);}
 const p50=Object.fromEntries(keys.map(k=>[k,[...samples[k]].sort((a,b)=>a-b)[3]]));return {p50_ms:p50,samples_ms:samples};}
function n(args,stdin){return {bin:node,args,stdin};}
function hash(x){return createHash('sha256').update(x).digest('hex');}
try{
 if(result.rust)execute({bin:rust,args:['-O',path.join(__dirname,'frame-report-control.rs'),'-o',path.join(d,'rust-report')]});
 const program=path.join(root,'examples/frame-report/main.mku'),pkg=path.join(d,'pkg');execute(n([cli,'build-wasm',program,pkg]));
 for(const count of [512,8192]){
  const fixed=path.join(d,'fixed.mku'),data=path.join(d,'fixed.txt'),row='frame-0123456789-abcdefgh-0123456789-abcdefgh-0123456789';
  fs.writeFileSync(fixed,'fn main():int {let i=0;let n=0;while(i<'+count+'){n=n+string_length(read_line());i=i+1;}print(n);return 0;}');
  const bytes=(row+'\n').repeat(count);fs.writeFileSync(data,bytes);
  const a={};for(const mode of ['run','wasm']){
   if(prev)a['dev9-'+mode+'-stdin']=n([prev,mode,fixed],data);
   a['dev10-'+mode+'-file']=n([cli,mode,fixed,'--input',data]);}
  result.read.push({rows:count,bytes:Buffer.byteLength(bytes),sha256:hash(bytes),...group(a,String(count*row.length)+'\n')});
  const lines=[];let valid=0,bad=0,slow=0,total=0;
  for(let i=0;i<count;i++){const value=i*31%97;if(i%11===0){lines.push('missing-tab');bad++;}else if(i%13===0){lines.push('negative\t-1');bad++;}else{
   lines.push((i%5===0?'🎥сцена':'scene')+i+'\t'+value);valid++;total+=value;if(value>16)slow++;}}
  const table=lines.join('\r\n'),f=path.join(d,'frame.tsv');fs.writeFileSync(f,table);
  const expected='frames='+valid+' rejected='+bad+' slow='+slow+' total_ms='+total+'\n';
  const modes={'melloku-cli-run':n([cli,'run',program,'--input',f]),'melloku-cli-wasm':n([cli,'wasm',program,'--input',f]),'melloku-portable-wasm':n([path.join(pkg,'run.cjs'),'--input',f]),'node-direct':n([path.join(__dirname,'frame-report-control.cjs'),f])};
  if(result.rust)modes['rust-direct']={bin:path.join(d,'rust-report'),args:[f]};
  result.application.push({rows:count,bytes:Buffer.byteLength(table),sha256:hash(table),expected:expected.trim(),...group(modes,expected)});
 }
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
}finally{fs.rmSync(d,{recursive:true,force:true});}
