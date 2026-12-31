"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.proveReadOnlyLoop = proveReadOnlyLoop;
const arith = new Set(['+', '-', '*', '/']);
const builtin = new Set(['print', 'read_line', 'io::has_line', 'io::arg_count', 'io::arg', 'text::find', 'is_int', 'parse_int', 'to_string', 'string_length', 'string_slice', 'int_array_new', 'int_array_length', 'int_array_get', 'int_array_set', 'f64_array_new', 'f64_array_length', 'f64_array_get', 'f64_array_set', 'to_f64', 'to_int', 'sqrt', 'is_finite']);
function flat(nodes) {
    const out = [];
    for (const node of nodes) {
        if (node.kind !== 'instruction' || out.length && node.index !== out[out.length - 1] + 1)
            return undefined;
        out.push(node.index);
    }
    return out;
}
function floatConst(i) {
    return i.op === 'const' && i.type === 'f64' && typeof i.value === 'number';
}
function floatBinary(i) {
    return i.op === 'binary' && i.operandType === 'f64' && i.resultType === 'f64' && arith.has(i.operator);
}
function floatUnary(i) {
    return i.op === 'unary' && i.operandType === 'f64' && i.operator === '-';
}
/** Conservative no-effect/no-trap expression leaf. No general inliner,
 * no calls, stores, conversion, control-flow or external effects. */
function pureLeaf(fn) {
    if (fn.result !== 'f64' || fn.params.length > 8 || fn.params.some(t => t !== 'f64') ||
        fn.locals.length !== fn.params.length || fn.locals.some(t => t !== 'f64') || fn.code.length < 2 || fn.code.length > 32)
        return false;
    let h = 0;
    for (let i = 0; i < fn.code.length; i++) {
        const ins = fn.code[i];
        if (ins.op === 'load' && Number.isInteger(ins.slot) && ins.slot >= 0 && ins.slot < fn.params.length)
            h++;
        else if (floatConst(ins))
            h++;
        else if (floatBinary(ins) && h >= 2)
            h--;
        else if (floatUnary(ins) && h >= 1) { }
        else if (ins.op === 'return' && i === fn.code.length - 1 && h === 1)
            return true;
        else
            return false;
    }
    return false;
}
function steps(fn, indices) {
    return indices.reduce((sum, i) => sum + Number(fn.steps[i] !== undefined), 0);
}
/** Recognize only one canonical increasing, bounded read-only reduction.
 * Correctness still depends on runtime guard: quiet; private handle zero;
 * integral 0 <= i < n <= actual buffer length <= capacity; room for every
 * leaf call; enough exact fuel for ALL iterations and terminal condition.
 * On any proof/guard failure original structured loop runs unchanged. */
function proveReadOnlyLoop(program, fn, node) {
    const cond = flat(node.condition), allBody = flat(node.body);
    if (!cond || cond.length !== 3 || !allBody || allBody.length < 7 || allBody.length > 128)
        return undefined;
    const [left, right, cmp] = cond.map(i => fn.code[i]);
    if (left?.op !== 'load' || right?.op !== 'load' || left.slot === right.slot ||
        fn.locals[left.slot] !== 'int' || fn.locals[right.slot] !== 'int' ||
        cmp?.op !== 'binary' || cmp.operator !== '<' || cmp.operandType !== 'int' || cmp.resultType !== 'bool')
        return undefined;
    const indexSlot = left.slot, boundSlot = right.slot;
    const [load, one, add, store] = allBody.slice(-4).map(i => fn.code[i]);
    if (load?.op !== 'load' || load.slot !== indexSlot || one?.op !== 'const' || one.type !== 'int' || one.value !== 1 ||
        add?.op !== 'binary' || add.operator !== '+' || add.operandType !== 'int' || add.resultType !== 'int' ||
        store?.op !== 'store' || store.slot !== indexSlot)
        return undefined;
    const body = allBody.slice(0, -4), skipLoads = new Set(), arrayGets = new Set(), leaves = new Map();
    let arraySlot, leafCost = 0;
    for (let j = 0; j < body.length; j++) {
        const i = body[j], ins = fn.code[i];
        if (ins.op !== 'call')
            continue;
        if (ins.name === 'f64_array_get') {
            if (j < 2 || ins.argumentTypes.length !== 2 || ins.argumentTypes[0] !== 'f64_array' || ins.argumentTypes[1] !== 'int' || ins.resultType !== 'f64')
                return undefined;
            const handle = fn.code[body[j - 2]], idx = fn.code[body[j - 1]];
            if (handle.op !== 'load' || fn.locals[handle.slot] !== 'f64_array' || idx.op !== 'load' || idx.slot !== indexSlot ||
                (arraySlot !== undefined && arraySlot !== handle.slot))
                return undefined;
            arraySlot = handle.slot;
            arrayGets.add(i);
            skipLoads.add(body[j - 2]);
            skipLoads.add(body[j - 1]);
        }
        else {
            if (builtin.has(ins.name))
                return undefined;
            const leaf = program.functions.find(f => f.name === ins.name);
            if (!leaf || !pureLeaf(leaf) || ins.resultType !== 'f64' || ins.argumentTypes.length !== leaf.params.length || ins.argumentTypes.some(t => t !== 'f64'))
                return undefined;
            leaves.set(i, leaf);
            leafCost += steps(leaf, leaf.code.map((_, k) => k));
        }
    }
    if (arraySlot === undefined || arrayGets.size === 0)
        return undefined;
    for (const i of body) {
        const ins = fn.code[i];
        if (ins.op === 'load' && (fn.locals[ins.slot] === 'f64' || skipLoads.has(i)))
            continue;
        if (ins.op === 'store' && fn.locals[ins.slot] === 'f64')
            continue;
        if (floatConst(ins) || floatBinary(ins) || floatUnary(ins) || ins.op === 'pop')
            continue;
        if (ins.op === 'call' && (arrayGets.has(i) || leaves.has(i)))
            continue;
        return undefined;
    }
    const exitCost = steps(fn, cond), iterationCost = exitCost + steps(fn, allBody) + leafCost;
    // Bound implementation size and exact unsigned arithmetic in the WASM guard.
    if (exitCost < 1 || exitCost > 16 || iterationCost < exitCost || iterationCost > 1024)
        return undefined;
    return { indexSlot, boundSlot, arraySlot, body, skipLoads, arrayGets, leaves, iterationCost, exitCost };
}
