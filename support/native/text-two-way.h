#ifndef MELLOKU_NATIVE_TEXT_TWO_WAY_H
#define MELLOKU_NATIVE_TEXT_TWO_WAY_H
/* Constant-workspace Crochemore/Perrin Two-Way byte search. The signed
 * maximal-suffix index -1 is represented by its split position 0; all
 * indexing and shifts remain in range without signed/unsigned wrap. */
static inline void v2_search_poll(VCtx *c,VLoc l,size_t *work) {
    if (++*work == 1024u) {*work=0; v_check(c,l);}
}
static inline size_t v2_critical_suffix(VCtx *c,const unsigned char *n,size_t len,
                                       bool reverse,size_t *period,VLoc l,size_t *work) {
    size_t split=0, j=0, k=1, p=1;
    while (k < len-j) {
        v2_search_poll(c,l,work);
        const unsigned a=n[j+k], b=n[split+k-1u];
        if (a==b) {
            if (k==p) {j+=p; k=1;} else ++k;
        } else if (reverse ? a>b : a<b) {
            j+=k; k=1; p=(j+1u)-split;
        } else {
            split=j+1u; j=split; k=1; p=1;
        }
    }
    *period=p; return split;
}
/* Return a byte offset or SIZE_MAX. Needles/haystacks are immutable; the
 * UTF8 caller converts the byte offset to its scalar index. Searches also
 * work for arbitrary bytes, including NUL. No heap/temporary prefix array. */
static inline size_t v2_two_way_find(VCtx *c,const char *hay,size_t hn,
                                     const char *needle,size_t nn,VLoc l) {
    v_check(c,l);
    if (!nn) return 0;
    if (nn>hn) return SIZE_MAX;
    /* Actual native string lengths are constrained by the safe integer
     * allocation model. Fail closed even if a future C caller bypasses it. */
    if (hn==SIZE_MAX) v_fail(c,l,"Native text search bounds exceeded");
    const unsigned char *h=(const unsigned char *)hay,*n=(const unsigned char *)needle;
    size_t work=0,p1,p2,split=v2_critical_suffix(c,n,nn,false,&p1,l,&work);
    const size_t other=v2_critical_suffix(c,n,nn,true,&p2,l,&work);
    if (other>split) {split=other; p1=p2;}
    size_t period=p1, retained=0;
    bool periodic=period<=nn && split<=nn-period;
    if (periodic) for(size_t i=0;i<split;++i) {
        v2_search_poll(c,l,&work);
        if (n[i]!=n[i+period]) {periodic=false; break;}
    }
    if (periodic) retained=nn-period;
    else period=split>nn-split?split:(nn-split)+1u;

    const size_t max_pos=hn-nn;
    size_t pos=0,memory=0;
    for (;;) {
        v2_search_poll(c,l,&work);
        size_t k=split>memory?split:memory;
        /* Right half first. If mismatched, shift based on the critical
         * factorization; no remaining prefix can begin in skipped bytes. */
        while(k<nn && n[k]==h[pos+k]) {v2_search_poll(c,l,&work);++k;}
        size_t shift;
        if (k<nn) {shift=(k-split)+1u; memory=0;}
        else {
            /* Right half matched. Check the left half backwards; when the
             * periodic shift preserves a known prefix, omit those bytes. */
            k=split;
            while(k>memory && n[k-1u]==h[pos+k-1u]) {v2_search_poll(c,l,&work);--k;}
            if(k<=memory) {v_check(c,l);return pos;}
            shift=period; memory=retained;
        }
        if (shift>max_pos-pos) {v_check(c,l);return SIZE_MAX;}
        pos+=shift;
    }
}
#endif
