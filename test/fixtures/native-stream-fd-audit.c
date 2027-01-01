#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <string.h>
int __real_open(const char*,int,...);
int __real_close(int);
ssize_t __real_read(int,void*,size_t);
static int fd=-1, opens=0, closes=0, reads=0;
int __wrap_open(const char *path,int flags,...){
 int f;
 if(flags&O_CREAT){va_list a;va_start(a,flags); int mode=va_arg(a,int);va_end(a);f=__real_open(path,flags,mode);}
 else f=__real_open(path,flags);
 const char *target=getenv("AUDIT_INPUT");
 if(target&&!strcmp(path,target)&&f>=0){if(fd!=-1)abort();fd=f;opens++;}
 return f;
}
int __wrap_close(int f){int ret=__real_close(f);if(f==fd){closes++;fd=-1;}return ret;}
ssize_t __wrap_read(int f,void *buf,size_t sz){
 if(f==fd&&f>=0){reads++;const char *fail=getenv("AUDIT_FAIL_READ");if(fail&&atoi(fail)==reads){errno=EIO;return -1;}}
 return __real_read(f,buf,sz);
}
__attribute__((destructor)) static void audit(void){
 if(opens>0)fprintf(stderr,"AUDIT opens=%d closes=%d reads=%d\n",opens,closes,reads);
 if(fd!=-1||opens!=closes)_exit(125);
}
