// Shared trusted compiler/host layout of one fixed, unshared WASM page.
// Meter header 0..15; buffer flags 16..23; optional call depth 24..27.
// The opt-in input buffer starts at byte 32.
export const LINEAR_BUFFER_PAGE_BYTES=65536;
export const LINEAR_BUFFER_ACTIVE=16;
export const LINEAR_BUFFER_LENGTH=20;
export const INLINE_DEPTH_OFFSET=24;
export const LINEAR_BUFFER_DATA=32;
export const LINEAR_BUFFER_CAPACITY=(LINEAR_BUFFER_PAGE_BYTES-LINEAR_BUFFER_DATA)/8;

// Optional fixed six-page arena. Preserve the old header/data offsets so
// metering, depth and read-only loop proof still refer to the same fields.
// First five pages hold only scoped input handle 0; last page holds at
// most one guest allocation (handle 1). No guest pointers or memory.grow.
export const WIDE_LINEAR_MEMORY_PAGES=6;
export const WIDE_LINEAR_MEMORY_BYTES=WIDE_LINEAR_MEMORY_PAGES*LINEAR_BUFFER_PAGE_BYTES;
export const WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE=28;
export const WIDE_LINEAR_OUTPUT_DATA=(WIDE_LINEAR_MEMORY_PAGES-1)*LINEAR_BUFFER_PAGE_BYTES;
export const WIDE_LINEAR_INPUT_CAPACITY=(WIDE_LINEAR_OUTPUT_DATA-LINEAR_BUFFER_DATA)/8;
export const WIDE_LINEAR_OUTPUT_CAPACITY=LINEAR_BUFFER_PAGE_BYTES/8;
