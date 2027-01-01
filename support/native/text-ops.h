#ifndef MELLOKU_TEXT_OPS_H
#define MELLOKU_TEXT_OPS_H
#include "text-runtime.h"
/* The emitter declares a const VText literal table (with a dummy entry
 * when empty) and its real count before including these operations. */
#ifndef V_TEXT_LITERAL_COUNT
#error "cli-text-v1 requires V_TEXT_LITERAL_COUNT"
#endif
_Static_assert(V_TEXT_LITERAL_COUNT >= 0 && (uintmax_t)V_TEXT_LITERAL_COUNT <=
               (uintmax_t)V_INT_MAX - V_MAX_GUEST_ARGS, "Invalid native text literal count");
_Static_assert((uintmax_t)V_TEXT_LITERAL_COUNT <= sizeof v_literals / sizeof v_literals[0],
               "Invalid native text literal table");

static inline const VText *v_text_get(VCtx *c, vi handle, VLoc loc) {
    VTextContext *b = (VTextContext *)c;
    const uint64_t literals = V_TEXT_LITERAL_COUNT;
    if (handle < 0) v_fail(c, loc, "Invalid native text handle");
    const uint64_t index = (uint64_t)handle;
    if (index < literals) return &v_literals[(size_t)index];
    if (index - literals >= b->argc) v_fail(c, loc, "Invalid native text handle");
    return &b->args[(size_t)(index - literals)];
}
static inline vi v_text_arg_count(VCtx *c, VLoc loc) {
    v_check(c, loc);
    return (vi)((VTextContext *)c)->argc;
}
static inline vi v_text_arg(VCtx *c, vi index, VLoc loc) {
    VTextContext *b = (VTextContext *)c;
    v_check(c, loc);
    if (index < 0 || (uint64_t)index >= b->argc) {
        char message[128];
        snprintf(message, sizeof message, "Guest argument index %" PRId64 " out of bounds (count %zu)", index, b->argc);
        v_fail(c, loc, message);
    }
    v_reserve(c, UINT64_C(16) + UINT64_C(2) * b->args[(size_t)index].units, loc);
    v_check(c, loc);
    return (vi)V_TEXT_LITERAL_COUNT + index;
}
static inline vi v_text_length(VCtx *c, vi handle, VLoc loc) {
    v_check(c, loc);
    const vi length = (vi)v_text_get(c, handle, loc)->scalars;
    v_check(c, loc);
    return length;
}
static inline vi v_text_eq(VCtx *c, vi a, vi b, VLoc loc) {
    v_check(c, loc);
    const VText *x = v_text_get(c, a, loc);
    const VText *y = v_text_get(c, b, loc);
    const vi equal = x->n == y->n && (!x->n || memcmp(x->bytes, y->bytes, x->n) == 0);
    v_check(c, loc);
    return equal;
}
static inline vi v_text_print(VCtx *c, vi handle, VLoc loc) {
    v_check(c, loc);
    const VText *text = v_text_get(c, handle, loc);
    /* Check full UTF-8 payload plus LF before any stdout side effect.
     * Use explicit lengths so embedded NULs in literals are preserved. */
    if ((uintmax_t)text->n >= c->output)
        v_fail(c, loc, "Execution output limit exceeded");
    v_check(c, loc);
    c->output -= (uint64_t)text->n + UINT64_C(1);
    if ((text->n && fwrite(text->bytes, 1u, text->n, stdout) != text->n) ||
        fputc('\n', stdout) == EOF || fflush(stdout) == EOF)
        v_fail(c, loc, "Output write failed");
    v_check(c, loc);
    return handle;
}

typedef enum VTextInteger { V_TEXT_INTEGER_OK, V_TEXT_INTEGER_FORMAT, V_TEXT_INTEGER_RANGE } VTextInteger;
/* Check the entire syntax before classifying overflow. Arbitrarily many
 * leading zeros are valid; no signed arithmetic overflow is evaluated. */
static inline VTextInteger v_text_integer(const VText *text, vi *out) {
    size_t i = 0;
    const bool negative = text->n && text->bytes[0] == '-';
    if (negative) ++i;
    if (i == text->n) return V_TEXT_INTEGER_FORMAT;
    uint64_t value = 0;
    bool too_large = false;
    for (; i < text->n; ++i) {
        const unsigned char ch = (unsigned char)text->bytes[i];
        if (ch < '0' || ch > '9') return V_TEXT_INTEGER_FORMAT;
        const unsigned digit = ch - '0';
        if (!too_large) {
            if (value > ((uint64_t)V_INT_MAX - digit) / 10u) too_large = true;
            else value = value * 10u + digit;
        }
    }
    if (too_large) return V_TEXT_INTEGER_RANGE;
    *out = negative ? -(vi)value : (vi)value; /* canonical zero */
    return V_TEXT_INTEGER_OK;
}
static inline vi v_text_is_int(VCtx *c, vi handle, VLoc loc) {
    v_check(c, loc);
    vi value;
    const vi valid = v_text_integer(v_text_get(c, handle, loc), &value) == V_TEXT_INTEGER_OK;
    v_check(c, loc);
    return valid;
}
static inline vi v_text_parse_int(VCtx *c, vi handle, VLoc loc) {
    v_check(c, loc);
    vi value;
    const VTextInteger status = v_text_integer(v_text_get(c, handle, loc), &value);
    if (status == V_TEXT_INTEGER_FORMAT) v_fail(c, loc, "Invalid integer format");
    if (status == V_TEXT_INTEGER_RANGE) v_fail(c, loc, "Integer out of range");
    v_check(c, loc);
    return value;
}
#endif
