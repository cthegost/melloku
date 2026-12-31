import { test, type TestContext } from 'node:test';
import { strict as a } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadProject } from '../src/project';

const cli=resolve('dist/src/cli.js'),fixture=resolve('examples/options-frame-report');
function temp(t:TestContext){const d=mkdtempSync(join(tmpdir(),'melloku-project-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d;}
function call(args:string[],cwd:string,env:Record<string,string>={}){
  const clean={...process.env};for(const k of Object.keys(clean))if(/^(VIBE|MELLOKU)_/.test(k))delete clean[k];
  const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:15000,input:'wrong ambient input\n',env:{...clean,...env}});
  a.ifError(r.error);a.equal(r.signal,null);return r;
}
function put(p:string,s:string|Buffer){mkdirSync(dirname(p),{recursive:true});writeFileSync(p,s);}
const main='fn main():int{return 0;}';
const single={schemaVersion:1,entry:'main.mku',modules:['main.mku'],tests:[{name:'zero',stdout:'',result:0}]};
function setup(d:string,source=main,m:unknown=single){put(join(d,'main.mku'),source);const p=join(d,'melloku.json');put(p,JSON.stringify(m));return p;}
function tree(root:string,dir=root):Record<string,string>{
  const out:Record<string,string>={};
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    const p=join(dir,entry.name);if(entry.isDirectory())Object.assign(out,tree(root,p));
    else out[relative(root,p)]=readFileSync(p).toString('base64');
  }return out;
}
test('real two-module frame report checks and runs both backends from unrelated working directory without stdin',t=>{
  const dir=temp(t),p=join(fixture,'melloku.json');
  const check=call(['project','check',p],dir);a.equal(check.status,0,check.stderr);a.match(check.stdout,/2 source module/);
  const run=call(['project','test',p],dir);a.equal(run.status,0,run.stderr);
  a.equal(run.stdout,'PASS empty (AST + WASM)\nPASS filtered-unicode (AST + WASM)\n2 case(s) passed\n');
  a.deepEqual(readdirSync(dir),[]);
});
test('new project package is byte-exact across roots, manifest module ordering and ambient build flags; runner accepts host capabilities',t=>{
  const d=temp(t),artifacts:string[]=[];
  for(const [i,n] of ['first','different project root'].entries()){
    const root=join(d,n);cpSync(fixture,root,{recursive:true});
    const p=join(root,'melloku.json'),m=JSON.parse(readFileSync(p,'utf8'));
    if(i){m.modules.reverse();put(p,JSON.stringify(m));}
    const out=join(d,'out'+i),r=call(['project','build',p,out],d,i?{MELLOKU_WASM_METER:'inline',VIBE_WASM_ARITHMETIC:'host'}:{});
    a.equal(r.status,0,r.stderr);artifacts.push(out);
    const meta=JSON.parse(readFileSync(join(out,'program.json'),'utf8'));
    a.ok(meta.locations.every((l:{file:string})=>m.modules.includes(l.file)));
    const written=join(d,'report'+i);
    const runner=spawnSync(process.execPath,[join(out,'run.cjs'),'--input',join(root,'frames.tsv'),'--output',written,'--','20','🎥 тест'],{cwd:d,encoding:'utf8'});
    a.equal(runner.status,0,runner.stderr);a.equal(readFileSync(written,'utf8'),readFileSync(join(fixture,'expected.txt'),'utf8'));
    const old=tree(out),again=call(['project','build',p,out],d);
    a.equal(again.status,1);a.deepEqual(tree(out),old);
  }
  a.deepEqual(tree(artifacts[0]!),tree(artifacts[1]!));
});
test('paths resolve as source IDs, import once across a diamond, use mixed extensions, no upward escape or ambient discovery',t=>{
  const d=temp(t),m={...single,entry:'src/main.mku',modules:['src/main.mku','lib/a.mku','lib/b.vibe','lib/shared.vibe']};
  put(join(d,'src/main.mku'),'import "../lib/a.mku";import "../lib/b.vibe";fn main():int{return a()+b()-4;}');
  for(const n of ['a','b'])put(join(d,'lib/'+n+(n==='a'?'.mku':'.vibe')),'import "./shared.vibe";fn '+n+'():int{return shared();}');
  put(join(d,'lib/shared.vibe'),'fn shared():int{return 2;}');
  const p=join(d,'project.json');put(p,JSON.stringify(m));
  a.equal(call(['project','test',p],d).status,0);
  put(join(d,'private.mku'),'this is not valid source');
  for(const imp of ['../private.mku','../../x.mku','/tmp/x.mku','C:/x.mku']){
    put(join(d,'src/main.mku'),'import "'+imp+'";fn main():int{return 0;}');
    a.throws(()=>loadProject(p),/Undeclared|project-relative|Invalid project import/);
  }
  put(join(d,'src/main.mku'),main);a.throws(()=>loadProject(p),/Unreachable/);
});
test('manifest schema fails closed, declares no guest file capabilities, enforces module and test limits',t=>{
  const d=temp(t);
  const invalid:unknown[]=[null,{...single,schemaVersion:2},{...single,step:'shell'},{...single,modules:[]},{...single,modules:['main.mku','MAIN.mku']},
    {...single,modules:Array(65).fill('main.mku')},{...single,tests:[]},{...single,tests:Array(33).fill(single.tests[0])},
    {...single,tests:[single.tests[0],single.tests[0]]},{...single,tests:[{...single.tests[0],input:'file'}]},
    {...single,tests:[{...single.tests[0],lines:['a\nb']}]},{...single,tests:[{...single.tests[0],args:Array(129).fill('')}]},
    ...['../x.mku','./main.mku','C:/x.mku','main.js','con.mku','/a.mku','a//b.mku','a\\b.mku'].map(entry=>({...single,entry,modules:[entry]}))];
  for(const m of invalid){const p=setup(d,main,m);a.throws(()=>loadProject(p));}
});
test('regular UTF-8 bounded source reads: exact per-file limit, excess total, malformed bytes and oversize manifest',t=>{
  const d=temp(t),p=setup(d);put(join(d,'main.mku'),main.padEnd(1024*1024));a.equal(loadProject(p).sources,1);
  put(join(d,'main.mku'),main.padEnd(1024*1024+1));a.throws(()=>loadProject(p),/limit/);
  put(join(d,'main.mku'),Buffer.from([255]));a.throws(()=>loadProject(p),/encoded|encoding/i);
  const files=['main.mku','a.mku','b.mku','c.mku','d.mku'];
  put(p,JSON.stringify({...single,modules:files}));
  put(join(d,'main.mku'),(files.slice(1).map(x=>'import "'+x+'";').join('')+main).padEnd(1024*1024));
  for(const n of files.slice(1))put(join(d,n),('fn '+basename(n,'.mku')+'():int{return 1;}').padEnd(1024*1024));
  a.throws(()=>loadProject(p),/limit/);
  put(p,' '.repeat(128*1024+1));a.throws(()=>loadProject(p),/limit/);
});
test('manifest and module symlinks (including intermediate directory) are refused',t=>{
  const d=temp(t),p=setup(d),link=join(d,'link.json');
  try{symlinkSync(p,link);}catch(e){if(process.platform==='win32'){t.skip('symlink permission unavailable');return;}throw e;}
  a.throws(()=>loadProject(link),/Symlink/);
  mkdirSync(join(d,'other'));put(join(d,'other/a.mku'),main);
  for(const id of ['alias.mku','aliasdir/a.mku']){
    if(id==='alias.mku')symlinkSync(join(d,'other/a.mku'),join(d,id));
    else symlinkSync(join(d,'other'),join(d,'aliasdir'),'dir');
    put(p,JSON.stringify({...single,entry:id,modules:[id]}));a.throws(()=>loadProject(p),/Symlink/);
  }
});
test('case comparisons check complete stdout, return values, exact argument/line isolation and strict resource limits',t=>{
  const d=temp(t),p=setup(d,'fn main():int{while(io::has_line()){print(read_line());}return io::arg_count();}',{
    ...single,tests:[{name:'one',lines:['😀',''],args:['--output','not-a-file'],stdout:'😀\n\n',result:2},single.tests[0]]});
  const run=()=>call(['project','test',p],d);
  a.equal(run().status,0);a.equal(existsSync(join(d,'not-a-file')),false);
  for(const [stdout,result,expected] of [['😀\n',2,/stdout mismatch/],['😀\n\nx',2,/ended/],['😀\n\n',1,/expected main result/]] as const){
    const m=JSON.parse(readFileSync(p,'utf8'));m.tests[0].stdout=stdout;m.tests[0].result=result;put(p,JSON.stringify(m));
    const r=run();a.equal(r.status,1);a.match(r.stderr,expected);a.match(r.stderr,/one \[AST\]/);
  }
  setup(d,'fn main():int{while(true){}return 0;}');
  const limit=call(['project','test',p],d,{MELLOKU_MAX_STEPS:'5'});a.equal(limit.status,1);a.match(limit.stderr,/step limit/);
});
test('check never runs the app; failed builds do not touch output; invalid CLI shape is usage failure',t=>{
  const d=temp(t),p=setup(d,'fn main():int{return 1/0;}');
  a.equal(call(['project','check',p],d).status,0);const trap=call(['project','test',p],d);a.equal(trap.status,1);a.match(trap.stderr,/Division by zero/);
  put(join(d,'main.mku'),'fn main():int{return missing();}');
  const out=join(d,'new');a.equal(call(['project','build',p,out],d).status,1);a.equal(existsSync(out),false);
  for(const args of [['test'],['no',p],['build',p],['check',p,'extra']])a.equal(call(['project',...args],d).status,2);
});
