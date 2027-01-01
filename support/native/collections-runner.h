#ifndef MELLOKU_COLLECTIONS_RUNNER_H
#define MELLOKU_COLLECTIONS_RUNNER_H
#ifndef VIBE_EXIT_LOCATION
#error "cli-collections-v1 runner requires source location"
#endif
_Static_assert((uintmax_t)VIBE_EXIT_LOCATION < sizeof positions / sizeof positions[0],
               "Invalid VIBE exit location");
typedef struct VTextLimits {
    uint64_t steps, allocation, output;
    double timeout;
    const _Atomic int32_t *cancel;
} VTextLimits;

static bool v_text_run(size_t argc, char *const *argv, const char *path, VTextLimits lim) {
    V5Context *b = calloc(1u, sizeof *b);
    if (!b) { fputs("runtime allocation failed\n", stderr); return false; }
    if (!v_text_snapshot(&b->base.base.base.base, argc, argv)) { free(b); return false; }
    b->base.base.fd=-1;
    if (path && !v3_open(&b->base.base,path)) {v3_destroy(&b->base.base); free(b); return false;}
    VCtx *c = &b->base.base.base.base.core;
    v_init(c, lim.steps, lim.allocation, lim.output, lim.timeout, lim.cancel);
    bool ok = false;
    if (setjmp(c->trap) == 0) {
        (void)v_checked(c, vibe_text_entry(c), VIBE_EXIT_LOCATION);
        if (c->depth != 1u) v_fail(c, VIBE_EXIT_LOCATION, "Invalid native call depth");
        v_check(c, VIBE_EXIT_LOCATION);
        ok = true; /* no further trapping operations */
    } else {
        const VLoc id = c->error_loc;
        if (id >= sizeof positions / sizeof positions[0]) fputs("invalid compiler location\n", stderr);
        else fprintf(stderr, "%s:%u:%u: %s\n", positions[id].file, positions[id].line, positions[id].column, c->error);
    }
    v5_vectors_destroy(b); v5_maps_destroy(b); v4_destroy(&b->base); v2_destroy(&b->base.base.base); v3_destroy(&b->base.base); v_destroy(c); free(b); return ok;
}

static bool v_text_limit(const char *s, uint64_t *out) {
    if (!s || !*s) return false;
    uint64_t value = 0;
    for (; *s; ++s) {
        if (*s < '0' || *s > '9') return false;
        const unsigned digit = (unsigned)(*s - '0');
        if (value > ((uint64_t)V_INT_MAX - digit) / 10u) return false;
        value = value * 10u + digit;
    }
    *out = value; return true;
}
static int v_text_usage(void) {
    fputs("usage: executable run [--fuel N] [--allocation N] [--output N] [--timeout-ms N] [--cancel] [--input FILE] -- [ARGS...]\n", stderr);
    return 2;
}
int main(int argc, char **argv) {
    if (argc < 3 || strcmp(argv[1], "run")) return v_text_usage();
    VTextLimits lim = {V_DEFAULT_STEPS, V_DEFAULT_ALLOCATION, V_DEFAULT_OUTPUT, -1.0, NULL};
    _Atomic int32_t cancelled = 1;
    int i = 2;
    bool separated = false;
    const char *path=NULL;
    for (; i < argc; ++i) {
        const char *opt = argv[i];
        if (!strcmp(opt, "--")) { ++i; separated = true; break; }
        if (!strcmp(opt, "--cancel")) { lim.cancel = &cancelled; continue; }
        if (!strcmp(opt, "--input")) {
            if (path || ++i >= argc || !argv[i][0] || !strcmp(argv[i],"--")) return v_text_usage();
            path=argv[i]; continue;
        }
        uint64_t value;
        if (++i >= argc || !v_text_limit(argv[i], &value)) return v_text_usage();
        if (!strcmp(opt, "--fuel")) lim.steps = value;
        else if (!strcmp(opt, "--allocation")) lim.allocation = value;
        else if (!strcmp(opt, "--output")) lim.output = value;
        else if (!strcmp(opt, "--timeout-ms")) lim.timeout = (double)value;
        else return v_text_usage();
    }
    if (!separated) return v_text_usage();
    return v_text_run((size_t)(argc - i), argv + i, path, lim) ? 0 : 1;
}
#endif
