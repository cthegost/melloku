#ifndef MELLOKU_TEXT_V2_OPS_H
#define MELLOKU_TEXT_V2_OPS_H
/* Include after the immutable v1 runtime and literal table. A descriptor can
 * move; its bytes and backing identity cannot. Handles are integer indices.
 * Keep all storage per invocation, without any global mutable state. */
typedef struct V2Ref {
    VText text;
    const char *root;
    size_t off;
} V2Ref;
typedef struct V2Slot { V2Ref ref; char *owned; } V2Slot;
typedef struct V2Context {
    VTextContext base;
    V2Slot *slots;
    size_t used, capacity;
} V2Context;
static inline void v2_destroy(V2Context *b) {
    for (size_t i = 0; i < b->used; ++i) free(b->slots[i].owned);
    free(b->slots);
}
static const VText v2_constants[] = {{"",0,0,0},{"true",4,4,4},{"false",5,5,5}};
static inline size_t v2_bias(VCtx *c) {
    return (size_t)V_TEXT_LITERAL_COUNT + ((V2Context *)c)->base.argc;
}
static inline V2Ref v2_ref(VCtx *c, vi h, VLoc loc) {
    const size_t bias = v2_bias(c);
    if (h < 0) v_fail(c,loc,"Invalid native text handle");
    const uint64_t idx = (uint64_t)h;
    if (idx >= bias+3u) {
        V2Context *b=(V2Context *)c;
        if (idx-bias-3u >= b->used) v_fail(c,loc,"Invalid native text handle");
        return b->slots[(size_t)(idx-bias-3u)].ref;
    }
    const VText t = idx < bias ? *v_text_get(c,h,loc) : v2_constants[(size_t)(idx-bias)];
    return (V2Ref){t,t.bytes,0};
}
static inline vi v2_append(VCtx *c, V2Ref r, bool owned, VLoc loc) {
    V2Context *b=(V2Context *)c;
    if ((uintmax_t)b->used > (uintmax_t)V_INT_MAX-v2_bias(c)-3u)
        v_fail(c,loc,"Native text handle limit exceeded");
    if (b->used == b->capacity) {
        if (b->capacity > SIZE_MAX / 2u / sizeof *b->slots)
            v_fail(c,loc,"Native text storage exhausted");
        size_t cap=b->capacity?b->capacity*2u:8u;
        V2Slot *slots=realloc(b->slots,cap*sizeof *slots);
        if (!slots) v_fail(c,loc,"Native text storage exhausted");
        b->slots=slots; b->capacity=cap;
    }
    V2Slot *s=&b->slots[b->used];
    s->owned=NULL;
    if (owned) {
        /* Reserve descriptor capacity first; no side-allocated byte buffer
         * can leak if realloc or malloc fails and v_fail longjmps. */
        s->owned=malloc(r.text.n);
        if (!s->owned) v_fail(c,loc,"Native text storage exhausted");
        r.text.bytes=s->owned; r.root=s->owned; r.off=0;
    }
    s->ref=r;
    return (vi)(v2_bias(c)+3u+b->used++);
}
static inline void v2_charge(VCtx *c,size_t units,VLoc l) {
    if ((uintmax_t)units>((uint64_t)V_INT_MAX-16u)/2u)
        v_fail(c,l,"Execution allocation limit exceeded");
    v_reserve(c,16u+2u*(uint64_t)units,l);
}
static inline size_t v2_sum(VCtx *c,size_t a,size_t b,VLoc l) {
    if (b>SIZE_MAX-a) v_fail(c,l,"Execution allocation limit exceeded");
    return a+b;
}
static inline void v2_copy(VCtx *c,char *dst,const char *src,size_t n,VLoc l) {
    while (n) {
        const size_t k=n>16384u?16384u:n;
        v_check(c,l); memcpy(dst,src,k); dst+=k; src+=k; n-=k;
    }
}
static inline vi v2_concat(VCtx *c,vi a,vi b,VLoc l) {
    v_check(c,l);
    V2Ref x=v2_ref(c,a,l), y=v2_ref(c,b,l);
    const size_t units=v2_sum(c,x.text.units,y.text.units,l);
    v2_charge(c,units,l);
    if (!x.text.n) return b;
    if (!y.text.n) return a;
    V2Ref r=x;
    r.text=(VText){x.text.bytes,v2_sum(c,x.text.n,y.text.n,l),units,v2_sum(c,x.text.scalars,y.text.scalars,l)};
    /* Reassemble adjacent slices of the same original allocation by extending
     * the view. Never subtract/compare pointers from separate allocations. */
    if (x.root==y.root && y.off>=x.off && y.off-x.off==x.text.n)
        return v2_append(c,r,false,l);
    const vi h=v2_append(c,r,true,l);
    char *dst=((V2Context *)c)->slots[((V2Context *)c)->used-1u].owned;
    v2_copy(c,dst,x.text.bytes,x.text.n,l);
    v2_copy(c,dst+x.text.n,y.text.bytes,y.text.n,l);
    v_check(c,l); return h;
}
static inline unsigned v2_width(unsigned char c) {
    return c<128u?1u:(c<224u?2u:(c<240u?3u:4u));
}
static inline vi v2_slice(VCtx *c,vi h,vi start,vi end,VLoc l) {
    v_check(c,l);
    V2Ref x=v2_ref(c,h,l);
    if (start<0 || end<start || (uint64_t)end>x.text.scalars)
        v_fail(c,l,"String slice indices out of bounds");
    if (start==end) {v2_charge(c,0,l);return (vi)v2_bias(c);}
    if (!start && (size_t)end==x.text.scalars) {v2_charge(c,x.text.units,l);return h;}
    size_t first=(size_t)start,last=(size_t)end,units=last-first;
    if (x.text.n!=x.text.scalars) {
        size_t off=0; units=0;
        for (size_t i=0;i<(size_t)end;++i) {
            if (!(i&1023u)) v_check(c,l);
            if (i==(size_t)start) first=off;
            const unsigned k=v2_width((unsigned char)x.text.bytes[off]); off+=k;
            if (i>=(size_t)start) units+=k==4u?2u:1u;
        }
        last=off;
    }
    v2_charge(c,units,l); v_check(c,l);
    x.off+=first;
    x.text=(VText){x.text.bytes+first,last-first,units,(size_t)(end-start)};
    return v2_append(c,x,false,l);
}
static inline vi v2_length(VCtx *c,vi h,VLoc l) {
    v_check(c,l); return (vi)v2_ref(c,h,l).text.scalars;
}
static inline vi v2_eq(VCtx *c,vi a,vi b,VLoc l) {
    v_check(c,l); const VText x=v2_ref(c,a,l).text,y=v2_ref(c,b,l).text;
    if (x.n!=y.n) return 0;
    if (x.bytes==y.bytes) return 1;
    for (size_t i=0;i<x.n;) {
        const size_t k=x.n-i>16384u?16384u:x.n-i;
        v_check(c,l); if (memcmp(x.bytes+i,y.bytes+i,k)) return 0; i+=k;
    }
    return 1;
}
static inline vi v2_print(VCtx *c,vi h,VLoc l) {
    v_check(c,l); const VText x=v2_ref(c,h,l).text;
    if ((uintmax_t)x.n >= c->output) v_fail(c,l,"Execution output limit exceeded");
    c->output-=(uint64_t)x.n+1u;
    if ((x.n && fwrite(x.bytes,1u,x.n,stdout)!=x.n)||fputc('\n',stdout)==EOF||fflush(stdout)==EOF)
        v_fail(c,l,"Output write failed");
    v_check(c,l); return h;
}
/* v1 handles never exceed the bounded argv/literal envelope; v2 strings can
 * grow much larger. Poll during lengthy numeric scans, not just at entry. */
static inline VTextInteger v2_integer(VCtx *c,const VText *t,vi *out,VLoc l) {
    if (!c->has_deadline && !c->cancel_flag) return v_text_integer(t,out);
    const bool neg=t->n && t->bytes[0]=='-';
    size_t i=neg?1u:0u; uint64_t value=0; bool range=false;
    if (i==t->n) return V_TEXT_INTEGER_FORMAT;
    for (;i<t->n;++i) {
        if (!(i&1023u)) v_check(c,l);
        unsigned char ch=(unsigned char)t->bytes[i];
        if (ch<'0'||ch>'9') return V_TEXT_INTEGER_FORMAT;
        const unsigned digit=ch-'0';
        if (!range) {
            if (value>((uint64_t)V_INT_MAX-digit)/10u) range=true;
            else value=value*10u+digit;
        }
    }
    if (range) return V_TEXT_INTEGER_RANGE;
    *out=neg?-(vi)value:(vi)value; return V_TEXT_INTEGER_OK;
}
static inline vi v2_is_int(VCtx *c,vi h,VLoc l) {
    v_check(c,l); const VText t=v2_ref(c,h,l).text; vi n;
    const bool valid=v2_integer(c,&t,&n,l)==V_TEXT_INTEGER_OK; v_check(c,l); return valid;
}
static inline vi v2_parse_int(VCtx *c,vi h,VLoc l) {
    v_check(c,l); const VText t=v2_ref(c,h,l).text; vi n;
    const VTextInteger s=v2_integer(c,&t,&n,l);
    if (s==V_TEXT_INTEGER_FORMAT) v_fail(c,l,"Invalid integer format");
    if (s==V_TEXT_INTEGER_RANGE) v_fail(c,l,"Integer out of range");
    v_check(c,l); return n;
}
static inline vi v2_to_bool_string(VCtx *c,vi b,VLoc l) {
    v_check(c,l); v2_charge(c,b?4u:5u,l); return (vi)v2_bias(c)+(b?1:2);
}
static inline vi v2_to_int_string(VCtx *c,vi a,VLoc l) {
    v_check(c,l); char tmp[32]; const int n=snprintf(tmp,sizeof tmp,"%" PRId64,a);
    if (n<=0 || (size_t)n>=sizeof tmp) v_fail(c,l,"Integer formatting failed");
    v2_charge(c,(size_t)n,l);
    const V2Ref r={{NULL,(size_t)n,(size_t)n,(size_t)n},NULL,0};
    vi h=v2_append(c,r,true,l); V2Context *b=(V2Context *)c;
    memcpy(b->slots[b->used-1u].owned,tmp,(size_t)n); v_check(c,l); return h;
}
/* UTF-8 is self-synchronizing: a valid nonempty needle cannot start at a
 * continuation byte. Search bytes once, return the match's SCALAR index.
 * Direct comparisons are bounded for short needles; a constant-workspace
 * Two-Way search avoids large scratch allocations and quadratic work. */
#include "text-two-way.h"
static inline vi v2_find(VCtx *c,vi hay,vi needle,VLoc l) {
    v_check(c,l);
    const VText h=v2_ref(c,hay,l).text,n=v2_ref(c,needle,l).text;
    if (!n.n) return 0;
    if (n.n>h.n) return -1;
    size_t pos=SIZE_MAX;
    if (n.n<=16u) {
        for (size_t i=0;i<=h.n-n.n;++i) {
            if (!(i&1023u)) v_check(c,l);
            if (h.bytes[i]==n.bytes[0] && !memcmp(h.bytes+i,n.bytes,n.n)) {pos=i;break;}
        }
    } else pos=v2_two_way_find(c,h.bytes,h.n,n.bytes,n.n,l);
    if (pos==SIZE_MAX) return -1;
    if (h.n==h.scalars) return (vi)pos;
    size_t scalars=0;
    for (size_t i=0;i<pos;i+=v2_width((unsigned char)h.bytes[i])) {
        if (!(scalars&1023u)) v_check(c,l);
        ++scalars;
    }
    v_check(c,l); return (vi)scalars;
}
#endif
