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
    const signatures = new Map(builtins), records = new Map(), enums = new Map();
    for (const decl of program.records ?? []) {
        if (decl.name === 'f64' || decl.name === 'f64_array' || decl.name === 'main' || signatures.has(decl.name) || records.has(decl.name))
            throw new index_1.VibeError(decl.loc, `Duplicate or reserved record name '${decl.name}'`, 'MK_TYPE');
        if (decl.fields.length < 1 || decl.fields.length > 32)
            throw new index_1.VibeError(decl.loc, 'Record must have 1..32 fields', 'MK_TYPE');
        const names = new Set();
        for (const field of decl.fields) {
            if (names.has(field.name))
                throw new index_1.VibeError(field.loc, `Duplicate field '${field.name}'`, 'MK_TYPE');
            names.add(field.name);
            if (field.type === 'int_array' || field.type === 'f64_array' || (0, index_1.isRecordVectorType)(field.type) || (0, index_1.isRecordMapType)(field.type))
                throw new index_1.VibeError(field.loc, 'Record fields must be immutable values, not mutable arrays', 'MK_TYPE');
        }
        const r = (0, index_1.recordType)(decl.name), v = (0, index_1.recordVectorType)(decl.name);
        records.set(decl.name, decl);
        signatures.set(decl.name, [{ params: decl.fields.map(f => f.type), result: r }]);
        signatures.set(`vec::new<${decl.name}>`, [{ params: [], result: v }, { params: ['int'], result: v }]);
    }
    for (const decl of program.enums ?? []) {
        if (['f64', 'f64_array', 'main'].includes(decl.name) || signatures.has(decl.name) || records.has(decl.name) || enums.has(decl.name))
            throw new index_1.VibeError(decl.loc, `Duplicate or reserved enum name '${decl.name}'`, 'MK_TYPE');
        if (decl.variants.length < 1 || decl.variants.length > 32)
            throw new index_1.VibeError(decl.loc, 'Enum must have 1..32 variants', 'MK_TYPE');
        const names = new Set();
        for (const v of decl.variants) {
            if (names.has(v.name))
                throw new index_1.VibeError(v.loc, `Duplicate variant '${v.name}'`, 'MK_TYPE');
            names.add(v.name);
            if (v.payload === 'int_array' || v.payload === 'f64_array' || v.payload !== undefined && ((0, index_1.isRecordVectorType)(v.payload) || (0, index_1.isRecordMapType)(v.payload)))
                throw new index_1.VibeError(v.loc, 'Enum payload must be immutable, not a mutable array', 'MK_TYPE');
        }
        enums.set(decl.name, decl);
    }
    function known(type, loc) {
        if ((0, index_1.isRecordMapType)(type) && !records.has(type.slice(4)))
            throw new index_1.VibeError(loc, `Unknown record type '${type.slice(4)}' in map`, 'MK_TYPE');
        if ((0, index_1.isRecordVectorType)(type) && !records.has(type.slice(4)))
            throw new index_1.VibeError(loc, `Unknown record type '${type.slice(4)}' in vector`, 'MK_TYPE');
        if (((0, index_1.isRecordType)(type) && !records.has((0, index_1.displayType)(type))) || ((0, index_1.isEnumType)(type) && !enums.has((0, index_1.displayType)(type))))
            throw new index_1.VibeError(loc, `Unknown type '${(0, index_1.displayType)(type)}'`, 'MK_TYPE');
    }
    // Resolve cross-file forward references first. Walk nominal dependencies
    // iteratively so a deep schema cannot overflow the host call stack.
    const graph = new Map();
    function dependency(type, loc) {
        known(type, loc);
        return (0, index_1.isRecordType)(type) || (0, index_1.isEnumType)(type) ? [{ name: (0, index_1.displayType)(type), loc }] : [];
    }
    for (const d of records.values())
        graph.set(d.name, d.fields.flatMap(f => dependency(f.type, f.loc)));
    for (const d of enums.values())
        graph.set(d.name, d.variants.flatMap(v => v.payload === undefined ? [] : dependency(v.payload, v.loc)));
    const done = new Set(), active = new Set();
    for (const name of graph.keys()) {
        if (done.has(name))
            continue;
        const stack = [{ name, index: 0 }];
        active.add(name);
        while (stack.length) {
            const top = stack[stack.length - 1], edge = graph.get(top.name)[top.index++];
            if (!edge) {
                done.add(top.name);
                active.delete(top.name);
                stack.pop();
                continue;
            }
            if (active.has(edge.name))
                throw new index_1.VibeError(edge.loc, `Recursive value declaration through '${edge.name}' is not supported`, 'MK_TYPE');
            if (!done.has(edge.name)) {
                active.add(edge.name);
                stack.push({ name: edge.name, index: 0 });
            }
        }
    }
    for (const fn of program.functions) {
        known(fn.result, fn.loc);
        for (const p of fn.params)
            known(p.type, p.loc);
        if (signatures.has(fn.name) || enums.has(fn.name))
            throw new index_1.VibeError(fn.loc, `Duplicate function '${fn.name}'`);
        signatures.set(fn.name, [{ params: fn.params.map(p => p.type), result: fn.result }]);
    }
    const main = program.functions.find(fn => fn.name === 'main');
    if (!main)
        throw new index_1.VibeError(fallback, "Missing function 'main'");
    if (main.params.length !== 0 || main.result !== 'int')
        throw new index_1.VibeError(main.loc, "Function 'main' must have signature fn main(): int");
    function expect(actual, expected, loc) { if (actual !== expected)
        throw new index_1.VibeError(loc, `Expected ${(0, index_1.displayType)(expected)}, got ${(0, index_1.displayType)(actual)}`, 'MK_TYPE'); }
    function expression(e, scope) { const result = infer(e, scope); types.set(e, result); return result; }
    function infer(e, scope) {
        switch (e.kind) {
            case 'literal': return e.literalType === 'f64' ? 'f64' : typeof e.value === 'number' ? 'int' : typeof e.value === 'boolean' ? 'bool' : 'string';
            case 'var': return scope.get(e.name, e.loc);
            case 'variant': {
                const decl = enums.get(e.enumName);
                if (!decl)
                    throw new index_1.VibeError(e.loc, `Unknown enum '${e.enumName}'`, 'MK_TYPE');
                const v = decl.variants.find(v => v.name === e.variant);
                if (!v)
                    throw new index_1.VibeError(e.loc, `Unknown variant '${e.enumName}.${e.variant}'`, 'MK_TYPE');
                const arity = v.payload === undefined ? 0 : 1;
                if (e.args.length !== arity)
                    throw new index_1.VibeError(e.loc, `Variant '${e.enumName}.${e.variant}' expects ${arity} arguments, got ${e.args.length}`, 'MK_TYPE');
                if (v.payload !== undefined)
                    expect(expression(e.args[0], scope), v.payload, e.loc);
                return (0, index_1.enumType)(e.enumName);
            }
            case 'field': {
                const type = expression(e.target, scope), decl = records.get((0, index_1.displayType)(type));
                if (!(0, index_1.isRecordType)(type) || !decl)
                    throw new index_1.VibeError(e.loc, `Cannot access field '${e.name}' on ${(0, index_1.displayType)(type)}`, 'MK_TYPE');
                const field = decl.fields.find(f => f.name === e.name);
                if (!field)
                    throw new index_1.VibeError(e.loc, `Unknown field '${e.name}' on ${decl.name}${suggestion(e.name, decl.fields.map(f => f.name))}`, 'MK_TYPE');
                return field.type;
            }
            case 'call': {
                if ((0, index_1.isMapCall)(e.name)) {
                    if (e.name.startsWith('map::new<')) {
                        const type = (0, index_1.recordMapType)(e.name.slice(9, -1));
                        known(type, e.loc);
                        if (e.args.length !== 0)
                            throw new index_1.VibeError(e.loc, `Function '${e.name}' expects 0 arguments, got ${e.args.length}`, 'MK_TYPE');
                        return type;
                    }
                    const type = e.args[0] ? expression(e.args[0], scope) : undefined;
                    if (type === undefined || !(0, index_1.isRecordMapType)(type))
                        throw new index_1.VibeError(e.loc, `Function '${e.name}' expects a typed record map`, 'MK_TYPE');
                    known(type, e.loc);
                    const record = (0, index_1.recordType)(type.slice(4));
                    const sig = e.name === 'map::len' ? { params: [type], result: 'int' } : e.name === 'map::index' ? { params: [type, 'string'], result: 'int' } : e.name === 'map::has' ? { params: [type, 'string'], result: 'bool' } :
                        e.name === 'map::get' ? { params: [type, 'string'], result: record } : e.name === 'map::set' ? { params: [type, 'string', record], result: record } : e.name === 'map::key_at' ? { params: [type, 'int'], result: 'string' } :
                            e.name === 'map::get_at' ? { params: [type, 'int'], result: record } : { params: [type, 'int', record], result: record };
                    if (sig.params.length !== e.args.length)
                        throw new index_1.VibeError(e.loc, `Function '${e.name}' expects ${sig.params.length} arguments, got ${e.args.length}`, 'MK_TYPE');
                    for (let i = 1; i < sig.params.length; i++)
                        expect(expression(e.args[i], scope), sig.params[i], e.loc);
                    return sig.result;
                }
                if ((0, index_1.isVectorCall)(e.name) && !e.name.startsWith('vec::new<')) {
                    const type = e.args[0] ? expression(e.args[0], scope) : undefined;
                    if (type === undefined || !(0, index_1.isRecordVectorType)(type))
                        throw new index_1.VibeError(e.loc, `Function '${e.name}' expects a typed record vector`, 'MK_TYPE');
                    known(type, e.loc);
                    const record = (0, index_1.recordType)(type.slice(4));
                    const sig = e.name === 'vec::len' ? { params: [type], result: 'int' } : e.name === 'vec::pop' ? { params: [type], result: record } : e.name === 'vec::get' ? { params: [type, 'int'], result: record } : e.name === 'vec::set' ? { params: [type, 'int', record], result: record } : { params: [type, record], result: 'int' };
                    if (sig.params.length !== e.args.length)
                        throw new index_1.VibeError(e.loc, `Function '${e.name}' expects ${sig.params.length} arguments, got ${e.args.length}`, 'MK_TYPE');
                    for (let i = 1; i < sig.params.length; i++)
                        expect(expression(e.args[i], scope), sig.params[i], e.loc);
                    return sig.result;
                }
                const options = signatures.get(e.name);
                if (!options)
                    throw new index_1.VibeError(e.loc, `Unknown function '${e.name}'${suggestion(e.name, signatures.keys())}`, 'MK_UNKNOWN_NAME');
                const arity = options.filter(sig => sig.params.length === e.args.length);
                if (!arity.length)
                    throw new index_1.VibeError(e.loc, `Function '${e.name}' expects ${options[0].params.length} arguments, got ${e.args.length}`);
                const types = e.args.map(arg => expression(arg, scope));
                const match = arity.find(sig => sig.params.every((type, i) => type === types[i]));
                if (!match) {
                    const expected = arity.map(sig => `${e.name}(${sig.params.map(index_1.displayType).join(', ')}): ${(0, index_1.displayType)(sig.result)}`).join(' or ');
                    throw new index_1.VibeError(e.loc, `No matching signature for '${e.name}(${types.map(index_1.displayType).join(', ')})'; expected ${expected}`, 'MK_TYPE');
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
                    if (left === 'int_array' || left === 'f64_array' || (0, index_1.isRecordVectorType)(left))
                        throw new index_1.VibeError(e.loc, 'Array equality is not supported');
                    if ((0, index_1.isRecordMapType)(left))
                        throw new index_1.VibeError(e.loc, 'Map equality is not supported', 'MK_TYPE');
                    if ((0, index_1.isRecordType)(left))
                        throw new index_1.VibeError(e.loc, 'Record equality is not supported; compare fields', 'MK_TYPE');
                    if ((0, index_1.isEnumType)(left))
                        throw new index_1.VibeError(e.loc, 'Enum equality is not supported; match the variant', 'MK_TYPE');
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
                case 'match': {
                    const type = expression(st.value, scope), decl = enums.get((0, index_1.displayType)(type));
                    if (!(0, index_1.isEnumType)(type) || !decl)
                        throw new index_1.VibeError(st.loc, 'Match requires an enum value', 'MK_TYPE');
                    const seen = new Set();
                    let allReturn = true;
                    for (const arm of st.arms) {
                        if (arm.enumName !== decl.name)
                            throw new index_1.VibeError(arm.loc, `Expected pattern of ${decl.name}, got ${arm.enumName}`, 'MK_TYPE');
                        const variant = decl.variants.find(v => v.name === arm.variant);
                        if (!variant)
                            throw new index_1.VibeError(arm.loc, `Unknown variant '${decl.name}.${arm.variant}'`, 'MK_TYPE');
                        if (seen.has(arm.variant))
                            throw new index_1.VibeError(arm.loc, `Duplicate match arm '${arm.variant}'`, 'MK_TYPE');
                        seen.add(arm.variant);
                        if ((variant.payload === undefined) !== (arm.binding === undefined))
                            throw new index_1.VibeError(arm.loc, `Pattern '${decl.name}.${variant.name}' expects ${variant.payload === undefined ? 0 : 1} bindings`, 'MK_TYPE');
                        const child = new Scope(scope);
                        if (variant.payload !== undefined && arm.binding !== undefined)
                            child.define(arm.binding, variant.payload, arm.loc);
                        const armReturns = block(arm.body, child, result);
                        allReturn = allReturn && armReturns;
                    }
                    const missing = decl.variants.filter(v => !seen.has(v.name));
                    if (missing.length)
                        throw new index_1.VibeError(st.loc, `Non-exhaustive match; missing ${missing.map(v => decl.name + '.' + v.name).join(', ')}`, 'MK_TYPE');
                    returns ||= allReturn;
                    break;
                }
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
