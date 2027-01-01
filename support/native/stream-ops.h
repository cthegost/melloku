#ifndef MELLOKU_STREAM_OPS_H
#define MELLOKU_STREAM_OPS_H
/* Explicit, invocation-local regular-file capability. No guest pathname
 * API and no ambient stdin. POSIX descriptors remain private to the runner.
 * Reuse bounded ingress/scratch buffers; never retain a mutable buffer view
 * as a guest value. Completed lines are immutable in a run-local arena. */
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#define V3_CHUNK 32768u
#define V3_LINE_LIMIT (1024u*1024u)
#define V3_INPUT_LIMIT (64u*1024u*1024u)
#define V3_ARENA_PAGE 32768u
typedef struct V3Page {
    struct V3Page *prev;
    size_t used, capacity;
    char data[];
} V3Page;
typedef struct V3Context {
    V2Context base;
    int fd;
    bool ended;
    size_t total,pos,used,scratch_cap;
    char input[V3_CHUNK];
    char *scratch;
    V3Page *page;
} V3Context;

static inline void v3_destroy(V3Context *b) {
    if (b->fd>=0) {(void)close(b->fd); b->fd=-1;}
    free(b->scratch); b->scratch=NULL;
    while (b->page) {
        V3Page *p=b->page; b->page=p->prev; free(p);
    }
}
static inline bool v3_open(V3Context *b,const char *path) {
    struct stat st;
    /* Check before opening and again on the *opened descriptor*. This
     * avoids known devices and directories and never trusts filename suffix.
     * O_NONBLOCK prevents waiting for a writer on an accidentally swapped
     * FIFO. Caller-selected path hierarchy is trusted like portable input. */
    if (stat(path,&st)!=0) {fputs("Unable to open input file\n",stderr);return false;}
    if (!S_ISREG(st.st_mode)) {fputs("Input path must be a regular file\n",stderr);return false;}
    b->fd=open(path,O_RDONLY|O_NONBLOCK|O_CLOEXEC);
    if (b->fd<0) {fputs("Unable to open input file\n",stderr);return false;}
    if (fstat(b->fd,&st)!=0) {fputs("Unable to inspect input file\n",stderr);return false;}
    if (!S_ISREG(st.st_mode)) {fputs("Input path must be a regular file\n",stderr);return false;}
    if (st.st_size<0 || (uintmax_t)st.st_size>V3_INPUT_LIMIT) {
        fputs("Input file byte limit exceeded\n",stderr);return false;
    }
    return true;
}
static inline bool v3_available(VCtx *c,VLoc l) {
    V3Context *b=(V3Context *)c;
    if (b->pos<b->used) return true;
    if (b->ended) return false;
    const size_t remaining=V3_INPUT_LIMIT-b->total;
    const size_t want=remaining>=V3_CHUNK?V3_CHUNK:remaining+1u;
    /* If a regular file grows after fstat, the byte-limit probe prevents
     * consuming any bytes past the cap (one sentinel byte is read at most).
     * EOF is sticky; a later writer cannot keep the invocation alive. */
    ssize_t n;
    do {v_check(c,l); n=read(b->fd,b->input,want);} while(n<0 && errno==EINTR);
    v_check(c,l);
    if (n<0) v_fail(c,l,"Input file read failed");
    if ((uintmax_t)n>remaining) v_fail(c,l,"Input file byte limit exceeded");
    b->pos=0; b->used=(size_t)n; b->total+=(size_t)n;
    if (!n) b->ended=true;
    return n!=0;
}
static inline vi v3_has_line(VCtx *c,VLoc l) {
    v_check(c,l);
    if (((V3Context *)c)->fd<0) v_fail(c,l,"Input lookahead unavailable");
    return v3_available(c,l);
}
static inline void v3_grow(VCtx *c,size_t n,VLoc l) {
    V3Context *b=(V3Context *)c;
    if (n<=b->scratch_cap) return;
    if (n>V3_LINE_LIMIT) v_fail(c,l,"Input line byte limit exceeded");
    size_t cap=b->scratch_cap?b->scratch_cap:128u;
    while(cap<n) cap*=2u;
    char *p=realloc(b->scratch,cap);
    if (!p) v_fail(c,l,"Native input storage exhausted");
    b->scratch=p; b->scratch_cap=cap;
}
/* Strict UTF-8 validation with bounded work between cancellation polls.
 * A validation chunk ends at a scalar boundary: extend at most three bytes
 * to finish a potential sequence; any longer continuation run is invalid. */
static inline void v3_measure(VCtx *c,const char *p,size_t n,size_t *units,size_t *scalars,VLoc l) {
    *units=0; *scalars=0;
    for(size_t i=0;i<n;) {
        v_check(c,l);
        size_t k=n-i>16384u?16384u:n-i,extra=0;
        while(i+k<n && ((unsigned char)p[i+k]&0xc0u)==0x80u) {
            if (++extra>3u) v_fail(c,l,"Invalid UTF-8 input");
            ++k;
        }
        size_t u,s;
        if(!v_text_utf8(p+i,k,&u,&s)) v_fail(c,l,"Invalid UTF-8 input");
        *units+=u; *scalars+=s; i+=k;
    }
    v_check(c,l);
}
static inline char *v3_allocate_line(VCtx *c,size_t n,VLoc l) {
    V3Context *b=(V3Context *)c;
    V3Page *p=b->page;
    if (!p || n>p->capacity-p->used) {
        size_t cap=n>V3_ARENA_PAGE?n:V3_ARENA_PAGE;
        /* n <= V3_LINE_LIMIT, so the addition is bounded. Pages are
         * published to the run context immediately for trap-safe cleanup. */
        V3Page *fresh=malloc(sizeof *fresh+cap);
        if (!fresh) v_fail(c,l,"Native input storage exhausted");
        fresh->prev=p; fresh->used=0; fresh->capacity=cap;
        b->page=p=fresh;
    }
    char *dest=p->data+p->used; p->used+=n;
    return dest;
}
static inline vi v3_commit_line(VCtx *c,const char *p,size_t n,bool terminated,VLoc l) {
    if (terminated&&n&&p[n-1u]=='\r') --n;
    size_t units,scalars;
    v3_measure(c,p,n,&units,&scalars,l);
    /* Exactly the portable allocation charge, even for an empty record.
     * Validation precedes charging (invalid input wins over low allocation).
     * Arena bytes stay immutable; never expose reused input/scratch to guest. */
    v2_charge(c,units,l);
    if (!n) return (vi)v2_bias(c);
    char *dest=v3_allocate_line(c,n,l);
    v2_copy(c,dest,p,n,l);
    const V2Ref r={{dest,n,units,scalars},dest,0};
    v_check(c,l);
    return v2_append(c,r,false,l);
}
static inline vi v3_read_line(VCtx *c,VLoc l) {
    v_check(c,l);
    V3Context *b=(V3Context *)c;
    if (b->fd<0) v_fail(c,l,"Input is unavailable");
    size_t n=0;
    while (v3_available(c,l)) {
        const char *p=b->input+b->pos;
        const size_t remain=b->used-b->pos;
        const char *lf=memchr(p,'\n',remain);
        const size_t k=lf?(size_t)(lf-p):remain;
        if(k>V3_LINE_LIMIT-n) v_fail(c,l,"Input line byte limit exceeded");
        b->pos+=k+(lf?1u:0u);
        if (!n && lf) return v3_commit_line(c,p,k,true,l);
        if (k) {
            v3_grow(c,n+k,l);
            memcpy(b->scratch+n,p,k); n+=k;
        }
        if(lf) return v3_commit_line(c,b->scratch,n,true,l);
    }
    if (!n) v_fail(c,l,"End of input");
    return v3_commit_line(c,b->scratch,n,false,l);
}
#endif
