"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const ir_runtime_1 = require("../src/ir-runtime");
const wasm_1 = require("../src/wasm");
const runtime_1 = require("../src/runtime");
const stdlib_1 = require("../src/stdlib");
function compare(source, input = []) {
    const program = (0, compiler_1.compile)(source, 'comparison.vibe');
    const ir = (0, ir_1.lower)(program);
    function execute(engine) {
        const lines = [...input];
        let output = '';
        let value;
        let error;
        const std = (0, stdlib_1.standardLibrary)(text => { output += text; }, () => { const line = lines.shift(); if (line === undefined)
            throw new Error('End of input'); return line; });
        try {
            value = engine === 'ast' ? (0, runtime_1.run)(program, std) : engine === 'ir' ? (0, ir_runtime_1.runIR)(ir, std) : (0, wasm_1.runWasm)((0, wasm_1.buildWasm)(ir), text => { output += text; }, () => { const line = lines.shift(); if (line === undefined)
                throw new Error('End of input'); return line; });
        }
        catch (e) {
            error = e instanceof Error ? e.message : String(e);
        }
        return { value, output, error, remaining: lines };
    }
    const expected = execute('ast');
    node_assert_1.strict.deepEqual(execute('ir'), expected);
    node_assert_1.strict.deepEqual(execute('wasm'), expected);
}
(0, node_test_1.test)('IR and AST agree on all examples including input', () => {
    for (const file of ['examples/fibonacci.vibe', 'examples/gcd.vibe', 'examples/primes.vibe', 'examples/greeting.vibe'])
        compare((0, node_fs_1.readFileSync)(file, 'utf8'), ['Мария']);
});
(0, node_test_1.test)('IR and AST agree on recursion, shadowing, branches, booleans and strings', () => {
    compare('fn f(n: int): int { if(n<=1){return 1;} return n*f(n-1); } fn main(): int { let x=2; if(true){let x="hi"; print(x+"!");} print(false && read_line()=="x"); print(true || read_line()=="x"); print(-7/3); print(-7%3); return f(6)+x; }', ['unused']);
    compare('fn side(x: int): int { print(x); return x; } fn sub(a: int,b: int): int { return a-b; } fn main(): int { return sub(side(10),side(3)); }');
});
(0, node_test_1.test)('IR and AST agree on errors and their positions', () => {
    for (const source of [
        'fn main(): int { print(1); return 1/0; }',
        'fn main(): int { return 1%0; }',
        'fn main(): int { return 9007199254740991+1; }',
        'fn main(): int { print(read_line()); return 0; }',
    ])
        compare(source);
});
(0, node_test_1.test)('executors enforce the same call depth boundary and source location', () => {
    const source = (n) => `fn f(n: int): int { if(n == 0){ return 0; } return f(n-1); } fn main(): int { return f(${n}); }`;
    for (const n of [0, 20, 254, 255, 2000])
        compare(source(n));
    const accepted = (0, compiler_1.compile)(source(254), 'depth.vibe');
    node_assert_1.strict.equal((0, runtime_1.run)(accepted, (0, stdlib_1.standardLibrary)(() => { })), 0);
    node_assert_1.strict.equal((0, ir_runtime_1.runIR)((0, ir_1.lower)(accepted), (0, stdlib_1.standardLibrary)(() => { })), 0);
    const rejected = (0, compiler_1.compile)(source(255), 'depth.vibe');
    node_assert_1.strict.throws(() => (0, runtime_1.run)(rejected, (0, stdlib_1.standardLibrary)(() => { })), /depth\.vibe:1:52: Call depth limit exceeded/);
    node_assert_1.strict.throws(() => (0, ir_runtime_1.runIR)((0, ir_1.lower)(rejected), (0, stdlib_1.standardLibrary)(() => { })), /depth\.vibe:1:52: Call depth limit exceeded/);
});
(0, node_test_1.test)('deterministically generated programs agree on values, output and failures', () => {
    let seed = 0x5eed1234;
    const random = (bound) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % bound; };
    const arithmetic = (depth) => {
        if (!depth || random(4) === 0)
            return String(random(201) - 100);
        const op = ['+', '-', '*', '/', '%'][random(5)];
        return `(${arithmetic(depth - 1)} ${op} ${arithmetic(depth - 1)})`;
    };
    const condition = (depth) => {
        if (!depth)
            return `${arithmetic(1)} ${['==', '!=', '<', '<=', '>', '>='][random(6)]} ${arithmetic(1)}`;
        return `(${condition(depth - 1)}) ${random(2) ? '&&' : '||'} (${condition(depth - 1)})`;
    };
    for (let i = 0; i < 300; i++) {
        const expr = arithmetic(3);
        const cond = condition(1);
        const source = `fn calc(a: int,b: int): int { return a-b; } fn main(): int { let x=${expr}; if (${cond}) { print(x); } else { print(calc(x,${random(50)})); } return x; }`;
        try {
            compare(source);
        }
        catch (error) {
            throw new Error(`Generated case ${i}, seed 0x5eed1234:\n${source}`, { cause: error });
        }
    }
});
(0, node_test_1.test)('generated bounded loops, strings and input match across executors', () => {
    let seed = 0x8badf00d;
    const random = (bound) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 0x100000000 * bound); };
    const words = ['', 'кот', 'VIBE', '🌍', 'a b', 'строка'];
    const quoted = (text) => JSON.stringify(text);
    for (let i = 0; i < 240; i++) {
        const count = random(7), early = random(count + 2), available = random(count + 2), prefix = words[random(words.length)], marker = words[random(words.length)];
        const lines = Array.from({ length: available }, () => words[random(words.length)]);
        // Each loop consumes at most one line and terminates; some cases intentionally hit EOF.
        const source = `fn decorate(s: string): string { return ${quoted(prefix)} + s; }
fn main(): int {
  let n=0;
  let result="";
  while (n < ${count}) {
    if (n == ${early}) { print(result); return n; }
    let line=read_line();
    if (line == ${quoted(marker)} || (n < 0 && read_line() == "never")) {
      let result=decorate(line);
      print(result);
    } else { result=result + decorate(line); }
    n=n+1;
  }
  print(result);
  return n;
}`;
        try {
            compare(source, lines);
        }
        catch (error) {
            throw new Error(`Generated case ${i}, seed 0x8badf00d, input ${JSON.stringify(lines)}:\n${source}`, { cause: error });
        }
    }
});
(0, node_test_1.test)('generated coverage has concrete input, output and early-return expectations', () => {
    const source = 'fn main(): int { let x=0; while(x<3){ let s=read_line(); if(s=="stop"){ print("done"); return x; } print(s+"!"); x=x+1; } return x; }';
    for (const engine of ['ast', 'ir']) {
        const program = (0, compiler_1.compile)(source, 'expected.vibe');
        const lines = ['hi', 'stop', 'unused'];
        let output = '';
        const std = (0, stdlib_1.standardLibrary)(s => { output += s; }, () => lines.shift() ?? '');
        const result = engine === 'ast' ? (0, runtime_1.run)(program, std) : (0, ir_runtime_1.runIR)((0, ir_1.lower)(program), std);
        node_assert_1.strict.equal(result, 1);
        node_assert_1.strict.equal(output, 'hi!\ndone\n');
        node_assert_1.strict.deepEqual(lines, ['unused']);
    }
});
(0, node_test_1.test)('all engines agree on explicit numeric conversions and edge cases', () => {
    for (const value of ['0', '-0', '00012', '-00012', '9007199254740991', '-9007199254740991', '9007199254740992', '-9007199254740992', '', '-', '+1', ' 1', '1.0', '１２', '2\n']) {
        compare('fn main(): int { let x=parse_int(read_line()); print(to_string(x)); print(to_string(x==0)); return x; }', [value]);
    }
    compare('fn main(): int { print(parse_int("1") + parse_int("2")); return 0; }');
});
(0, node_test_1.test)('all engines agree on non-throwing integer input validation', () => {
    const source = 'fn main(): int {let s=read_line(); if(is_int(s)){print(to_string(parse_int(s)));} else {print("invalid");} return 0;}';
    for (const s of ['0', '-0', '00012', '-9007199254740991', '9007199254740992', '-9007199254740992', '', '-', '+1', ' 1', '1.0', '１２', '2\n'])
        compare(source, [s]);
});
