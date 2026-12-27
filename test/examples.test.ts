import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compile } from '../src/compiler';
import { run } from '../src/runtime';
import { standardLibrary } from '../src/stdlib';
for (const [file,expected] of [
  ['examples/fibonacci.vibe','0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n'],
  ['examples/gcd.vibe','21\n'],
  ['examples/primes.vibe','2\n3\n5\n7\n11\n13\n17\n19\n23\n29\n'],
] as const) test(`example ${file}`,()=>{
  let output=''; const program=compile(readFileSync(file,'utf8'),file);
  assert.equal(run(program,standardLibrary(text=>{output+=text;})),0);
  assert.equal(output,expected);
});
