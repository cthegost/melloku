/* Only generated executable's direct POSIX calls are intercepted. */
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <errno.h>
#include <string.h>
#include <fcntl.h>
#include <sys/stat.h>
ssize_t __real_read(int,void*,size_t);
ssize_t __real_write(int,const void*,size_t);
int __real_fsync(int);
int __real_linkat(int,const char*,int,const char*,int);
int __real_close(int);
static unsigned r,w,f,l,c;
static int mode(const char *s){const char *v=getenv("FAULT_MODE");return v && !strcmp(v,s);}
static int target(unsigned n){const char *v=getenv("FAULT_AT");return v && strtoul(v,NULL,10)==n;}
ssize_t __wrap_read(int fd,void *b,size_t n){if(target(++r)&&mode("read")){errno=EIO;return -1;}return __real_read(fd,b,n);}
ssize_t __wrap_write(int fd,const void *b,size_t n){
 if(target(++w)){if(mode("write")){errno=ENOSPC;return -1;}if(mode("eintr")){errno=EINTR;return -1;}if(mode("short")&&n>1)n/=2;if(mode("zero"))return 0;}
 return __real_write(fd,b,n);
}
int __wrap_fsync(int fd){if(target(++f)&&mode("fsync")){errno=EIO;return -1;}return __real_fsync(fd);}
int __wrap_linkat(int a,const char *b,int d,const char *e,int flags){
 ++l;if(target(l)&&mode("link")){errno=EIO;return -1;}
 if(target(l)&&mode("race")){
  int other=openat(d,e,O_CREAT|O_EXCL|O_WRONLY|O_CLOEXEC,0600);
  if(other<0)abort();if(__real_write(other,"racer",5)!=5)abort();if(__real_close(other))abort();
 }
 return __real_linkat(a,b,d,e,flags);
}
int __wrap_close(int fd){int result=__real_close(fd);if(target(++c)&&mode("close")&&result==0){errno=EIO;return -1;}return result;}
__attribute__((destructor)) static void audit(void){fprintf(stderr,"IO read=%u write=%u fsync=%u link=%u close=%u\n",r,w,f,l,c);}
