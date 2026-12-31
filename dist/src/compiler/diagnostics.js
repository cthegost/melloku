"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeError = void 0;
class VibeError extends Error {
    location;
    detail;
    code;
    constructor(location, detail, code = 'MK_SOURCE') {
        super(`${location.file}:${location.line}:${location.column}: ${detail}`);
        this.location = location;
        this.detail = detail;
        this.code = code;
        this.name = 'VibeError';
    }
}
exports.VibeError = VibeError;
