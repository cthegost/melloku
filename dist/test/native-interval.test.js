"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_assert_1 = require("node:assert");
const node_test_1 = require("node:test");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const interval_1 = require("../src/native/interval");
const main = '\nfn main():int{return 0;}';
function fn(source, addMain = true) {
    const found = (0, ir_1.lower)((0, compiler_1.compile)(source + (addMain ? main : ''), 'proof.vibe')).functions.find(f => f.name === 'work');
    node_assert_1.strict.ok(found);
    return found;
}
function report(f, narrow) {
    const proofs = (0, interval_1.prove)(f, narrow);
    return f.code.flatMap((v, i) => v.op === 'binary' && ['+', '-', '*'].includes(v.operator) ? [proofs.has(i)] : []);
}
(0, node_test_1.test)('Native interval analysis proves the actual work1 kernel without seed-specific assumptions', () => {
    const source = 'fn rec(n:int,x:int):int { if (n<=1) {return (x*7+n)%1000003;} return (rec(n-1,x+1)+rec(n-2,x+2))%1000003; }\n' +
        'fn work(s:int):int {let x=s;let a=0; let i=0; while(i<300000){x=(x*17+13)%1000003; a=(a+x)%1000003; i=i+1;} return a;}\n' +
        'fn main():int {return work(parse_int(read_line()));}';
    const work = fn(source, false);
    node_assert_1.strict.deepEqual([...(0, interval_1.prove)(work, false)], [21, 27]);
    node_assert_1.strict.deepEqual([...(0, interval_1.prove)(work, true)], [13, 15, 21, 27]);
    node_assert_1.strict.deepEqual(report(work, false), [false, false, true, true]);
    node_assert_1.strict.deepEqual(report(work, true), [true, true, true, true]);
});
const cases = [
    ['fn work(s:int):int{return s*0;}', false, [true]],
    ['fn work(s:int):int{return s*-1;}', false, [true]],
    ['fn work(s:int):int{return s+9007199254740991;}', true, [false]],
    ['fn work(s:int):int{return s-9007199254740991;}', true, [false]],
    ['fn work(s:int):int{return s*9007199254740991;}', true, [false]],
    ['fn work(s:int):int{return 9007199254740991+1;}', false, [false]],
    ['fn work(s:int):int{return -9007199254740991-1;}', false, [false]],
    ['fn work(s:int):int{return 4294967296*4294967296;}', false, [false]],
    ['fn work(s:int):int{return s%1000003+1000002;}', false, [true]],
    ['fn work(s:int):int{return s%(-1000003)-1000002;}', false, [true]],
    ['fn work(s:int):int{return s%0+1;}', false, [false]],
    ['fn work(s:int):int{let x=9007199254740991;if(s==0){x=1;}return x+1;}', true, [false]],
    ['fn work(s:int):int{let i=0;let x=0;while(i<s){x=x+9007199254740991;i=i+1;}return x;}', true, [false, false]],
    ['fn work(s:int):int{let i=0;while(i<1000){i=i+1;}return i;}', false, [true]],
    ['fn work(s:int):int{let a=int_array_new(1);let b=a;int_array_set(b,0,9007199254740991);return int_array_get(a,0)+1;}', true, [false]],
    ['fn helper(s:int):int{return s+9007199254740991;} fn work(s:int):int{return helper(s)+1;}', true, [false]],
    ['fn work(s:int):int{if(s<9007199254740991){return s+1;}return s+1;}', false, [true, false]],
    ['fn work(s:int):int{if(s> -9007199254740991){return s-1;}return s-1;}', false, [false, false]],
    // Further regressions: subtraction via a positive threshold, paired branch
    // complements, and a checked overflow result that must not be clipped.
    ['fn work(s:int):int{if(s>=1){return s-1;}return s-1;}', false, [true, false]],
    ['fn work(s:int):int{if(s==9007199254740991){return s-1;}return s+1;}', false, [true, false]],
    ['fn work(s:int):int{return (s+9007199254740991)+1;}', true, [false, false]],
    ['fn work(s:int):int{return int_array_length(int_array_new(s))+1;}', false, [true]],
    ['fn work(s:int):int{return s/(s+1)+1;}', true, [true, false]],
];
// Each case tests exact removed checks, including negative decisions.
for (let i = 0; i < cases.length; i++) {
    const [source, narrow, expected] = cases[i];
    (0, node_test_1.test)(`Native interval bounds fixture ${i + 1}`, () => node_assert_1.strict.deepEqual(report(fn(source), narrow), expected, source));
}
(0, node_test_1.test)('Native interval analysis falls back completely for unsupported types or malformed IR', () => {
    const strings = fn('fn work(s:int):int{let x="string";return s+1;}');
    node_assert_1.strict.deepEqual([...(0, interval_1.prove)(strings, true)], []);
    const booleanParam = fn('fn work(s:bool):int{return 1+2;}');
    node_assert_1.strict.deepEqual([...(0, interval_1.prove)(booleanParam, true)], []);
    const valid = fn('fn work(s:int):int{return s+1;}');
    const malformed = { ...valid, code: [...valid.code, { op: 'jump', label: 98765, loc: valid.loc }] };
    node_assert_1.strict.deepEqual([...(0, interval_1.prove)(malformed, true)], []);
});
