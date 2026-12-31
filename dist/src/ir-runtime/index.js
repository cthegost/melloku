"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runIR = runIR;
const map_call_1 = require("../runtime/map-call");
const compiler_1 = require("../compiler");
const vector_call_1 = require("../runtime/vector-call");
const enum_1 = require("../runtime/enum");
const record_1 = require("../runtime/record");
const limits_1 = require("../runtime/limits");
const compiler_2 = require("../compiler");
const runtime_1 = require("../runtime");
// This executor accepts trusted IR produced by lower(), not arbitrary bytecode.
function runIR(program, natives, options) {
    if (program.meteringVersion !== 1)
        throw new Error('Rebuild unmetered VIBE IR');
    const budget = new limits_1.ExecutionBudget(options);
    const functions = new Map(program.functions.map(fn => [fn.name, fn])), enums = new Map((program.enums ?? []).map(d => [d.name, d]));
    const targets = new Map();
    for (const fn of program.functions) {
        const labels = new Map();
        fn.code.forEach((instruction, index) => { if (instruction.op === 'label')
            labels.set(instruction.label, index); });
        targets.set(fn, labels);
    }
    function integer(v, loc) { if (typeof v !== 'number')
        throw new compiler_2.VibeError(loc, 'Expected integer'); return v; }
    function boolean(v, loc) { if (typeof v !== 'boolean')
        throw new compiler_2.VibeError(loc, 'Expected boolean'); return v; }
    function checked(v, loc) { if (!Number.isSafeInteger(v))
        throw new compiler_2.VibeError(loc, 'Integer overflow'); return Object.is(v, -0) ? 0 : v; }
    function binary(op, a, b, loc, float) {
        if (op === '==' || op === '!=') {
            if (typeof a !== typeof b)
                throw new compiler_2.VibeError(loc, 'Equality operands must have the same type');
            return op === '==' ? a === b : a !== b;
        }
        if (op === '+' && typeof a === 'string' && typeof b === 'string')
            return budget.concat(a, b, loc);
        const x = integer(a, loc), y = integer(b, loc);
        switch (op) {
            case '+': return float ? x + y : checked(x + y, loc);
            case '-': return float ? x - y : checked(x - y, loc);
            case '*': return float ? x * y : checked(x * y, loc);
            case '/':
                if (float)
                    return x / y;
                if (y === 0)
                    throw new compiler_2.VibeError(loc, 'Division by zero');
                return checked(Math.trunc(x / y), loc);
            case '%':
                if (float)
                    return x % y;
                if (y === 0)
                    throw new compiler_2.VibeError(loc, 'Division by zero');
                return checked(x % y, loc);
            case '<': return x < y;
            case '<=': return x <= y;
            case '>': return x > y;
            case '>=': return x >= y;
            default: throw new compiler_2.VibeError(loc, `Unknown operator '${op}'`);
        }
    }
    let depth = 0;
    function call(name, args, loc) {
        if ((0, compiler_1.isMapCall)(name))
            return (0, map_call_1.callMap)(name, args, loc, budget);
        if ((0, compiler_1.isVectorCall)(name))
            return (0, vector_call_1.callVector)(name, args, loc, budget);
        const native = natives.get(name);
        if (native) {
            budget.check(loc);
            const v = native(args, loc, budget);
            budget.check(loc);
            return v;
        }
        if (depth >= limits_1.MAX_CALL_DEPTH)
            throw new compiler_2.VibeError(loc, 'Call depth limit exceeded');
        depth++;
        try {
            return invoke(name, args, loc);
        }
        finally {
            depth--;
        }
    }
    function invoke(name, args, loc) {
        const fn = functions.get(name);
        if (!fn)
            throw new compiler_2.VibeError(loc, `Unknown function '${name}'`);
        if (args.length !== fn.params.length)
            throw new compiler_2.VibeError(loc, `Function '${name}' expects ${fn.params.length} arguments, got ${args.length}`);
        const locals = new Array(fn.locals.length);
        args.forEach((v, i) => { locals[i] = v; });
        const stack = [];
        const labels = targets.get(fn), steps = fn.steps;
        const pop = () => { const value = stack.pop(); if (value === undefined)
            throw new Error('IR stack underflow'); return value; };
        const target = (id) => { const index = labels.get(id); if (index === undefined)
            throw new Error(`IR unknown label ${id}`); return index; };
        for (let pc = 0; pc < fn.code.length; pc++) {
            const ins = fn.code[pc];
            const step = steps[pc];
            if (step !== undefined)
                budget.step(step);
            switch (ins.op) {
                case 'const':
                    stack.push(ins.value);
                    break;
                case 'load': {
                    const v = locals[ins.slot];
                    if (v === undefined)
                        throw new Error('IR uninitialized local');
                    stack.push(v);
                    break;
                }
                case 'store':
                    locals[ins.slot] = pop();
                    break;
                case 'pop':
                    pop();
                    break;
                case 'unary': {
                    const v = pop();
                    stack.push(ins.operator === '!' ? !boolean(v, ins.loc) : ins.operandType === 'f64' ? -integer(v, ins.loc) : checked(-integer(v, ins.loc), ins.loc));
                    break;
                }
                case 'binary': {
                    const b = pop(), a = pop();
                    stack.push(binary(ins.operator, a, b, ins.loc, ins.operandType === 'f64'));
                    break;
                }
                case 'enum_new': {
                    const decl = enums.get(ins.name), variant = decl?.variants[ins.variant], payload = ins.hasPayload ? pop() : undefined;
                    if (!decl || !variant || ins.hasPayload !== (variant.payload !== undefined) || (payload !== undefined && !(0, runtime_1.isImmutableValue)(payload)))
                        throw new compiler_2.VibeError(ins.loc, 'Invalid enum construction');
                    stack.push(new enum_1.VibeEnum(ins.name, ins.variant, decl.variants.length, payload, ins.loc, budget));
                    break;
                }
                case 'enum_tag': {
                    const v = pop();
                    if (!(v instanceof enum_1.VibeEnum))
                        throw new compiler_2.VibeError(ins.loc, 'Invalid enum match');
                    stack.push(v.tag(ins.name, ins.loc));
                    break;
                }
                case 'enum_get': {
                    const v = pop();
                    if (!(v instanceof enum_1.VibeEnum))
                        throw new compiler_2.VibeError(ins.loc, 'Invalid enum match');
                    stack.push(v.get(ins.name, ins.variant, ins.loc));
                    break;
                }
                case 'record_new': {
                    const values = [];
                    for (let i = 0; i < ins.fieldTypes.length; i++)
                        values.push(pop());
                    values.reverse();
                    if (!values.every(runtime_1.isImmutableValue))
                        throw new compiler_2.VibeError(ins.loc, 'Invalid record constructor arguments');
                    stack.push(new record_1.VibeRecord(ins.name, values, ins.loc, budget));
                    break;
                }
                case 'record_get': {
                    const value = pop();
                    if (!(value instanceof record_1.VibeRecord))
                        throw new compiler_2.VibeError(ins.loc, 'Invalid record access');
                    stack.push(value.get(ins.name, ins.index, ins.loc));
                    break;
                }
                case 'call': {
                    const params = [];
                    for (let i = 0; i < ins.argumentTypes.length; i++)
                        params.push(pop());
                    params.reverse();
                    stack.push(call(ins.name, params, ins.loc));
                    break;
                }
                case 'jump':
                    pc = target(ins.label);
                    break;
                case 'jump_if_false':
                    if (!boolean(pop(), ins.loc))
                        pc = target(ins.label);
                    break;
                case 'jump_if_true':
                    if (boolean(pop(), ins.loc))
                        pc = target(ins.label);
                    break;
                case 'label': break;
                case 'return': return pop();
            }
        }
        throw new compiler_2.VibeError(fn.loc, `Function '${name}' ended without return`);
    }
    const entry = functions.get('main')?.loc ?? { file: '<input>', line: 1, column: 1 };
    const value = call('main', [], entry);
    budget.check(entry);
    return value;
}
