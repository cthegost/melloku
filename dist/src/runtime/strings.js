"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stringLength = stringLength;
exports.stringSlice = stringSlice;
exports.stringFind = stringFind;
const diagnostics_1 = require("../compiler/diagnostics");
// VIBE strings are Unicode scalar sequences, not UTF-16 code units.
function stringLength(value) { let count = 0; for (const _point of value)
    count++; return count; }
function stringSlice(value, start, end, loc, budget) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > value.length)
        throw new diagnostics_1.VibeError(loc, 'String slice indices out of bounds');
    let scalar = 0, offset = 0, begin = 0;
    while (scalar < end && offset < value.length) {
        if (scalar === start)
            begin = offset;
        offset += value.codePointAt(offset) > 0xffff ? 2 : 1;
        scalar++;
    }
    if (scalar !== end)
        throw new diagnostics_1.VibeError(loc, 'String slice indices out of bounds');
    if (start === end)
        begin = offset;
    budget?.string(offset - begin, loc);
    return value.slice(begin, offset);
}
// Return the first match as a scalar index, compatible with string_slice.
function stringFind(text, needle) {
    const offset = text.indexOf(needle);
    if (offset <= 0)
        return offset;
    let count = 0;
    for (let i = 0; i < offset; count++)
        i += text.codePointAt(i) > 0xffff ? 2 : 1;
    return count;
}
