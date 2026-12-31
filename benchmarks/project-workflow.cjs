'use strict';
// Cold CLI wall time including startup. Legacy validates stdout in this harness;
// project test also verifies the numeric main result. Not a runtime-kernel benchmark.
const {spawnSync}=require('node:child_process'),{performance}=require('node:perf_hooks'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),a=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),before=process.argv[2]&&path.resolve(process.argv[2]);
if(!before)throw Error('Usage: node benchmarks/project-workflow.cjs <dev13 checkout>');
const env={...process.env};for(const k of Object.keys(env))if(/^(VIBE|MELLOKU)_/.test(k))delete env[k];
const folder='examples/options-frame-report/',manifest=folder+'melloku.json',m=JSON.parse(fs.readFileSync(path.join(root,manifest),'utf8'));
for(const n of m.modules)a.deepEqual(fs.readFileSync(path.join(root,folder,n)),fs.readFileSync(path.join(before,folder,n)));
function cli(dir,args,input=''){const r=spawnSync(process.execPath,['dist/src/cli.js',...args],{cwd:dir,input,encoding:'utf8',env});a.ifError(r.error);a.equal(r.status,0,r.stderr);return r.stdout;}
function legacy(){for(const t of m.tests)for(const mode of ['run','wasm']){
  const input=(t.lines||[]).map(s=>s+'\n').join('');
  a.equal(cli(before,[mode,folder+m.entry,'--',...(t.args||[])],input),t.stdout);
}}
function project(){const expected=m.tests.map(t=>'PASS '+t.name+' (AST + WASM)\n').join('')+m.tests.length+' case(s) passed\n';a.equal(cli(root,['project','test',manifest]),expected);}
const series=[];legacy();project();
for(let i=0;i<9;i++){
 const row={};for(const [name,fn] of (i%2?[['project',project],['legacy',legacy]]:[['legacy',legacy],['project',project]])){
   const t=performance.now();fn();row[name]=+(performance.now()-t).toFixed(3);
 }series.push(row);
}
function p50(key){return series.map(row=>row[key]).sort((a,b)=>a-b)[4];}
console.log(JSON.stringify({version:1,metric:'wall ms, cold process per CLI invocation, warm filesystem',platform:process.platform+'-'+process.arch,node:process.version,cpu:os.cpus()[0].model,
 before:require(path.join(before,'package.json')).version,after:require(path.join(root,'package.json')).version,
 work:'two real report cases on AST and WASM; 4 dev13 invocations vs 1 project test (also checks main return); inline input',series,p50:{legacy:p50('legacy'),project:p50('project')},
 pairedWins:series.filter(x=>x.project<x.legacy).length},null,2));
