"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeRecord = void 0;
const diagnostics_1 = require("../compiler/diagnostics");
// Immutable nominal records, possibly containing other immutable values. A reference can be shared internally
// precisely because no guest operation can mutate a field. Charge logical
// payload before copying, not at each read/assignment of the immutable value.
class VibeRecord {
    nominal;
    fields;
    constructor(nominal, values, loc, budget) {
        this.nominal = nominal;
        if (values.length < 1 || values.length > 32)
            throw new diagnostics_1.VibeError(loc, 'Invalid record constructor arguments');
        budget.check(loc);
        budget.reserve(16 + 8 * values.length, loc);
        this.fields = Object.freeze([...values]);
        Object.freeze(this);
        budget.check(loc);
    }
    isNominal(name) { return name === this.nominal; }
    get(name, index, loc) {
        if (name !== this.nominal || !Number.isSafeInteger(index) || index < 0 || index >= this.fields.length)
            throw new diagnostics_1.VibeError(loc, 'Invalid record access');
        return this.fields[index];
    }
}
exports.VibeRecord = VibeRecord;
