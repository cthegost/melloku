// Shared trusted compiler/host layout of one fixed, unshared WASM page.
// Meter header 0..15; buffer flags 16..23; optional call depth 24..27.
// The opt-in input buffer starts at byte 32.
export const LINEAR_BUFFER_PAGE_BYTES=65536;
export const LINEAR_BUFFER_ACTIVE=16;
export const LINEAR_BUFFER_LENGTH=20;
export const INLINE_DEPTH_OFFSET=24;
export const LINEAR_BUFFER_DATA=32;
export const LINEAR_BUFFER_CAPACITY=(LINEAR_BUFFER_PAGE_BYTES-LINEAR_BUFFER_DATA)/8;
