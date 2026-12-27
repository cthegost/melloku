"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeIntArray = exports.MAX_INT_ARRAY_LENGTH = void 0;
const diagnostics_1 = require("../compiler/diagnostics");
// A fixed upper bound makes allocation failures deterministic across executors.
exports.MAX_INT_ARRAY_LENGTH = 1_000_000;
class VibeIntArray {
    values;
    constructor(length, loc, budget) {
        if (!Number.isSafeInteger(length) || length < 0 || length > exports.MAX_INT_ARRAY_LENGTH)
            throw new diagnostics_1.VibeError(loc, `Array length must be between 0 and ${exports.MAX_INT_ARRAY_LENGTH}`);
        budget?.reserve(16 + length * 8, loc);
        this.values = Array(length).fill(0);
    }
    length() { return this.values.length; }
    index(index, loc) { if (!Number.isSafeInteger(index) || index < 0 || index >= this.values.length)
        throw new diagnostics_1.VibeError(loc, `Array index ${index} out of bounds (length ${this.values.length})`); return index; }
    get(index, loc) { return this.values[this.index(index, loc)]; }
    set(index, value, loc) { const i = this.index(index, loc); if (!Number.isSafeInteger(value))
        throw new diagnostics_1.VibeError(loc, 'Array value must be an integer'); this.values[i] = value; return value; }
}
exports.VibeIntArray = VibeIntArray;
