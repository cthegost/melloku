"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeEnum = void 0;
const diagnostics_1 = require("../compiler/diagnostics");
// Nominal immutable tagged value, with at most one primitive payload.
// A same-layout variant of a different enum cannot be inspected as this enum.
class VibeEnum {
    nominal;
    index;
    count;
    payload;
    constructor(nominal, index, count, payload, loc, budget) {
        this.nominal = nominal;
        this.index = index;
        this.count = count;
        this.payload = payload;
        if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 1 || count > 32 || index < 0 || index >= count)
            throw new diagnostics_1.VibeError(loc, 'Invalid enum construction');
        budget.check(loc);
        budget.reserve(16 + (payload === undefined ? 0 : 8), loc);
        Object.freeze(this);
        budget.check(loc);
    }
    tag(name, loc) {
        if (name !== this.nominal || this.index < 0 || this.index >= this.count)
            throw new diagnostics_1.VibeError(loc, 'Invalid enum match');
        return this.index;
    }
    get(name, tag, loc) {
        if (this.tag(name, loc) !== tag || this.payload === undefined)
            throw new diagnostics_1.VibeError(loc, 'Invalid enum payload access');
        return this.payload;
    }
}
exports.VibeEnum = VibeEnum;
