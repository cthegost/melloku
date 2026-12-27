import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compile } from '../src/compiler';
import { run, Value } from '../src/runtime';
import { standardLibrary } from '../src/stdlib';
function execute(source:string): {result:Value; output:string} { let output=''; const result=run(compile(source,'test.vibe'),standardLibrary(s=>{output+=s;})); return {result,output}; }
test('arithmetic, precedence, signed division and remainder',()=>{ assert.equal(execute('fn main(): int { return -7 / 3 + 2 * 4 + 7 % 3; }').result,7); });
test('variables, assignment, blocks, while and print',()=>{ assert.deepEqual(execute('fn main(): int { let x=0; while(x<3){ let y=x; print(y); x=x+1; } return x; }'),{result:3,output:'0\n1\n2\n'}); });
test('forward calls, recursion, conditionals and equality',()=>{ assert.equal(execute('fn main(): int { return f(5); } fn f(n: int): int { if(n == 0){ return 1; } else { return n*f(n-1); } }').result,120); });
test('logical operators short circuit',()=>{ assert.deepEqual(execute('fn main(): int { print(false && (1 / 0 == 0) || !false); return 0; }').output,'true\n'); });
test('diagnostics include source position for lexer, parser, analysis and runtime',()=>{ assert.throws(()=>execute('fn main(): int { @ }'),/test\.vibe:1:18: Unexpected character/); assert.throws(()=>execute('fn main(): int { return 1 }'),/test\.vibe:1:27: Expected/); assert.throws(()=>execute('fn main(): int { return x; }'),/test\.vibe:1:25: Unknown variable/); assert.throws(()=>execute('fn main(): int { return 1 / 0; }'),/test\.vibe:1:27: Division by zero/); });
test('static analysis rejects invalid names, types, arity and returns',()=>{ for (const [source,pattern] of [
 ['fn main(): int { return true + 1; }',/Expected int/],
 ['fn main(): int { return f(1); } fn f(): int { return 0; }',/expects 0 arguments/],
 ['fn main(): int { let x=1; let x=2; return x; }',/Duplicate variable/],
 ['fn main(): int { return x; }',/Unknown variable/],
 ['fn main(): int { let x=1; }',/without return/],
 ['fn main(): int { let x=1; x=true; return x; }',/Expected int/],
 ['fn main(): int { if(1) { return 0; } return 1; }',/Expected bool/],
 ['fn main(): int { return false; }',/Expected int/],
 ['fn main(): int { return f(true); } fn f(n: int): int { return n; }',/No matching signature/],
 ['fn main(): int { return 0; missing(); }',/Unknown function/],
 ['fn main(): int { if(true){return 1;} }',/without return/],
 ['fn main(): int { while(true){return 1;} }',/without return/],
 ['fn main(x: int): int { return x; }',/main.*signature/],
 ['fn f(): int { return 0; }',/Missing function/],
 ['fn main(): int { return 0; } fn main(): int { return 0; }',/Duplicate function/],
 ['fn main(): int { return 0; } fn f(x: int,x: bool): int { return 0; }',/Duplicate variable/],
 ['fn main(): int { if(true){let x=1;} return x; }',/Unknown variable/],
 ['fn main(): int { return 0; } fn f(): bool { return 1; }',/Expected bool/],
 ] as const) assert.throws(()=>compile(source,'test.vibe'),pattern); });
test('errors in unreachable functions happen before output',()=>{ let output=''; assert.throws(()=>run(compile('fn main(): int { print(1); return 0; } fn broken(): int { return nope; }','test.vibe'),standardLibrary(s=>{output+=s;})),/Unknown variable/); assert.equal(output,''); });
test('types allow shadowing and print returns the argument type',()=>{ assert.deepEqual(execute('fn main(): int { let x=1; if(true){let x=false; print(x);} return print(x); }'),{result:1,output:'false\n1\n'}); });
test('overflow is a runtime error',()=>{ assert.throws(()=>execute('fn main(): int { return 9007199254740991 + 1; }'),/overflow/); });
test('comments, comparisons and print booleans',()=>{ assert.deepEqual(execute('// comment\nfn main(): int { if (2 >= 2 && 1 != 2) { print(true); } return 0; }'),{result:0,output:'true\n'}); });
test('misspelled visible names and function calls get unambiguous suggestions',()=>{
  assert.throws(()=>compile('fn main(): int { let count=1; return cout; }','test.vibe'),/Unknown variable 'cout'; did you mean 'count'\?/);
  assert.throws(()=>compile('fn main(): int { prnt(1); return 0; }','test.vibe'),/Unknown function 'prnt'; did you mean 'print'\?/);
  assert.throws(()=>compile('fn main(): int { let cat=1; let car=2; return cap; }','test.vibe'), error => error instanceof Error && !error.message.includes('did you mean'));
  assert.throws(()=>compile('fn main(): int { if(true){let count=1;} return cout; }','test.vibe'), error => error instanceof Error && !error.message.includes('did you mean'));
});
test('call type errors show expected signatures',()=>{
  assert.throws(()=>compile('fn double(n: int): int { return n*2; } fn main(): int { return double(true); }','test.vibe'),/expected double\(int\): int/);
});
test('strings support Unicode, escapes, concatenation, equality and functions',()=>{
  const source=String.raw`fn echo(s: string): string { return s; } fn main(): int { let x=echo("Привет, "+"мир🌍"); print(x); print(x == "Привет, мир🌍"); print("line\n\"quote\"\\"); print("if"); print("!"); return 0; }`;
  assert.deepEqual(execute(source).output,'Привет, мир🌍\ntrue\nline\n"quote"\\\nif\n!\n');
});
test('strings reject invalid escapes, unterminated literals and mixed types',()=>{
  for (const [source,pattern] of [
    [String.raw`fn main(): int { print("bad\x"); return 0; }`,/Invalid string escape/],
    ['fn main(): int { print("oops\n); return 0; }',/Unterminated string/],
    ['fn main(): int { print("x" + 1); return 0; }',/Expected string/],
    ['fn main(): int { print("x" == 1); return 0; }',/Expected string/],
    ['fn main(): int { print("\ud800"); return 0; }',/Invalid Unicode scalar/],
  ] as const) assert.throws(()=>compile(source,'test.vibe'),pattern);
});
test('read_line uses injected input and reports unavailable input at the call',()=>{
  let output=''; const program=compile('fn main(): int { print("Hello, " + read_line()); return 0; }','input.vibe');
  assert.equal(run(program,standardLibrary(s=>{output+=s;},()=> 'мир')),0); assert.equal(output,'Hello, мир\n');
  assert.throws(()=>run(program,standardLibrary(()=>{})),/input\.vibe:1:36: Input is unavailable/);
});

test('string contents that resemble syntax remain string literals',()=>{
  assert.equal(execute('fn main(): int { print(")"); "}"; return 0; }').output,')\n');
});
test('integer conversion is strict, bounded and formats explicitly',()=>{
  assert.deepEqual(execute('fn main(): int {print(to_string(parse_int("-00012"))); print(to_string(true)); return parse_int("-0");}'),{result:0,output:'-12\ntrue\n'});
  for(const value of ['','-','+1',' 1','1.0','１２','2\n','2\r']) assert.throws(()=>execute(`fn main(): int {return parse_int(${JSON.stringify(value)});}`),/Invalid integer format/);
  for(const value of ['9007199254740992','-9007199254740992']) assert.throws(()=>execute(`fn main(): int {return parse_int("${value}");}`),/Integer out of range/);
  assert.throws(()=>compile('fn main(): int {return parse_int(1);}','test.vibe'),/No matching signature/);
  assert.throws(()=>compile('fn main(): int {print(to_string("1")); return 0;}','test.vibe'),/No matching signature/);
});
test('is_int accepts exactly the values parse_int accepts, without throwing',()=>{
  for(const [text,valid] of [['0',true],['-0',true],['00012',true],['-9007199254740991',true],['9007199254740992',false],['-9007199254740992',false],['',false],['-',false],['+1',false],[' 1',false],['2\n',false],['１２',false]] as const) {
    const literal=JSON.stringify(text); const result=execute(`fn main(): int {print(is_int(${literal})); return 0;}`); assert.equal(result.output,`${valid}\n`);
    if(valid) assert.doesNotThrow(()=>execute(`fn main(): int {return parse_int(${literal});}`));
    else assert.throws(()=>execute(`fn main(): int {return parse_int(${literal});}`));
  }
  assert.throws(()=>compile('fn main(): int { print(is_int(2)); return 0; }','test.vibe'),/No matching signature/);
});
