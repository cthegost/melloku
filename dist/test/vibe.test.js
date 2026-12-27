"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const compiler_1 = require("../src/compiler");
const runtime_1 = require("../src/runtime");
const stdlib_1 = require("../src/stdlib");
function execute(source) { let output = ''; const result = (0, runtime_1.run)((0, compiler_1.compile)(source, 'test.vibe'), (0, stdlib_1.standardLibrary)(s => { output += s; })); return { result, output }; }
(0, node_test_1.test)('arithmetic, precedence, signed division and remainder', () => { node_assert_1.strict.equal(execute('fn main(): int { return -7 / 3 + 2 * 4 + 7 % 3; }').result, 7); });
(0, node_test_1.test)('variables, assignment, blocks, while and print', () => { node_assert_1.strict.deepEqual(execute('fn main(): int { let x=0; while(x<3){ let y=x; print(y); x=x+1; } return x; }'), { result: 3, output: '0\n1\n2\n' }); });
(0, node_test_1.test)('forward calls, recursion, conditionals and equality', () => { node_assert_1.strict.equal(execute('fn main(): int { return f(5); } fn f(n: int): int { if(n == 0){ return 1; } else { return n*f(n-1); } }').result, 120); });
(0, node_test_1.test)('logical operators short circuit', () => { node_assert_1.strict.deepEqual(execute('fn main(): int { print(false && (1 / 0 == 0) || !false); return 0; }').output, 'true\n'); });
(0, node_test_1.test)('diagnostics include source position for lexer, parser, analysis and runtime', () => { node_assert_1.strict.throws(() => execute('fn main(): int { @ }'), /test\.vibe:1:18: Unexpected character/); node_assert_1.strict.throws(() => execute('fn main(): int { return 1 }'), /test\.vibe:1:27: Expected/); node_assert_1.strict.throws(() => execute('fn main(): int { return x; }'), /test\.vibe:1:25: Unknown variable/); node_assert_1.strict.throws(() => execute('fn main(): int { return 1 / 0; }'), /test\.vibe:1:27: Division by zero/); });
(0, node_test_1.test)('static analysis rejects invalid names, types, arity and returns', () => {
    for (const [source, pattern] of [
        ['fn main(): int { return true + 1; }', /Expected int/],
        ['fn main(): int { return f(1); } fn f(): int { return 0; }', /expects 0 arguments/],
        ['fn main(): int { let x=1; let x=2; return x; }', /Duplicate variable/],
        ['fn main(): int { return x; }', /Unknown variable/],
        ['fn main(): int { let x=1; }', /without return/],
        ['fn main(): int { let x=1; x=true; return x; }', /Expected int/],
        ['fn main(): int { if(1) { return 0; } return 1; }', /Expected bool/],
        ['fn main(): int { return false; }', /Expected int/],
        ['fn main(): int { return f(true); } fn f(n: int): int { return n; }', /No matching signature/],
        ['fn main(): int { return 0; missing(); }', /Unknown function/],
        ['fn main(): int { if(true){return 1;} }', /without return/],
        ['fn main(): int { while(true){return 1;} }', /without return/],
        ['fn main(x: int): int { return x; }', /main.*signature/],
        ['fn f(): int { return 0; }', /Missing function/],
        ['fn main(): int { return 0; } fn main(): int { return 0; }', /Duplicate function/],
        ['fn main(): int { return 0; } fn f(x: int,x: bool): int { return 0; }', /Duplicate variable/],
        ['fn main(): int { if(true){let x=1;} return x; }', /Unknown variable/],
        ['fn main(): int { return 0; } fn f(): bool { return 1; }', /Expected bool/],
    ])
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(source, 'test.vibe'), pattern);
});
(0, node_test_1.test)('errors in unreachable functions happen before output', () => { let output = ''; node_assert_1.strict.throws(() => (0, runtime_1.run)((0, compiler_1.compile)('fn main(): int { print(1); return 0; } fn broken(): int { return nope; }', 'test.vibe'), (0, stdlib_1.standardLibrary)(s => { output += s; })), /Unknown variable/); node_assert_1.strict.equal(output, ''); });
(0, node_test_1.test)('types allow shadowing and print returns the argument type', () => { node_assert_1.strict.deepEqual(execute('fn main(): int { let x=1; if(true){let x=false; print(x);} return print(x); }'), { result: 1, output: 'false\n1\n' }); });
(0, node_test_1.test)('overflow is a runtime error', () => { node_assert_1.strict.throws(() => execute('fn main(): int { return 9007199254740991 + 1; }'), /overflow/); });
(0, node_test_1.test)('comments, comparisons and print booleans', () => { node_assert_1.strict.deepEqual(execute('// comment\nfn main(): int { if (2 >= 2 && 1 != 2) { print(true); } return 0; }'), { result: 0, output: 'true\n' }); });
(0, node_test_1.test)('misspelled visible names and function calls get unambiguous suggestions', () => {
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int { let count=1; return cout; }', 'test.vibe'), /Unknown variable 'cout'; did you mean 'count'\?/);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int { prnt(1); return 0; }', 'test.vibe'), /Unknown function 'prnt'; did you mean 'print'\?/);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int { let cat=1; let car=2; return cap; }', 'test.vibe'), error => error instanceof Error && !error.message.includes('did you mean'));
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int { if(true){let count=1;} return cout; }', 'test.vibe'), error => error instanceof Error && !error.message.includes('did you mean'));
});
(0, node_test_1.test)('call type errors show expected signatures', () => {
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn double(n: int): int { return n*2; } fn main(): int { return double(true); }', 'test.vibe'), /expected double\(int\): int/);
});
(0, node_test_1.test)('strings support Unicode, escapes, concatenation, equality and functions', () => {
    const source = String.raw `fn echo(s: string): string { return s; } fn main(): int { let x=echo("Привет, "+"мир🌍"); print(x); print(x == "Привет, мир🌍"); print("line\n\"quote\"\\"); print("if"); print("!"); return 0; }`;
    node_assert_1.strict.deepEqual(execute(source).output, 'Привет, мир🌍\ntrue\nline\n"quote"\\\nif\n!\n');
});
(0, node_test_1.test)('strings reject invalid escapes, unterminated literals and mixed types', () => {
    for (const [source, pattern] of [
        [String.raw `fn main(): int { print("bad\x"); return 0; }`, /Invalid string escape/],
        ['fn main(): int { print("oops\n); return 0; }', /Unterminated string/],
        ['fn main(): int { print("x" + 1); return 0; }', /Expected string/],
        ['fn main(): int { print("x" == 1); return 0; }', /Expected string/],
        ['fn main(): int { print("\ud800"); return 0; }', /Invalid Unicode scalar/],
    ])
        node_assert_1.strict.throws(() => (0, compiler_1.compile)(source, 'test.vibe'), pattern);
});
(0, node_test_1.test)('read_line uses injected input and reports unavailable input at the call', () => {
    let output = '';
    const program = (0, compiler_1.compile)('fn main(): int { print("Hello, " + read_line()); return 0; }', 'input.vibe');
    node_assert_1.strict.equal((0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(s => { output += s; }, () => 'мир')), 0);
    node_assert_1.strict.equal(output, 'Hello, мир\n');
    node_assert_1.strict.throws(() => (0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(() => { })), /input\.vibe:1:36: Input is unavailable/);
});
(0, node_test_1.test)('string contents that resemble syntax remain string literals', () => {
    node_assert_1.strict.equal(execute('fn main(): int { print(")"); "}"; return 0; }').output, ')\n');
});
(0, node_test_1.test)('integer conversion is strict, bounded and formats explicitly', () => {
    node_assert_1.strict.deepEqual(execute('fn main(): int {print(to_string(parse_int("-00012"))); print(to_string(true)); return parse_int("-0");}'), { result: 0, output: '-12\ntrue\n' });
    for (const value of ['', '-', '+1', ' 1', '1.0', '１２', '2\n', '2\r'])
        node_assert_1.strict.throws(() => execute(`fn main(): int {return parse_int(${JSON.stringify(value)});}`), /Invalid integer format/);
    for (const value of ['9007199254740992', '-9007199254740992'])
        node_assert_1.strict.throws(() => execute(`fn main(): int {return parse_int("${value}");}`), /Integer out of range/);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int {return parse_int(1);}', 'test.vibe'), /No matching signature/);
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int {print(to_string("1")); return 0;}', 'test.vibe'), /No matching signature/);
});
(0, node_test_1.test)('is_int accepts exactly the values parse_int accepts, without throwing', () => {
    for (const [text, valid] of [['0', true], ['-0', true], ['00012', true], ['-9007199254740991', true], ['9007199254740992', false], ['-9007199254740992', false], ['', false], ['-', false], ['+1', false], [' 1', false], ['2\n', false], ['１２', false]]) {
        const literal = JSON.stringify(text);
        const result = execute(`fn main(): int {print(is_int(${literal})); return 0;}`);
        node_assert_1.strict.equal(result.output, `${valid}\n`);
        if (valid)
            node_assert_1.strict.doesNotThrow(() => execute(`fn main(): int {return parse_int(${literal});}`));
        else
            node_assert_1.strict.throws(() => execute(`fn main(): int {return parse_int(${literal});}`));
    }
    node_assert_1.strict.throws(() => (0, compiler_1.compile)('fn main(): int { print(is_int(2)); return 0; }', 'test.vibe'), /No matching signature/);
});
