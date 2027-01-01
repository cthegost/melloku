#ifndef MELLOKU_TEXT_RUNTIME_H
#define MELLOKU_TEXT_RUNTIME_H
/* Separate stock cli-text-v1 runtime. Immutable scalar UTF-8 bytes remain
 * host-owned. Guest values are checked integer handles, never pointers. */
#include "runtime.h"
_Static_assert(CHAR_BIT == 8, "UTF-8 requires eight-bit bytes");
#define V_MAX_GUEST_ARGS 128u
#define V_MAX_GUEST_ARG_BYTES 65536u

typedef struct VText {
    const char *bytes;
    size_t n, units, scalars;
} VText;
typedef struct VTextContext {
    VCtx core; /* first-member pointer conversion */
    size_t argc;
    VText args[V_MAX_GUEST_ARGS];
    char storage[V_MAX_GUEST_ARG_BYTES];
} VTextContext;

/* Accept only minimal UTF-8 encodings of Unicode scalars, including
 * supplementary planes, excluding surrogates and values > U+10FFFF.
 * Bound every read by the supplied length. */
static inline bool v_text_utf8(const char *text, size_t n, size_t *units, size_t *scalars) {
    const unsigned char *p = (const unsigned char *)text;
    *units = 0; *scalars = 0;
    for (size_t i = 0; i < n;) {
        const unsigned lead = p[i++];
        unsigned code, extra, min;
        if (lead <= 0x7fu) { code = lead; extra = 0; min = 0; }
        else if (lead >= 0xc2u && lead <= 0xdfu) { code = lead & 0x1fu; extra = 1; min = 0x80u; }
        else if (lead >= 0xe0u && lead <= 0xefu) { code = lead & 0x0fu; extra = 2; min = 0x800u; }
        else if (lead >= 0xf0u && lead <= 0xf4u) { code = lead & 0x07u; extra = 3; min = 0x10000u; }
        else return false;
        if (extra > n - i) return false;
        for (unsigned j = 0; j < extra; ++j) {
            unsigned next = p[i++];
            if ((next & 0xc0u) != 0x80u) return false;
            code = (code << 6) | (next & 0x3fu);
        }
        if (code < min || code > 0x10ffffu || (code >= 0xd800u && code <= 0xdfffu))
            return false;
        *units += code > 0xffffu ? 2u : 1u;
        ++*scalars;
    }
    return true;
}

/* Validate all host arguments and snapshot exactly once, before guest entry.
 * argv is trusted POSIX metadata; no guest may alter this storage. No
 * logical allocation charge until an io::arg call copies the guest value. */
static inline bool v_text_snapshot(VTextContext *b, size_t count, char *const *argv) {
    if (count > V_MAX_GUEST_ARGS) {
        fputs("Guest argument count exceeds 128\n", stderr); return false;
    }
    size_t total = 0;
    for (size_t i = 0; i < count; ++i) {
        const size_t remaining = V_MAX_GUEST_ARG_BYTES - total;
        /* POSIX argv strings have a terminator. Read at most remaining+1
         * bytes rather than traversing oversized untrusted input. */
        const size_t n = strnlen(argv[i], remaining + 1u);
        if (n > remaining) {
            fputs("Guest argument byte limit exceeds 65536\n", stderr); return false;
        }
        size_t units, scalars;
        if (!v_text_utf8(argv[i], n, &units, &scalars)) {
            fputs("Invalid Unicode scalar in guest argument\n", stderr); return false;
        }
        char *dest = b->storage + total;
        if (n) memcpy(dest, argv[i], n);
        b->args[i] = (VText){dest, n, units, scalars};
        total += n;
    }
    b->argc = count;
    return true;
}
#endif
