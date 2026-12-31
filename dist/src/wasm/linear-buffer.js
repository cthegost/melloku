"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LINEAR_BUFFER_CAPACITY = exports.LINEAR_BUFFER_DATA = exports.LINEAR_BUFFER_LENGTH = exports.LINEAR_BUFFER_ACTIVE = exports.LINEAR_BUFFER_PAGE_BYTES = void 0;
// Shared trusted compiler/host layout of one fixed, unshared WASM page.
// Meter header remains 0..15. This opt-in input buffer starts at byte 32.
exports.LINEAR_BUFFER_PAGE_BYTES = 65536;
exports.LINEAR_BUFFER_ACTIVE = 16;
exports.LINEAR_BUFFER_LENGTH = 20;
exports.LINEAR_BUFFER_DATA = 32;
exports.LINEAR_BUFFER_CAPACITY = (exports.LINEAR_BUFFER_PAGE_BYTES - exports.LINEAR_BUFFER_DATA) / 8;
