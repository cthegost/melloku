"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LINEAR_BUFFER_CAPACITY = exports.LINEAR_BUFFER_DATA = exports.INLINE_DEPTH_OFFSET = exports.LINEAR_BUFFER_LENGTH = exports.LINEAR_BUFFER_ACTIVE = exports.LINEAR_BUFFER_PAGE_BYTES = void 0;
// Shared trusted compiler/host layout of one fixed, unshared WASM page.
// Meter header 0..15; buffer flags 16..23; optional call depth 24..27.
// The opt-in input buffer starts at byte 32.
exports.LINEAR_BUFFER_PAGE_BYTES = 65536;
exports.LINEAR_BUFFER_ACTIVE = 16;
exports.LINEAR_BUFFER_LENGTH = 20;
exports.INLINE_DEPTH_OFFSET = 24;
exports.LINEAR_BUFFER_DATA = 32;
exports.LINEAR_BUFFER_CAPACITY = (exports.LINEAR_BUFFER_PAGE_BYTES - exports.LINEAR_BUFFER_DATA) / 8;
