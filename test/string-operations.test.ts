import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { run } from '../src/runtime';
import { runIR } from '../src/ir-runtime';
import { lower } from '../src/ir';
import { buildWasm, runWasm } from '../src/wasm';
import { standardLibrary } from '../src/stdlib';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
function execute(source:string):string[] {
 const program=compile(source,'strings.vibe');const ir=lower(program);const output=['','',''];
 run(program,standardLibrary(text=>{output[0]+=text;}));runIR(ir,standardLibrary(text=>{output[1]+=text;}));runWasm(buildWasm(ir),text=>{output[2]+=text;});return output;
}
test('Unicode scalar length and slicing agree across all engines',()=>{
 const result=execute('fn main():int { let s="A😀е́"; print(string_length(s)); print(string_slice(s,1,3)); print(string_slice(s,4,4)); return 0; }');
 assert.deepEqual(result,['4\n😀е\n\n','4\n😀е\n\n','4\n😀е\n\n']);
});
test('slice rejects out of bounds consistently with source locations',()=>{
 for(const range of ['-1,0','2,1','0,3']){
  const program=compile(`fn main():int { print(string_slice("😀a",${range})); return 0; }`,'slice.vibe');const ir=lower(program);
  for(const runner of [()=>run(program,standardLibrary(()=>{})),()=>runIR(ir,standardLibrary(()=>{})),()=>runWasm(buildWasm(ir),()=>{})]) assert.throws(runner,/slice\.vibe:1:23: String slice indices out of bounds/);
 }
});
test('string builtins validate signatures and survive packaged WASM execution',()=>{
 assert.throws(()=>compile('fn main():int { return string_length(1); }'),/No matching signature/);
 const dir=mkdtempSync(join(tmpdir(),'vibe-strings-'));try {const source=join(dir,'main.vibe'),output=join(dir,'package');writeFileSync(source,'fn main():int { print(string_slice("a😀z",1,2)); print(string_length("😀")); return 0; }');const cli=resolve('dist/src/cli.js');const build=spawnSync(process.execPath,[cli,'build-wasm',source,output],{encoding:'utf8'});assert.equal(build.status,0,build.stderr);const result=spawnSync(process.execPath,[join(output,'run.cjs')],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'😀\n1\n');}finally{rmSync(dir,{recursive:true,force:true});}
});
