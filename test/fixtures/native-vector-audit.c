/* Trusted C helper audit against the actual native vector header, not a
 * verifier for arbitrary C. Build with GCC/Clang and ASan/UBSan. */
#include "text-runtime.h"
#define V_TEXT_LITERAL_COUNT 1u
static const VText v_literals[]={{"abc",3,3,3}};
#include "text-ops.h"
#include "text-v2-ops.h"
#include "stream-ops.h"
#include "data-types.h"
#define V4_DESCRIPTOR_COUNT 3u
static const V4Desc v4_descriptors[]={
    {0,1,{-1}}, {0,1,{-1}}, {1,1,{0}}
};
#include "data-ops.h"
#include "collections-types.h"
#include "collections-vec.h"
#include <assert.h>

static void destroy(V5Context *b){
    v5_vectors_destroy(b);
    v4_destroy(&b->base);
    v3_destroy(&b->base.base);
    v2_destroy(&b->base.base.base);
    v_destroy(&b->base.base.base.base.core);
    free(b);
}

static V5Context *context(void){
    V5Context *b=calloc(1,sizeof *b);
    assert(b);
    b->base.base.fd=-1;
    v_init(&b->base.base.base.base.core,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1.0,NULL);
    return b;
}

static void growth(void){
    V5Context *b=context();
    VCtx *c=&b->base.base.base.base.core;
    if(setjmp(c->trap)) abort();
    vi a=v4_record_new(c,1,(VSlot[]){{.i=101}},1,1);
    vi other=v4_record_new(c,1,(VSlot[]){{.i=-202}},1,1);
    uint64_t before=c->allocation;
    vi h=v5_vec_new(c,1,0,1);
    assert(before-c->allocation==16);
    for(size_t i=0;i<80u;++i) (void)v5_vec_new(c,1,2,1);
    before=c->allocation;
    for(vi i=1;i<=5;++i) assert(v5_vec_push(c,1,h,a,1)==i);
    assert(before-c->allocation==32+64);
    assert(v5_vec_get(c,1,h,0,1)==a);
    assert(v5_vec_set(c,1,h,1,other,1)==other);
    assert(v5_vec_get(c,1,h,1,1)==other);
    before=c->allocation;
    assert(v5_vec_pop(c,1,h,1)==a);
    assert(v5_vec_push(c,1,h,other,1)==5);
    assert(c->allocation==before);
    assert(v4_record_get(c,other,1,0,1).i==-202);
    vi full=v5_vec_new(c,1,1000000,1);
    for(vi i=0;i<1000000;++i) assert(v5_vec_push(c,1,full,a,1)==i+1);
    assert(v5_vec_get(c,1,full,999999,1)==a);
    if(!setjmp(c->trap)){(void)v5_vec_push(c,1,full,a,19);abort();}
    assert(c->error_loc==19&&!strcmp(c->error,"Vector length limit exceeded"));
    assert(v5_vec_length(c,1,full,1)==1000000);
    destroy(b);
}

static void reject(unsigned which){
    V5Context *b=context();
    VCtx *c=&b->base.base.base.base.core;
    if(setjmp(c->trap)) abort();
    vi a=v4_record_new(c,1,(VSlot[]){{.i=101}},1,1);
    vi foreign=v4_record_new(c,2,(VSlot[]){{.i=101}},1,1);
    vi h=v5_vec_new(c,1,1,1);
    assert(v5_vec_push(c,1,h,a,1)==1);
    vi empty=v5_vec_new(c,1,0,1);
    if(which==10) c->allocation=31;
    static _Atomic int32_t cancel;
    if(which==11){atomic_store(&cancel,1);c->cancel_flag=&cancel;}
    uint64_t before=c->allocation;
    if(!setjmp(c->trap)){
        switch(which){
            case 0:(void)v5_vec_new(c,1,-1,42);break;
            case 1:(void)v5_vec_new(c,1,1000001,42);break;
            case 2:(void)v5_vec_get(c,1,h,-1,42);break;
            case 3:(void)v5_vec_get(c,1,h,1,42);break;
            case 4:(void)v5_vec_set(c,1,h,0,foreign,42);break;
            case 5:(void)v5_vec_push(c,1,h,foreign,42);break;
            case 6:(void)v5_vec_get(c,2,h,0,42);break;
            case 7:(void)v5_vec_get(c,1,-1,0,42);break;
            case 8:(void)v5_vec_pop(c,1,empty,42);break;
            case 9:(void)v5_vec_new(c,3,0,42);break;
            case 10:case 11:(void)v5_vec_push(c,1,h,a,42);break;
            default:abort();
        }
        abort();
    }
    assert(c->error_loc==42&&c->allocation==before);
    assert(b->vector_count==2&&b->vectors[h].size==1&&b->vectors[h].capacity==1&&b->vectors[h].items[0]==a);
    assert(!b->vector_pending);
    if(which==10) assert(!strcmp(c->error,"Execution allocation limit exceeded"));
    if(which==11) assert(!strcmp(c->error,"Execution cancelled"));
    destroy(b);
}

int main(void){
    growth();
    for(unsigned i=0;i<12u;++i)reject(i);
    puts("PASS vector growth, exact charges, stable handles, 1,000,000 cap, 12 rejected operations with unchanged state");
}
