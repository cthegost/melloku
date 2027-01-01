/* Trusted native helper audit, Linux/macOS POSIX; all paths are local temporary fixtures. */
#include "text-runtime.h"
#define V_TEXT_LITERAL_COUNT 1u
static const VText v_literals[]={{"",0,0,0}};
#include "text-ops.h"
#include "text-v2-ops.h"
#include "stream-ops.h"
#include "data-types.h"
#define V4_DESCRIPTOR_COUNT 1u
static const V4Desc v4_descriptors[]={{0,1,{-1}}};
#include "data-ops.h"
#include "collections-types.h"
#include "output-types.h"
#include "output-ops.h"
#include <assert.h>
#include <dirent.h>

static void check_empty_stage(const char *dir){
    DIR *d=opendir(dir);assert(d);struct dirent *e;
    while((e=readdir(d)))assert(strncmp(e->d_name,".melloku-output-",16)!=0);
    assert(closedir(d)==0);
}
static void run(const char *target,int mode){
    V6Context *b=calloc(1,sizeof *b);assert(b);
    VCtx *c=&b->base.base.base.base.base.core;
    _Atomic int32_t cancel=0;
    v_init(c,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,mode==1?3u:V_DEFAULT_OUTPUT,-1.0,&cancel);
    bool ok=false;
    if(setjmp(c->trap)==0){
        v6_output_open(c,target,1);
        if(mode==3){
            int fd=open(target,O_CREAT|O_EXCL|O_WRONLY,0600);assert(fd>=0);
            assert(write(fd,"race",4)==4&&close(fd)==0);
        }
        v6_print_int(c,42,2);
        v6_print_bool(c,1,3);
        if(mode==2)atomic_store(&cancel,1);
        if(mode==4)for(int i=0;i<20000;++i)v6_print_int(c,1234567,2);
        v6_output_commit(c,4);ok=true;
    }else if(mode==1)assert(strstr(c->error,"output limit"));
    else if(mode==2)assert(strstr(c->error,"cancel"));
    else if(mode==3||mode==5)assert(strstr(c->error,"already exists"));
    assert(ok==(mode==0||mode==4));
    assert(v6_output_destroy(b));v_destroy(c);free(b);
}
int main(void){
    char root[]="/tmp/mku-native-output-audit-XXXXXX";assert(mkdtemp(root));
    char target[256];
    for(int i=0;i<6;++i){
        snprintf(target,sizeof target,"%s/result-%d",root,i);
        if(i==5)assert(symlink("missing-file",target)==0);
        run(target,i);check_empty_stage(root);
        struct stat st;
        if(i==1||i==2){assert(lstat(target,&st)<0&&errno==ENOENT);continue;}
        assert(lstat(target,&st)==0);
        if(i==5)assert(S_ISLNK(st.st_mode));
        else {
            assert(S_ISREG(st.st_mode)&&(st.st_mode&0777)==0600);
            int fd=open(target,O_RDONLY);assert(fd>=0);
            char content[9]={0};ssize_t n=read(fd,content,8);assert(close(fd)==0);
            if(i==3)assert(n==4&&!memcmp(content,"race",4));
            else {assert(n==8&&!memcmp(content,"42\ntrue\n",8));
                assert(st.st_size==(i==4?160008:8));}
        }
        assert(unlink(target)==0);
    }
    assert(rmdir(root)==0);puts("PASS 6 native output cases: success, budget, cancel, collision, buffer drain, dangling symlink");
}
