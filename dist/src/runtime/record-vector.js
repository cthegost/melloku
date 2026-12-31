"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeRecordVector = exports.MAX_RECORD_VECTOR_LENGTH = void 0;
exports.vectorValue = vectorValue;
const diagnostics_1 = require("../compiler/diagnostics");
// The vector owns mutable slots, not the immutable records stored in them.
// Every newly reserved capacity is charged once; reclaimed slots never refund
// the invocation's allocation budget. The platform heap is not the meter.
exports.MAX_RECORD_VECTOR_LENGTH = 1_000_000;
class VibeRecordVector {
    nominal;
    items;
    size = 0;
    constructor(nominal, capacity, loc, budget) {
        this.nominal = nominal;
        if (!Number.isSafeInteger(capacity) || capacity < 0 || capacity > exports.MAX_RECORD_VECTOR_LENGTH)
            throw new diagnostics_1.VibeError(loc, `Vector capacity must be between 0 and ${exports.MAX_RECORD_VECTOR_LENGTH}`);
        budget.check(loc);
        budget.reserve(16 + 8 * capacity, loc);
        this.items = new Array(capacity).fill(undefined);
        budget.check(loc);
    }
    length(loc, budget) { budget.check(loc); return this.size; }
    index(i, loc) {
        if (!Number.isSafeInteger(i) || i < 0 || i >= this.size)
            throw new diagnostics_1.VibeError(loc, `Vector index ${i} out of bounds (length ${this.size})`);
        return i;
    }
    get(index, loc, budget) {
        budget.check(loc);
        return this.items[this.index(index, loc)];
    }
    set(index, value, loc, budget) {
        budget.check(loc);
        this.items[this.index(index, loc)] = value;
        budget.check(loc);
        return value;
    }
    push(value, loc, budget) {
        budget.check(loc);
        if (this.size === exports.MAX_RECORD_VECTOR_LENGTH)
            throw new diagnostics_1.VibeError(loc, 'Vector length limit exceeded');
        if (this.size === this.items.length) {
            const capacity = Math.min(exports.MAX_RECORD_VECTOR_LENGTH, Math.max(4, this.size * 2));
            budget.reserve(capacity * 8, loc);
            const next = new Array(capacity).fill(undefined);
            for (let i = 0; i < this.size; i++) {
                if ((i & 4095) === 0)
                    budget.check(loc);
                next[i] = this.items[i];
            }
            budget.check(loc);
            this.items = next;
        }
        this.items[this.size++] = value;
        budget.check(loc);
        return this.size;
    }
    pop(loc, budget) {
        budget.check(loc);
        if (this.size === 0)
            throw new diagnostics_1.VibeError(loc, 'Cannot pop an empty vector');
        const value = this.items[--this.size];
        this.items[this.size] = undefined;
        budget.check(loc);
        return value;
    }
}
exports.VibeRecordVector = VibeRecordVector;
function vectorValue(vector, value, loc) {
    if (!value || !value.isNominal(vector.nominal))
        throw new diagnostics_1.VibeError(loc, 'Invalid vector element type');
}
