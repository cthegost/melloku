import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const cli=resolve('dist/src/cli.js');
function invoke(...args:string[]) { return spawnSync(process.execPath,[cli,...args],{encoding:'utf8'}); }
test('CLI checks without executing, runs explicitly and via shortcut',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-cli-')); const file=join(dir,'program.vibe');
  try { writeFileSync(file,'fn main(): int { print(42); return 0; }\n');
    const check=invoke('check',file); assert.equal(check.status,0); assert.equal(check.stdout,`OK: ${file}\n`);
    for (const args of [['run',file],[file]]) { const result=invoke(...args); assert.equal(result.status,0); assert.equal(result.stdout,'42\n'); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('CLI reports source location and context, with no side effects on invalid programs',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-cli-')); const file=join(dir,'bad.vibe');
  try { writeFileSync(file,'fn main(): int {\n  print(42);\n  return missing;\n}\n');
    for (const command of ['run','check']) { const result=invoke(command,file); assert.equal(result.status,1); assert.equal(result.stdout,''); assert.match(result.stderr,/bad\.vibe:3:10: Unknown variable 'missing'/); assert.match(result.stderr,/return missing;\n\s+\^/); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('CLI help, usage and missing files use appropriate exit codes',()=>{
  assert.equal(invoke('help').status,0); assert.match(invoke('--help').stdout,/check <file>/);
  for (const args of [[],['check'],['run'],['bogus','file'],['run','file','extra']]) assert.equal(invoke(...args).status,2);
  const missing=invoke('check','__missing_vibe_file__.vibe'); assert.equal(missing.status,1); assert.match(missing.stderr,/ENOENT/);
});
test('CLI reads UTF-8 lines on demand, handles empty lines, EOF and invalid bytes',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-input-')); const file=join(dir,'input.vibe');
  try { writeFileSync(file,'fn main(): int { print(read_line()); print(read_line()); return 0; }');
    const result=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8',input:'Привет\r\n\n'});
    assert.equal(result.status,0); assert.equal(result.stdout,'Привет\n\n');
    const eof=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8',input:'last'});
    assert.equal(eof.status,1); assert.equal(eof.stdout,'last\n'); assert.match(eof.stderr,/End of input/);
    const invalid=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8',input:Buffer.from([0xff,10])});
    assert.equal(invalid.status,1); assert.match(invalid.stderr,/Invalid UTF-8 input/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('CLI runs the full language through WASM with input and reports errors',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-wasm-')); const file=join(dir,'program.vibe');
  try { writeFileSync(file,'fn greet(s: string): string {return "Привет, "+s;} fn main(): int {print(greet(read_line())); return 0;}');
    const result=spawnSync(process.execPath,[cli,'wasm',file],{encoding:'utf8',input:'Мария\n'});
    assert.equal(result.status,0,result.stderr); assert.equal(result.stdout,'Привет, Мария\n');
    const eof=spawnSync(process.execPath,[cli,'wasm',file],{encoding:'utf8',input:''}); assert.equal(eof.status,1); assert.match(eof.stderr,/End of input/);
    writeFileSync(file,'fn main(): int {return 1/0;}'); const bad=invoke('wasm',file); assert.equal(bad.status,1); assert.match(bad.stderr,/program\.vibe:1:25: Division by zero/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('build-wasm produces a portable package without overwriting existing files',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-package-')); const file=join(dir,'source.vibe'); const output=join(dir,'bundle');
  try {
    writeFileSync(file,'fn greet(s: string): string {return "Привет, "+s;} fn main(): int {print(greet(read_line())); return 0;}');
    const built=invoke('build-wasm',file,output); assert.equal(built.status,0,built.stderr);
    rmSync(file); // The generated package does not need the compiler or source file.
    const result=spawnSync(process.execPath,[join(output,'run.cjs')],{cwd:dir,encoding:'utf8',input:'мир\n'});
    assert.equal(result.status,0,result.stderr); assert.equal(result.stdout,'Привет, мир\n');
    writeFileSync(file,'fn main(): int {return 1;}'); const existing=invoke('build-wasm',file,output); assert.equal(existing.status,1);
    const again=spawnSync(process.execPath,[join(output,'run.cjs')],{encoding:'utf8',input:'мир\n'}); assert.equal(again.stdout,'Привет, мир\n');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('build-wasm preserves error locations in the package',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-package-error-')); const file=join(dir,'bad.vibe'); const output=join(dir,'bundle');
  try { writeFileSync(file,'fn main(): int { return 1/0; }'); assert.equal(invoke('build-wasm',file,output).status,0);
    const result=spawnSync(process.execPath,[join(output,'run.cjs')],{encoding:'utf8'}); assert.equal(result.status,1); assert.match(result.stderr,/bad\.vibe:1:26: Division by zero/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('temperature program works with input on both engines and packaged WASM',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-convert-')); const output=join(dir,'bundle'); const file=resolve('examples/temperature.vibe');
  try { for(const args of [['run',file],['wasm',file]]) { const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',input:'-40\n'}); assert.equal(r.status,0,r.stderr); assert.equal(r.stdout,'Температура в °C:\n-40 °C = -40 °F\n'); }
    const build=invoke('build-wasm',file,output); assert.equal(build.status,0,build.stderr);
    const r=spawnSync(process.execPath,[join(output,'run.cjs')],{encoding:'utf8',input:'20\n'}); assert.equal(r.status,0,r.stderr); assert.equal(r.stdout,'Температура в °C:\n20 °C = 68 °F\n');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('temperature program retries invalid input in AST, WASM and packaged WASM',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vibe-retry-')); const output=join(dir,'bundle'); const file=resolve('examples/temperature.vibe');
  const expected='Температура в °C:\nНужно целое число. Попробуй ещё раз:\nНужно целое число. Попробуй ещё раз:\n20 °C = 68 °F\n';
  try { const built=invoke('build-wasm',file,output); assert.equal(built.status,0,built.stderr);
    for (const args of [[cli,'run',file],[cli,'wasm',file],[join(output,'run.cjs')]]) {
      const result=spawnSync(process.execPath,args,{encoding:'utf8',input:'oops\n9007199254740992\n20\n'});
      assert.equal(result.status,0,result.stderr); assert.equal(result.stdout,expected);
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('machine check emits one JSON value, never runs code, and accepts either flag position',()=>{
  const dir=mkdtempSync(join(tmpdir(),'melloku-json-')); const entry=join(dir,'a file.mku');
  try {
    writeFileSync(entry,'fn main(): int { print(99); return 1/0; }');
    for(const args of [['--json',entry],[entry,'--json']]){
      const r=invoke('check',...args); assert.equal(r.status,0); assert.equal(r.stderr,'');
      assert.deepEqual(JSON.parse(r.stdout),{schemaVersion:1,ok:true,diagnostics:[]});
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('machine check identifies imported file, reports original position, handles edits and preserves text mode',()=>{
  const dir=mkdtempSync(join(tmpdir(),'melloku-json-')); const entry=join(dir,'a.mku'), dep=join(dir,'lib.vibe');
  try {
    writeFileSync(entry,'import "lib.vibe"; fn main(): int {return helper();}');
    writeFileSync(dep,'fn helper(): int {\r\n  return missing;\r\n}');
    const read=()=>{const r=invoke('check','--json',entry); assert.equal(r.status,1); assert.equal(r.stderr,'');
      const report=JSON.parse(r.stdout); assert.equal(report.schemaVersion,1); assert.equal(report.ok,false);
      assert.equal(report.diagnostics.length,1); return report.diagnostics[0];};
    assert.deepEqual(read(),{code:'MK_UNKNOWN_NAME',severity:'error',message:"Unknown variable 'missing'",location:{file:dep,line:2,column:10}});
    const plain=invoke('check',entry); assert.equal(plain.status,1); assert.equal(plain.stdout,''); assert.match(plain.stderr,/return missing;\n\s+\^/);
    writeFileSync(dep,'fn helper(): int {return true;}'); assert.equal(read().code,'MK_TYPE');
    writeFileSync(dep,'fn helper(): int {return @;}'); assert.equal(read().code,'MK_SOURCE');
    writeFileSync(dep,'import "a.mku"; fn helper(): int {return 1;}'); assert.equal(read().code,'MK_IMPORT');
    rmSync(dep); const absent=read(); assert.equal(absent.code,'MK_IMPORT'); assert.equal(absent.location.file,entry);
    writeFileSync(dep,'fn helper(): int {return 1;}'); assert.equal(invoke('check','--json',entry).status,0);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('machine check reports I/O and malformed invocations without mixing human text into stdout',()=>{
  const dir=mkdtempSync(join(tmpdir(),'melloku-json-')); const absent=join(dir,'missing.mku');
  try {
    const r=invoke('check','--json',absent); assert.equal(r.status,1); assert.equal(r.stderr,'');
    assert.equal(JSON.parse(r.stdout).diagnostics[0].code,'MK_INPUT'); assert.equal(JSON.parse(r.stdout).diagnostics[0].location,null);
    for(const args of [['--json'],['--json','--json',absent],['--json',absent,'extra'],['--json','--other']]){
      const bad=invoke('check',...args); assert.equal(bad.status,2); assert.equal(bad.stderr,''); assert.equal(JSON.parse(bad.stdout).diagnostics[0].code,'MK_USAGE');
    }
    assert.equal(invoke('run','--json',absent).status,2);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('plain and JSON static checks leave the execution backend unloaded',()=>{
  const entry=resolve('examples/checked-squares.mku');
  for(const flags of [[],['--json']]){
    const probe="process.argv=[process.execPath,...process.argv.slice(1)];require(process.argv[1]);"+
      "process.stderr.write(String(Boolean(require.cache[require.resolve('./dist/src/cli-execute')])));";
    const r=spawnSync(process.execPath,['-e',probe,cli,'check',...flags,entry],{encoding:'utf8'});
    assert.equal(r.status,0); assert.equal(r.stderr,'false');
  }
});
