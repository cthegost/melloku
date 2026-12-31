"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.knownExpressionTypes = knownExpressionTypes;
exports.check = check;
const index_1 = require("./index");
// Only suggest one unambiguous nearby spelling; ties produce no guess.
function suggestion(name, candidates) {
    if (name.length < 3)
        return '';
    const distance = (a, b) => {
        let row = Array.from({ length: b.length + 1 }, (_, i) => i);
        for (let i = 1; i <= a.length; i++) {
            const next = [i];
            for (let j = 1; j <= b.length; j++)
                next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            row = next;
        }
        return row[b.length];
    };
    const limit = name.length >= 6 ? 2 : 1;
    let best = limit + 1;
    let match;
    let tie = false;
    for (const candidate of new Set(candidates)) {
        if (Math.abs(candidate.length - name.length) > limit)
            continue;
        const d = distance(name, candidate);
        if (d < best) {
            best = d;
            match = candidate;
            tie = false;
        }
        else if (d === best)
            tie = true;
    }
    return match && !tie && best <= limit ? `; did you mean '${match}'?` : '';
}
class Scope {
    parent;
    names = new Map();
    constructor(parent) {
        this.parent = parent;
    }
    define(name, type, loc) { if (this.names.has(name))
        throw new index_1.VibeError(loc, `Duplicate variable '${name}'`); this.names.set(name, type); }
    lookup(name) { return this.names.get(name) ?? this.parent?.lookup(name); }
    *visible() { yield* this.names.keys(); if (this.parent)
        yield* this.parent.visible(); }
    get(name, loc) { const value = this.lookup(name); if (value)
        return value; throw new index_1.VibeError(loc, `Unknown variable '${name}'${suggestion(name, this.visible())}`, 'MK_UNKNOWN_NAME'); }
}
// The compiler returns a trusted checked AST. Keep its static types separately,
// rather than adding runtime tags to every numeric value or serializing a map.
const checkedTypes = new WeakMap();
function knownExpressionTypes(program) { return checkedTypes.get(program); }
function check(program, builtins, fallback) {
    checkedTypes.delete(program);
    const types = new WeakMap();
    const signatures = new Map(builtins);
    for (const fn of program.functions) {
        if (signatures.has(fn.name))
            throw new index_1.VibeError(fn.loc, `Duplicate function '${fn.name}'`);
        signatures.set(fn.name, [{ params: fn.params.map(p => p.type), result: fn.result }]);
    }
    const main = program.functions.find(fn => fn.name === 'main');
    if (!main)
        throw new index_1.VibeError(fallback, "Missing function 'main'");
    if (main.params.length !== 0 || main.result !== 'int')
        throw new index_1.VibeError(main.loc, "Function 'main' must have signature fn main(): int");
    function expect(actual, expected, loc) { if (actual !== expected)
        throw new index_1.VibeError(loc, `Expected ${expected}, got ${actual}`, 'MK_TYPE'); }
    function expression(e, scope) { const result = infer(e, scope); types.set(e, result); return result; }
    function infer(e, scope) {
        switch (e.kind) {
            case 'literal': return e.literalType === 'f64' ? 'f64' : typeof e.value === 'number' ? 'int' : typeof e.value === 'boolean' ? 'bool' : 'string';
            case 'var': return scope.get(e.name, e.loc);
            case 'call': {
                const options = signatures.get(e.name);
                if (!options)
                    throw new index_1.VibeError(e.loc, `Unknown function '${e.name}'${suggestion(e.name, signatures.keys())}`, 'MK_UNKNOWN_NAME');
                const arity = options.filter(sig => sig.params.length === e.args.length);
                if (!arity.length)
                    throw new index_1.VibeError(e.loc, `Function '${e.name}' expects ${options[0].params.length} arguments, got ${e.args.length}`);
                const types = e.args.map(arg => expression(arg, scope));
                const match = arity.find(sig => sig.params.every((type, i) => type === types[i]));
                if (!match) {
                    const expected = arity.map(sig => `${e.name}(${sig.params.join(', ')}): ${sig.result}`).join(' or ');
                    throw new index_1.VibeError(e.loc, `No matching signature for '${e.name}(${types.join(', ')})'; expected ${expected}`, 'MK_TYPE');
                }
                return match.result;
            }
            case 'unary': {
                const operand = expression(e.value, scope);
                if (e.op === '!') {
                    expect(operand, 'bool', e.loc);
                    return 'bool';
                }
                if (operand === 'f64')
                    return 'f64';
                expect(operand, 'int', e.loc);
                return 'int';
            }
            case 'binary': {
                const left = expression(e.left, scope), right = expression(e.right, scope);
                if (e.op === '==' || e.op === '!=') {
                    expect(right, left, e.loc);
                    if (left === 'int_array')
                        throw new index_1.VibeError(e.loc, 'Array equality is not supported');
                    return 'bool';
                }
                if (e.op === '&&' || e.op === '||') {
                    expect(left, 'bool', e.loc);
                    expect(right, 'bool', e.loc);
                    return 'bool';
                }
                if (e.op === '+' && left === 'string') {
                    expect(right, 'string', e.loc);
                    return 'string';
                }
                if (left === 'f64') {
                    expect(right, 'f64', e.loc);
                    return ['<', '<=', '>', '>='].includes(e.op) ? 'bool' : 'f64';
                }
                expect(left, 'int', e.loc);
                expect(right, 'int', e.loc);
                return ['<', '<=', '>', '>='].includes(e.op) ? 'bool' : 'int';
            }
        }
    }
    function block(stmts, scope, result) {
        let returns = false;
        for (const st of stmts) {
            switch (st.kind) {
                case 'let': {
                    const type = expression(st.value, scope);
                    scope.define(st.name, type, st.loc);
                    break;
                }
                case 'assign': {
                    const type = scope.get(st.name, st.loc);
                    expect(expression(st.value, scope), type, st.loc);
                    break;
                }
                case 'expr':
                    expression(st.value, scope);
                    break;
                case 'return':
                    expect(expression(st.value, scope), result, st.loc);
                    returns = true;
                    break;
                case 'if': {
                    expect(expression(st.condition, scope), 'bool', st.condition.loc);
                    const yes = block(st.yes, new Scope(scope), result);
                    const no = block(st.no, new Scope(scope), result);
                    returns ||= yes && no;
                    break;
                }
                case 'while':
                    expect(expression(st.condition, scope), 'bool', st.condition.loc);
                    block(st.body, new Scope(scope), result);
                    break;
            }
        }
        return returns;
    }
    for (const fn of program.functions) {
        const scope = new Scope();
        for (const param of fn.params)
            scope.define(param.name, param.type, param.loc);
        if (!block(fn.body, scope, fn.result))
            throw new index_1.VibeError(fn.loc, `Function '${fn.name}' may end without return`);
    }
    checkedTypes.set(program, types);
    return types;
}
