#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <setjmp.h>
#include <time.h>
typedef struct VCtx { size_t checks,limit; jmp_buf cancelled; } VCtx;
typedef unsigned VLoc;
static void v_check(VCtx *c,VLoc loc) {(void)loc;if(++c->checks>c->limit)longjmp(c->cancelled,1);}
static void v_fail(VCtx *c,VLoc loc,const char *msg){(void)c;(void)loc;fprintf(stderr,"unexpected failure: %s\n",msg);abort();}
#include "text-two-way.h"
static size_t oracle(const char*h,size_t hn,const char*n,size_t nn){if(!nn)return 0;if(nn>hn)return SIZE_MAX;for(size_t i=0;i<=hn-nn;++i)if(!memcmp(h+i,n,nn))return i;return SIZE_MAX;}
static uint32_t rng=0x9be12371U;
static uint32_t random32(void){rng^=rng<<13;rng^=rng>>17;rng^=rng<<5;return rng;}
static size_t count=0;
static void check(VCtx*c,const char*h,size_t hn,const char*n,size_t nn,size_t expected){c->checks=0;size_t got=v2_two_way_find(c,h,hn,n,nn,5);if(got!=expected){fprintf(stderr,"case %zu hn=%zu nn=%zu expected=%zu got=%zu\n",count,hn,nn,expected,got);for(size_t i=0;i<hn;++i)fprintf(stderr,"%02x",(unsigned char)h[i]);fputc('\n',stderr);for(size_t i=0;i<nn;++i)fprintf(stderr,"%02x",(unsigned char)n[i]);abort();}assert(c->checks<=12u*(hn+nn)/1024u+5u);++count;}
static unsigned expu(unsigned b,unsigned e){unsigned a=1;while(e--)a*=b;return a;}
static void word(char*s,unsigned len,unsigned x,unsigned b){while(len--){s[len]=(char)(x%b);x/=b;}}
static void exhaustive(VCtx*c,unsigned b,unsigned maxH,unsigned maxN){char h[32],n[32];for(unsigned hn=0;hn<=maxH;++hn)for(unsigned hi=0,he=expu(b,hn);hi<he;++hi){word(h,hn,hi,b);for(unsigned nn=0;nn<=maxN;++nn)for(unsigned ni=0,ne=expu(b,nn);ni<ne;++ni){word(n,nn,ni,b);check(c,h,hn,n,nn,oracle(h,hn,n,nn));}}}
static void fuzz(VCtx*c){char h[4096],n[2048];for(unsigned t=0;t<100000u;++t){size_t hn=random32()%sizeof h,nn=random32()%sizeof n;unsigned base=(t%4==0)?2u:(t%4==1)?3u:256u;for(size_t i=0;i<hn;++i)h[i]=(char)(random32()%base);for(size_t i=0;i<nn;++i)n[i]=(char)(random32()%base);if(hn>=nn&&t%2==0){size_t at=random32()%(hn-nn+1);memcpy(h+at,n,nn);}check(c,h,hn,n,nn,oracle(h,hn,n,nn));}}
int main(void){static VCtx c={.limit=SIZE_MAX};exhaustive(&c,2,12,8);printf("binary exhaustive total %zu\n",count);exhaustive(&c,3,7,5);printf("binary+ternary exhaustive total %zu\n",count);fuzz(&c);printf("plus randomized total %zu\n",count);
 size_t hn=16u*1024u*1024u,nn=hn/4u;char *h=malloc(hn),*n=malloc(nn);assert(h&&n);memset(h,'a',hn);memset(n,'a',nn);n[nn-1]='b';check(&c,h,hn,n,nn,SIZE_MAX);h[hn-1]='b';check(&c,h,hn,n,nn,hn-nn);
 memset(h,'a',hn);memset(n,'a',nn);n[0]='b';check(&c,h,hn,n,nn,SIZE_MAX);h[hn-nn]='b';check(&c,h,hn,n,nn,hn-nn);
 for(size_t i=0;i<hn;++i)h[i]=(i%2)?'b':'a';for(size_t i=0;i<nn;++i)n[i]=(i%2)?'b':'a';check(&c,h,hn,n,nn,0);n[nn-1]='z';check(&c,h,hn,n,nn,SIZE_MAX);h[hn-1]='z';check(&c,h,hn,n,nn,hn-nn);
 c.checks=0;c.limit=2;if(setjmp(c.cancelled)==0){(void)v2_two_way_find(&c,h,hn,n,nn,5);abort();}assert(c.checks==3);free(n);free(h);printf("PASS %zu cases including seven 16MiB/4MiB adversarial byte cases, cancellation during factorization.\n",count);return 0;}
