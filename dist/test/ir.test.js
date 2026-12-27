"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
(0, node_test_1.test)('IR assigns typed slots respecting scopes and shadowing', () => {
    const ir = (0, ir_1.lower)((0, compiler_1.compile)('fn main(): int { let x=1; if(true){ let x="hi"; print(x); } x=x+1; return x; }', 'scope.vibe'));
    const fn = ir.functions[0];
    node_assert_1.strict.deepEqual(fn.locals, ['int', 'string']);
    node_assert_1.strict.deepEqual(fn.code.flatMap(i => i.op === 'store' ? [i.slot] : []), [0, 1, 0]);
    const call = fn.code.find(i => i.op === 'call');
    node_assert_1.strict.deepEqual(call && { args: call.argumentTypes, result: call.resultType }, { args: ['string'], result: 'string' });
    node_assert_1.strict.ok(fn.code.every(i => i.loc.file === 'scope.vibe' && i.loc.line === 1));
});
(0, node_test_1.test)('IR preserves argument order and lowers short circuit to branches', () => {
    const source = 'fn main(): int { if(false && read_line() == "x" || true) { print(1); } return 0; }';
    const code = (0, ir_1.lower)((0, compiler_1.compile)(source, 'logic.vibe')).functions[0].code;
    const and = code.findIndex(i => i.op === 'jump_if_false');
    const call = code.findIndex(i => i.op === 'call' && i.name === 'read_line');
    node_assert_1.strict.ok(and >= 0 && and < call);
    const jump = code[and];
    node_assert_1.strict.ok(jump?.op === 'jump_if_false');
    node_assert_1.strict.ok(code.findIndex(i => i.op === 'label' && i.label === jump.label) > call);
    node_assert_1.strict.ok(code.some(i => i.op === 'jump_if_true'));
    const labels = code.flatMap(i => i.op === 'label' ? [i.label] : []);
    node_assert_1.strict.equal(new Set(labels).size, labels.length);
    for (const instruction of code)
        if (instruction.op === 'jump' || instruction.op === 'jump_if_true' || instruction.op === 'jump_if_false')
            node_assert_1.strict.ok(labels.includes(instruction.label));
});
(0, node_test_1.test)('IR lowers functions, loops, arithmetic and all sample programs', () => {
    for (const file of ['examples/fibonacci.vibe', 'examples/gcd.vibe', 'examples/primes.vibe', 'examples/greeting.vibe']) {
        const ir = (0, ir_1.lower)((0, compiler_1.compile)((0, node_fs_1.readFileSync)(file, 'utf8'), file));
        node_assert_1.strict.ok(ir.functions.some(fn => fn.name === 'main'));
        node_assert_1.strict.ok(ir.functions.every(fn => fn.code.some(i => i.op === 'return')));
    }
    const fn = (0, ir_1.lower)((0, compiler_1.compile)('fn add(a: int,b: int): int { return a+b; } fn main(): int { return add(1,2); }')).functions;
    node_assert_1.strict.deepEqual(fn[0].locals, ['int', 'int']);
    node_assert_1.strict.deepEqual(fn[1].code.map(i => i.op), ['const', 'const', 'call', 'return']);
    const call = fn[1].code[2];
    node_assert_1.strict.ok(call?.op === 'call');
    node_assert_1.strict.deepEqual(call.argumentTypes, ['int', 'int']);
});
