#ifndef MELLOKU_OUTPUT_OPS_H
#define MELLOKU_OUTPUT_OPS_H
/* Descriptor-relative transaction. The caller grants the destination path,
 * never the guest. The selected parent and same-user namespace are trusted;
 * this is neither a hostile-filesystem sandbox nor a crash-durable commit. */
static inline bool v6_same(const struct stat *a,const struct stat *b) {
    return a->st_dev==b->st_dev && a->st_ino==b->st_ino;
}
static inline V6Output *v6_output(VCtx *c) {return &((V6Context *)c)->out;}
static inline void v6_output_open(VCtx *c,const char *path,VLoc l) {
    if(!path)return;
    V6Output *o=v6_output(c);
    o->active=true;o->parent_fd=o->dir_fd=o->file_fd=-1;
    v_check(c,l);
    size_t n=strnlen(path,V6_OUTPUT_PATH_LIMIT+1u);
    if(!n||n>V6_OUTPUT_PATH_LIMIT)v_fail(c,l,"Invalid output path");
    const char *slash=strrchr(path,'/');
    const char *base=slash?slash+1:path;
    if(!*base||!strcmp(base,".")||!strcmp(base,".."))v_fail(c,l,"Invalid output filename");
    strcpy(o->target,base);
    if(!slash)strcpy(o->parent,".");
    else if(slash==path)strcpy(o->parent,"/");
    else {size_t p=(size_t)(slash-path);memcpy(o->parent,path,p);o->parent[p]='\0';}
    o->parent_fd=open(o->parent,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    if(o->parent_fd<0||fstat(o->parent_fd,&o->parent_stat)<0||!S_ISDIR(o->parent_stat.st_mode))
        v_fail(c,l,"Unable to open output parent directory");
    struct stat s;
    if(fstatat(o->parent_fd,o->target,&s,AT_SYMLINK_NOFOLLOW)==0)
        v_fail(c,l,"Output already exists");
    if(errno!=ENOENT)v_fail(c,l,"Unable to inspect output path");
    struct timespec now;
    if(clock_gettime(CLOCK_MONOTONIC,&now)<0)v_fail(c,l,"Unable to create output staging name");
    for(unsigned attempt=0;attempt<128u;++attempt){
        v_check(c,l);
        int k=snprintf(o->stage,sizeof o->stage,".melloku-output-%ld-%" PRIu64 "-%u",
                       (long)getpid(),(uint64_t)now.tv_nsec,attempt);
        if(k<0||(size_t)k>=sizeof o->stage)v_fail(c,l,"Invalid output staging name");
        if(mkdirat(o->parent_fd,o->stage,0700)==0){o->made_dir=true;break;}
        if(errno!=EEXIST)v_fail(c,l,"Unable to create output staging directory");
    }
    if(!o->made_dir)v_fail(c,l,"Output staging directory attempts exhausted");
    if(fstatat(o->parent_fd,o->stage,&o->dir_stat,AT_SYMLINK_NOFOLLOW)<0||
       !S_ISDIR(o->dir_stat.st_mode))v_fail(c,l,"Unable to identify output staging directory");
    o->known_dir=true;
    o->dir_fd=openat(o->parent_fd,o->stage,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
    if(o->dir_fd<0||fstat(o->dir_fd,&s)<0||!v6_same(&s,&o->dir_stat)||
       fchmod(o->dir_fd,0700)<0)v_fail(c,l,"Unable to open output staging directory");
    o->file_fd=openat(o->dir_fd,"content.tmp",O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0600);
    if(o->file_fd<0)v_fail(c,l,"Unable to create output staging file");
    o->made_file=true;
    if(fstat(o->file_fd,&o->file_stat)<0||!S_ISREG(o->file_stat.st_mode))
        v_fail(c,l,"Unable to identify output staging file");
    o->known_file=true;
    if(fchmod(o->file_fd,0600)<0)v_fail(c,l,"Unable to set output file permissions");
    v_check(c,l);
}
static inline void v6_flush(VCtx *c,VLoc l) {
    V6Output *o=v6_output(c);size_t pos=0;
    while(pos<o->used){
        v_check(c,l);
        ssize_t n=write(o->file_fd,o->buffer+pos,o->used-pos);
        if(n<0&&errno==EINTR)continue;
        if(n<=0||(size_t)n>o->used-pos)v_fail(c,l,"Output write failed");
        pos+=(size_t)n;
    }
    o->used=0;v_check(c,l);
}
static inline void v6_write(VCtx *c,const char *p,size_t n,VLoc l) {
    V6Output *o=v6_output(c);
    while(n){
        v_check(c,l);
        size_t k=sizeof o->buffer-o->used;if(k>n)k=n;
        memcpy(o->buffer+o->used,p,k);o->used+=k;p+=k;n-=k;
        if(o->used==sizeof o->buffer)v6_flush(c,l);
    }
}
static inline void v6_print_line(VCtx *c,const char *p,size_t n,VLoc l) {
    v_check(c,l);
    if((uintmax_t)n>=c->output)v_fail(c,l,"Execution output limit exceeded");
    c->output-=(uint64_t)n+1u;
    v6_write(c,p,n,l);v6_write(c,"\n",1u,l);v_check(c,l);
}
static inline vi v6_print_int(VCtx *c,vi value,VLoc l) {
    if(!v6_output(c)->active)return v_print_int(c,value,l);
    char buf[32];int n=snprintf(buf,sizeof buf,"%" PRId64,value);
    if(n<0||(size_t)n>=sizeof buf)v_fail(c,l,"Output write failed");
    v6_print_line(c,buf,(size_t)n,l);return value;
}
static inline vi v6_print_bool(VCtx *c,vi value,VLoc l) {
    if(!v6_output(c)->active)return v_print_bool(c,value,l);
    v6_print_line(c,value?"true":"false",value?4u:5u,l);return value;
}
static inline vi v6_print_string(VCtx *c,vi value,VLoc l) {
    if(!v6_output(c)->active)return v2_print(c,value,l);
    v_check(c,l);const VText t=v2_ref(c,value,l).text;
    v6_print_line(c,t.bytes,t.n,l);return value;
}
static inline void v6_output_commit(VCtx *c,VLoc l) {
    V6Output *o=v6_output(c);if(!o->active)return;
    v6_flush(c,l);
    int status;
    do {v_check(c,l);status=fsync(o->file_fd);}while(status<0&&errno==EINTR);
    if(status<0)v_fail(c,l,"Output sync failed");
    v_check(c,l);
    int fd=o->file_fd;o->file_fd=-1;
    if(close(fd)<0)v_fail(c,l,"Output close failed");
    struct stat s;
    if(stat(o->parent,&s)<0||!S_ISDIR(s.st_mode)||!v6_same(&s,&o->parent_stat)||
       fstatat(o->parent_fd,o->stage,&s,AT_SYMLINK_NOFOLLOW)<0||!S_ISDIR(s.st_mode)||!v6_same(&s,&o->dir_stat)||
       fstatat(o->dir_fd,"content.tmp",&s,AT_SYMLINK_NOFOLLOW)<0||!S_ISREG(s.st_mode)||!v6_same(&s,&o->file_stat))
        v_fail(c,l,"Output staging path changed");
    v_check(c,l);
    if(linkat(o->dir_fd,"content.tmp",o->parent_fd,o->target,0)<0){
        if(errno==EEXIST)v_fail(c,l,"Output already exists");
        v_fail(c,l,"Output publication failed");
    }
    /* Publication is the commit boundary. Do not trap after a successful link. */
    o->committed=true;
}
static inline bool v6_output_destroy(V6Context *b) {
    V6Output *o=&b->out;if(!o->active)return true;
    bool ok=true;struct stat s;
    if(o->file_fd>=0){if(close(o->file_fd)<0)ok=false;o->file_fd=-1;}
    if(o->made_file){
        if(!o->known_file||o->dir_fd<0)ok=false;
        else if(fstatat(o->dir_fd,"content.tmp",&s,AT_SYMLINK_NOFOLLOW)<0){if(errno!=ENOENT)ok=false;}
        else if(!S_ISREG(s.st_mode)||!v6_same(&s,&o->file_stat)||unlinkat(o->dir_fd,"content.tmp",0)<0)ok=false;
    }
    if(o->dir_fd>=0){if(close(o->dir_fd)<0)ok=false;o->dir_fd=-1;}
    if(o->made_dir){
        if(!o->known_dir||o->parent_fd<0)ok=false;
        else if(fstatat(o->parent_fd,o->stage,&s,AT_SYMLINK_NOFOLLOW)<0){if(errno!=ENOENT)ok=false;}
        else if(!S_ISDIR(s.st_mode)||!v6_same(&s,&o->dir_stat)||unlinkat(o->parent_fd,o->stage,AT_REMOVEDIR)<0)ok=false;
    }
    if(o->parent_fd>=0){if(close(o->parent_fd)<0)ok=false;o->parent_fd=-1;}
    if(!ok)fputs(o->committed?"Output published, but cleanup failed\n":"Output cleanup failed\n",stderr);
    o->active=false;return ok;
}
#endif
