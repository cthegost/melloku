#define main generated_main
#include "program.c"
#undef main
#include <assert.h>
/* Trap state stays on heap. Only synthetic directory is renamed. */
static void scenario(const char *parent,const char *target,const char *moved,bool cancel_test){
 V6Context *b=calloc(1,sizeof *b);assert(b);VCtx *c=&b->base.base.base.base.base.core;
 _Atomic int32_t cancel=0;
 v_init(c,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1.0,&cancel);
 assert(mkdir(parent,0700)==0);
 if(setjmp(c->trap)==0){
  v6_output_open(c,target,VIBE_EXIT_LOCATION);
  v6_print_line(c,"prior",5,VIBE_EXIT_LOCATION);
  if(cancel_test)atomic_store(&cancel,1);
  else {assert(rename(parent,moved)==0);assert(mkdir(parent,0700)==0);}
  v6_output_commit(c,VIBE_EXIT_LOCATION);abort();
 }
 assert(!b->out.committed);
 assert(strstr(c->error,cancel_test?"cancel":"staging path changed")!=NULL);
 assert(v6_output_destroy(b));v_destroy(c);free(b);
 struct stat st;assert(lstat(target,&st)==-1 && errno==ENOENT);
 assert(rmdir(parent)==0);
 if(!cancel_test)assert(rmdir(moved)==0);
}
int main(int argc,char **argv){
 assert(argc==4);
 scenario(argv[1],argv[2],argv[3],true);
 scenario(argv[1],argv[2],argv[3],false);
 puts("PASS late active cancellation and parent replacement did not publish; both directories empty and removed");
 return 0;
}
