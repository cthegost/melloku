"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeError = void 0;
class VibeError extends Error {
    location;
    constructor(location, message) {
        super(`${location.file}:${location.line}:${location.column}: ${message}`);
        this.location = location;
        this.name = 'VibeError';
    }
}
exports.VibeError = VibeError;
