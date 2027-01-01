import { test, type TestContext } from 'node:test';
import { strict as a } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const cli=resolve('dist/src/cli.js');
const nativeHost=process.platform==='linux'&&process.arch==='x64'&&existsSync('/usr/bin/gcc')||
  process.platform==='darwin'&&['arm64','x64'].includes(process.arch)&&existsSync('/usr/bin/clang');
function temp(t:TestContext){const d=mkdtempSync(join(tmpdir(),'melloku-native-project-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d;}
function call(args:string[],cwd:string,env:Record<string,string>={}){
  const clean={...process.env};for(const k of Object.keys(clean))if(/^(VIBE|MELLOKU)_/.test(k))delete clean[k];
  const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:45000,stdio:['ignore','pipe','pipe'],env:{...clean,...env}});
  a.ifError(r.error);a.equal(r.signal,null);return r;
}
function setup(root:string,args=['--output-file','not-a-grant']){
  mkdirSync(root);
  writeFileSync(join(root,'main.mku'),'import "model.mku";fn main():int { while(io::has_line()){print(read_line());} if(io::arg_count()>0){print(io::arg(0));} return score();}');
  writeFileSync(join(root,'model.mku'),'fn score():int { return -9007199254740991; }');
  const p=join(root,'melloku.json');
  writeFileSync(p,JSON.stringify({schemaVersion:1,entry:'main.mku',modules:['main.mku','model.mku'],tests:[
    {name:'unicode',args,lines:['﻿🎥','a\0b',''],stdout:'﻿🎥\na\0b\n\n'+args[0]+'\n',result:-9007199254740991},
    {name:'empty',stdout:'',result:-9007199254740991}
  ]}));
  return p;
}
test('native project test runs all declared cases including BOM, NUL line, empty line, option-like argv and full signed result',
  {skip:!nativeHost},t=>{
    const d=temp(t),p=setup(join(d,'source'));
    const r=call(['project','test-native',p],d,{MELLOKU_NATIVE_ABI:'not-used',VIBE_NATIVE_TARGET:'not-used'});
    a.equal(r.status,0,r.stderr);a.equal(r.stdout,'PASS unicode (AST + WASM + NATIVE)\nPASS empty (AST + WASM + NATIVE)\n2 case(s) passed\n');
    a.deepEqual(readdirSync(d),['source']);
    const portable=call(['project','test',p],d);
    a.equal(portable.status,0,portable.stderr);a.equal(portable.stdout,'PASS unicode (AST + WASM)\nPASS empty (AST + WASM)\n2 case(s) passed\n');
});
test('native project build uses canonical manifest source names, pinned ABI and host target; no overwrite',
  {skip:!nativeHost},t=>{
    const d=temp(t),aOut=join(d,'out-a'),bOut=join(d,'out-b'),p1=setup(join(d,'src a')),p2=setup(join(d,'src b'));
    const m=JSON.parse(readFileSync(p2,'utf8'));m.modules.reverse();writeFileSync(p2,JSON.stringify(m));
    for(const [p,out] of [[p1,aOut],[p2,bOut]] as const){
      const built=call(['project','build-native',p,out],d,{VIBE_NATIVE_ABI:'int-v1',MELLOKU_NATIVE_ABI:'bad',MELLOKU_NATIVE_TARGET:'bad'});
      a.equal(built.status,0,built.stderr);
      const meta=JSON.parse(readFileSync(join(out,'target.json'),'utf8'));
      a.equal(meta.entryABI,'cli-output-v1');a.equal(meta.optimization,'stock');a.equal(meta.target,process.platform+'-'+process.arch);
      const source=readFileSync(join(out,'program.c'));
      a.equal(call(['project','build-native',p,out],d).status,1);a.deepEqual(readFileSync(join(out,'program.c')),source);
      const child=spawnSync(join(out,'program'),['case','--'],{cwd:d,encoding:'utf8'});
      // This program uses input lookahead; no input is granted in this run.
      // Cases exercised below provide an explicit, empty input file.
      a.notEqual(child.status,0);
      const input=join(out,'case-input');writeFileSync(input,'');
      for(const mode of ['case','run']){
        const r=spawnSync(join(out,'program'),[mode,'--input',input,'--'],{cwd:d,encoding:'utf8'});
        a.equal(r.status,0,r.stderr);a.equal(r.stdout,'');a.equal(r.stderr,mode==='case'?'RESULT -9007199254740991\n':'');
      }
    }
    a.deepEqual(readFileSync(join(aOut,'program.c')),readFileSync(join(bOut,'program.c')));
    const x=JSON.parse(readFileSync(join(aOut,'target.json'),'utf8')),y=JSON.parse(readFileSync(join(bOut,'target.json'),'utf8'));
    a.deepEqual(x.inputs,y.inputs);
});
test('native test preflights unrepresentable process argv, portable test remains valid, manifest failures leave no package',
  {skip:!nativeHost},t=>{
    const d=temp(t),root=join(d,'src'),p=setup(root,['x\0y']);
    const native=call(['project','test-native',p],d);a.equal(native.status,1);a.match(native.stderr,/unicode \[NATIVE\].*NUL/);
    const portable=call(['project','test',p],d);a.equal(portable.status,0,portable.stderr);
    const m=JSON.parse(readFileSync(p,'utf8'));m.modules.pop();writeFileSync(p,JSON.stringify(m));
    const out=join(d,'no-package');const fail=call(['project','build-native',p,out],d);a.equal(fail.status,1);a.match(fail.stderr,/Undeclared/);a.equal(existsSync(out),false);
    a.equal(call(['project','build-native',p],d).status,2);a.equal(call(['project','test-native',p,'extra'],d).status,2);
});
