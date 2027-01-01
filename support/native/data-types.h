#ifndef MELLOKU_DATA_TYPES_H
#define MELLOKU_DATA_TYPES_H
/* The compiler emits descriptors before data-ops.h. Positive field IDs
 * refer to a nominal descriptor, negative IDs denote immutable primitives,
 * 0 means no enum payload. No mutable field or foreign pointer. */
typedef union VSlot { vi i; double f; } VSlot;
_Static_assert(sizeof(VSlot)==8u,"Native data requires eight-byte payload slots");
typedef struct V4Desc {
    uint8_t is_enum, count;
    int32_t fields[32];
} V4Desc;
typedef struct V4Entry {
    size_t off;
    uint32_t type;
    uint8_t tag, count;
} V4Entry;
typedef struct V4Context {
    V3Context base;
    V4Entry *items;
    VSlot *payloads;
    size_t used, capacity, slots, slot_cap;
} V4Context;
#endif
