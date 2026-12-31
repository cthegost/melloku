#ifndef VIBE_AOT_RUNTIME_H
#define VIBE_AOT_RUNTIME_H

/* Experimental VIBE AOT trusted-code runtime: C17 + POSIX monotonic clock.
 * One heap-owned (or otherwise setjmp-external) VCtx per public export call.
 * Generated code passes only checked safe integers, canonical booleans and
 * run-local array handles. Never expose raw pointers as VIBE values. */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <inttypes.h>
#include <limits.h>
#include <float.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdatomic.h>
#include <setjmp.h>
#include <time.h>

#if defined(__FAST_MATH__) || (defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__)
#error "VIBE native runtime requires strict floating-point arithmetic (no fast-math)"
#endif
#if FLT_RADIX != 2 || DBL_MANT_DIG != 53 || DBL_MAX_EXP != 1024 || FLT_EVAL_METHOD != 0
#error "VIBE Number semantics require binary64 double without excess precision"
#endif

typedef int64_t vi;
typedef uint32_t VLoc;
#define V_INT_MAX INT64_C(9007199254740991)
#define V_INT_MIN (-V_INT_MAX)
#define V_MAX_ARRAY_LENGTH INT64_C(1000000)
#define V_MAX_CALL_DEPTH 256u
#define V_DEFAULT_STEPS UINT64_C(5000000)
#define V_DEFAULT_ALLOCATION (UINT64_C(64) * 1024 * 1024)
#define V_DEFAULT_OUTPUT (UINT64_C(1024) * 1024)

typedef struct VArray {
    vi length;
    vi values[];
} VArray;

typedef struct VCtx {
    jmp_buf trap;
    VLoc error_loc;
    char error[256];
    uint64_t steps;
    uint64_t allocation;
    uint64_t output;
    unsigned depth;
    VArray **arrays;
    size_t array_count;
    size_t array_capacity;
    const _Atomic int32_t *cancel_flag;
    bool has_deadline;
    bool options_valid;
    bool clock_ok;
    double until_ms;
} VCtx;

/* The caller must establish setjmp(c->trap) before any checked operation.
 * In particular, keep the modified VCtx OUTSIDE the setjmp stack frame. */
static inline _Noreturn void v_fail(VCtx *c, VLoc loc, const char *message) {
    c->error_loc = loc;
    if (message != c->error) {
        snprintf(c->error, sizeof c->error, "%s", message);
    }
    longjmp(c->trap, 1);
}

static inline bool v_now(double *out) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t) != 0) return false;
    *out = (double)t.tv_sec * 1000.0 + (double)t.tv_nsec / 1000000.0;
    return true;
}

/* timeout_ms == -1 disables the deadline; other values must be safe
 * nonnegative integer milliseconds. Wrapper validates options before entry.
 * A fresh ctx starts at depth 1, for the selected exported function. */
static inline void v_init(VCtx *c, uint64_t steps, uint64_t allocation,
                          uint64_t output, double timeout_ms,
                          const _Atomic int32_t *cancel_flag) {
    c->error_loc = 0;
    c->error[0] = '\0';
    c->steps = steps;
    c->allocation = allocation;
    c->output = output;
    c->depth = 1u;
    c->arrays = NULL;
    c->array_count = 0;
    c->array_capacity = 0;
    c->cancel_flag = cancel_flag;
    c->options_valid = steps <= (uint64_t)V_INT_MAX &&
        allocation <= (uint64_t)V_INT_MAX && output <= (uint64_t)V_INT_MAX &&
        (timeout_ms == -1.0 || (isfinite(timeout_ms) && timeout_ms >= 0.0 &&
         timeout_ms <= (double)V_INT_MAX && trunc(timeout_ms) == timeout_ms));
    c->has_deadline = timeout_ms >= 0.0;
    c->clock_ok = true;
    c->until_ms = 0.0;
    if (c->has_deadline && c->options_valid) {
        c->clock_ok = v_now(&c->until_ms);
        c->until_ms += timeout_ms;
    }
}

static inline void v_destroy(VCtx *c) {
    for (size_t i = 0; i < c->array_count; ++i) free(c->arrays[i]);
    free(c->arrays);
    c->arrays = NULL;
    c->array_count = 0;
    c->array_capacity = 0;
    c->depth = 1u;
}

/* Cancellation precedes deadline; a refused step does not execute its
 * statement or consume its side effects. Poll every statement when enabled. */
static inline void v_check(VCtx *c, VLoc loc) {
    if (!c->options_valid) v_fail(c, loc, "Invalid execution options");
    if (c->cancel_flag && atomic_load_explicit(c->cancel_flag, memory_order_seq_cst) != 0)
        v_fail(c, loc, "Execution cancelled");
    if (c->has_deadline) {
        double now;
        if (!c->clock_ok || !v_now(&now)) v_fail(c, loc, "Monotonic clock unavailable");
        if (now >= c->until_ms) v_fail(c, loc, "Execution deadline exceeded");
    }
}

/* Strict f64 operations and checked explicit conversion. Native public
 * argument/result ABI remains vi; floating slots are internal only. */
static inline double v_f64_from_int(VCtx *c, vi a,VLoc loc) {
    v_check(c,loc); double value=(double)a; v_check(c,loc); return value;
}
static inline vi v_f64_to_int(VCtx *c,double a,VLoc loc) {
    v_check(c,loc); double value=trunc(a);
    if(!isfinite(value) || value<(double)V_INT_MIN || value>(double)V_INT_MAX)
        v_fail(c,loc,"f64 to int out of range");
    v_check(c,loc); return (vi)value;
}
static inline double v_f64_sqrt(VCtx *c,double a,VLoc loc) {
    v_check(c,loc); double value=sqrt(a); v_check(c,loc); return value;
}
static inline vi v_f64_is_finite(VCtx *c,double a,VLoc loc) {
    v_check(c,loc); vi value=isfinite(a)?1:0; v_check(c,loc); return value;
}

static inline void v_step(VCtx *c, VLoc loc) {
    if (!c->options_valid || c->cancel_flag || c->has_deadline) v_check(c, loc);
    if (c->steps == 0) v_fail(c, loc, "Execution step limit exceeded");
    --c->steps;
}

/* Only the quiet clone may call this after the invocation-level guard
 * has established options_valid && !cancel_flag && !has_deadline, before
 * any source effects. All nested quiet calls share this VCtx. The guard
 * remains true for the invocation: these options are not mutated by VIBE.
 * Fuel and the location of refusal are identical to v_step. */
static inline void v_step_quiet(VCtx *c, VLoc loc) {
    if (c->steps == 0) v_fail(c, loc, "Execution step limit exceeded");
    --c->steps;
}

static inline void v_enter(VCtx *c, VLoc loc) {
    if (c->depth >= V_MAX_CALL_DEPTH) v_fail(c, loc, "Call depth limit exceeded");
    ++c->depth;
}

static inline void v_exit(VCtx *c) { --c->depth; }

static inline void v_reserve(VCtx *c, uint64_t bytes, VLoc loc) {
    if (bytes > c->allocation) v_fail(c, loc, "Execution allocation limit exceeded");
    c->allocation -= bytes;
}

static inline vi v_checked(VCtx *c, vi value, VLoc loc) {
    if (value < V_INT_MIN || value > V_INT_MAX) v_fail(c, loc, "Integer overflow");
    return value;
}

static inline vi v_add(VCtx *c, vi a, vi b, VLoc loc) {
    /* Both operands already satisfy VIBE range, so the sum of two safe
       integers fits signed 64 bits, even when it exceeds the VIBE range. */
    return v_checked(c, a + b, loc);
}

static inline vi v_sub(VCtx *c, vi a, vi b, VLoc loc) {
    return v_checked(c, a - b, loc);
}

static inline vi v_mul(VCtx *c, vi a, vi b, VLoc loc) {
    /* Detect machine overflow without ever evaluating signed-overflowing C. */
#if defined(__clang__) || defined(__GNUC__)
    vi result;
    if (__builtin_mul_overflow(a, b, &result)) v_fail(c, loc, "Integer overflow");
    return v_checked(c, result, loc);
#else
    const uint64_t ma = (uint64_t)(a < 0 ? -a : a);
    const uint64_t mb = (uint64_t)(b < 0 ? -b : b);
    if (mb != 0 && ma > (uint64_t)V_INT_MAX / mb) v_fail(c, loc, "Integer overflow");
    return a * b;
#endif
}

static inline vi v_neg(VCtx *c, vi a, VLoc loc) { return v_checked(c, -a, loc); }

static inline vi v_div(VCtx *c, vi a, vi b, VLoc loc) {
    if (b == 0) v_fail(c, loc, "Division by zero");
    /* Follow AST's Math.trunc(Number(a)/Number(b)), not an alternate
       rounding scheme. Quotient magnitude <= V_INT_MAX by invariant. */
    const double result = (double)a / (double)b;
    return v_checked(c, (vi)result, loc);
}

static inline vi v_rem(VCtx *c, vi a, vi b, VLoc loc) {
    if (b == 0) v_fail(c, loc, "Division by zero");
    /* Exact signed integer remainder matches JS Number remainder for safe
       integer operands. Integer slots canonicalize negative zero to 0. */
    return a % b;
}

static inline VArray *v_array(VCtx *c, vi handle, VLoc loc) {
    if (handle <= 0 || (uint64_t)handle > c->array_count)
        v_fail(c, loc, "Invalid native array handle");
    return c->arrays[(size_t)handle - 1u];
}

static inline vi v_array_new(VCtx *c, vi length, VLoc loc) {
    if (length < 0 || length > V_MAX_ARRAY_LENGTH)
        v_fail(c, loc, "Array length must be between 0 and 1000000");
    v_reserve(c, UINT64_C(16) + (uint64_t)length * UINT64_C(8), loc);
    if (c->array_count >= (uint64_t)V_INT_MAX)
        v_fail(c, loc, "Native allocation failed");
    if (c->array_count == c->array_capacity) {
        if (c->array_capacity > SIZE_MAX / 2u / sizeof(*c->arrays))
            v_fail(c, loc, "Native allocation failed");
        size_t next = c->array_capacity ? c->array_capacity * 2u : 16u;
        VArray **table = realloc(c->arrays, next * sizeof(*table));
        if (!table) v_fail(c, loc, "Native allocation failed");
        c->arrays = table;
        c->array_capacity = next;
    }
    if ((uint64_t)length > (SIZE_MAX - sizeof(VArray)) / sizeof(vi))
        v_fail(c, loc, "Native allocation failed");
    VArray *a = calloc(1u, sizeof(*a) + (size_t)length * sizeof(vi));
    if (!a) v_fail(c, loc, "Native allocation failed");
    a->length = length;
    c->arrays[c->array_count++] = a;
    return (vi)c->array_count;
}

static inline vi v_array_length(VCtx *c, vi handle, VLoc loc) {
    return v_array(c, handle, loc)->length;
}

static inline size_t v_array_index(VCtx *c, VArray *a, vi index, VLoc loc) {
    if (index < 0 || index >= a->length) {
        char message[128];
        snprintf(message, sizeof message, "Array index %" PRId64 " out of bounds (length %" PRId64 ")", index, a->length);
        v_fail(c, loc, message);
    }
    return (size_t)index;
}

static inline vi v_array_get(VCtx *c, vi handle, vi index, VLoc loc) {
    VArray *a = v_array(c, handle, loc);
    const size_t i = v_array_index(c, a, index, loc);
    return a->values[i];
}

static inline vi v_array_set(VCtx *c, vi handle, vi index, vi value, VLoc loc) {
    VArray *a = v_array(c, handle, loc);
    const size_t i = v_array_index(c, a, index, loc);
    if (value < V_INT_MIN || value > V_INT_MAX) v_fail(c, loc, "Array value must be an integer");
    a->values[i] = value;
    return value;
}

/* Numeric and boolean print are ASCII subsets: bytes include the LF.
 * Output is debited before the callback-equivalent stdio write. */
static inline void v_print_bytes(VCtx *c, const char *message, size_t count, VLoc loc) {
    v_check(c, loc);
    if (count > c->output) v_fail(c, loc, "Execution output limit exceeded");
    v_check(c, loc);
    c->output -= (uint64_t)count;
    if (fwrite(message, 1u, count, stdout) != count || fflush(stdout) == EOF)
        v_fail(c, loc, "Output write failed");
    v_check(c, loc);
}

static inline vi v_print_int(VCtx *c, vi value, VLoc loc) {
    char line[32];
    const int count = snprintf(line, sizeof line, "%" PRId64 "\n", value);
    if (count < 0 || (size_t)count >= sizeof line) v_fail(c, loc, "Output write failed");
    v_print_bytes(c, line, (size_t)count, loc);
    return value;
}

static inline vi v_print_bool(VCtx *c, vi value, VLoc loc) {
    if (value == 0) v_print_bytes(c, "false\n", 6u, loc);
    else v_print_bytes(c, "true\n", 5u, loc);
    return value;
}

#endif
