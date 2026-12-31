"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeF64Array = exports.MAX_F64_ARRAY_LENGTH = void 0;
const diagnostics_1 = require("../compiler/diagnostics");
exports.MAX_F64_ARRAY_LENGTH = 1_000_000;
class VibeF64Array {
    values;
    constructor(length, loc, budget, input, ownedStorage) {
        if (!Number.isSafeInteger(length) || length < 0 || length > exports.MAX_F64_ARRAY_LENGTH)
            throw new diagnostics_1.VibeError(loc, `f64_array length must be between 0 and ${exports.MAX_F64_ARRAY_LENGTH}`);
        if (input && (input.length !== length || !(input instanceof Float64Array) ||
            (typeof SharedArrayBuffer !== 'undefined' && input.buffer instanceof SharedArrayBuffer)))
            throw new diagnostics_1.VibeError(loc, 'Invalid f64_array input buffer');
        // Internal WASM host optimization: the caller supplies an exclusively
        // owned unshared view, not the public input (which is still copied).
        if (ownedStorage && (!input || !(ownedStorage instanceof Float64Array) || ownedStorage.length !== length ||
            ownedStorage.buffer === input.buffer || (typeof SharedArrayBuffer !== 'undefined' && ownedStorage.buffer instanceof SharedArrayBuffer)))
            throw new diagnostics_1.VibeError(loc, 'Invalid private f64_array backing');
        budget.check(loc);
        budget.reserve(16 + length * 8, loc);
        // One dense private buffer; shared inputs are never accepted.
        if (ownedStorage) {
            ownedStorage.set(input);
            this.values = ownedStorage;
        }
        else
            this.values = input ? new Float64Array(input) : new Float64Array(length);
        budget.check(loc);
    }
    length() { return this.values.length; }
    index(index, loc) {
        if (!Number.isSafeInteger(index) || index < 0 || index >= this.values.length)
            throw new diagnostics_1.VibeError(loc, `Array index ${index} out of bounds (length ${this.values.length})`);
        return index;
    }
    get(index, loc) { return this.values[this.index(index, loc)]; }
    set(index, value, loc) {
        const i = this.index(index, loc);
        if (typeof value !== 'number')
            throw new diagnostics_1.VibeError(loc, 'f64_array value must be a number');
        this.values[i] = value;
        return value;
    }
}
exports.VibeF64Array = VibeF64Array;
