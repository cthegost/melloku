#ifndef MELLOKU_BULK_RUNTIME_H
#define MELLOKU_BULK_RUNTIME_H
/* A separate trusted C17 bulk ABI. Old VCtx, runner and integer ABI remain
 * unchanged. f64_array handles have their own invocation-local table. */
#include "runtime.h"
_Static_assert(sizeof(double)==8 && CHAR_BIT==8, "binary64 storage required");
typedef struct VFloatArray {
    vi length;
    double values[];
} VFloatArray;
typedef struct VBulkCtx {
    VCtx core; /* first-member pointer conversion, no global state */
    VFloatArray **f64_arrays;
    size_t f64_count, f64_capacity;
    double *pending_result;
    size_t pending_length;
} VBulkCtx;

/* Scrub only owned bytes, without claiming physical/allocator zeroization.
 * Volatile accesses cannot be elided by ordinary optimizing compilers. */
static inline void v_bulk_wipe(void *memory,size_t bytes) {
    volatile unsigned char *p=memory;
    while(bytes--) *p++=0;
}
static inline void v_bulk_destroy(VBulkCtx *b) {
    for(size_t i=0;i<b->f64_count;i++){
        VFloatArray *a=b->f64_arrays[i];
        v_bulk_wipe(a->values,(size_t)a->length*sizeof(double));free(a);
    }
    free(b->f64_arrays);b->f64_arrays=NULL;b->f64_count=0;b->f64_capacity=0;
    if(b->pending_result){
        v_bulk_wipe(b->pending_result,b->pending_length*sizeof(double));free(b->pending_result);
        b->pending_result=NULL;b->pending_length=0;
    }
    v_destroy(&b->core);
}
static inline VFloatArray *v_f64_array(VCtx *c,vi handle,VLoc loc) {
    VBulkCtx *b=(VBulkCtx *)c;
    if(handle<=0||(uint64_t)handle>b->f64_count)
        v_fail(c,loc,"Invalid native f64_array handle");
    return b->f64_arrays[(size_t)handle-1u];
}
static inline vi v_f64_array_new(VCtx *c,vi length,VLoc loc) {
    VBulkCtx *b=(VBulkCtx *)c;
    if(length<0||length>V_MAX_ARRAY_LENGTH)
        v_fail(c,loc,"f64_array length must be between 0 and 1000000");
    v_check(c,loc);
    v_reserve(c,UINT64_C(16)+(uint64_t)length*UINT64_C(8),loc);
    if(b->f64_count>=(uint64_t)V_INT_MAX)v_fail(c,loc,"Native allocation failed");
    if(b->f64_count==b->f64_capacity){
        if(b->f64_capacity>SIZE_MAX/2u/sizeof(*b->f64_arrays))v_fail(c,loc,"Native allocation failed");
        size_t next=b->f64_capacity?b->f64_capacity*2u:16u;
        VFloatArray **table=realloc(b->f64_arrays,next*sizeof(*table));
        if(!table)v_fail(c,loc,"Native allocation failed");
        b->f64_arrays=table;b->f64_capacity=next;
    }
    if((uint64_t)length>(SIZE_MAX-sizeof(VFloatArray))/sizeof(double))v_fail(c,loc,"Native allocation failed");
    VFloatArray *a=calloc(1u,sizeof(*a)+(size_t)length*sizeof(double));
    if(!a)v_fail(c,loc,"Native allocation failed");
    a->length=length;b->f64_arrays[b->f64_count++]=a;
    v_check(c,loc);return (vi)b->f64_count;
}
static inline size_t v_f64_array_index(VCtx *c,VFloatArray *a,vi index,VLoc loc) {
    if(index<0||index>=a->length){
        char message[128];
        snprintf(message,sizeof message,"Array index %" PRId64 " out of bounds (length %" PRId64 ")",index,a->length);
        v_fail(c,loc,message);
    }
    return (size_t)index;
}
static inline vi v_f64_array_length(VCtx *c,vi handle,VLoc loc) {
    v_check(c,loc);vi n=v_f64_array(c,handle,loc)->length;v_check(c,loc);return n;
}
static inline double v_f64_array_get(VCtx *c,vi handle,vi index,VLoc loc) {
    v_check(c,loc);VFloatArray *a=v_f64_array(c,handle,loc);
    double value=a->values[v_f64_array_index(c,a,index,loc)];v_check(c,loc);return value;
}
static inline double v_f64_array_set(VCtx *c,vi handle,vi index,double value,VLoc loc) {
    v_check(c,loc);VFloatArray *a=v_f64_array(c,handle,loc);
    a->values[v_f64_array_index(c,a,index,loc)]=value;v_check(c,loc);return value;
}
static inline vi v_bulk_snapshot(VCtx *c,const double *input,size_t length,VLoc loc) {
    if(length>(size_t)V_MAX_ARRAY_LENGTH||(length&&!input))
        v_fail(c,loc,"Invalid f64_array input buffer");
    const vi handle=v_f64_array_new(c,(vi)length,loc);
    VFloatArray *a=v_f64_array(c,handle,loc);
    if(length)memcpy(a->values,input,length*sizeof(double));
    v_check(c,loc);return handle;
}
/* Prepare independently owned result; pending allocation is retained in
 * the heap-owned context until every check succeeds (longjmp-safe). */
static inline void v_bulk_prepare_result(VCtx *c,vi handle,VLoc loc) {
    VBulkCtx *b=(VBulkCtx *)c;
    VFloatArray *a=v_f64_array(c,handle,loc);
    const size_t length=(size_t)a->length,bytes=length*sizeof(double);
    v_check(c,loc);v_reserve(c,UINT64_C(16)+(uint64_t)bytes,loc);
    v_check(c,loc);
    if((uint64_t)bytes>c->output)v_fail(c,loc,"Execution output limit exceeded");
    c->output-=(uint64_t)bytes;v_check(c,loc);
    b->pending_result=malloc(bytes?bytes:sizeof(double));
    if(!b->pending_result)v_fail(c,loc,"Native allocation failed");
    b->pending_length=length;
    if(bytes)memcpy(b->pending_result,a->values,bytes);
    v_check(c,loc);
}
#endif
