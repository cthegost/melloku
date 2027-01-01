#ifndef MELLOKU_COLLECTIONS_TYPES_H
#define MELLOKU_COLLECTIONS_TYPES_H
typedef struct V5Vector V5Vector;
typedef struct V5Map V5Map;
/* Scoped mutable handles. The underlying records and string keys retain
 * immutable identity in the inherited arenas. No guest pointers escape. */
typedef struct V5Context {
    V4Context base;
    V5Vector *vectors;
    size_t vector_count,vector_cap;
    vi *vector_pending;
    V5Map *maps;
    size_t map_count,map_cap;
} V5Context;
#endif
