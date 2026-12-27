import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compile, compileProject, VibeError } from '../src/compiler';
import { lower } from '../src/ir';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { standardLibrary } from '../src/stdlib';
import { buildWasm, runWasm } from '../src/wasm';
const cli=resolve('dist/src/cli.js');
const sources:Record<string,string>={
  main:'import "math"; import "format"; fn main(): int {print(describe(double(21))); return 0;}',
  math:'import "shared"; fn double(x:int): int {return add(x,x);}',
  format:'import "shared"; fn describe(x:int): string {return "Result: "+to_string(add(x,0));}',
  shared:'fn add(a:int,b:int): int {return a+b;}',
};
const load=(file:string)=>{const source=sources[file];if(source===undefined)throw Error('missing');return source;};
test('multi-file imports, including shared dependencies, match AST and WASM',()=>{
  const program=compileProject('main',load,(_from,path)=>path);let ast='',ir='',wasm='';
  run(program,standardLibrary(text=>{ast+=text;}));runIR(lower(program),standardLibrary(text=>{ir+=text;}));runWasm(buildWasm(lower(program)),text=>{wasm+=text;});
  assert.equal(ast,'Result: 42\n');assert.equal(ir,ast);assert.equal(wasm,ast);
});
test('imports reject cycles, missing files and duplicate symbols with source positions',()=>{
  const files:Record<string,string>={a:'import "b"; fn main(): int {return 0;}',b:'import "a";'};
  const loader=(file:string)=>{if(files[file]===undefined)throw Error('missing');return files[file]!;};
  assert.throws(()=>compileProject('a',loader,(_from,path)=>path),/b:1:8: Circular import/);
  files.b='import "missing";';assert.throws(()=>compileProject('a',loader,(_from,path)=>path),/b:1:8: Cannot read import/);
  files.b='fn main(): int {return 1;}';assert.throws(()=>compileProject('a',loader,(_from,path)=>path),/a:1:13: Duplicate function/);
  assert.throws(()=>compile('import "x"; fn main(): int {return 0;}','one.vibe'),/one\.vibe:1:8: Imports require a project loader/);
});
test('CLI resolves nested imports, includes their diagnostics, and packages project as WASM',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-modules-'));const main=join(dir,'main.vibe'),folder=join(dir,'lib'),helper=join(folder,'helper.vibe'),out=join(dir,'out');
  try {mkdirSync(folder);writeFileSync(main,'import "lib/helper.vibe"; fn main(): int {print(answer()); return 0;}');writeFileSync(helper,'fn answer(): int {return 42;}');
    for(const mode of ['check','run','wasm']){const result=spawnSync(process.execPath,[cli,mode,main],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);if(mode!=='check')assert.equal(result.stdout,'42\n');}
    const built=spawnSync(process.execPath,[cli,'build-wasm',main,out],{encoding:'utf8'});assert.equal(built.status,0,built.stderr);const packaged=spawnSync(process.execPath,[join(out,'run.cjs')],{encoding:'utf8'});assert.equal(packaged.status,0,packaged.stderr);assert.equal(packaged.stdout,'42\n');assert.ok(readFileSync(join(out,'program.wasm')).length>0);
    writeFileSync(helper,'fn answer(): int {\n  return missing;\n}');const invalid=spawnSync(process.execPath,[cli,'check',main],{encoding:'utf8'});assert.equal(invalid.status,1);assert.match(invalid.stderr,/helper\.vibe:2:10: Unknown variable/);assert.match(invalid.stderr,/return missing;\n\s+\^/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('imports must precede functions and use string paths',()=>{
  assert.throws(()=>compileProject('a',()=> 'import 42; fn main(): int {return 0;}',()=>''),VibeError);
  assert.throws(()=>compileProject('a',()=> 'fn main(): int {return 0;} import "b";',()=>''),VibeError);
});

test('budget example produces the same result in interpreter and WASM',()=>{
  const file=resolve('examples/budget/main.vibe');
  for(const mode of ['run','wasm']){const result=spawnSync(process.execPath,[cli,mode,file],{encoding:'utf8',input:'1500\n420\n'});assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'Доход:\nРасходы:\nОстаток: 1080\n');}
});
