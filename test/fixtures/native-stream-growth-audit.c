/* Exercise the actual generated runtime against a regular file that grows
 * after v3_open's size check. No guest allocations or large stdout needed. */
#define main generated_entry
#include "program.c"
#undef main
#include <assert.h>

static void check(const char *path,int extra) {
 V3Context *b=calloc(1,sizeof *b);assert(b);b->fd=-1;
 VCtx *c=&b->base.base.core;
 int writer=open(path,O_WRONLY|O_CREAT|O_TRUNC,0600);assert(writer>=0);
 assert(write(writer,"A",1)==1);
 assert(v3_open(b,path)); /* initial size one byte, real fd held */
 assert(ftruncate(writer,(off_t)V3_INPUT_LIMIT+extra)==0);assert(close(writer)==0);
 v_init(c,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1.0,NULL);
 if(setjmp(c->trap)==0) {
  while(v3_available(c,VIBE_EXIT_LOCATION))b->pos=b->used;
  assert(extra==0);assert(b->total==V3_INPUT_LIMIT);assert(b->ended);
  assert(!v3_available(c,VIBE_EXIT_LOCATION));
 } else {
  assert(extra==1);assert(b->total==V3_INPUT_LIMIT);
  assert(strstr(c->error,"Input file byte limit exceeded")!=NULL);
 }
 int fd=b->fd;
 v2_destroy(&b->base);v3_destroy(b);v_destroy(c);free(b);
 errno=0;assert(fcntl(fd,F_GETFD)==-1 && errno==EBADF);
}
int main(int argc,char **argv){
 assert(argc==2);
 check(argv[1],0);check(argv[1],1);
 puts("PASS actual read-growth cap: exact 64MiB EOF and 64MiB+1 rejection after file growth, both fds closed");
 return 0;
}
