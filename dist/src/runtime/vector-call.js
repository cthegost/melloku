"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.callVector = callVector;
const diagnostics_1 = require("../compiler/diagnostics");
const record_1 = require("./record");
const record_vector_1 = require("./record-vector");
// Shared operations for the AST and IR runtimes. Only trusted checked AST/IR
// can reach this path; preserve type/handle checks at the runtime boundary too.
function callVector(name, args, loc, budget) {
    if (name.startsWith('vec::new<')) {
        const cap = args[0] ?? 0;
        if (args.length > 1 || typeof cap !== 'number')
            throw new diagnostics_1.VibeError(loc, 'Invalid vector constructor arguments');
        return new record_vector_1.VibeRecordVector(name.slice(9, -1), cap, loc, budget);
    }
    const v = args[0];
    if (!(v instanceof record_vector_1.VibeRecordVector))
        throw new diagnostics_1.VibeError(loc, 'Invalid vector access');
    if (name === 'vec::len' && args.length === 1)
        return v.length(loc, budget);
    if (name === 'vec::pop' && args.length === 1)
        return v.pop(loc, budget);
    if (name === 'vec::get' && args.length === 2 && typeof args[1] === 'number')
        return v.get(args[1], loc, budget);
    if (name === 'vec::push' && args.length === 2 && args[1] instanceof record_1.VibeRecord) {
        (0, record_vector_1.vectorValue)(v, args[1], loc);
        return v.push(args[1], loc, budget);
    }
    if (name === 'vec::set' && args.length === 3 && typeof args[1] === 'number' && args[2] instanceof record_1.VibeRecord) {
        (0, record_vector_1.vectorValue)(v, args[2], loc);
        return v.set(args[1], args[2], loc, budget);
    }
    throw new diagnostics_1.VibeError(loc, 'Invalid vector operation arguments');
}
