#ifndef VIBE_AOT_RUNNER_H
#define VIBE_AOT_RUNNER_H
#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <stdatomic.h>
#include <time.h>

/* The checked emitter supplies these compile-time constants and positions.
 * This runner is deliberately not an interface for arbitrary C code. */
#ifndef VIBE_ARGUMENT_COUNT
#error "VIBE native runner requires VIBE_ARGUMENT_COUNT"
#endif
#ifndef VIBE_EXIT_LOCATION
#error "VIBE native runner requires VIBE_EXIT_LOCATION"
#endif
_Static_assert(VIBE_ARGUMENT_COUNT >= 0 && VIBE_ARGUMENT_COUNT <= INT_MAX - 2,
               "Invalid VIBE argument count");
_Static_assert((uintmax_t)VIBE_EXIT_LOCATION < sizeof positions / sizeof positions[0],
               "Invalid VIBE exit location");

typedef struct { vi steps,allocation,output; double timeout; const _Atomic int32_t *cancel; } Limits;
typedef struct { vi value; int ok; } Run;
static double bench_ms(void){struct timespec t;if(clock_gettime(CLOCK_MONOTONIC,&t)!=0){fputs("monotonic clock unavailable\n",stderr);exit(2);}return (double)t.tv_sec*1000+(double)t.tv_nsec/1000000;}
static bool parse_arg(const char *text,vi *out){
  if(!text || !*text)return false;
  const char *scan=text;if(*scan=='-')scan++;if(!*scan)return false;
  for(;*scan;scan++)if(*scan<'0'||*scan>'9')return false;
  errno=0;char *end=NULL;intmax_t n=strtoimax(text,&end,10);
  if(errno || !end || *end || n< -INT64_C(9007199254740991) || n>INT64_C(9007199254740991))return false;
  *out=(vi)n;return true;
}
static Run invoke(const vi *args, Limits lim){
  Run r={0,0};VCtx *c=calloc(1,sizeof *c);if(!c){fputs("runtime allocation failed\n",stderr);return r;}
  v_init(c,lim.steps,lim.allocation,lim.output,lim.timeout,lim.cancel);
  if(setjmp(c->trap)==0){
    const vi value=v_checked(c,vibe_entry(c,args),VIBE_EXIT_LOCATION);
    if(c->depth!=1u)v_fail(c,VIBE_EXIT_LOCATION,"Invalid native call depth");
    v_check(c,VIBE_EXIT_LOCATION);
    /* Do not modify the automatic Run local until all trapping work is done. */
    r=(Run){value,1};
  } else {
    const VLoc id=c->error_loc;
    if(id>=sizeof positions/sizeof positions[0])fputs("invalid compiler location\n",stderr);
    else fprintf(stderr,"%s:%u:%u: %s\n",positions[id].file,positions[id].line,positions[id].column,c->error);
  }
  v_destroy(c);free(c);return r;
}
static int usage(void){fputs("usage: executable run [--fuel N] [--allocation N] [--output N] [--timeout-ms N] [--cancel] ARGS... | executable bench SEED WARM SAMPLES\n",stderr);return 2;}
int main(int argc,char **argv){
  Limits lim={(vi)V_DEFAULT_STEPS, (vi)V_DEFAULT_ALLOCATION, (vi)V_DEFAULT_OUTPUT,-1,NULL};
  _Atomic int32_t cancelled=1;
  if(argc<2)return usage();
  if(strcmp(argv[1],"bench")==0){
    vi seed,warm,samples;
    if(VIBE_ARGUMENT_COUNT!=1||argc!=5||!parse_arg(argv[2],&seed)||!parse_arg(argv[3],&warm)||!parse_arg(argv[4],&samples)||warm<0||samples<1||warm>100||samples>100||seed>INT64_C(9007199254740991)-warm-samples)return usage();
    lim.steps=INT64_C(50000000);
    for(vi i=0;i<warm+samples;i++){vi s=seed+i;const double t=bench_ms();Run r=invoke(&s,lim);const double ms=bench_ms()-t;if(!r.ok)return 1;if(i>=warm)printf("%" PRId64 " %.9f %" PRId64 "\n",s,ms,r.value);}
    return 0;
  }
  if(strcmp(argv[1],"run")!=0)return usage();
  int i=2;for(;i<argc&&strncmp(argv[i],"--",2)==0;i++){
    const char *option=argv[i];if(!strcmp(option,"--")){i++;break;}
    if(!strcmp(option,"--cancel")){lim.cancel=&cancelled;continue;}
    vi value;if(++i>=argc||!parse_arg(argv[i],&value)||value<0)return usage();
    if(!strcmp(option,"--fuel"))lim.steps=value;
    else if(!strcmp(option,"--allocation"))lim.allocation=value;
    else if(!strcmp(option,"--output"))lim.output=value;
    else if(!strcmp(option,"--timeout-ms"))lim.timeout=(double)value;
    else return usage();
  }
  if(argc-i!=VIBE_ARGUMENT_COUNT)return usage();
  const size_t count=(size_t)VIBE_ARGUMENT_COUNT;
  if(count>SIZE_MAX/sizeof(vi)){fputs("runtime allocation failed\n",stderr);return 1;}
  vi *args=calloc(count?count:1,sizeof *args);
  if(!args){fputs("runtime allocation failed\n",stderr);return 1;}
  for(size_t n=0;n<count;n++)if(!parse_arg(argv[i+(int)n],&args[n])){free(args);return usage();}
  Run r=invoke(args,lim);free(args);if(!r.ok)return 1;printf("RESULT %" PRId64 "\n",r.value);return 0;
}
#endif
