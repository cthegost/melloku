#define main compiled_main
#include "program.c"
#undef main
int main(int argc,char **argv){
  vi seed,warm,n;
  if(argc!=4||!parse_arg(argv[1],&seed)||!parse_arg(argv[2],&warm)||!parse_arg(argv[3],&n)||warm<0||warm>100||n<1||n>100||seed>V_INT_MAX-warm-n||VIBE_ARGUMENT_COUNT!=1)return 2;
  _Atomic int32_t flag=0;Limits l={50000000,67108864,1048576,60000,&flag};
  for(vi i=0;i<warm+n;i++){
    vi s=seed+i;const double t=bench_ms();Run r=invoke(&s,l);const double ms=bench_ms()-t;
    if(!r.ok)return 1;if(i>=warm)printf("%" PRId64 " %.9f %" PRId64 "\n",s,ms,r.value);
  }return 0;
}
