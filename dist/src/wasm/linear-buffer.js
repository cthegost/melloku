"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WIDE_LINEAR_OUTPUT_CAPACITY = exports.WIDE_LINEAR_INPUT_CAPACITY = exports.WIDE_LINEAR_OUTPUT_DATA = exports.WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE = exports.WIDE_LINEAR_MEMORY_BYTES = exports.WIDE_LINEAR_MEMORY_PAGES = exports.LINEAR_BUFFER_CAPACITY = exports.LINEAR_BUFFER_DATA = exports.INLINE_DEPTH_OFFSET = exports.LINEAR_BUFFER_LENGTH = exports.LINEAR_BUFFER_ACTIVE = exports.LINEAR_BUFFER_PAGE_BYTES = void 0;
// Shared trusted compiler/host layout of one fixed, unshared WASM page.
// Meter header 0..15; buffer flags 16..23; optional call depth 24..27.
// The opt-in input buffer starts at byte 32.
exports.LINEAR_BUFFER_PAGE_BYTES = 65536;
exports.LINEAR_BUFFER_ACTIVE = 16;
exports.LINEAR_BUFFER_LENGTH = 20;
exports.INLINE_DEPTH_OFFSET = 24;
exports.LINEAR_BUFFER_DATA = 32;
exports.LINEAR_BUFFER_CAPACITY = (exports.LINEAR_BUFFER_PAGE_BYTES - exports.LINEAR_BUFFER_DATA) / 8;
// Optional fixed six-page arena. Preserve the old header/data offsets so
// metering, depth and read-only loop proof still refer to the same fields.
// First five pages hold only scoped input handle 0; last page holds at
// most one guest allocation (handle 1). No guest pointers or memory.grow.
exports.WIDE_LINEAR_MEMORY_PAGES = 6;
exports.WIDE_LINEAR_MEMORY_BYTES = exports.WIDE_LINEAR_MEMORY_PAGES * exports.LINEAR_BUFFER_PAGE_BYTES;
exports.WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE = 28;
exports.WIDE_LINEAR_OUTPUT_DATA = (exports.WIDE_LINEAR_MEMORY_PAGES - 1) * exports.LINEAR_BUFFER_PAGE_BYTES;
exports.WIDE_LINEAR_INPUT_CAPACITY = (exports.WIDE_LINEAR_OUTPUT_DATA - exports.LINEAR_BUFFER_DATA) / 8;
exports.WIDE_LINEAR_OUTPUT_CAPACITY = exports.LINEAR_BUFFER_PAGE_BYTES / 8;
