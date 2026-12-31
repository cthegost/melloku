#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'), cli=path.join(root,'dist/src/cli.js'), src=path.join(root,'examples/checked-squares.mku');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'melloku-rc-smoke-'));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(VIBE|MELLOKU)_/.test(key)));
function run(args,extras={}) {const r=spawnSync(process.execPath,args,{cwd:root,env:{...env,...extras},encoding:'utf8',timeout:30000,maxBuffer:1024*1024,shell:false});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout;}
try {
  assert.equal(run([cli,'run',src]),'385\n');
  assert.equal(run([cli,'wasm',src]),'385\n');
  assert.equal(run([cli,'run',path.join(root,'examples/gcd.vibe')]),'21\n');
  const wasm=path.join(temp,'wasm');run([cli,'build-wasm',src,wasm]);assert.equal(run([path.join(wasm,'run.cjs')]),'385\n');
  assert.deepEqual(fs.readFileSync(path.join(wasm,'MELLOKU-LICENSE.txt')),fs.readFileSync(path.join(root,'LICENSE')));
  console.log('Portable smoke: AST, WASM, .vibe compatibility, standalone WASM package PASS');
  if(process.argv.slice(2).includes('--native')) {
    for(const mode of ['stock','s1']) {
      const out=path.join(temp,mode);run([cli,'build-native',src,'sum_squares',out],{MELLOKU_NATIVE_OPTIMIZATION:mode});
      const pkg=JSON.parse(fs.readFileSync(path.join(out,'target.json'),'utf8'));
      assert.equal(pkg.optimization,mode);
      assert.deepEqual(fs.readFileSync(path.join(out,'MELLOKU-LICENSE.txt')),fs.readFileSync(path.join(root,'LICENSE')));
      const r=spawnSync(path.join(out,'program'),['run','10'],{cwd:temp,encoding:'utf8',timeout:30000,shell:false});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'RESULT 385\n');
      console.log('Native '+pkg.target+' '+mode+' PASS');
    }
  }
} finally {fs.rmSync(temp,{recursive:true,force:true});}
