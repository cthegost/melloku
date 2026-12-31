"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isImmutableValue = isImmutableValue;
exports.run = run;
const map_call_1 = require("./map-call");
const compiler_1 = require("../compiler");
const vector_call_1 = require("./vector-call");
const enum_1 = require("./enum");
const record_1 = require("./record");
const limits_1 = require("./limits");
const compiler_2 = require("../compiler");
const check_1 = require("../compiler/check");
const signatures_1 = require("../stdlib/signatures");
function isImmutableValue(v) {
    return typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v instanceof record_1.VibeRecord || v instanceof enum_1.VibeEnum;
}
class Scope {
    parent;
    values = new Map();
    constructor(parent) {
        this.parent = parent;
    }
    define(name, value, loc) { if (this.values.has(name))
        throw new compiler_2.VibeError(loc, `Duplicate variable '${name}'`); this.values.set(name, value); }
    get(name, loc) { if (this.values.has(name))
        return this.values.get(name); if (this.parent)
        return this.parent.get(name, loc); throw new compiler_2.VibeError(loc, `Unknown variable '${name}'`); }
    set(name, value, loc) { if (this.values.has(name))
        this.values.set(name, value);
    else if (this.parent)
        this.parent.set(name, value, loc);
    else
        throw new compiler_2.VibeError(loc, `Unknown variable '${name}'`); }
}
function run(program, natives, options) {
    const types = (0, check_1.knownExpressionTypes)(program) ?? (0, check_1.check)(program, signatures_1.standardSignatures, program.functions[0]?.loc ?? { file: '<input>', line: 1, column: 1 });
    const budget = new limits_1.ExecutionBudget(options);
    const funcs = new Map(), records = new Map((program.records ?? []).map(d => [d.name, d])), enums = new Map((program.enums ?? []).map(d => [d.name, d]));
    for (const fn of program.functions) {
        if (funcs.has(fn.name) || natives.has(fn.name))
            throw new compiler_2.VibeError(fn.loc, `Duplicate function '${fn.name}'`);
        const seen = new Set();
        for (const p of fn.params) {
            if (seen.has(p.name))
                throw new compiler_2.VibeError(fn.loc, `Duplicate parameter '${p.name}'`);
            seen.add(p.name);
        }
        funcs.set(fn.name, fn);
    }
    const fallback = { file: '<input>', line: 1, column: 1 };
    let depth = 0;
    function call(name, args, loc) {
        if ((0, compiler_1.isMapCall)(name))
            return (0, map_call_1.callMap)(name, args, loc, budget);
        if ((0, compiler_1.isVectorCall)(name))
            return (0, vector_call_1.callVector)(name, args, loc, budget);
        const decl = records.get(name);
        if (decl) {
            if (args.length !== decl.fields.length || !args.every(isImmutableValue))
                throw new compiler_2.VibeError(loc, 'Invalid record constructor arguments');
            return new record_1.VibeRecord(name, args, loc, budget);
        }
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
    function invoke(name, args, loc) { const fn = funcs.get(name); if (!fn)
        throw new compiler_2.VibeError(loc, `Unknown function '${name}'`); if (fn.params.length !== args.length)
        throw new compiler_2.VibeError(loc, `Function '${name}' expects ${fn.params.length} arguments, got ${args.length}`); const scope = new Scope(); fn.params.forEach((p, i) => scope.define(p.name, args[i], p.loc)); const result = block(fn.body, scope); if (!result)
        throw new compiler_2.VibeError(fn.loc, `Function '${name}' ended without return`); return result.value; }
    function num(v, loc) { if (typeof v !== 'number')
        throw new compiler_2.VibeError(loc, 'Expected integer'); return v; }
    function bool(v, loc) { if (typeof v !== 'boolean')
        throw new compiler_2.VibeError(loc, 'Expected boolean'); return v; }
    function checked(v, loc) { if (!Number.isSafeInteger(v))
        throw new compiler_2.VibeError(loc, 'Integer overflow'); return Object.is(v, -0) ? 0 : v; }
    function evalExpr(e, s) {
        switch (e.kind) {
            case 'literal': return e.value;
            case 'var': return s.get(e.name, e.loc);
            case 'variant': {
                const decl = enums.get(e.enumName);
                if (!decl)
                    throw new compiler_2.VibeError(e.loc, 'Invalid enum construction');
                const index = decl.variants.findIndex(v => v.name === e.variant), variant = decl.variants[index];
                const values = e.args.map(a => evalExpr(a, s));
                const payload = values[0];
                if (!variant || values.length !== (variant.payload === undefined ? 0 : 1) || (payload !== undefined && !isImmutableValue(payload)))
                    throw new compiler_2.VibeError(e.loc, 'Invalid enum construction');
                return new enum_1.VibeEnum(decl.name, index, decl.variants.length, payload, e.loc, budget);
            }
            case 'field': {
                const value = evalExpr(e.target, s), type = types.get(e.target), decl = type && records.get((0, compiler_2.displayType)(type));
                if (!(value instanceof record_1.VibeRecord) || !decl)
                    throw new compiler_2.VibeError(e.loc, 'Invalid record access');
                return value.get(decl.name, decl.fields.findIndex(f => f.name === e.name), e.loc);
            }
            case 'call': return call(e.name, e.args.map(a => evalExpr(a, s)), e.loc);
            case 'unary': {
                const v = evalExpr(e.value, s);
                return e.op === '!' ? !bool(v, e.loc) : types.get(e.value) === 'f64' ? -num(v, e.loc) : checked(-num(v, e.loc), e.loc);
            }
            case 'binary': {
                const a = evalExpr(e.left, s);
                if (e.op === '&&')
                    return bool(a, e.loc) && bool(evalExpr(e.right, s), e.loc);
                if (e.op === '||')
                    return bool(a, e.loc) || bool(evalExpr(e.right, s), e.loc);
                const b = evalExpr(e.right, s);
                if (e.op === '==' || e.op === '!=') {
                    if (typeof a !== typeof b)
                        throw new compiler_2.VibeError(e.loc, 'Equality operands must have the same type');
                    return e.op === '==' ? a === b : a !== b;
                }
                if (e.op === '+' && typeof a === 'string' && typeof b === 'string')
                    return budget.concat(a, b, e.loc);
                const x = num(a, e.loc), y = num(b, e.loc);
                const float = types.get(e.left) === 'f64';
                switch (e.op) {
                    case '+': return float ? x + y : checked(x + y, e.loc);
                    case '-': return float ? x - y : checked(x - y, e.loc);
                    case '*': return float ? x * y : checked(x * y, e.loc);
                    case '/':
                        if (float)
                            return x / y;
                        if (y === 0)
                            throw new compiler_2.VibeError(e.loc, 'Division by zero');
                        return checked(Math.trunc(x / y), e.loc);
                    case '%':
                        if (float)
                            return x % y;
                        if (y === 0)
                            throw new compiler_2.VibeError(e.loc, 'Division by zero');
                        return checked(x % y, e.loc);
                    case '<': return x < y;
                    case '<=': return x <= y;
                    case '>': return x > y;
                    case '>=': return x >= y;
                    default: throw new compiler_2.VibeError(e.loc, `Unknown operator '${e.op}'`);
                }
            }
        }
    }
    function block(stmts, s) {
        for (const st of stmts) {
            if (st.kind !== 'while')
                budget.step(st.loc);
            switch (st.kind) {
                case 'let':
                    s.define(st.name, evalExpr(st.value, s), st.loc);
                    break;
                case 'assign':
                    s.set(st.name, evalExpr(st.value, s), st.loc);
                    break;
                case 'expr':
                    evalExpr(st.value, s);
                    break;
                case 'return': return { value: evalExpr(st.value, s) };
                case 'match': {
                    const value = evalExpr(st.value, s), type = types.get(st.value), decl = type && enums.get((0, compiler_2.displayType)(type));
                    if (!(value instanceof enum_1.VibeEnum) || !decl)
                        throw new compiler_2.VibeError(st.loc, 'Invalid enum match');
                    const tag = value.tag(decl.name, st.loc), variant = decl.variants[tag], arm = st.arms.find(a => a.variant === variant.name);
                    if (!arm)
                        throw new compiler_2.VibeError(st.loc, 'Invalid enum match');
                    const child = new Scope(s);
                    if (arm.binding !== undefined)
                        child.define(arm.binding, value.get(decl.name, tag, arm.loc), arm.loc);
                    const r = block(arm.body, child);
                    if (r)
                        return r;
                    break;
                }
                case 'if': {
                    const r = block(bool(evalExpr(st.condition, s), st.loc) ? st.yes : st.no, new Scope(s));
                    if (r)
                        return r;
                    break;
                }
                case 'while':
                    while (true) {
                        budget.step(st.loc);
                        if (!bool(evalExpr(st.condition, s), st.loc))
                            break;
                        const r = block(st.body, new Scope(s));
                        if (r)
                            return r;
                    }
                    break;
            }
        }
        return undefined;
    }
    const entry = funcs.get('main')?.loc ?? fallback;
    const value = call('main', [], entry);
    budget.check(entry);
    return value;
}
