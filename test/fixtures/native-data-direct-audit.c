/* Trusted C embedding audit; this does not treat arbitrary C pointers as guest data. */
#include "text-runtime.h"
#define V_TEXT_LITERAL_COUNT 1u
static const VText v_literals[]={{"abc",3,3,3}};
#include "text-ops.h"
#include "text-v2-ops.h"
#include "stream-ops.h"
#include "data-types.h"
#define V4_DESCRIPTOR_COUNT 6u
static const V4Desc v4_descriptors[]={
    {0,1,{-1}}, {0,1,{-1}}, /* distinct same-layout records */
    {0,4,{1,-2,-3,-4}},
    {1,3,{0,3,-4}}, {1,3,{0,3,-4}}, /* distinct same-layout enums */
    {0,2,{4,-1}}
};
#include "data-ops.h"
#include <assert.h>

typedef void (*Bad)(VCtx *);
static void invalid(VCtx *c, unsigned i,vi a,vi b,vi deep,vi e,vi unit) {
    switch(i){
      case 0:(void)v4_record_get(c,a,2,0,99);break;
      case 1:(void)v4_record_get(c,a,1,1,99);break;
      case 2:(void)v4_record_get(c,-1,1,0,99);break;
      case 3:(void)v4_record_get(c,INT64_MAX,1,0,99);break;
      case 4:(void)v4_record_get(c,a,0,0,99);break;
      case 5:(void)v4_record_get(c,a,7,0,99);break;
      case 6:(void)v4_record_new(c,1,(VSlot[]){{.i=INT64_MAX}},1,99);break;
      case 7:(void)v4_record_new(c,1,(VSlot[]){{.i=INT64_MIN}},1,99);break;
      case 8:(void)v4_record_new(c,1,(VSlot[]){{.i=0}},0,99);break;
      case 9:(void)v4_record_new(c,1,(VSlot[]){{.i=0},{.i=0}},2,99);break;
      case 10:(void)v4_record_new(c,4,(VSlot[]){{.i=0}},1,99);break;
      case 11:(void)v4_record_new(c,3,(VSlot[]){{.i=b},{.i=1},{.i=0},{.f=1}},4,99);break;
      case 12:(void)v4_record_new(c,3,(VSlot[]){{.i=a},{.i=2},{.i=0},{.f=1}},4,99);break;
      case 13:(void)v4_record_new(c,3,(VSlot[]){{.i=a},{.i=-1},{.i=0},{.f=1}},4,99);break;
      case 14:(void)v4_record_new(c,3,(VSlot[]){{.i=a},{.i=1},{.i=-1},{.f=1}},4,99);break;
      case 15:(void)v4_record_new(c,3,(VSlot[]){{.i=a},{.i=1},{.i=INT64_MAX},{.f=1}},4,99);break;
      case 16:(void)v4_enum_tag(c,e,5,99);break;
      case 17:(void)v4_enum_tag(c,a,4,99);break;
      case 18:(void)v4_enum_get(c,e,4,2,99);break;
      case 19:(void)v4_enum_get(c,unit,4,0,99);break;
      case 20:(void)v4_enum_new(c,4,3,true,(VSlot){.i=deep},99);break;
      case 21:(void)v4_enum_new(c,4,(size_t)-1,true,(VSlot){.i=deep},99);break;
      case 22:(void)v4_enum_new(c,4,0,true,(VSlot){.i=deep},99);break;
      case 23:(void)v4_enum_new(c,4,1,false,(VSlot){.i=0},99);break;
      case 24:(void)v4_enum_new(c,4,1,true,(VSlot){.i=a},99);break;
      case 25:(void)v4_enum_new(c,1,0,true,(VSlot){.i=1},99);break;
      case 26:(void)v4_record_new(c,6,(VSlot[]){{.i=deep},{.i=1}},2,99);break;
      default:abort();
    }
}
static void check(unsigned which) {
    V4Context *b=calloc(1,sizeof *b);
    assert(b);
    b->base.fd=-1;
    VCtx *c=&b->base.base.base.core;
    v_init(c,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1.0,NULL);
    if(setjmp(c->trap)==0){
        vi a=v4_record_new(c,1,(VSlot[]){{.i=101}},1,1);
        vi other=v4_record_new(c,2,(VSlot[]){{.i=101}},1,1);
        vi deep=v4_record_new(c,3,(VSlot[]){{.i=a},{.i=1},{.i=0},{.f=-0.0}},4,1);
        vi e=v4_enum_new(c,4,1,true,(VSlot){.i=deep},1);
        vi unit=v4_enum_new(c,4,0,false,(VSlot){.i=0},1);
        assert(v4_record_get(c,a,1,0,1).i==101);
        assert(signbit(v4_record_get(c,deep,3,3,1).f));
        assert(v4_enum_get(c,e,4,1,1).i==deep);
        assert(v4_enum_tag(c,unit,4,1)==0);
        invalid(c,which,a,other,deep,e,unit);
        abort();
    }else{
        assert(c->error_loc==99);
        /* All five original values remain published; malformed constructor
         * requests trap before appending, and never reserve guest budget. */
        assert(b->used==5);
        assert(b->slots==7);
        assert(c->allocation==V_DEFAULT_ALLOCATION-(24+24+48+24+16));
    }
    v4_destroy(b);v2_destroy(&b->base.base);v3_destroy(&b->base);v_destroy(c);free(b);
}
int main(void){
    for(unsigned i=0;i<27;++i)check(i);
    puts("PASS 27 malformed typed-helper calls rejected before guest effects, valid mixed handles preserved");
}
