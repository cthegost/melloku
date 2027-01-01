#ifndef MELLOKU_DATA_OPS_H
#define MELLOKU_DATA_OPS_H
#if !defined(V4_DESCRIPTOR_COUNT)
#error "Missing native data descriptors"
#endif
_Static_assert(V4_DESCRIPTOR_COUNT<=4096u && V4_DESCRIPTOR_COUNT<=sizeof v4_descriptors/sizeof v4_descriptors[0],
               "Invalid native data descriptor table");
static inline void v4_destroy(V4Context *b) {
    free(b->items); free(b->payloads);
    b->items=NULL; b->payloads=NULL;
    b->used=b->capacity=b->slots=b->slot_cap=0;
}
static inline const V4Desc *v4_desc(VCtx *c,uint32_t type,bool expect_enum,VLoc l,const char *error) {
    if (!type||type>V4_DESCRIPTOR_COUNT) v_fail(c,l,error);
    const V4Desc *d=&v4_descriptors[type-1u];
    if (d->is_enum!=expect_enum||!d->count||d->count>32u) v_fail(c,l,error);
    return d;
}
static inline const V4Entry *v4_entry(VCtx *c,vi handle,uint32_t type,VLoc l,const char *error) {
    V4Context *b=(V4Context *)c;
    if (handle<0||(uint64_t)handle>=b->used) v_fail(c,l,error);
    const V4Entry *e=&b->items[(size_t)handle];
    if (e->type!=type||e->off>b->slots||e->count>b->slots-e->off) v_fail(c,l,error);
    return e;
}
static inline void v4_value(VCtx *c,int32_t type,VSlot value,VLoc l,const char *error) {
    if (type>0) {(void)v4_entry(c,value.i,(uint32_t)type,l,error);return;}
    switch(type){
        case -1: if(value.i<V_INT_MIN||value.i>V_INT_MAX) v_fail(c,l,error);break;
        case -2: if(value.i!=0&&value.i!=1) v_fail(c,l,error);break;
        case -3: (void)v2_ref(c,value.i,l);break;
        case -4: break; /* IEEE binary64 includes infinities, NaN and signed zero. */
        default:v_fail(c,l,error);
    }
}
static inline size_t v4_grown(VCtx *c,size_t cap,size_t need,size_t item,VLoc l) {
    if (need>SIZE_MAX/item) v_fail(c,l,"Native data storage exhausted");
    if (cap>=need) return cap;
    size_t grown=cap?cap:8u;
    while(grown<need){
        if(grown>SIZE_MAX/2u/item){grown=need;break;}
        grown*=2u;
    }
    return grown;
}
static inline vi v4_append(VCtx *c,uint32_t type,uint8_t tag,uint8_t count,const VSlot *values,VLoc l) {
    V4Context *b=(V4Context *)c;
    if ((uintmax_t)b->used>=(uintmax_t)V_INT_MAX||count>32u||count>SIZE_MAX-b->slots)
        v_fail(c,l,"Native data storage exhausted");
    const size_t cap=v4_grown(c,b->capacity,b->used+1u,sizeof *b->items,l);
    if(cap!=b->capacity){
        V4Entry *fresh=realloc(b->items,cap*sizeof *fresh);
        if(!fresh) v_fail(c,l,"Native data storage exhausted");
        b->items=fresh;b->capacity=cap;
    }
    const size_t slot_cap=v4_grown(c,b->slot_cap,b->slots+count,sizeof *b->payloads,l);
    if(slot_cap!=b->slot_cap){
        VSlot *fresh=realloc(b->payloads,slot_cap*sizeof *fresh);
        if(!fresh) v_fail(c,l,"Native data storage exhausted");
        b->payloads=fresh;b->slot_cap=slot_cap;
    }
    /* Indices survive both reallocs. The caller supplies inert stack values,
     * not pointers into this arena. All allocated memory is immediately
     * rooted in the invocation for longjmp cleanup; publish the object only
     * after its immutable payload is copied. */
    if(count) memcpy(b->payloads+b->slots,values,(size_t)count*sizeof *values);
    b->items[b->used]=(V4Entry){b->slots,type,tag,count};
    b->slots+=count;
    return (vi)b->used++;
}
static inline vi v4_record_new(VCtx *c,uint32_t type,const VSlot *values,size_t count,VLoc l) {
    const char *error="Invalid record constructor arguments";
    v_check(c,l);
    const V4Desc *d=v4_desc(c,type,false,l,error);
    if(count!=d->count) v_fail(c,l,error);
    for(size_t i=0;i<count;++i) v4_value(c,d->fields[i],values[i],l,error);
    v_reserve(c,16u+8u*(uint64_t)count,l);
    const vi h=v4_append(c,type,0,(uint8_t)count,values,l);
    v_check(c,l);return h;
}
static inline VSlot v4_record_get(VCtx *c,vi handle,uint32_t type,size_t index,VLoc l) {
    const char *error="Invalid record access";
    const V4Desc *d=v4_desc(c,type,false,l,error);
    const V4Entry *e=v4_entry(c,handle,type,l,error);
    if(e->count!=d->count||index>=e->count) v_fail(c,l,error);
    return ((V4Context *)c)->payloads[e->off+index];
}
static inline vi v4_enum_new(VCtx *c,uint32_t type,size_t tag,bool present,VSlot value,VLoc l) {
    const char *error="Invalid enum construction";
    v_check(c,l);
    const V4Desc *d=v4_desc(c,type,true,l,error);
    if(tag>=d->count||present!=(d->fields[tag]!=0)) v_fail(c,l,error);
    if(present) v4_value(c,d->fields[tag],value,l,error);
    v_reserve(c,present?24u:16u,l);
    const vi h=v4_append(c,type,(uint8_t)tag,present?1u:0u,&value,l);
    v_check(c,l);return h;
}
static inline vi v4_enum_tag(VCtx *c,vi handle,uint32_t type,VLoc l) {
    const char *error="Invalid enum match";
    const V4Desc *d=v4_desc(c,type,true,l,error);
    const V4Entry *e=v4_entry(c,handle,type,l,error);
    if(e->tag>=d->count||e->count!=(d->fields[e->tag]!=0)) v_fail(c,l,error);
    return e->tag;
}
static inline VSlot v4_enum_get(VCtx *c,vi handle,uint32_t type,size_t tag,VLoc l) {
    const char *error="Invalid enum payload access";
    if((uint64_t)v4_enum_tag(c,handle,type,l)!=tag) v_fail(c,l,error);
    const V4Entry *e=v4_entry(c,handle,type,l,error);
    if(e->count!=1u) v_fail(c,l,error);
    return ((V4Context *)c)->payloads[e->off];
}
#endif
