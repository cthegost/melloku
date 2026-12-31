"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.floatToInteger = floatToInteger;
exports.isInteger = isInteger;
exports.parseInteger = parseInteger;
const diagnostics_1 = require("../compiler/diagnostics");
// One implementation defines the acceptance criteria for validation and parsing.
function parse(text) {
    const negative = text.startsWith('-');
    const digits = negative ? text.slice(1) : text;
    if (digits.length === 0 || /[^0-9]/.test(digits))
        return { ok: false, reason: 'Invalid integer format' };
    const magnitude = digits.replace(/^0+/, '') || '0';
    const max = '9007199254740991';
    if (magnitude.length > max.length || (magnitude.length === max.length && magnitude > max))
        return { ok: false, reason: 'Integer out of range' };
    const value = Number(magnitude);
    return { ok: true, value: negative && value !== 0 ? -value : value };
}
// IEEE f64 -> checked safe int. Truncate toward zero, never wrap/saturate.
function floatToInteger(value, loc) {
    const truncated = Math.trunc(value);
    if (!Number.isSafeInteger(truncated))
        throw new diagnostics_1.VibeError(loc, 'f64 to int out of range');
    return truncated === 0 ? 0 : truncated;
}
function isInteger(text) { return parse(text).ok; }
function parseInteger(text, loc) {
    const result = parse(text);
    if (!result.ok)
        throw new diagnostics_1.VibeError(loc, result.reason);
    return result.value;
}
