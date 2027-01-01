#ifndef MELLOKU_COLLECTIONS_MAP_H
#define MELLOKU_COLLECTIONS_MAP_H
/* Insertion-order slots with a bounded deterministic AVL index. Links
 * are slot indices, never pointers, and key tokens are immutable text. */
#define V5_MAP_MAX 65536u
#define V5_MAP_KEY_UNITS 4096u
typedef struct V5MapNode {
    vi key,value;
    int32_t left,right;
    uint8_t height;
} V5MapNode;
struct V5Map {
    V5MapNode *nodes;
    size_t size,cap;
    uint32_t type;
    int32_t root,recent;
};
static inline void v5_maps_destroy(V5Context *b) {
    for(size_t i=0;i<b->map_count;++i) free(b->maps[i].nodes);
    free(b->maps);b->maps=NULL;b->map_count=b->map_cap=0;
}
static inline V5Map *v5_map_ref(VCtx *c,uint32_t type,vi h,VLoc l) {
    V5Context *b=(V5Context *)c;
    if(h<0||(uint64_t)h>=b->map_count||b->maps[(size_t)h].type!=type)
        v_fail(c,l,"Invalid map access");
    return &b->maps[(size_t)h];
}
static inline vi v5_map_new(VCtx *c,uint32_t type,VLoc l) {
    V5Context *b=(V5Context *)c;
    (void)v4_desc(c,type,false,l,"Invalid map record type");
    v_check(c,l);v_reserve(c,24u,l);
    if((uintmax_t)b->map_count>=(uintmax_t)V_INT_MAX) v_fail(c,l,"Native map storage exhausted");
    size_t cap=v4_grown(c,b->map_cap,b->map_count+1u,sizeof *b->maps,l);
    if(cap!=b->map_cap){
        V5Map *fresh=realloc(b->maps,cap*sizeof *fresh);
        if(!fresh) v_fail(c,l,"Native map storage exhausted");
        b->maps=fresh;b->map_cap=cap;
    }
    const size_t h=b->map_count++;
    b->maps[h]=(V5Map){.type=type,.root=-1,.recent=-1};
    v_check(c,l);return (vi)h;
}
static inline VText v5_map_key(VCtx *c,vi key,VLoc l) {
    VText t=v2_ref(c,key,l).text;
    if(t.units>V5_MAP_KEY_UNITS) v_fail(c,l,"Map key must contain at most 4096 UTF-16 units");
    return t;
}
/* Inputs are already valid scalar UTF-8. UTF-16 order differs from
 * scalar order: astral characters sort between U+D7FF and U+E000.
 * A monotone rank within this reordered scalar domain avoids decoding
 * two UTF-16 units and preserves JS prefix ordering. */
static inline uint32_t v5_map_rank(const unsigned char **p) {
    uint32_t n=*(*p)++;
    if(n>=0xf0){
        n=(n&7u)<<18;n|=(uint32_t)(*(*p)++&63u)<<12;
        n|=(uint32_t)(*(*p)++&63u)<<6;n|=*(*p)++&63u;
    }else if(n>=0xe0){
        n=(n&15u)<<12;n|=(uint32_t)(*(*p)++&63u)<<6;n|=*(*p)++&63u;
    }else if(n>=0xc0){n=(n&31u)<<6;n|=*(*p)++&63u;}
    if(n>=0x10000u)return n-0x10000u+0xd800u;
    if(n>=0xe000u)return n+0x100000u;
    return n;
}
static inline int v5_map_cmp(VText a,VText b) {
    if(a.units==a.scalars&&b.units==b.scalars){
        size_t n=a.n<b.n?a.n:b.n;
        int d=n?memcmp(a.bytes,b.bytes,n):0;
        return d?d:(a.n>b.n)-(a.n<b.n);
    }
    const unsigned char *p=(const unsigned char *)a.bytes,*q=(const unsigned char *)b.bytes;
    /* Use lengths, not pointer subtraction for empty views. */
    size_t i=0,j=0;
    while(i<a.n&&j<b.n){
        const unsigned char *oldp=p,*oldq=q;
        uint32_t x=v5_map_rank(&p),y=v5_map_rank(&q);
        if(x!=y)return x<y?-1:1;
        i+=(size_t)(p-oldp);j+=(size_t)(q-oldq);
    }
    return (i<a.n)-(j<b.n);
}
static inline bool v5_map_equal(VText a,VText b) {
    return a.n==b.n&&(!a.n||memcmp(a.bytes,b.bytes,a.n)==0);
}
static inline size_t v5_map_slot(VCtx *c,V5Map *m,vi i,VLoc l) {
    if(i<0||(uint64_t)i>=m->size){
        char msg[128];
        snprintf(msg,sizeof msg,"Map index %"PRId64" out of bounds (length %zu)",i,m->size);
        v_fail(c,l,msg);
    }
    return (size_t)i;
}
static inline vi v5_map_length(VCtx *c,uint32_t type,vi h,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);v_check(c,l);return (vi)m->size;
}
static inline int32_t v5_map_find(VCtx *c,V5Map *m,VText k,VLoc l) {
    if(m->recent>=0&&v5_map_equal(v2_ref(c,m->nodes[m->recent].key,l).text,k))return m->recent;
    int32_t at=m->root;
    while(at>=0){
        V5MapNode *n=&m->nodes[at];
        int cmp=v5_map_cmp(k,v2_ref(c,n->key,l).text);
        if(!cmp){m->recent=at;return at;}
        at=cmp<0?n->left:n->right;v_check(c,l);
    }
    return -1;
}
static inline vi v5_map_index(VCtx *c,uint32_t type,vi h,vi key,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);v_check(c,l);return v5_map_find(c,m,v5_map_key(c,key,l),l);
}
static inline vi v5_map_has(VCtx *c,uint32_t type,vi h,vi key,VLoc l) {
    return v5_map_index(c,type,h,key,l)>=0;
}
static inline vi v5_map_get(VCtx *c,uint32_t type,vi h,vi key,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);
    vi i=v5_map_index(c,type,h,key,l);
    if(i<0)v_fail(c,l,"Map key not found");
    return m->nodes[i].value;
}
static inline vi v5_map_get_at(VCtx *c,uint32_t type,vi h,vi i,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);v_check(c,l);
    return m->nodes[v5_map_slot(c,m,i,l)].value;
}
static inline vi v5_map_key_at(VCtx *c,uint32_t type,vi h,vi i,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);v_check(c,l);
    return m->nodes[v5_map_slot(c,m,i,l)].key;
}
static inline vi v5_map_set_at(VCtx *c,uint32_t type,vi h,vi i,vi value,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);
    (void)v4_entry(c,value,type,l,"Invalid map element type");
    v_check(c,l);m->nodes[v5_map_slot(c,m,i,l)].value=value;v_check(c,l);return value;
}
static inline int v5_map_height(V5Map *m,int32_t i){return i<0?0:m->nodes[i].height;}
static inline void v5_map_refresh(V5Map *m,int32_t i){
    V5MapNode *n=&m->nodes[i];int a=v5_map_height(m,n->left),b=v5_map_height(m,n->right);
    n->height=(uint8_t)(1+(a>b?a:b));
}
static inline int32_t v5_map_rotate_right(V5Map *m,int32_t a){
    int32_t b=m->nodes[a].left;m->nodes[a].left=m->nodes[b].right;m->nodes[b].right=a;
    v5_map_refresh(m,a);v5_map_refresh(m,b);return b;
}
static inline int32_t v5_map_rotate_left(V5Map *m,int32_t a){
    int32_t b=m->nodes[a].right;m->nodes[a].right=m->nodes[b].left;m->nodes[b].left=a;
    v5_map_refresh(m,a);v5_map_refresh(m,b);return b;
}
static inline int32_t v5_map_balance(V5Map *m,int32_t i){
    v5_map_refresh(m,i);V5MapNode *n=&m->nodes[i];
    int d=v5_map_height(m,n->left)-v5_map_height(m,n->right);
    if(d>1){
        V5MapNode *a=&m->nodes[n->left];
        if(v5_map_height(m,a->left)<v5_map_height(m,a->right))n->left=v5_map_rotate_left(m,n->left);
        return v5_map_rotate_right(m,i);
    }
    if(d< -1){
        V5MapNode *a=&m->nodes[n->right];
        if(v5_map_height(m,a->right)<v5_map_height(m,a->left))n->right=v5_map_rotate_right(m,n->right);
        return v5_map_rotate_left(m,i);
    }
    return i;
}
static inline vi v5_map_set(VCtx *c,uint32_t type,vi h,vi token,vi value,VLoc l) {
    V5Map *m=v5_map_ref(c,type,h,l);
    (void)v4_entry(c,value,type,l,"Invalid map element type");
    v_check(c,l);VText key=v5_map_key(c,token,l);
    if(m->recent>=0&&v5_map_equal(key,v2_ref(c,m->nodes[m->recent].key,l).text))
        return v5_map_set_at(c,type,h,m->recent,value,l);
    /* Store the entire search path before allocating. AVL height at
     * 65536 nodes is less than 32. No fallible traversal or pointer into
     * old storage remains after the single append commits. */
    int32_t path[32],at=m->root;
    bool left[32];size_t depth=0;
    while(at>=0){
        v_check(c,l);
        int cmp=v5_map_cmp(key,v2_ref(c,m->nodes[at].key,l).text);
        if(!cmp){m->nodes[at].value=value;m->recent=at;v_check(c,l);return value;}
        if(depth>=32u)v_fail(c,l,"Invalid map tree");
        path[depth]=at;left[depth]=cmp<0;at=left[depth++]?m->nodes[at].left:m->nodes[at].right;
    }
    v_check(c,l);
    if(m->size==V5_MAP_MAX)v_fail(c,l,"Map entry limit exceeded");
    v_reserve(c,64u,l);
    if(m->size==m->cap){
        size_t cap=m->cap?m->cap*2u:8u;
        V5MapNode *fresh=realloc(m->nodes,cap*sizeof *fresh);
        if(!fresh)v_fail(c,l,"Native map storage exhausted");
        m->nodes=fresh;m->cap=cap;
    }
    at=(int32_t)m->size++;m->nodes[at]=(V5MapNode){token,value,-1,-1,1};m->recent=at;
    while(depth){
        --depth;
        if(left[depth])m->nodes[path[depth]].left=at;
        else m->nodes[path[depth]].right=at;
        at=v5_map_balance(m,path[depth]);
    }
    m->root=at;v_check(c,l);return value;
}
#endif
