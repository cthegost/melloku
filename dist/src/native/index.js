"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.nativeBuildOptionsFromEnv = nativeBuildOptionsFromEnv;
exports.emitNativeC = emitNativeC;
const compiler_1 = require("../compiler");
const diagnostics_1 = require("../compiler/diagnostics");
const interval_1 = require("./interval");
const limits_1 = require("../runtime/limits");
function nativeBuildOptionsFromEnv(env) {
    const option = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_NATIVE_OPTIMIZATION'), abi = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_NATIVE_ABI');
    const optimization = option?.value, entryABI = abi?.value;
    if (optimization !== undefined && optimization !== 'stock' && optimization !== 's1')
        throw new RangeError(option.name + ' must be stock or s1');
    if (entryABI !== undefined && entryABI !== 'int-v1' && entryABI !== 'f64-array-v1' && entryABI !== 'cli-text-v1' && entryABI !== 'cli-text-v2' && entryABI !== 'cli-stream-v1' && entryABI !== 'cli-data-v1' && entryABI !== 'cli-collections-v1' && entryABI !== 'cli-output-v1')
        throw new RangeError(abi.name + ' must be int-v1 or f64-array-v1 or cli-text-v1 or cli-text-v2 or cli-stream-v1 or cli-data-v1 or cli-collections-v1 or cli-output-v1');
    return { ...(optimization === undefined ? {} : { optimization }), ...(entryABI === undefined ? {} : { entryABI }) };
}
const primitive = new Set(['int', 'bool', 'int_array', 'f64']);
const floatBuiltins = { to_f64: 'v_f64_from_int', to_int: 'v_f64_to_int', sqrt: 'v_f64_sqrt', is_finite: 'v_f64_is_finite' };
const builtinNames = new Set(['print', 'int_array_new', 'int_array_length', 'int_array_get', 'int_array_set', ...Object.keys(floatBuiltins)]);
const binaryMath = { '+': 'v_add', '-': 'v_sub', '*': 'v_mul', '/': 'v_div', '%': 'v_rem' };
const comparisons = new Set(['<', '>', '<=', '>=', '==', '!=']);
const nativeBuiltins = {
    int_array_new: 'v_array_new', int_array_length: 'v_array_length', int_array_get: 'v_array_get', int_array_set: 'v_array_set'
};
const textBuiltins = {
    'io::arg_count': 'v_text_arg_count', 'io::arg': 'v_text_arg', string_length: 'v_text_length', is_int: 'v_text_is_int', parse_int: 'v_text_parse_int'
};
const bulkBuiltins = {
    f64_array_new: 'v_f64_array_new', f64_array_length: 'v_f64_array_length', f64_array_get: 'v_f64_array_get', f64_array_set: 'v_f64_array_set'
};
const MAX_FUNCTIONS = 64, MAX_INSTRUCTIONS = 20_000, MAX_FUNCTION_INSTRUCTIONS = 2_048;
const MAX_FRAME_VALUES = 256, MAX_C_BYTES = 4 * 1024 * 1024;
function requireCondition(condition, message) {
    if (!condition)
        throw new Error(message);
}
function unsupported(loc, message) { throw new diagnostics_1.VibeError(loc, 'AOT unsupported: ' + message); }
function limit(loc, message) { throw new diagnostics_1.VibeError(loc, 'AOT compilation limit exceeded: ' + message); }
const ident = (id) => 'fn_' + id;
function integer(value, loc) {
    const num = typeof value === 'boolean' ? Number(value) : value;
    requireCondition(typeof num === 'number' && Number.isSafeInteger(num), 'Invalid checked IR constant at ' + loc.file);
    return num < 0 ? '(-INT64_C(' + String(-num) + '))' : 'INT64_C(' + String(num) + ')';
}
// Emit an exact C17 hexadecimal literal using the already-rounded IEEE bits.
function floatLiteral(value) {
    requireCondition(typeof value === 'number' && Number.isFinite(value), 'Invalid checked f64 constant');
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value, false);
    const bits = view.getBigUint64(0, false), exp = Number((bits >> 52n) & 0x7ffn);
    const fraction = (bits & 0xfffffffffffffn).toString(16).padStart(13, '0');
    return ((bits >> 63n) ? '-' : '') + '0x' + (exp === 0 ? '0' : '1') + '.' + fraction + 'p' + (exp === 0 ? -1022 : exp - 1023);
}
function cString(value) {
    // Octal escapes for every UTF-8 byte; paths cannot introduce C syntax.
    return '"' + [...Buffer.from(value, 'utf8')].map(b => '\\' + b.toString(8).padStart(3, '0')).join('') + '"';
}
/**
 * Experimental C17 lowering for the selected export and its transitive callees.
 * Accept only trusted IR produced by lower() after the existing compiler checks.
 * This is not a verifier for hand-crafted IR and not a sandbox for arbitrary C.
 */
function emitNativeC(program, entryName, options = {}) {
    const optimization = options.optimization ?? 'stock';
    if (optimization !== 'stock' && optimization !== 's1')
        throw new RangeError('Invalid native optimization mode');
    const entryABI = options.entryABI ?? 'int-v1';
    if (entryABI !== 'int-v1' && entryABI !== 'f64-array-v1' && entryABI !== 'cli-text-v1' && entryABI !== 'cli-text-v2' && entryABI !== 'cli-stream-v1' && entryABI !== 'cli-data-v1' && entryABI !== 'cli-collections-v1' && entryABI !== 'cli-output-v1')
        throw new RangeError('Invalid native entry ABI');
    const bulk = entryABI === 'f64-array-v1', fileOutput = entryABI === 'cli-output-v1', collections = entryABI === 'cli-collections-v1' || fileOutput, data = entryABI === 'cli-data-v1' || collections, stream = entryABI === 'cli-stream-v1' || data, textV2 = entryABI === 'cli-text-v2' || stream, text = entryABI === 'cli-text-v1' || textV2;
    if (text && optimization !== 'stock')
        throw new RangeError('Native ' + entryABI + ' ABI supports stock lowering only');
    if (bulk && optimization !== 'stock')
        throw new RangeError('Native f64-array-v1 ABI supports stock lowering only');
    const types = bulk ? new Set([...primitive, 'f64_array']) : text ? new Set([...primitive, 'string']) : primitive;
    // Named data is opt-in. Assign compact IDs only to selected graph types
    // (and their immutable schema closure), independent of unused declarations.
    const recs = new Map((program.records ?? []).map(d => ['record:' + d.name, d]));
    const enums = new Map((program.enums ?? []).map(d => ['enum:' + d.name, d]));
    const dataIds = new Map();
    const recordSchema = (name) => { const d = recs.get('record:' + name); requireCondition(d, 'Invalid checked IR record'); return d; };
    const enumSchema = (name) => { const d = enums.get('enum:' + name); requireCondition(d, 'Invalid checked IR enum'); return d; };
    function dataId(type, at) {
        const saved = dataIds.get(type);
        if (saved !== undefined)
            return saved;
        requireCondition(data && (recs.has(type) || enums.has(type)), 'Invalid checked IR data type');
        if (dataIds.size >= 4096)
            limit(at, 'too many native data schemas');
        const id = dataIds.size + 1;
        dataIds.set(type, id);
        return id;
    }
    function typeAllowed(t, at) {
        if (types.has(t))
            return true;
        if (data && (recs.has(t) || enums.has(t))) {
            dataId(t, at);
            return true;
        }
        if (collections && (t.startsWith('vec:') || t.startsWith('map:'))) {
            const record = ('record:' + t.slice(4));
            if (recs.has(record)) {
                dataId(record, at);
                return true;
            }
        }
        return false;
    }
    function dataField(t, at) {
        if (t === undefined)
            return 0;
        if (t === 'int')
            return -1;
        if (t === 'bool')
            return -2;
        if (t === 'string')
            return -3;
        if (t === 'f64')
            return -4;
        if (!recs.has(t) && !enums.has(t))
            unsupported(at, 'unsupported native immutable field ' + t);
        return dataId(t, at);
    }
    const recordType = (name) => 'record:' + name;
    const enumType = (name) => 'enum:' + name;
    const textCalls = textV2 ? {
        ...textBuiltins, string_length: 'v2_length', is_int: 'v2_is_int', parse_int: 'v2_parse_int',
        string_slice: 'v2_slice', 'text::find': 'v2_find', to_string: 'v2_to_int_string',
        ...(stream ? { 'io::has_line': 'v3_has_line', read_line: 'v3_read_line' } : {})
    } : textBuiltins;
    const isCollection = (name) => collections && ((0, compiler_1.isVectorCall)(name) || (0, compiler_1.isMapCall)(name));
    const isBuiltin = (name) => isCollection(name) || builtinNames.has(name) || (bulk && Object.hasOwn(bulkBuiltins, name)) || (text && Object.hasOwn(textCalls, name));
    requireCondition(program.meteringVersion === 1, 'Rebuild unmetered VIBE IR');
    const byName = new Map();
    for (const [id, f] of program.functions.entries()) {
        requireCondition(!byName.has(f.name), 'Duplicate checked IR function');
        byName.set(f.name, { f, id });
    }
    const start = byName.get(entryName);
    if (!start && text)
        throw new Error('AOT requires an exported () -> int function: ' + entryName);
    if (!start)
        throw new Error('AOT requires an exported ' + (bulk ? 'f64_array function with one f64_array argument: ' : 'int function with int arguments: ') + entryName);
    if ([start.f.result, ...start.f.params].some(t => t.startsWith('enum:')))
        unsupported(start.f.loc, 'enums are not supported by native AOT yet; use WASM');
    if (!bulk && [start.f.result, ...start.f.params].includes('f64_array'))
        unsupported(start.f.loc, 'f64_array is not supported by native AOT yet; use WASM');
    if ([start.f.result, ...start.f.params].some(t => t.startsWith('map:')))
        unsupported(start.f.loc, 'record maps are not supported by native AOT; use WASM');
    if ([start.f.result, ...start.f.params].some(t => t.startsWith('vec:')))
        unsupported(start.f.loc, 'record vectors are not supported by native AOT; use WASM');
    if ([start.f.result, ...start.f.params].some(t => t.startsWith('record:')))
        unsupported(start.f.loc, 'records are not supported by native AOT yet; use WASM');
    if (!bulk && [start.f.result, ...start.f.params].includes('f64'))
        unsupported(start.f.loc, 'the native public entry still requires int arguments and result; f64 is supported internally');
    if (bulk) {
        if (start.f.result !== 'f64_array' || start.f.params.length !== 1 || start.f.params[0] !== 'f64_array')
            unsupported(start.f.loc, 'f64-array-v1 requires exactly f64_array -> f64_array');
    }
    else if (text) {
        if (start.f.result !== 'int' || start.f.params.length !== 0)
            unsupported(start.f.loc, entryABI + ' requires exactly () -> int');
    }
    else if (start.f.result !== 'int' || start.f.params.some(t => t !== 'int'))
        unsupported(start.f.loc, 'AOT requires an exported int function with int arguments');
    // Only immutable literal and argv views exist in this ABI. Handles are table
    // indices, never pointers; compare their contents, not their indices.
    const literals = new Map();
    let literalBytes = 0;
    function addLiteral(value, at) {
        requireCondition(typeof value === 'string', 'Invalid checked IR string literal');
        if (literals.has(value))
            return;
        if (/[\uD800-\uDFFF]/u.test(value))
            unsupported(at, 'ill-formed Unicode string literal');
        literalBytes += Buffer.byteLength(value) * 4 + 64;
        if (literalBytes > MAX_C_BYTES / 2)
            limit(at, 'text literal table is too large');
        literals.set(value, literals.size);
    }
    const selected = new Map();
    let instructions = 0, hasFloat = bulk || data;
    function visit(item) {
        const { f } = item;
        if (selected.has(f.name))
            return;
        if (selected.size >= MAX_FUNCTIONS)
            limit(f.loc, 'too many reachable functions');
        selected.set(f.name, item);
        if (f.code.length > MAX_FUNCTION_INSTRUCTIONS || instructions + f.code.length > MAX_INSTRUCTIONS)
            limit(f.loc, 'too many IR instructions');
        instructions += f.code.length;
        requireCondition(f.params.length <= f.locals.length && f.steps.length <= f.code.length, 'Invalid checked IR locals or metering');
        if (f.locals.length > MAX_FRAME_VALUES)
            limit(f.loc, 'too many locals');
        if (!data && [...f.params, ...f.locals, f.result].some(t => t.startsWith('enum:')))
            unsupported(f.loc, 'enums are not supported by native AOT yet; use WASM');
        if (!bulk && [...f.params, ...f.locals, f.result].includes('f64_array'))
            unsupported(f.loc, 'f64_array is not supported by native AOT yet; use WASM');
        if (!collections && [...f.params, ...f.locals, f.result].some(t => t.startsWith('map:')))
            unsupported(f.loc, 'record maps are not supported by native AOT; use WASM');
        if (!collections && [...f.params, ...f.locals, f.result].some(t => t.startsWith('vec:')))
            unsupported(f.loc, 'record vectors are not supported by native AOT; use WASM');
        if (!data && [...f.params, ...f.locals, f.result].some(t => t.startsWith('record:')))
            unsupported(f.loc, 'records are not supported by native AOT yet; use WASM');
        if ([...f.params, ...f.locals, f.result].includes('f64'))
            hasFloat = true;
        if (![...f.params, ...f.locals, f.result].every(t => typeAllowed(t, f.loc)))
            unsupported(f.loc, 'string types are outside the numeric/bool/int_array subset');
        // Reject unsupported operations in the selected functions, including dead branches.
        for (const ins of f.code) {
            if (!data && (ins.op === 'enum_new' || ins.op === 'enum_tag' || ins.op === 'enum_get'))
                unsupported(ins.loc, 'enums are not supported by native AOT yet; use WASM');
            if (!data && (ins.op === 'record_new' || ins.op === 'record_get'))
                unsupported(ins.loc, 'records are not supported by native AOT yet; use WASM');
            if (ins.op === 'const' && ins.type === 'f64' || (ins.op === 'binary' || ins.op === 'unary') && (ins.operandType === 'f64' || ins.resultType === 'f64') || ins.op === 'call' && (ins.argumentTypes.includes('f64') || ins.resultType === 'f64'))
                hasFloat = true;
            if (ins.op === 'const' && !types.has(ins.type))
                unsupported(ins.loc, 'string literal');
            if ((ins.op === 'binary' || ins.op === 'unary') && (!types.has(ins.operandType) || !types.has(ins.resultType) || (ins.operandType === 'int_array' || ins.operandType === 'f64_array')))
                unsupported(ins.loc, 'operator on ' + ins.operandType);
            if (text && ins.op === 'const' && ins.type === 'string')
                addLiteral(ins.value, ins.loc);
            if (text && (ins.op === 'binary' || ins.op === 'unary') && ins.operandType === 'string' &&
                !(ins.op === 'binary' && (ins.operator === '==' || ins.operator === '!=' || (textV2 && ins.operator === '+'))))
                unsupported(ins.loc, 'cli-text-v1 supports string equality only (no concatenation)');
            if (data && (ins.op === 'record_new' || ins.op === 'record_get')) {
                const d = recordSchema(ins.name);
                dataId(recordType(ins.name), ins.loc);
                if (ins.op === 'record_new')
                    requireCondition(d.fields.length === ins.fieldTypes.length && d.fields.every((f, k) => f.type === ins.fieldTypes[k]), 'Invalid checked IR record fields');
                else
                    requireCondition(d.fields[ins.index]?.type === ins.resultType, 'Invalid checked IR record field access');
            }
            if (data && (ins.op === 'enum_new' || ins.op === 'enum_tag' || ins.op === 'enum_get')) {
                const d = enumSchema(ins.name);
                dataId(enumType(ins.name), ins.loc);
                if (ins.op === 'enum_new' || ins.op === 'enum_get') {
                    const variant = d.variants[ins.variant];
                    requireCondition(variant, 'Invalid checked IR enum variant');
                    if (ins.op === 'enum_new')
                        requireCondition((variant.payload !== undefined) === ins.hasPayload, 'Invalid checked IR enum payload');
                    else
                        requireCondition(variant.payload === ins.resultType, 'Invalid checked IR enum payload type');
                }
            }
            if (ins.op === 'call') {
                if (!collections && ins.name.startsWith('map::'))
                    unsupported(ins.loc, 'record maps are not supported by native AOT; use WASM');
                if (!collections && ins.name.startsWith('vec::'))
                    unsupported(ins.loc, 'record vectors are not supported by native AOT; use WASM');
                if (!text && (ins.name === 'io::arg' || ins.name === 'io::arg_count'))
                    unsupported(ins.loc, 'guest arguments are not supported by native AOT; use WASM');
                if (!stream && ins.name === 'io::has_line')
                    unsupported(ins.loc, 'text input is not supported by native AOT; use WASM');
                if (!data && [...ins.argumentTypes, ins.resultType].some(t => t.startsWith('enum:')))
                    unsupported(ins.loc, 'enums are not supported by native AOT yet; use WASM');
                if (!bulk && [...ins.argumentTypes, ins.resultType].includes('f64_array'))
                    unsupported(ins.loc, 'f64_array is not supported by native AOT yet; use WASM');
                if (!data && [...ins.argumentTypes, ins.resultType].some(t => t.startsWith('record:')))
                    unsupported(ins.loc, 'records are not supported by native AOT yet; use WASM');
                if (![...ins.argumentTypes, ins.resultType].every(t => typeAllowed(t, ins.loc)))
                    unsupported(ins.loc, 'string I/O or string operation');
                if (isBuiltin(ins.name)) {
                    if (textV2 && ins.name === 'to_string' && ins.argumentTypes[0] !== 'int' && ins.argumentTypes[0] !== 'bool')
                        unsupported(ins.loc, 'native to_string supports int and bool only');
                    if (ins.name === 'print' && ins.argumentTypes[0] === 'f64')
                        unsupported(ins.loc, 'f64 print formatting is not supported by native AOT yet; use WASM or an explicit checked to_int');
                    if (ins.name === 'print' && ins.argumentTypes[0] !== 'int' && ins.argumentTypes[0] !== 'bool' && !(text && ins.argumentTypes[0] === 'string'))
                        unsupported(ins.loc, 'print type');
                }
                else {
                    const callee = byName.get(ins.name);
                    if (!callee)
                        unsupported(ins.loc, text ? entryABI + ' does not support ' + ins.name : 'unknown callee ' + ins.name);
                    visit(callee);
                }
            }
        }
    }
    visit(start);
    const dataRows = [];
    if (data)
        for (const [type, id] of dataIds) {
            // Map iteration includes newly discovered nested schemas without recursion.
            const r = recs.get(type), e = enums.get(type);
            requireCondition(r || e, 'Invalid checked IR data descriptor');
            const fieldIds = r ? r.fields.map(f => dataField(f.type, f.loc)) : e.variants.map(v => dataField(v.payload, v.loc));
            requireCondition(id === dataRows.length + 1 && fieldIds.length >= 1 && fieldIds.length <= 32, 'Invalid checked IR data shape');
            dataRows.push('  {' + (r ? '0' : '1') + ', ' + fieldIds.length + ', {' + fieldIds.join(', ') + '}},');
        }
    const locations = [], ids = new Map();
    let locationBytes = 0;
    function loc(l) {
        requireCondition(typeof l.file === 'string' && !l.file.includes('\0') && Number.isSafeInteger(l.line) && l.line > 0 && l.line <= 0xffffffff && Number.isSafeInteger(l.column) && l.column > 0 && l.column <= 0xffffffff, 'Invalid IR source location');
        const key = JSON.stringify(l);
        const saved = ids.get(key);
        if (saved !== undefined)
            return saved;
        const bytes = Buffer.byteLength(l.file);
        if (bytes > 4_096 || locationBytes + bytes * 4 > MAX_C_BYTES / 2)
            limit(l, 'source map is too large');
        locationBytes += bytes * 4;
        const id = locations.length;
        ids.set(key, id);
        locations.push(l);
        return id;
    }
    function emit(item, flavor = {}) {
        const { f, id } = item, labels = new Map();
        f.code.forEach((v, i) => { if (v.op === 'label')
            labels.set(v.label, i); });
        const target = (label) => { const t = labels.get(label); requireCondition(t !== undefined, 'Invalid IR branch'); return t; };
        const height = new Map(), pending = [[0, 0]];
        let max = 1;
        while (pending.length) {
            const [i, h] = pending.pop();
            requireCondition(i >= 0 && i < f.code.length, 'IR fallthrough');
            if (height.has(i)) {
                requireCondition(height.get(i) === h, 'IR stack height mismatch');
                continue;
            }
            height.set(i, h);
            const v = f.code[i];
            let delta = 0;
            if (v.op === 'const' || v.op === 'load')
                delta = 1;
            else if (v.op === 'store' || v.op === 'pop' || v.op === 'return' || v.op === 'jump_if_true' || v.op === 'jump_if_false' || v.op === 'binary')
                delta = -1;
            else if (v.op === 'call')
                delta = 1 - v.argumentTypes.length;
            else if (v.op === 'record_new')
                delta = 1 - v.fieldTypes.length;
            else if (v.op === 'enum_new')
                delta = v.hasPayload ? 0 : 1;
            const next = h + delta;
            requireCondition(next >= 0, 'IR stack underflow');
            max = Math.max(max, h, next);
            if (f.locals.length + max > MAX_FRAME_VALUES)
                limit(f.loc, 'native frame is too large');
            if (v.op === 'return') {
                requireCondition(h === 1, 'Invalid IR return stack');
                continue;
            }
            if (v.op === 'jump')
                pending.push([target(v.label), next]);
            else {
                pending.push([i + 1, next]);
                if (v.op === 'jump_if_true' || v.op === 'jump_if_false')
                    pending.push([target(v.label), next]);
            }
        }
        // A numeric graph gets a typed virtual stack. Integer-only graphs retain
        // the original scalar C slots, and all prior checked arithmetic/proofs.
        const stacks = new Map();
        if (hasFloat) {
            const pending = [[0, []]];
            while (pending.length) {
                const [i, stack] = pending.pop(), old = stacks.get(i);
                if (old) {
                    requireCondition(old.length === stack.length && old.every((t, k) => t === stack[k]), 'IR stack type mismatch');
                    continue;
                }
                requireCondition(height.get(i) === stack.length, 'IR stack height/type mismatch');
                stacks.set(i, stack);
                const v = f.code[i], next = [...stack];
                const take = (expected) => { const actual = next.pop(); requireCondition(actual !== undefined && (!expected || actual === expected), 'Invalid typed IR operand'); return actual; };
                switch (v.op) {
                    case 'const':
                        next.push(v.type);
                        break;
                    case 'load':
                        requireCondition(f.locals[v.slot] !== undefined, 'Invalid local');
                        next.push(f.locals[v.slot]);
                        break;
                    case 'store':
                        take(f.locals[v.slot]);
                        break;
                    case 'pop':
                        take();
                        break;
                    case 'unary':
                        take(v.operandType);
                        next.push(v.resultType);
                        break;
                    case 'binary':
                        take(v.operandType);
                        take(v.operandType);
                        next.push(v.resultType);
                        break;
                    case 'record_new':
                        for (let k = v.fieldTypes.length - 1; k >= 0; k--)
                            take(v.fieldTypes[k]);
                        next.push(recordType(v.name));
                        break;
                    case 'record_get':
                        take(recordType(v.name));
                        next.push(v.resultType);
                        break;
                    case 'enum_new': {
                        const variant = enumSchema(v.name).variants[v.variant];
                        if (v.hasPayload)
                            take(variant.payload);
                        next.push(enumType(v.name));
                        break;
                    }
                    case 'enum_tag':
                        take(enumType(v.name));
                        next.push('int');
                        break;
                    case 'enum_get':
                        take(enumType(v.name));
                        next.push(v.resultType);
                        break;
                    case 'call':
                        for (let k = v.argumentTypes.length - 1; k >= 0; k--)
                            take(v.argumentTypes[k]);
                        next.push(v.resultType);
                        break;
                    case 'jump_if_false':
                    case 'jump_if_true':
                        take('bool');
                        break;
                    case 'return':
                        take(f.result);
                        continue;
                }
                if (v.op === 'jump')
                    pending.push([target(v.label), next]);
                else {
                    pending.push([i + 1, next]);
                    if (v.op === 'jump_if_true' || v.op === 'jump_if_false')
                        pending.push([target(v.label), next]);
                }
            }
        }
        const l = (i) => 'l_' + i, s = (i, type) => 's_' + i + (hasFloat && type ? type === 'f64' ? '.f' : '.i' : '');
        const ctype = (type) => type === 'f64' ? 'double' : 'vi';
        const signature = 'static ' + ctype(f.result) + ' ' + ident(id) + (flavor.suffix ?? '') + '(VCtx *c' + f.params.map((t, n) => ', ' + ctype(t) + ' ' + l(n)).join('') + ')';
        const code = [signature + ' {', ...f.locals.slice(f.params.length).map((t, i) => '  ' + ctype(t) + ' ' + l(i + f.params.length) + '=0;'), ...Array.from({ length: max }, (_, i) => '  ' + (hasFloat ? 'VSlot ' + s(i) + '={.i=0};' : 'vi ' + s(i) + '=0;'))];
        f.code.forEach((v, i) => {
            const h = height.get(i);
            if (h === undefined)
                return;
            const pos = loc(v.loc);
            code.push('L_' + i + ': ;');
            const step = f.steps[i];
            if (step)
                code.push('  ' + (flavor.quiet ? 'v_step_quiet' : 'v_step') + '(c,' + loc(step) + ');');
            const append = (line) => code.push('  ' + line), before = stacks.get(i);
            const lhs = s(h - 2, before?.[h - 2]), rhs = s(h - 1, before?.[h - 1]);
            switch (v.op) {
                case 'const':
                    append(s(h, v.type) + '=' + (v.type === 'f64' ? floatLiteral(v.value) : v.type === 'string' ? String(literals.get(v.value)) : integer(v.value, v.loc)) + ';');
                    break;
                case 'load':
                case 'store': {
                    requireCondition(Number.isSafeInteger(v.slot) && v.slot >= 0 && v.slot < f.locals.length, 'Invalid IR local slot');
                    if (v.op === 'load')
                        append(s(h, f.locals[v.slot]) + '=' + l(v.slot) + ';');
                    else
                        append(l(v.slot) + '=' + rhs + ';');
                    break;
                }
                case 'pop':
                case 'label': break;
                case 'return':
                    append('return ' + rhs + ';');
                    return;
                case 'unary':
                    if (v.operator === '-')
                        append(rhs + '=' + (v.operandType === 'f64' ? '-' + rhs : 'v_neg(c,' + rhs + ',' + pos + ')') + ';');
                    else if (v.operator === '!')
                        append(rhs + '=!' + rhs + ';');
                    else
                        unsupported(v.loc, 'unary ' + v.operator);
                    break;
                case 'binary': {
                    const math = binaryMath[v.operator];
                    if (v.operandType === 'string') {
                        append(s(h - 2, v.resultType) + '=' + (v.operator === '!=' ? '!' : '') + (textV2 ? (v.operator === '+' ? 'v2_concat' : 'v2_eq') : 'v_text_eq') + '(c,' + lhs + ',' + rhs + ',' + pos + ');');
                    }
                    else if (v.operandType === 'f64') {
                        const dest = s(h - 2, v.resultType);
                        if (v.operator === '%')
                            append(dest + '=fmod(' + lhs + ',' + rhs + ');');
                        else if (['+', '-', '*', '/'].includes(v.operator) || comparisons.has(v.operator))
                            append(dest + '=(' + lhs + v.operator + rhs + ');');
                        else
                            unsupported(v.loc, 'f64 binary ' + v.operator);
                    }
                    else if (flavor.proofs?.has(i)) {
                        // prove() uses the full mathematical BigInt bounds, with the
                        // entry guard below. Never turn unproved arithmetic into C UB.
                        requireCondition(v.operandType === 'int' && v.resultType === 'int' && ['+', '-', '*'].includes(v.operator), 'Invalid native arithmetic proof');
                        append(lhs + '=' + lhs + v.operator + rhs + ';');
                    }
                    else if (Object.hasOwn(binaryMath, v.operator) && math)
                        append(lhs + '=' + math + '(c,' + lhs + ',' + rhs + ',' + pos + ');');
                    else if (comparisons.has(v.operator))
                        append(lhs + '=(' + lhs + v.operator + rhs + ');');
                    else
                        unsupported(v.loc, 'binary ' + v.operator);
                    break;
                }
                case 'jump':
                    append('goto L_' + target(v.label) + ';');
                    return;
                case 'jump_if_true':
                case 'jump_if_false':
                    append('if(' + (v.op === 'jump_if_false' ? '!' : '') + rhs + ')goto L_' + target(v.label) + ';');
                    break;
                case 'record_new': {
                    requireCondition(data, 'Unexpected native data operation');
                    const count = v.fieldTypes.length, base = h - count;
                    const id = dataIds.get(recordType(v.name));
                    const vals = v.fieldTypes.map((t, k) => '{.' + (t === 'f64' ? 'f' : 'i') + '=' + s(base + k, t) + '}').join(', ');
                    append(s(base, recordType(v.name)) + '=v4_record_new(c,' + id + ', (const VSlot[]){' + vals + '}, ' + count + ', ' + pos + ');');
                    break;
                }
                case 'record_get': {
                    requireCondition(data, 'Unexpected native data operation');
                    const id = dataIds.get(recordType(v.name));
                    append(s(h - 1, v.resultType) + '=v4_record_get(c,' + rhs + ',' + id + ',' + v.index + ',' + pos + ').' + (v.resultType === 'f64' ? 'f' : 'i') + ';');
                    break;
                }
                case 'enum_new': {
                    requireCondition(data, 'Unexpected native data operation');
                    const t = enumType(v.name), id = dataIds.get(t), base = h - (v.hasPayload ? 1 : 0);
                    const val = v.hasPayload ? (before[h - 1] === 'f64' ? '{.f=' : '{.i=') + rhs + '}' : '{.i=0}';
                    append(s(base, t) + '=v4_enum_new(c,' + id + ',' + v.variant + ',' + (v.hasPayload ? 'true' : 'false') + ', (VSlot)' + val + ', ' + pos + ');');
                    break;
                }
                case 'enum_tag': {
                    requireCondition(data, 'Unexpected native data operation');
                    append(s(h - 1, 'int') + '=v4_enum_tag(c,' + rhs + ',' + dataIds.get(enumType(v.name)) + ',' + pos + ');');
                    break;
                }
                case 'enum_get': {
                    requireCondition(data, 'Unexpected native data operation');
                    append(s(h - 1, v.resultType) + '=v4_enum_get(c,' + rhs + ',' + dataIds.get(enumType(v.name)) + ',' + v.variant + ',' + pos + ').' + (v.resultType === 'f64' ? 'f' : 'i') + ';');
                    break;
                }
                case 'call': {
                    const count = v.argumentTypes.length, base = h - count;
                    requireCondition(base >= 0, 'Invalid IR call stack');
                    const tail = Array.from({ length: count }, (_, n) => ',' + s(base + n, v.argumentTypes[n])).join('');
                    const dest = s(base, v.resultType);
                    if (isCollection(v.name)) {
                        const kind = (0, compiler_1.isVectorCall)(v.name) ? 'vec' : 'map', operation = v.name.slice(5);
                        const ctor = operation.startsWith('new<');
                        const collectionType = ctor ? v.resultType : v.argumentTypes[0];
                        requireCondition(collectionType?.startsWith(kind + ':'), 'Invalid checked IR collection type');
                        const record = ('record:' + collectionType.slice(4));
                        const id = dataIds.get(record);
                        requireCondition(id !== undefined, 'Invalid checked IR collection record');
                        const suffix = ctor ? 'new' : operation === 'len' ? 'length' : operation;
                        const names = kind === 'vec' ? ['new', 'length', 'get', 'set', 'push', 'pop'] : ['new', 'length', 'index', 'has', 'get', 'set', 'get_at', 'set_at', 'key_at'];
                        requireCondition(names.includes(suffix), 'Invalid checked IR collection builtin');
                        append(dest + '=v5_' + kind + '_' + suffix + '(c,' + id + (ctor && kind === 'vec' && !count ? ',0' : tail) + ',' + pos + ');');
                    }
                    else if (isBuiltin(v.name)) {
                        const fn = v.name === 'print' ? (fileOutput ? (v.argumentTypes[0] === 'int' ? 'v6_print_int' : v.argumentTypes[0] === 'string' ? 'v6_print_string' : 'v6_print_bool') : v.argumentTypes[0] === 'int' ? 'v_print_int' : v.argumentTypes[0] === 'string' ? (textV2 ? 'v2_print' : 'v_text_print') : 'v_print_bool') : textV2 && v.name === 'to_string' && v.argumentTypes[0] === 'bool' ? 'v2_to_bool_string' : floatBuiltins[v.name] ?? nativeBuiltins[v.name] ?? (bulk ? bulkBuiltins[v.name] : text ? textCalls[v.name] : undefined);
                        requireCondition(fn !== undefined, 'Invalid native builtin');
                        append(dest + '=' + fn + '(c' + tail + ',' + pos + ');');
                    }
                    else {
                        const callee = selected.get(v.name);
                        requireCondition(callee !== undefined, 'Missing native callee');
                        requireCondition(count === callee.f.params.length, 'Invalid IR argument count');
                        append('v_enter(c,' + pos + ');');
                        append(dest + '=' + ident(callee.id) + (flavor.calleeSuffix ?? '') + '(c' + tail + ');');
                        append('v_exit(c);');
                    }
                    break;
                }
            }
            requireCondition(height.has(i + 1), 'IR unexpected successor');
        });
        code.push('}');
        return { signature, body: code.join('\n') };
    }
    const funcs = [...selected.values()].map(item => emit(item)), exitLoc = loc(start.f.loc);
    const rows = locations.map(l => '  {' + cString(l.file) + ', ' + l.line + ', ' + l.column + '}').join(',\n');
    const textTable = text ? [
        'static const VText v_literals[]={',
        ...([...literals.keys()].map(value => '  {' + cString(value) + ', ' + Buffer.byteLength(value) + ', ' + value.length + ', ' + Array.from(value).length + '},')),
        ...(literals.size === 0 ? ['  {"", 0, 0, 0},'] : []),
        '};', '#define V_TEXT_LITERAL_COUNT ' + literals.size, '#include "text-ops.h"', ...(textV2 ? ['#include "text-v2-ops.h"'] : []), ...(stream ? ['#include "stream-ops.h"'] : []), ...(data ? ['#include "data-types.h"', 'static const V4Desc v4_descriptors[]={', ...dataRows, ...(dataRows.length ? [] : ['  {0, 0, {0}},']), '};', '#define V4_DESCRIPTOR_COUNT ' + dataRows.length, '#include "data-ops.h"'] : []), ...(collections ? ['#include "collections-types.h"', '#include "collections-vec.h"', '#include "collections-map.h"'] : []), ...(fileOutput ? ['#include "output-types.h"', '#include "output-ops.h"'] : [])
    ] : [];
    const body = [
        '/* Generated from trusted checked VIBE IR. */', bulk ? '#include "bulk-runtime.h"' : text ? '#include "text-runtime.h"' : '#include "runtime.h"', ...textTable, ...(hasFloat && !data ? ['typedef union { vi i; double f; } VSlot;'] : []),
        funcs.map(f => f.signature + ';').join('\n'), funcs.map(f => f.body).join('\n\n'),
        'static const struct { const char *file; unsigned line,column; } positions[]={\n' + rows + '\n};',
        ...(bulk ? ['#define MELLOKU_BULK_ABI_V1 1',
            '#define VIBE_EXIT_LOCATION ' + exitLoc,
            'static vi vibe_bulk_entry(VCtx *c, vi input) {return ' + ident(start.id) + '(c,input);}',
            '#include "bulk-runner.h"', ''] : text ? [
            '#define VIBE_EXIT_LOCATION ' + exitLoc,
            'static vi vibe_text_entry(VCtx *c) {return ' + ident(start.id) + '(c);}',
            fileOutput ? '#include "output-runner.h"' : collections ? '#include "collections-runner.h"' : data ? '#include "data-runner.h"' : stream ? '#include "stream-runner.h"' : textV2 ? '#include "text-v2-runner.h"' : '#include "text-runner.h"', ''
        ] : [
            '#define VIBE_ARGUMENT_COUNT ' + start.f.params.length,
            '#define VIBE_EXIT_LOCATION ' + exitLoc,
            'static vi vibe_entry(VCtx *c, const vi *args) {return ' + ident(start.id) + '(c' + start.f.params.map((_, n) => ',args[' + n + ']').join('') + ');}',
            '#include "runner.h"', ''
        ])
    ].join('\n');
    if (Buffer.byteLength(body) > MAX_C_BYTES)
        limit(start.f.loc, 'generated C is too large');
    // The interval prover is only for checked integer graphs. A float graph
    // uses stock emission even when S1 was requested, with all checks intact.
    if (optimization === 'stock' || hasFloat)
        return body;
    // Quiet functions are reachable only via the single validated context
    // selection before effects; no copying fuel into a separate frame/loop.
    const quiet = [...selected.values()].map(item => emit(item, { suffix: '_q', calleeSuffix: '_q', quiet: true }));
    // A proof is intentionally scoped to the entry function. Its recursive
    // and nested calls target ordinary quiet variants, not the narrow clone.
    const proofs = (0, interval_1.prove)(start.f, true);
    const narrow = proofs.size ? emit(start, { suffix: '_rq', calleeSuffix: '_q', quiet: true, proofs }) : undefined;
    const clones = narrow ? [...quiet, narrow] : quiet;
    const generated = clones.map(f => f.signature + ';').join('\n') + '\n' + clones.map(f => f.body).join('\n\n') + '\n';
    const positionMarker = 'static const struct { const char *file; unsigned line,column; } positions[]=';
    const args = start.f.params.map((_, n) => ',args[' + n + ']').join('');
    const original = 'static vi vibe_entry(VCtx *c, const vi *args) {return ' + ident(start.id) + '(c' + args + ');}';
    const rangeGuard = start.f.params.map((_, n) => 'args[' + n + ']>= -INT64_C(2147483648) && args[' + n + ']<= INT64_C(2147483647)').join(' && ') || 'true';
    const entry = [
        'static vi vibe_entry(VCtx *c, const vi *args) {',
        ' if(c->options_valid && !c->cancel_flag && !c->has_deadline){',
        ...(narrow ? ['  if(' + rangeGuard + ')return ' + ident(start.id) + '_rq(c' + args + ');'] : []),
        '  return ' + ident(start.id) + '_q(c' + args + ');',
        ' }',
        ' return ' + ident(start.id) + '(c' + args + ');',
        '}'
    ].join('\n');
    requireCondition(body.includes(positionMarker) && body.includes(original), 'Invalid native emitted entry boilerplate');
    const specialized = body.replace(positionMarker, generated + positionMarker).replace(original, entry);
    // Cloning does not shrink the accepted program envelope. Oversized
    // specialized output falls back before any compilation or source effect.
    return Buffer.byteLength(specialized) > MAX_C_BYTES ? body : specialized;
}
