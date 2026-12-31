'use strict';
// Linux reproduction: RUSTC=/path/to/rustc node benchmarks/indexed-frame.cjs /path/to/verified/dev11
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
assert.ok(process.argv[2],'Supply the exact verified dev.11 checkout');
const root=path.resolve(__dirname,'..'),prev=path.resolve(process.argv[2]),cli=path.join(root,'dist/src/cli.js'),oldCli=path.join(prev,'dist/src/cli.js'),node=process.execPath;
assert.equal(JSON.parse(fs.readFileSync(path.join(prev,'package.json'))).version,'0.2.1-dev.11');
const d=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-indexed-frame-')),rust=process.env.RUSTC||'rustc',rv=spawnSync(rust,['--version'],{encoding:'utf8'});
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('MELLOKU_')&&!k.startsWith('VIBE_')));
function exec(bin,args){const p=spawnSync(bin,args,{encoding:'utf8',env,timeout:65000,maxBuffer:1024*1024});assert.ifError(p.error);assert.equal(p.status,0,p.stderr);return p.stdout;}
function execute(spec){return JSON.parse(exec('python3',[path.join(__dirname,'cold-resource.py'),spec.bin,...spec.args]));}
function median(a){return [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];}
function hash(x){return createHash('sha256').update(x).digest('hex');}
const out={method:'Linux cold elapsed and child peak RSS (ru_maxrss; target startup included, wrapper startup excluded). Same warmed fixture/cache, one warm pass, seven rotated paired blocks. Old source is verified dev11 linear vector, new source dev12 balanced index; bucket contents, parsing, output and defaults unchanged on these common-domain fixtures. Node and Rust hash-index controls omit guest limits; Node reads whole file, Rust streams. No native Melloku text execution. In a separate untimed run, count actual source-step calls with host meter; compare entire output.',node:process.version,rust:rv.status===0?rv.stdout.trim():null,os:os.platform()+' '+os.arch(),grouped:[]};
function modes(a){return{bin:node,args:a};}
function fuel(checkout,entry,file,expected){
 const {compileProject}=require(checkout+'/dist/src/compiler'),{lower}=require(checkout+'/dist/src/ir'),{buildWasm,runWasm}=require(checkout+'/dist/src/wasm'),{ExecutionBudget}=require(checkout+'/dist/src/runtime/limits'),{withLineInput}=require(checkout+'/dist/src/input');
 const p=compileProject(entry,s=>fs.readFileSync(s,'utf8'),(from,p)=>path.resolve(path.dirname(from),p)),a=buildWasm(lower(p),{meter:'host',loop:'checked'});
 const original=ExecutionBudget.prototype.step;let steps=0,report='';
 ExecutionBudget.prototype.step=function(loc){steps++;return original.call(this,loc);};
 try{withLineInput(file,read=>runWasm(a,x=>report+=x,read));}finally{ExecutionBudget.prototype.step=original;}
 assert.equal(report,expected);return steps;
}
try{
 if(out.rust)exec(rust,['-O',path.join(__dirname,'indexed-frame-control.rs'),'-o',path.join(d,'rust-report')]);
 const oldProgram=path.join(prev,'examples/grouped-frame-report/main.mku'),program=path.join(root,'examples/indexed-frame-report/main.mku'),oldPkg=path.join(d,'old'),pkg=path.join(d,'new');
 exec(node,[oldCli,'build-wasm',oldProgram,oldPkg]);exec(node,[cli,'build-wasm',program,pkg]);
 for(const [count,groups,distribution] of [[4096,8,'uniform'],[4096,64,'uniform'],[4096,256,'uniform'],[4096,64,'hot-90-percent']]){
  const expected=new Map(),rows=[];let bad=0;
  for(let i=0;i<count;i++){
   const value=i*31%97;if(i>=groups&&i%11===0){rows.push('missing-tab');bad++;}else if(i>=groups&&i%13===0){rows.push('negative\t-1');bad++;}else{
    const group=i<groups?i:distribution==='hot-90-percent'&&i%10!==0?0:(i*17)%groups;
    const name=(group%5===0?'🎥сцена':'scene')+group;
    rows.push(name+'\t'+value);const c=expected.get(name)||[0,0,0];c[0]++;c[1]+=Number(value>16);c[2]+=value;expected.set(name,c);
   }
  }
  assert.equal(expected.size,groups);
  const bytes=rows.join('\r\n'),f=path.join(d,'data');fs.writeFileSync(f,bytes);
  const report=[...expected].map(([name,c])=>[name,...c].join('\t')).join('\n')+'\nrejected='+bad+'\n';
  const set={'dev11-linear-cli-run':modes([oldCli,'run',oldProgram,'--input',f]),'dev12-index-cli-run':modes([cli,'run',program,'--input',f]),'dev11-linear-portable':modes([path.join(oldPkg,'run.cjs'),'--input',f]),'dev12-index-portable':modes([path.join(pkg,'run.cjs'),'--input',f]),'node-hash-control':modes([path.join(__dirname,'indexed-frame-control.cjs'),f])};
  if(out.rust)set['rust-hash-control']={bin:path.join(d,'rust-report'),args:[f]};
  const keys=Object.keys(set),samples=Object.fromEntries(keys.map(k=>[k,[]]));for(let i=-1;i<7;i++)for(let j=0;j<keys.length;j++){
    const k=keys[(i+1+j)%keys.length],m=execute(set[k]);assert.equal(m.out,report,k);if(i>=0)samples[k].push({ms:m.ms,peak_rss_kib:m.peak_rss_kib});
  }
  const wins={};for(const suffix of ['cli-run','portable'])wins[suffix]=samples['dev11-linear-'+suffix].filter((x,i)=>x.ms>samples['dev12-index-'+suffix][i].ms).length;
  const source_steps={linear:fuel(prev,oldProgram,f,report),indexed:fuel(root,program,f,report)};
  out.grouped.push({rows:count,groups:expected.size,distribution,hot_rows:expected.get('🎥сцена0')?.[0]??0,bytes:Buffer.byteLength(bytes),sha256:hash(bytes),report_sha256:hash(report),source_steps,wins,p50_ms:Object.fromEntries(keys.map(k=>[k,median(samples[k].map(x=>x.ms))])),p50_peak_rss_kib:Object.fromEntries(keys.map(k=>[k,median(samples[k].map(x=>x.peak_rss_kib))])),samples});
  console.error(distribution,groups,'groups:',JSON.stringify(out.grouped.at(-1).p50_ms),'steps',source_steps);
 }
 process.stdout.write(JSON.stringify(out,null,2)+'\n');
}finally{fs.rmSync(d,{recursive:true,force:true});}
