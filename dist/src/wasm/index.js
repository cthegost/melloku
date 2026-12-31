"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runWasm = exports.createWasmRuntime = void 0;
exports.wasmBuildOptionsFromEnv = wasmBuildOptionsFromEnv;
exports.buildWasm = buildWasm;
const compiler_1 = require("../compiler");
const limits_1 = require("../runtime/limits");
const structure_1 = require("./structure");
const proven_loop_1 = require("./proven-loop");
const linear_buffer_1 = require("./linear-buffer");
const originalImports = ['add', 'sub', 'mul', 'div', 'rem', 'neg', 'print', 'print_bool', 'print_string', 'concat', 'string_eq', 'read_line', 'enter', 'exit', 'parse_int', 'to_string_int', 'to_string_bool', 'is_int', 'string_length', 'string_slice', 'int_array_new', 'int_array_length', 'int_array_get', 'int_array_set', 'step_v1'];
function u32(n) { const out = []; do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n)
        b |= 128;
    out.push(b);
} while (n); return out; }
function signedPositive(n) { const bytes = u32(n); if ((bytes[bytes.length - 1] & 0x40) !== 0) {
    bytes[bytes.length - 1] |= 0x80;
    bytes.push(0);
} return bytes; }
function vec(items) { return [...u32(items.length), ...items.flat()]; }
function name(value) { const bytes = [...new TextEncoder().encode(value)]; return [...u32(bytes.length), ...bytes]; }
function section(id, body) { return [id, ...u32(body.length), ...body]; }
function f64(value) { const b = new ArrayBuffer(8); new DataView(b).setFloat64(0, value, true); return [...new Uint8Array(b)]; }
function type(params, result) { return [0x60, ...vec(params.map(x => [x])), ...vec(result.map(x => [x]))]; }
const F64 = 0x7c, I32 = 0x7f, I64 = 0x7e;
/** Build-time selection only. Both modes share exactly the same runtime checks and ABI. */
function wasmBuildOptionsFromEnv(env) {
    const option = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_WASM_ARITHMETIC'), flow = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_WASM_CONTROL_FLOW'), meter = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_WASM_METER'), buffer = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_WASM_BUFFER'), depth = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_WASM_DEPTH'), loop = (0, limits_1.readMellokuEnvironment)(env, 'VIBE_WASM_LOOP');
    const arithmetic = option?.value, control = flow?.value, mode = meter?.value, storage = buffer?.value, callDepth = depth?.value, loopMode = loop?.value;
    if (arithmetic !== undefined && arithmetic !== 'inline' && arithmetic !== 'host')
        throw new RangeError(option.name + ' must be inline or host');
    if (control !== undefined && control !== 'dispatch' && control !== 'structured')
        throw new RangeError(flow.name + ' must be dispatch or structured');
    if (mode !== undefined && mode !== 'host' && mode !== 'inline')
        throw new RangeError(meter.name + ' must be host or inline');
    if (storage !== undefined && storage !== 'host' && storage !== 'linear' && storage !== 'linear-wide')
        throw new RangeError(buffer.name + ' must be host, linear or linear-wide');
    if (callDepth !== undefined && callDepth !== 'host' && callDepth !== 'inline')
        throw new RangeError(depth.name + ' must be host or inline');
    if (loopMode !== undefined && loopMode !== 'checked' && loopMode !== 'proved')
        throw new RangeError(loop.name + ' must be checked or proved');
    return { ...(arithmetic === undefined ? {} : { integerArithmetic: arithmetic }), ...(control === undefined ? {} : { controlFlow: control }), ...(mode === undefined ? {} : { meter: mode }), ...(storage === undefined ? {} : { buffer: storage }), ...(callDepth === undefined ? {} : { depth: callDepth }), ...(loopMode === undefined ? {} : { loop: loopMode }) };
}
function buildWasm(program, options = {}) {
    const arithmeticMode = options.integerArithmetic ?? 'inline';
    if (arithmeticMode !== 'inline' && arithmeticMode !== 'host')
        throw new RangeError('Invalid WASM integer arithmetic mode');
    const inlineArithmetic = arithmeticMode === 'inline';
    const control = options.controlFlow ?? 'dispatch';
    if (control !== 'dispatch' && control !== 'structured')
        throw new RangeError('Invalid WASM control flow mode');
    const flowReport = { structured: [], fallback: [] };
    const meter = options.meter ?? 'host';
    if (meter !== 'host' && meter !== 'inline')
        throw new RangeError('Invalid WASM meter mode');
    const inlineMeter = meter === 'inline';
    const depth = options.depth ?? 'host';
    if (depth !== 'host' && depth !== 'inline')
        throw new RangeError('Invalid WASM call depth mode');
    const inlineDepth = depth === 'inline';
    const loop = options.loop ?? 'checked';
    if (loop !== 'checked' && loop !== 'proved')
        throw new RangeError('Invalid WASM loop mode');
    const loopReport = [];
    if (program.meteringVersion !== 1)
        throw new Error('Rebuild unmetered VIBE IR');
    const main = program.functions.find(fn => fn.name === 'main');
    if (!main)
        throw new Error('WASM backend requires checked IR with main');
    if (main.params.length || main.result !== 'int')
        throw new compiler_1.VibeError(main.loc, 'WASM backend requires main(): int');
    // Preserve the original import layout for programs that do not need new float imports.
    const usesFloat = program.functions.some(fn => [...fn.params, ...fn.locals, fn.result].includes('f64') ||
        fn.code.some(i => i.op === 'const' && i.type === 'f64' || (i.op === 'binary' || i.op === 'unary') && i.operandType === 'f64' || i.op === 'call' && (i.resultType === 'f64' || i.argumentTypes.includes('f64'))));
    const usesF64Array = program.functions.some(fn => [...fn.params, ...fn.locals, fn.result].includes('f64_array') ||
        fn.code.some(i => i.op === 'call' && (i.resultType === 'f64_array' || i.argumentTypes.includes('f64_array'))));
    const buffer = options.buffer ?? 'host';
    if (buffer !== 'host' && buffer !== 'linear' && buffer !== 'linear-wide')
        throw new RangeError('Invalid WASM buffer mode');
    const linearBuffer = buffer !== 'host' && usesF64Array, wideLinearBuffer = buffer === 'linear-wide' && usesF64Array;
    const records = program.records ?? [], recordIds = new Map(records.map((d, i) => [d.name, i]));
    const counts = [...new Set(program.functions.flatMap(fn => fn.code.filter((i) => i.op === 'record_new').map(i => i.fieldTypes.length)))].sort((a, b) => a - b);
    const numberImports = usesFloat ? [...originalImports, 'f64_rem', 'f64_to_int', 'f64_from_int', 'f64_sqrt', 'f64_is_finite'] : originalImports;
    const arrayImports = usesF64Array ? [...numberImports, 'f64_array_new', 'f64_array_length', 'f64_array_get', 'f64_array_set'] : numberImports;
    const recordImports = records.length ? [...arrayImports, 'record_get', ...counts.map(n => 'record_new_' + n)] : arrayImports;
    const enums = program.enums ?? [], enumIds = new Map(enums.map((d, i) => [d.name, i]));
    const enumImports = enums.length ? [...recordImports, 'enum_new0', 'enum_new1', 'enum_tag', 'enum_get'] : recordImports;
    const lookahead = program.functions.some(f => f.code.some(i => i.op === 'call' && i.name === 'io::has_line'));
    const ioImports = lookahead ? [...enumImports, 'has_line_v1'] : enumImports;
    const find = program.functions.some(f => f.code.some(i => i.op === 'call' && i.name === 'text::find'));
    const textImports = find ? [...ioImports, 'text_find_v1'] : ioImports;
    const vector = program.functions.some(f => f.code.some(i => i.op === 'call' && (0, compiler_1.isVectorCall)(i.name)));
    const vectorImports = vector ? [...textImports, 'vec_new_v1', 'vec_length_v1', 'vec_get_v1', 'vec_set_v1', 'vec_push_v1', 'vec_pop_v1'] : textImports;
    const map = program.functions.some(f => f.code.some(i => i.op === 'call' && (0, compiler_1.isMapCall)(i.name)));
    const mapImports = map ? [...vectorImports, 'map_new_v1', 'map_length_v1', 'map_index_v1', 'map_has_v1', 'map_get_v1', 'map_set_v1', 'map_get_at_v1', 'map_set_at_v1', 'map_key_at_v1'] : vectorImports;
    const argv = program.functions.some(f => f.code.some(i => i.op === 'call' && (i.name === 'io::arg' || i.name === 'io::arg_count')));
    const argImports = argv ? [...mapImports, 'arg_count_v1', 'arg_v1'] : mapImports;
    const probeImports = options.countDispatch ? [...argImports, 'dispatch_probe'] : argImports;
    const meterImports = inlineMeter ? [...probeImports, 'step_exhausted_v1'] : probeImports;
    const depthImports = inlineDepth ? [...meterImports, 'depth_exhausted_v1'] : meterImports;
    const imports = options.countHot ? [...depthImports, 'hot_probe'] : depthImports;
    const locations = [];
    const strings = [];
    const functionIndices = new Map(program.functions.map((fn, i) => [fn.name, imports.length + i]));
    function locId(loc) { const id = locations.length; locations.push(loc); return id; }
    function position(loc) { return [0x41, ...signedPositive(locId(loc))]; }
    function unsupported(ins) { throw new compiler_1.VibeError(ins.loc, `WASM backend does not yet support '${ins.op}'`); }
    function emitFunction(main) {
        const code = [];
        const labels = new Map();
        main.code.forEach((ins, i) => { if (ins.op === 'label')
            labels.set(ins.label, i); });
        function target(id) { const n = labels.get(id); if (n === undefined)
            throw new Error(`Unknown IR label ${id}`); return n; }
        // Validate all instructions, even unreachable ones, before deriving stack heights.
        for (const ins of main.code) {
            if (ins.op === 'unary' && !['-', '!'].includes(ins.operator))
                unsupported(ins);
            if (ins.op === 'binary' && (!['+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>='].includes(ins.operator) || (ins.operandType === 'string' && !['+', '==', '!='].includes(ins.operator))))
                unsupported(ins);
            if (ins.op === 'enum_tag' && !enumIds.has(ins.name))
                unsupported(ins);
            if (ins.op === 'enum_new' || ins.op === 'enum_get') {
                const id = enumIds.get(ins.name), variant = id === undefined ? undefined : enums[id]?.variants[ins.variant];
                if (!variant || (ins.op === 'enum_new' ? ins.hasPayload !== (variant.payload !== undefined) : ins.resultType !== variant.payload))
                    unsupported(ins);
            }
            if (ins.op === 'record_new' && (!recordIds.has(ins.name) || ins.fieldTypes.length < 1 || ins.fieldTypes.length > 32))
                unsupported(ins);
            if (ins.op === 'record_get' && (!recordIds.has(ins.name) || ins.index < 0 || ins.index >= records[recordIds.get(ins.name)].fields.length))
                unsupported(ins);
            if (ins.op === 'call' && ins.name !== 'print' && ins.name !== 'read_line' && !(0, compiler_1.isVectorCall)(ins.name) && !(0, compiler_1.isMapCall)(ins.name) && ins.name !== 'io::has_line' && ins.name !== 'io::arg_count' && ins.name !== 'io::arg' && ins.name !== 'text::find' && ins.name !== 'is_int' && ins.name !== 'parse_int' && ins.name !== 'to_string' && ins.name !== 'string_length' && ins.name !== 'string_slice' && ins.name !== 'int_array_new' && ins.name !== 'int_array_length' && ins.name !== 'int_array_get' && ins.name !== 'int_array_set' && !['f64_array_new', 'f64_array_length', 'f64_array_get', 'f64_array_set', 'to_f64', 'to_int', 'sqrt', 'is_finite'].includes(ins.name) && !functionIndices.has(ins.name))
                unsupported(ins);
        }
        const heights = new Map();
        const pending = [[0, 0]];
        let maxStack = 0;
        while (pending.length) {
            const [index, h] = pending.pop();
            if (index >= main.code.length)
                continue;
            const old = heights.get(index);
            if (old !== undefined) {
                if (old !== h)
                    throw new Error('IR stack height mismatch');
                continue;
            }
            heights.set(index, h);
            const ins = main.code[index];
            let delta = 0;
            if (ins.op === 'const' || ins.op === 'load')
                delta = 1;
            else if (ins.op === 'store' || ins.op === 'pop' || ins.op === 'return' || ins.op === 'jump_if_true' || ins.op === 'jump_if_false' || ins.op === 'binary')
                delta = -1;
            else if (ins.op === 'call')
                delta = 1 - ins.argumentTypes.length;
            else if (ins.op === 'record_new')
                delta = 1 - ins.fieldTypes.length;
            else if (ins.op === 'enum_new')
                delta = ins.hasPayload ? 0 : 1;
            const next = h + delta;
            if (next < 0)
                throw new Error('IR stack underflow');
            maxStack = Math.max(maxStack, h, next);
            if (ins.op === 'return')
                continue;
            if (ins.op === 'jump')
                pending.push([target(ins.label), next]);
            else {
                pending.push([index + 1, next]);
                if (ins.op === 'jump_if_true' || ins.op === 'jump_if_false')
                    pending.push([target(ins.label), next]);
            }
        }
        // Values are stored in f64 locals, one per abstract stack position; pc is i32.
        const stackBase = main.locals.length;
        const temp = stackBase + maxStack;
        const pc = temp + Number(inlineArithmetic);
        const get = (slot) => [0x20, ...u32(slot)];
        const set = (slot) => [0x21, ...u32(slot)];
        const setPc = (index) => [0x41, ...signedPositive(index), ...set(pc)];
        const plan = control === 'structured' ? (0, structure_1.structuredRegions)(main) : undefined;
        if (control === 'structured')
            (plan ? flowReport.structured : flowReport.fallback).push(main.name);
        const proven = new Map();
        if (plan && loop === 'proved' && inlineMeter && inlineDepth && linearBuffer && inlineArithmetic) {
            function collect(nodes) {
                for (const node of nodes) {
                    if (node.kind === 'if') {
                        collect(node.yes);
                        collect(node.no);
                    }
                    else if (node.kind === 'loop') {
                        const proof = (0, proven_loop_1.proveReadOnlyLoop)(program, main, node);
                        // Canonical lowered statement loop, empty entry/body operand stack.
                        if (proof && heights.get(node.start) === 0 && heights.get(node.branch) === 1 && heights.get(proof.body[0]) === 0) {
                            proven.set(node.start, proof);
                            loopReport.push({ function: main.name, loopStart: node.start, iterationCost: proof.iterationCost, exitCost: proof.exitCost });
                        }
                        else {
                            collect(node.condition);
                            collect(node.body);
                        }
                    }
                }
            }
            collect(plan);
        }
        // Structured functions have no pc local. Reserve three private scratch
        // locals only if a loop was proved. They never hold source-visible state.
        const fastIndex = pc, fastBound = pc + 1, fastFuel = pc + 2;
        // Diagnostic categories only; no probes in timing or normal builds.
        function hot(kind) { if (options.countHot)
            code.push(0x41, ...signedPositive(kind), 0x10, ...u32(imports.indexOf('hot_probe'))); }
        function inlineLeaf(fn, base) {
            // Planner admitted only pure, straight-line primitive f64 expressions.
            // Preserve expression evaluation order and original IEEE operations.
            for (const ins of fn.code) {
                if (ins.op === 'load')
                    code.push(...get(base + ins.slot));
                else if (ins.op === 'const')
                    code.push(0x44, ...f64(ins.value));
                else if (ins.op === 'unary')
                    code.push(0x9a);
                else if (ins.op === 'binary') {
                    hot(4);
                    code.push({ '+': 0xa0, '-': 0xa1, '*': 0xa2, '/': 0xa3 }[ins.operator]);
                }
                else if (ins.op !== 'return')
                    throw new Error('Unsupported proved leaf');
            }
        }
        function emitOne(i, dispatch, fast) {
            const h = heights.get(i);
            if (h === undefined)
                return;
            const ins = main.code[i];
            const top = (offset) => stackBase + h + offset;
            if (fast?.skipLoads.has(i))
                return;
            if (dispatch) {
                if (options.countDispatch)
                    code.push(0x10, ...u32(imports.indexOf('dispatch_probe')));
                code.push(...get(pc), 0x41, ...signedPositive(i), 0x46, 0x04, 0x40); // if pc == i
            }
            const step = main.steps[i];
            if (step && !fast) {
                hot(0);
                const pos = position(step);
                if (inlineMeter) {
                    // Exactly the same one-step debit, using a private fixed memory page.
                    // Header: i32 quiet at offset 0; i64 unsigned validated fuel at offset 8.
                    // Interruptible invocations always take the original host step path.
                    code.push(0x41, 0, 0x28, 2, 0, 0x04, 0x40); // quiet flag
                    code.push(0x41, 8, 0x29, 3, 0, 0x50, 0x04, 0x40); // fuel == 0
                    code.push(...pos, 0x10, ...u32(imports.indexOf('step_exhausted_v1')), 0x00, 0x0b); // source trap; fail closed if host returns
                    code.push(0x41, 8, 0x41, 8, 0x29, 3, 0, 0x42, 1, 0x7d, 0x37, 3, 0); // store fuel - 1
                    code.push(0x05, ...pos, 0x10, ...u32(imports.indexOf('step_v1')), 0x0b);
                }
                else
                    code.push(...pos, 0x10, ...u32(imports.indexOf('step_v1')));
            }
            let explicitNext = false;
            switch (ins.op) {
                case 'const': {
                    let value;
                    if (typeof ins.value === 'string') {
                        value = strings.length;
                        strings.push(ins.value);
                    }
                    else
                        value = typeof ins.value === 'boolean' ? Number(ins.value) : ins.value;
                    code.push(0x44, ...f64(value), ...set(top(0)));
                    break;
                }
                case 'load':
                    code.push(...get(ins.slot), ...set(top(0)));
                    break;
                case 'store':
                    code.push(...get(top(-1)), ...set(ins.slot));
                    break;
                case 'pop':
                case 'label': break;
                case 'return':
                    code.push(...get(top(-1)), 0x0f);
                    break;
                case 'unary':
                    code.push(...get(top(-1)));
                    if (ins.operator === '-') {
                        if (ins.operandType === 'f64')
                            code.push(0x9a);
                        else
                            code.push(...position(ins.loc), 0x10, ...u32(5));
                    }
                    else
                        code.push(0x44, ...f64(0), 0x61, 0xb8);
                    code.push(...set(top(-1)));
                    break;
                case 'binary': {
                    code.push(...get(top(-2)), ...get(top(-1)));
                    const arithmetic = ['+', '-', '*', '/', '%'].indexOf(ins.operator);
                    if (ins.operandType === 'string') {
                        code.push(...position(ins.loc), 0x10, ...u32(ins.operator === '+' ? 9 : 10));
                        if (ins.operator === '!=')
                            code.push(0x44, ...f64(0), 0x61, 0xb8);
                    }
                    else if (ins.operandType === 'f64' && arithmetic >= 0) {
                        hot(4);
                        if (arithmetic === 4)
                            code.push(...position(ins.loc), 0x10, ...u32(imports.indexOf('f64_rem')));
                        else
                            code.push([0xa0, 0xa1, 0xa2, 0xa3][arithmetic]);
                    }
                    else if (inlineArithmetic && ins.operandType === 'int' && arithmetic >= 0 && arithmetic <= 2) {
                        // Checked IR and the host ABI guarantee integer operands in the safe range.
                        // A mathematical integer result within that range is exact in f64. Results
                        // outside it (including rounded overflow) cannot round into the safe range.
                        // Preserve both original operands for the same source-aware host error.
                        hot(1);
                        const op = [0xa0, 0xa1, 0xa2][arithmetic];
                        code.push(op, ...set(temp), ...get(temp), 0x99, 0x44, ...f64(Number.MAX_SAFE_INTEGER), 0x65, 0x04, F64);
                        // Normalize negative zero via addition of positive zero.
                        code.push(...get(temp), 0x44, ...f64(0), 0xa0, 0x05, ...get(top(-2)), ...get(top(-1)), ...position(ins.loc), 0x10, ...u32(arithmetic), 0x0b);
                    }
                    else if (arithmetic >= 0)
                        code.push(...position(ins.loc), 0x10, ...u32(arithmetic));
                    else {
                        const comparison = { '==': 0x61, '!=': 0x62, '<': 0x63, '>': 0x64, '<=': 0x65, '>=': 0x66 };
                        code.push(comparison[ins.operator], 0xb8);
                    }
                    code.push(...set(top(-2)));
                    break;
                }
                case 'enum_new': {
                    const base = top(ins.hasPayload ? -1 : 0), id = enumIds.get(ins.name);
                    if (ins.hasPayload)
                        code.push(...get(base));
                    code.push(0x41, ...signedPositive(id), 0x41, ...signedPositive(ins.variant), ...position(ins.loc), 0x10, ...u32(imports.indexOf(ins.hasPayload ? 'enum_new1' : 'enum_new0')), ...set(base));
                    break;
                }
                case 'enum_tag': {
                    code.push(...get(top(-1)), 0x41, ...signedPositive(enumIds.get(ins.name)), ...position(ins.loc), 0x10, ...u32(imports.indexOf('enum_tag')), ...set(top(-1)));
                    break;
                }
                case 'enum_get': {
                    code.push(...get(top(-1)), 0x41, ...signedPositive(enumIds.get(ins.name)), 0x41, ...signedPositive(ins.variant), ...position(ins.loc), 0x10, ...u32(imports.indexOf('enum_get')), ...set(top(-1)));
                    break;
                }
                case 'record_new': {
                    const count = ins.fieldTypes.length, base = top(-count), id = recordIds.get(ins.name);
                    for (let n = 0; n < count; n++)
                        code.push(...get(base + n));
                    code.push(0x41, ...signedPositive(id), ...position(ins.loc), 0x10, ...u32(imports.indexOf('record_new_' + count)), ...set(base));
                    break;
                }
                case 'record_get': {
                    code.push(...get(top(-1)), 0x41, ...signedPositive(recordIds.get(ins.name)), 0x41, ...signedPositive(ins.index), ...position(ins.loc), 0x10, ...u32(imports.indexOf('record_get')), ...set(top(-1)));
                    break;
                }
                case 'call': {
                    const count = ins.argumentTypes.length, base = top(-count);
                    if (fast?.arrayGets.has(i)) {
                        hot(7);
                        code.push(...get(fastIndex), 0x41, 3, 0x74, 0x41, ...signedPositive(linear_buffer_1.LINEAR_BUFFER_DATA), 0x6a, 0x2b, 3, 0);
                    }
                    else if (fast?.leaves.has(i)) {
                        hot(8);
                        inlineLeaf(fast.leaves.get(i), base);
                    }
                    else if (ins.name === 'print')
                        code.push(...get(base), ...position(ins.loc), 0x10, ...u32(ins.argumentTypes[0] === 'bool' ? 7 : ins.argumentTypes[0] === 'string' ? 8 : 6));
                    else if (wideLinearBuffer && ['f64_array_get', 'f64_array_length', 'f64_array_set'].includes(ins.name)) {
                        // Two disjoint fixed slots, active only on trusted, quiet scoped
                        // input and the first guest allocation. Each operation validates
                        // handle and integral bounds; otherwise the original host import
                        // supplies the precise source-located error/polling behavior.
                        const index = base + 1, valueGuard = ins.name !== 'f64_array_length', write = ins.name === 'f64_array_set', pos = position(ins.loc);
                        hot(write ? 9 : valueGuard ? 2 : 5);
                        const read32 = (offset) => [0x41, ...signedPositive(offset), 0x28, 2, 0];
                        const address = (offset) => [...get(index), 0xab, 0x41, 3, 0x74, 0x41, ...signedPositive(offset), 0x6a];
                        // A single cheap outer branch makes active/oversized/unscoped
                        // calls go straight to the original imports, with no index tests.
                        code.push(0x02, F64, ...read32(linear_buffer_1.LINEAR_BUFFER_ACTIVE), 0x04, 0x40);
                        for (const [handle, flag, length, data, encoded] of [
                            [0, linear_buffer_1.LINEAR_BUFFER_ACTIVE, linear_buffer_1.LINEAR_BUFFER_LENGTH, linear_buffer_1.LINEAR_BUFFER_DATA, 0],
                            [1, linear_buffer_1.WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE, linear_buffer_1.WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE, linear_buffer_1.WIDE_LINEAR_OUTPUT_DATA, 1],
                        ]) {
                            const len = [...read32(length), ...(encoded ? [0x41, 1, 0x6b] : []), 0xb8];
                            code.push(...get(base), 0x44, ...f64(handle), 0x61);
                            if (encoded)
                                code.push(...read32(flag), 0x45, 0x45, 0x71);
                            if (valueGuard)
                                code.push(...get(index), 0x44, ...f64(0), 0x66, 0x71, ...get(index), ...len, 0x63, 0x71, ...get(index), ...get(index), 0x9d, 0x61, 0x71);
                            code.push(0x04, 0x40);
                            if (write)
                                code.push(...address(data), ...get(base + 2), 0x39, 3, 0, ...get(base + 2));
                            else if (valueGuard)
                                code.push(...address(data), 0x2b, 3, 0);
                            else
                                code.push(...len);
                            code.push(0x0c, 2, 0x0b); // return f64 from block on checked success
                        }
                        code.push(0x0b);
                        for (let n = 0; n < count; n++)
                            code.push(...get(base + n));
                        code.push(...pos, 0x10, ...u32(imports.indexOf(ins.name)), 0x0b);
                    }
                    else if (linearBuffer && (ins.name === 'f64_array_get' || ins.name === 'f64_array_length')) {
                        // Only the scoped incoming array owns this page slot. Runtime sets
                        // the active flag only after a validated private snapshot, and
                        // never for interruptible invocations. All guest alias writes still
                        // use the original host set, on the very same backing view.
                        const index = base + 1, valueGuard = ins.name === 'f64_array_get', pos = position(ins.loc);
                        hot(valueGuard ? 2 : 5);
                        const length = [0x41, ...signedPositive(linear_buffer_1.LINEAR_BUFFER_LENGTH), 0x28, 2, 0, 0xb8];
                        code.push(...get(base), 0x44, ...f64(0), 0x61, 0x41, ...signedPositive(linear_buffer_1.LINEAR_BUFFER_ACTIVE), 0x28, 2, 0, 0x71);
                        if (valueGuard) {
                            // Exact original bounds, including integral index, before
                            // conversion/address arithmetic. On any failure use original
                            // import, which reports the source location and true length.
                            code.push(...get(index), 0x44, ...f64(0), 0x66, 0x71, ...get(index), ...length, 0x63, 0x71, ...get(index), ...get(index), 0x9d, 0x61, 0x71);
                        }
                        code.push(0x04, F64);
                        if (valueGuard)
                            code.push(...get(index), 0xab, 0x41, 3, 0x74, 0x41, ...signedPositive(linear_buffer_1.LINEAR_BUFFER_DATA), 0x6a, 0x2b, 3, 0);
                        else
                            code.push(...length);
                        code.push(0x05);
                        for (let n = 0; n < count; n++)
                            code.push(...get(base + n));
                        code.push(...pos, 0x10, ...u32(imports.indexOf(ins.name)), 0x0b);
                    }
                    else if (['f64_array_new', 'f64_array_length', 'f64_array_get', 'f64_array_set'].includes(ins.name)) {
                        for (let n = 0; n < count; n++)
                            code.push(...get(base + n));
                        code.push(...position(ins.loc), 0x10, ...u32(imports.indexOf(ins.name)));
                    }
                    else if (ins.name === 'int_array_new' || ins.name === 'int_array_length')
                        code.push(...get(base), ...position(ins.loc), 0x10, ...u32(ins.name === 'int_array_new' ? 20 : 21));
                    else if (ins.name === 'int_array_get')
                        code.push(...get(base), ...get(base + 1), ...position(ins.loc), 0x10, ...u32(22));
                    else if (ins.name === 'int_array_set')
                        code.push(...get(base), ...get(base + 1), ...get(base + 2), ...position(ins.loc), 0x10, ...u32(23));
                    else if (ins.name === 'string_length')
                        code.push(...get(base), ...position(ins.loc), 0x10, ...u32(18));
                    else if (ins.name === 'string_slice')
                        code.push(...get(base), ...get(base + 1), ...get(base + 2), ...position(ins.loc), 0x10, ...u32(19));
                    else if (ins.name === 'text::find')
                        code.push(...get(base), ...get(base + 1), ...position(ins.loc), 0x10, ...u32(imports.indexOf('text_find_v1')));
                    else if ((0, compiler_1.isMapCall)(ins.name)) {
                        if (ins.name.startsWith('map::new<')) {
                            const id = recordIds.get(ins.name.slice(9, -1));
                            if (id === undefined)
                                unsupported(ins);
                            code.push(0x41, ...signedPositive(id), ...position(ins.loc), 0x10, ...u32(imports.indexOf('map_new_v1')));
                        }
                        else {
                            const builtin = { 'map::len': 'map_length_v1', 'map::index': 'map_index_v1', 'map::has': 'map_has_v1', 'map::get': 'map_get_v1', 'map::set': 'map_set_v1', 'map::get_at': 'map_get_at_v1', 'map::set_at': 'map_set_at_v1', 'map::key_at': 'map_key_at_v1' };
                            for (let n = 0; n < count; n++)
                                code.push(...get(base + n));
                            code.push(...position(ins.loc), 0x10, ...u32(imports.indexOf(builtin[ins.name])));
                        }
                    }
                    else if ((0, compiler_1.isVectorCall)(ins.name)) {
                        if (ins.name.startsWith('vec::new<')) {
                            const id = recordIds.get(ins.name.slice(9, -1));
                            if (id === undefined)
                                unsupported(ins);
                            code.push(...(count ? [...get(base)] : [0x44, ...f64(0)]), 0x41, ...signedPositive(id), ...position(ins.loc), 0x10, ...u32(imports.indexOf('vec_new_v1')));
                        }
                        else {
                            const builtin = { 'vec::len': 'vec_length_v1', 'vec::get': 'vec_get_v1', 'vec::set': 'vec_set_v1', 'vec::push': 'vec_push_v1', 'vec::pop': 'vec_pop_v1' };
                            for (let n = 0; n < count; n++)
                                code.push(...get(base + n));
                            code.push(...position(ins.loc), 0x10, ...u32(imports.indexOf(builtin[ins.name])));
                        }
                    }
                    else if (ins.name === 'io::arg_count')
                        code.push(...position(ins.loc), 0x10, ...u32(imports.indexOf('arg_count_v1')));
                    else if (ins.name === 'io::arg')
                        code.push(...get(base), ...position(ins.loc), 0x10, ...u32(imports.indexOf('arg_v1')));
                    else if (ins.name === 'io::has_line')
                        code.push(...position(ins.loc), 0x10, ...u32(imports.indexOf('has_line_v1')));
                    else if (ins.name === 'read_line')
                        code.push(...position(ins.loc), 0x10, ...u32(11));
                    else if (ins.name === 'is_int' || ins.name === 'parse_int' || ins.name === 'to_string')
                        code.push(...get(base), ...position(ins.loc), 0x10, ...u32(ins.name === 'is_int' ? 17 : ins.name === 'parse_int' ? 14 : ins.argumentTypes[0] === 'bool' ? 16 : 15));
                    else if (['to_f64', 'to_int', 'sqrt', 'is_finite'].includes(ins.name)) {
                        const builtin = { to_f64: 'f64_from_int', to_int: 'f64_to_int', sqrt: 'f64_sqrt', is_finite: 'f64_is_finite' };
                        code.push(...get(base), ...position(ins.loc), 0x10, ...u32(imports.indexOf(builtin[ins.name])));
                    }
                    else {
                        const pos = position(ins.loc);
                        if (inlineDepth) {
                            hot(3);
                            // Exact source-call depth, including root at one. Use the same
                            // limit and source location as the trusted JS enter import;
                            // original enter/exit never poll or charge source fuel.
                            const address = [0x41, ...signedPositive(linear_buffer_1.INLINE_DEPTH_OFFSET)], load = [...address, 0x28, 2, 0];
                            code.push(...load, 0x45, ...load, 0x41, ...signedPositive(limits_1.MAX_CALL_DEPTH), 0x4f, 0x72, 0x04, 0x40, ...pos, 0x10, ...u32(imports.indexOf('depth_exhausted_v1')), 0x00, 0x0b, ...address, ...load, 0x41, 1, 0x6a, 0x36, 2, 0);
                        }
                        else
                            code.push(...pos, 0x10, ...u32(12));
                        for (let n = 0; n < count; n++)
                            code.push(...get(base + n));
                        code.push(0x10, ...u32(functionIndices.get(ins.name)));
                        if (inlineDepth) {
                            const address = [0x41, ...signedPositive(linear_buffer_1.INLINE_DEPTH_OFFSET)];
                            code.push(...address, ...address, 0x28, 2, 0, 0x41, 1, 0x6b, 0x36, 2, 0);
                        }
                        else
                            code.push(0x10, ...u32(13));
                    }
                    code.push(...set(base));
                    break;
                }
                case 'jump':
                    if (!dispatch)
                        throw new Error('Unstructured jump in region');
                    code.push(...setPc(target(ins.label)));
                    explicitNext = true;
                    break;
                case 'jump_if_false':
                case 'jump_if_true': {
                    if (!dispatch)
                        throw new Error('Unstructured branch in region');
                    code.push(...get(top(-1)), 0x44, ...f64(0), ins.op === 'jump_if_false' ? 0x61 : 0x62, 0x04, 0x40, ...setPc(target(ins.label)), 0x05, ...setPc(i + 1), 0x0b);
                    explicitNext = true;
                    break;
                }
            }
            if (dispatch) {
                if (!explicitNext)
                    code.push(...setPc(i + 1));
                else
                    code.push(0x0c, 0x01); // jump: restart dispatch at target pc
                code.push(0x0b); // sequential instruction falls through to the next pc check
            }
        }
        function emitCheckedLoop(node) {
            const h = heights.get(node.branch);
            if (h === undefined)
                throw new Error('Missing structured loop condition height');
            code.push(0x02, 0x40, 0x03, 0x40);
            emitPlan(node.condition);
            code.push(...get(stackBase + h - 1), 0x44, ...f64(0), 0x61, 0x0d, 0x01);
            emitPlan(node.body);
            code.push(0x0c, 0x00, 0x0b, 0x0b);
        }
        function emitProvenLoop(node, proof) {
            const i = get(proof.indexSlot), n = get(proof.boundSlot), a = get(proof.arraySlot);
            const load32 = (offset) => [0x41, ...signedPositive(offset), 0x28, 2, 0];
            const fuelLoad = [0x41, 8, 0x29, 3, 0];
            // No original locals, memory or fuel changed before ALL guards. Numeric
            // guards are safe comparisons even when inactive/invalid; conversion is
            // inside the guard. If it fails, execute original loop at original step.
            code.push(0x02, 0x40, ...load32(0), ...load32(linear_buffer_1.LINEAR_BUFFER_ACTIVE), 0x71, ...a, 0x44, ...f64(0), 0x61, 0x71, ...i, 0x44, ...f64(0), 0x66, 0x71, ...i, ...n, 0x63, 0x71, ...n, ...load32(linear_buffer_1.LINEAR_BUFFER_LENGTH), 0xb8, 0x65, 0x71, ...load32(linear_buffer_1.LINEAR_BUFFER_LENGTH), 0x41, ...signedPositive(wideLinearBuffer ? linear_buffer_1.WIDE_LINEAR_INPUT_CAPACITY : linear_buffer_1.LINEAR_BUFFER_CAPACITY), 0x4d, 0x71, ...i, ...i, 0x9d, 0x61, 0x71, ...n, ...n, 0x9d, 0x61, 0x71);
            if (proof.leaves.size)
                code.push(...load32(linear_buffer_1.INLINE_DEPTH_OFFSET), 0x41, 0, 0x4b, 0x71, ...load32(linear_buffer_1.INLINE_DEPTH_OFFSET), 0x41, ...signedPositive(limits_1.MAX_CALL_DEPTH), 0x49, 0x71);
            code.push(0x04, 0x40, ...i, 0xab, ...set(fastIndex), ...n, 0xab, ...set(fastBound), ...get(fastBound), ...get(fastIndex), 0x6b, 0xad, 0x42, ...signedPositive(proof.iterationCost), 0x7e, 0x42, ...signedPositive(proof.exitCost), 0x7c, ...set(fastFuel));
            // Enough i64 fuel for every iteration including pure leaf steps and the
            // final false condition. If not enough, preserve exact failure priority
            // and source location by running the original loop without any debit.
            code.push(...fuelLoad, ...get(fastFuel), 0x5a, 0x04, 0x40, 0x41, 8, ...fuelLoad, ...get(fastFuel), 0x7d, 0x37, 3, 0);
            hot(6);
            code.push(0x03, 0x40);
            for (const index of proof.body)
                emitOne(index, false, proof);
            code.push(...get(fastIndex), 0x41, 1, 0x6a, ...set(fastIndex), ...get(fastIndex), ...get(fastBound), 0x49, 0x0d, 0x00, 0x0b, ...get(fastIndex), 0xb8, ...set(proof.indexSlot), 0x0c, 0x02, 0x0b, 0x0b);
            // Outer block skipped only on proven success; all other paths retain
            // original source locals, fuel, callbacks, checked errors and polling.
            emitCheckedLoop(node);
            code.push(0x0b);
        }
        function emitPlan(nodes) {
            for (const node of nodes) {
                if (node.kind === 'instruction') {
                    emitOne(node.index, false);
                    continue;
                }
                if (node.kind === 'if') {
                    const h = heights.get(node.branch);
                    if (h === undefined)
                        continue;
                    const op = main.code[node.branch].op;
                    code.push(...get(stackBase + h - 1), 0x44, ...f64(0), op === 'jump_if_false' ? 0x62 : 0x61, 0x04, 0x40);
                    emitPlan(node.yes);
                    code.push(0x05);
                    emitPlan(node.no);
                    code.push(0x0b);
                    continue;
                }
                if (!heights.has(node.start))
                    continue;
                const proof = proven.get(node.start);
                if (proof)
                    emitProvenLoop(node, proof);
                else
                    emitCheckedLoop(node);
            }
        }
        if (plan) {
            emitPlan(plan);
            code.push(0x00, 0x0b); // impossible checked tail, end function
        }
        else {
            code.push(0x03, 0x40); // loop
            for (let i = 0; i < main.code.length; i++)
                emitOne(i, true);
            code.push(0x00, 0x0b, 0x00, 0x0b); // impossible pc, end loop, unreachable, end function
        }
        const f64Count = main.locals.length - main.params.length + maxStack + Number(inlineArithmetic);
        const localDecl = vec([...(f64Count ? [[...u32(f64Count), F64]] : []), ...(plan ? [] : [[...u32(1), I32]]), ...(proven.size ? [[...u32(2), I32], [...u32(1), I64]] : [])]);
        return [...localDecl, ...code];
    }
    const signatureTypes = [type([F64, F64, I32], [F64]), type([F64, I32], [F64]), type([I32], [F64]), type([I32], []), type([], []), type([F64, F64, F64, I32], [F64])];
    const recordTypes = [];
    if (records.length) {
        recordTypes.push(signatureTypes.length);
        signatureTypes.push(type([F64, I32, I32, I32], [F64]));
        for (const n of counts) {
            recordTypes.push(signatureTypes.length);
            signatureTypes.push(type([...Array(n).fill(F64), I32, I32], [F64]));
        }
    }
    const enumTypes = [];
    if (enums.length) {
        for (const parameters of [[I32, I32, I32], [F64, I32, I32, I32], [F64, I32, I32], [F64, I32, I32, I32]]) {
            enumTypes.push(signatureTypes.length);
            signatureTypes.push(type(parameters, [F64]));
        }
    }
    const vecCtorType = signatureTypes.length;
    if (vector)
        signatureTypes.push(type([F64, I32, I32], [F64]));
    const mapCtorType = signatureTypes.length;
    if (map)
        signatureTypes.push(type([I32, I32], [F64]));
    const functionTypes = program.functions.map(fn => { const idx = signatureTypes.length; signatureTypes.push(type(fn.params.map(() => F64), [F64])); return idx; });
    const types = section(1, vec(signatureTypes));
    const importTypes = [0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 2, 3, 4, 1, 1, 1, 1, 1, 5, 1, 1, 0, 5, 3, ...(usesFloat ? [0, 1, 1, 1, 1] : []), ...(usesF64Array ? [1, 1, 0, 5] : []), ...recordTypes, ...enumTypes, ...(lookahead ? [2] : []), ...(find ? [0] : []), ...(vector ? [vecCtorType, 1, 0, 5, 0, 1] : []), ...(map ? [mapCtorType, 1, 0, 0, 0, 5, 0, 5, 0] : []), ...(argv ? [2, 1] : []), ...(options.countDispatch ? [4] : []), ...(inlineMeter ? [3] : []), ...(inlineDepth ? [3] : []), ...(options.countHot ? [3] : [])];
    const imported = section(2, vec(imports.map((n, i) => [...name('vibe'), ...name(n), 0x00, ...u32(importTypes[i])])));
    const funcs = section(3, vec(functionTypes.map(idx => u32(idx))));
    const pages = wideLinearBuffer ? linear_buffer_1.WIDE_LINEAR_MEMORY_PAGES : 1;
    const memory = (inlineMeter || linearBuffer || inlineDepth) ? section(5, vec([[0x01, ...u32(pages), ...u32(pages)]])) : [];
    const exports = section(7, vec([[...name('main'), 0x00, ...u32(functionIndices.get('main'))], ...program.functions.map(fn => [...name(`vibe_${fn.name}`), 0x00, ...u32(functionIndices.get(fn.name))]), ...(inlineMeter ? [[...name('vibe_meter'), 0x02, ...u32(0)]] : []), ...(linearBuffer ? [[...name('vibe_buffer'), 0x02, ...u32(0)]] : []), ...(inlineDepth ? [[...name('vibe_depth'), 0x02, ...u32(0)]] : [])]));
    const bodies = section(10, vec(program.functions.map(fn => { const body = emitFunction(fn); return [...u32(body.length), ...body]; })));
    return { bytes: Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0, ...types, ...imported, ...funcs, ...memory, ...exports, ...bodies]), locations, strings, functions: program.functions.map(fn => ({ name: fn.name, params: fn.params, result: fn.result, ...(fn.params.includes('f64_array') ? { entry: fn.loc } : {}) })), ...(records.length ? { records: records.map(d => ({ name: d.name, fields: d.fields.map(f => f.type) })) } : {}), ...(enums.length ? { enums: enums.map(d => ({ name: d.name, variants: d.variants.map(v => ({ name: v.name, ...(v.payload !== undefined ? { payload: v.payload } : {}) })) })) } : {}), ...(control === 'structured' ? { controlFlow: flowReport } : {}), ...(inlineMeter ? { inlineMeter: true } : {}), ...(linearBuffer ? { linearBuffer: true } : {}), ...(wideLinearBuffer ? { wideLinearBuffer: true } : {}), ...(inlineDepth ? { inlineDepth: true } : {}), ...(loop === 'proved' ? { provenLoops: loopReport } : {}) };
}
var host_1 = require("./host");
Object.defineProperty(exports, "createWasmRuntime", { enumerable: true, get: function () { return host_1.createWasmRuntime; } });
Object.defineProperty(exports, "runWasm", { enumerable: true, get: function () { return host_1.runWasm; } });
