#include "text-runtime.h"
#define V_TEXT_LITERAL_COUNT 1u
static const VText v_literals[]={{"",0,0,0}};
#include "text-ops.h"
#include "text-v2-ops.h"
#include "stream-ops.h"
#include "data-types.h"
#define V4_DESCRIPTOR_COUNT 2u
static const V4Desc v4_descriptors[]={{0,1,{-1}},{0,1,{-1}}};
#include "data-ops.h"
#include "collections-types.h"
#include "collections-map.h"
#include <assert.h>

typedef struct UCase { uint32_t cp; size_t n; char bytes[4]; uint16_t u[2]; size_t un; } UCase;
static UCase encode(uint32_t n){
 UCase t={.cp=n,.un=1,.u={(uint16_t)n,0}};
 if(n<=127){t.n=1;t.bytes[0]=(char)n;}
 else if(n<=2047){t.n=2;t.bytes[0]=(char)(0xc0|(n>>6));t.bytes[1]=(char)(0x80|(n&63));}
 else if(n<=65535){t.n=3;t.bytes[0]=(char)(0xe0|(n>>12));t.bytes[1]=(char)(0x80|((n>>6)&63));t.bytes[2]=(char)(0x80|(n&63));}
 else {t.n=4;t.bytes[0]=(char)(0xf0|(n>>18));t.bytes[1]=(char)(0x80|((n>>12)&63));t.bytes[2]=(char)(0x80|((n>>6)&63));t.bytes[3]=(char)(0x80|(n&63));t.un=2;t.u[0]=(uint16_t)(0xd800+((n-65536)>>10));t.u[1]=(uint16_t)(0xdc00+((n-65536)&1023));}
 return t;
}
static uint32_t seed=98123;
static uint32_t random32(void){seed^=seed<<13;seed^=seed>>17;seed^=seed<<5;return seed;}
static UCase arbitrary(void){
 uint32_t n=random32()%0x110000u;
 if(n>=0xd800&&n<=0xdfff)n=0xe000;
 return encode(n);
}
static int sign(int n){return (n>0)-(n<0);}
static int oracle(const uint16_t *a,size_t na,const uint16_t *b,size_t nb){
 for(size_t i=0;i<na&&i<nb;++i)if(a[i]!=b[i])return a[i]<b[i]?-1:1;
 return (na>nb)-(na<nb);
}
static void cmpcases(void){
 for(unsigned k=0;k<100000;++k){
  char a[24],b[24];uint16_t ua[12],ub[12];size_t na=0,nb=0,nu=0,nv=0;
  size_t sa=random32()%6,sb=random32()%6;
  for(size_t i=0;i<sa||i<sb;++i){
   UCase x=arbitrary(),y=(k%3)?arbitrary():x;
   if(i<sa){memcpy(a+na,x.bytes,x.n);na+=x.n;memcpy(ua+nu,x.u,2*x.un);nu+=x.un;}
   if(i<sb){memcpy(b+nb,y.bytes,y.n);nb+=y.n;memcpy(ub+nv,y.u,2*y.un);nv+=y.un;}
  }
  assert(sign(v5_map_cmp((VText){a,na,nu,sa},(VText){b,nb,nv,sb}))==oracle(ua,nu,ub,nv));
 }
}
static vi add_key(VCtx *c,unsigned n){
 char tmp[8];assert(snprintf(tmp,sizeof tmp,"%06u",n)==6);
 vi h=v2_append(c,(V2Ref){{NULL,6,6,6},NULL,0},true,7);
 memcpy((char *)v2_ref(c,h,7).text.bytes,tmp,6);return h;
}
static int validate(VCtx *c,V5Map *m,int32_t at,int32_t lo,int32_t hi,size_t *count){
 if(at<0)return 0;
 int32_t n=0; const char *s=v2_ref(c,m->nodes[at].key,7).text.bytes;
 for(unsigned i=0;i<6;++i)n=n*10+s[i]-'0';
 assert(n>lo&&n<hi);
 int l=validate(c,m,m->nodes[at].left,lo,n,count),r=validate(c,m,m->nodes[at].right,n,hi,count);
 ++*count;assert(abs(l-r)<=1);assert(m->nodes[at].height==1+(l>r?l:r));
 return 1+(l>r?l:r);
}
static void check(unsigned mode){
 V5Context *b=calloc(1,sizeof *b);assert(b);b->base.base.fd=-1;VCtx *c=&b->base.base.base.base.core;
 v_init(c,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1.0,NULL);
 vi val=-1,h=-1;size_t initial=0;
 if(setjmp(c->trap)==0){
  val=v4_record_new(c,1,(VSlot[]){{.i=7}},1,7);initial=c->allocation;h=v5_map_new(c,1,7);
  for(unsigned i=0;i<65536u;++i){
   unsigned n=mode==0?i:mode==1?65535u-i:(i*40503u)&65535u;
   vi key=add_key(c,n);
   assert(v5_map_set(c,1,h,key,val,7)==val);
   assert(v5_map_index(c,1,h,key,7)==(vi)i);
   assert(v5_map_key_at(c,1,h,(vi)i,7)==key);
  }
  V5Map *m=v5_map_ref(c,1,h,7);size_t count=0;
  int height=validate(c,m,m->root,-1,65536,&count);assert(count==65536&&height<24);
  assert(initial-c->allocation==24u+64u*65536u);
  size_t before=c->allocation;
  vi k=add_key(c,33);assert(v5_map_set(c,1,h,k,val,7)==val&&c->allocation==before);
  v5_map_set(c,1,h,add_key(c,65536),val,7);abort();
 }else assert(strcmp(c->error,"Map entry limit exceeded")==0);
 v5_maps_destroy(b);v4_destroy(&b->base);v2_destroy(&b->base.base.base);v3_destroy(&b->base.base);v_destroy(c);free(b);
}
int main(void){cmpcases();check(0);check(1);check(2);puts("PASS 100000 UTF16 comparator checks; sorted/reverse/permutation all cap65536, AVL balance, stable insertion order, exact charges");}
