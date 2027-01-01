#ifndef MELLOKU_COLLECTIONS_VEC_H
#define MELLOKU_COLLECTIONS_VEC_H

#define V5_VECTOR_MAX_LENGTH ((size_t)1000000u)

struct V5Vector {
    uint32_t type;
    size_t size, capacity;
    vi *items;
};

static inline void v5_vectors_destroy(V5Context *b) {
    free(b->vector_pending);
    b->vector_pending=NULL;
    for(size_t i=0;i<b->vector_count;++i) free(b->vectors[i].items);
    free(b->vectors);
    b->vectors=NULL;
    b->vector_count=b->vector_cap=0;
}

static inline V5Vector *v5_vec_access(VCtx *c,uint32_t type,vi h,VLoc l) {
    V5Context *b=(V5Context *)c;
    if(h<0||(uint64_t)h>=b->vector_count) v_fail(c,l,"Invalid vector access");
    V5Vector *v=&b->vectors[(size_t)h];
    if(v->type!=type) v_fail(c,l,"Invalid vector access");
    return v;
}

static inline size_t v5_vec_checked_index(VCtx *c,const V5Vector *v,vi i,VLoc l) {
    if(i<0||(uint64_t)i>=v->size){
        char message[120];
        snprintf(message,sizeof message,"Vector index %" PRId64 " out of bounds (length %zu)",i,v->size);
        v_fail(c,l,message);
    }
    return (size_t)i;
}

static inline vi v5_vec_new(VCtx *c,uint32_t type,vi capacity,VLoc l) {
    V5Context *b=(V5Context *)c;
    (void)v4_desc(c,type,false,l,"Invalid vector record type");
    if(capacity<0||(uint64_t)capacity>V5_VECTOR_MAX_LENGTH)
        v_fail(c,l,"Vector capacity must be between 0 and 1000000");
    v_check(c,l);
    v_reserve(c,16u+8u*(uint64_t)capacity,l);
    if((uintmax_t)b->vector_count>=(uintmax_t)V_INT_MAX)
        v_fail(c,l,"Native vector storage exhausted");
    const size_t table_cap=v4_grown(c,b->vector_cap,b->vector_count+1u,sizeof *b->vectors,l);
    if(table_cap!=b->vector_cap){
        V5Vector *fresh=realloc(b->vectors,table_cap*sizeof *fresh);
        if(!fresh) v_fail(c,l,"Native vector storage exhausted");
        b->vectors=fresh;b->vector_cap=table_cap;
    }
    /* Only the initialized prefix is readable. Empty spare slots are not
     * materialized records and cannot be inspected by guest operations. */
    if(capacity){
        b->vector_pending=malloc((size_t)capacity*sizeof *b->vector_pending);
        if(!b->vector_pending) v_fail(c,l,"Native vector storage exhausted");
    }
    v_check(c,l);
    b->vectors[b->vector_count]=(V5Vector){type,0,(size_t)capacity,b->vector_pending};
    b->vector_pending=NULL;
    return (vi)b->vector_count++;
}

static inline vi v5_vec_length(VCtx *c,uint32_t type,vi h,VLoc l) {
    V5Vector *v=v5_vec_access(c,type,h,l);
    v_check(c,l);
    return (vi)v->size;
}

static inline vi v5_vec_get(VCtx *c,uint32_t type,vi h,vi i,VLoc l) {
    V5Vector *v=v5_vec_access(c,type,h,l);
    v_check(c,l);
    return v->items[v5_vec_checked_index(c,v,i,l)];
}

static inline vi v5_vec_set(VCtx *c,uint32_t type,vi h,vi i,vi value,VLoc l) {
    V5Vector *v=v5_vec_access(c,type,h,l);
    (void)v4_entry(c,value,type,l,"Invalid vector element type");
    v_check(c,l);
    v->items[v5_vec_checked_index(c,v,i,l)]=value;
    v_check(c,l);
    return value;
}

static inline vi v5_vec_push(VCtx *c,uint32_t type,vi h,vi value,VLoc l) {
    V5Context *b=(V5Context *)c;
    V5Vector *v=v5_vec_access(c,type,h,l);
    (void)v4_entry(c,value,type,l,"Invalid vector element type");
    v_check(c,l);
    if(v->size==V5_VECTOR_MAX_LENGTH) v_fail(c,l,"Vector length limit exceeded");
    if(v->size==v->capacity){
        size_t cap=v->size*2u;
        if(cap<4u) cap=4u;
        if(cap>V5_VECTOR_MAX_LENGTH) cap=V5_VECTOR_MAX_LENGTH;
        v_reserve(c,8u*(uint64_t)cap,l);
        b->vector_pending=malloc(cap*sizeof *b->vector_pending);
        if(!b->vector_pending) v_fail(c,l,"Native vector storage exhausted");
        /* Copy initialized handles in chunks, matching portable polling at
         * every 4096 slots. The old vector is untouched if copying traps. */
        for(size_t i=0;i<v->size;){
            v_check(c,l);
            size_t n=v->size-i;
            if(n>4096u) n=4096u;
            memcpy(b->vector_pending+i,v->items+i,n*sizeof *v->items);
            i+=n;
        }
        v_check(c,l);
        free(v->items);
        v->items=b->vector_pending;
        v->capacity=cap;
        b->vector_pending=NULL;
    }
    v->items[v->size++]=value;
    v_check(c,l);
    return (vi)v->size;
}

static inline vi v5_vec_pop(VCtx *c,uint32_t type,vi h,VLoc l) {
    V5Vector *v=v5_vec_access(c,type,h,l);
    v_check(c,l);
    if(!v->size) v_fail(c,l,"Cannot pop an empty vector");
    vi value=v->items[--v->size];
    v->items[v->size]=0;
    v_check(c,l);
    return value;
}

#endif
