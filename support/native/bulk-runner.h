#ifndef MELLOKU_BULK_RUNNER_H
#define MELLOKU_BULK_RUNNER_H
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#ifndef MELLOKU_BULK_ABI_V1
#error "bulk runner requires typed f64-array-v1 entry ABI"
#endif
#ifndef VIBE_EXIT_LOCATION
#error "bulk runner requires source location"
#endif
_Static_assert((uintmax_t)VIBE_EXIT_LOCATION<sizeof positions/sizeof positions[0],"Invalid entry location");

typedef struct { uint64_t steps,allocation,output; double timeout; const _Atomic int32_t *cancel; } BulkLimits;
typedef struct { double *values; size_t length; int ok; } BulkResult;
static inline BulkLimits bulk_defaults(void){
    return (BulkLimits){V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1.0,NULL};
}
static inline void bulk_release(BulkResult *r){
    if(r->values){v_bulk_wipe(r->values,r->length*sizeof(double));free(r->values);}
    *r=(BulkResult){NULL,0,0};
}
/* Trusted embedding helper: input is a valid, stable caller-owned buffer
 * for the duration of snapshot. No guest pointers/handles cross this API.
 * Each invocation has a fresh heap context, including error trap/lifetime. */
static BulkResult bulk_invoke(const double *input,size_t length,BulkLimits lim){
    BulkResult r={NULL,0,0};
    VBulkCtx *b=calloc(1u,sizeof *b);
    if(!b){fputs("runtime allocation failed\n",stderr);return r;}
    VCtx *c=&b->core;v_init(c,lim.steps,lim.allocation,lim.output,lim.timeout,lim.cancel);
    if(setjmp(c->trap)==0){
        const vi arg=v_bulk_snapshot(c,input,length,VIBE_EXIT_LOCATION);
        const vi handle=vibe_bulk_entry(c,arg);
        if(c->depth!=1u)v_fail(c,VIBE_EXIT_LOCATION,"Invalid native call depth");
        v_bulk_prepare_result(c,handle,VIBE_EXIT_LOCATION);
        v_check(c,VIBE_EXIT_LOCATION);
        /* No more trapping work: take independent result ownership. */
        r=(BulkResult){b->pending_result,b->pending_length,1};
        b->pending_result=NULL;b->pending_length=0;
    }else{
        const VLoc id=c->error_loc;
        if(id>=sizeof positions/sizeof positions[0])fputs("invalid compiler location\n",stderr);
        else fprintf(stderr,"%s:%u:%u: %s\n",positions[id].file,positions[id].line,positions[id].column,c->error);
    }
    v_bulk_destroy(b);free(b);return r;
}
/* File format: raw little-endian binary64, no headers. Bounded regular
 * file; read an exact snapshot and reject trailing/growing/truncated data.
 * IO/schema errors are host-side, not guest-source diagnostics. */
static bool bulk_le(void){const uint16_t one=1;return *(const unsigned char *)&one==1;}
static bool bulk_read_exact(int fd,unsigned char *p,size_t bytes){
    while(bytes){ssize_t n=read(fd,p,bytes);if(n<0&&errno==EINTR)continue;if(n<=0)return false;p+=(size_t)n;bytes-=(size_t)n;}
    return true;
}
static bool bulk_read_file(const char *path,double **out,size_t *length){
    int fd=open(path,O_RDONLY|O_NONBLOCK);
    if(fd<0){fputs("Input open failed\n",stderr);return false;}
    struct stat st;double *a=NULL;size_t bytes=0;bool ok=false;
    if(fstat(fd,&st)!=0||!S_ISREG(st.st_mode)||st.st_size<0||
       (uintmax_t)st.st_size>(uintmax_t)V_MAX_ARRAY_LENGTH*8u||
       ((uintmax_t)st.st_size%8u)!=0){
        fputs("Input must be a regular binary64 file of 0..1000000 values\n",stderr);goto done;
    }
    bytes=(size_t)st.st_size;
    a=malloc(bytes?bytes:sizeof(double));
    if(!a){fputs("Input allocation failed\n",stderr);goto done;}
    if(!bulk_read_exact(fd,(unsigned char *)a,bytes)){fputs("Input read failed or truncated\n",stderr);goto done;}
    unsigned char extra;ssize_t n;
    do{n=read(fd,&extra,1u);}while(n<0&&errno==EINTR);
    if(n!=0){fputs("Input changed or read failed\n",stderr);goto done;}
    if(!bulk_le()){
        unsigned char *p=(unsigned char *)a;
        for(size_t i=0;i<bytes;i+=8){
            uint64_t bits=0;for(unsigned j=0;j<8;j++)bits|=(uint64_t)p[i+j]<<(8u*j);
            memcpy(p+i,&bits,8);
        }
    }
    ok=true;
done:
    if(close(fd)!=0&&ok){fputs("Input close failed\n",stderr);ok=false;}
    if(!ok){if(a){v_bulk_wipe(a,bytes);free(a);}return false;}
    *out=a;*length=bytes/8u;return true;
}
static bool bulk_validate_roi(const double *a,size_t n){
    if(n%8u){fputs("ROI input requires eight-value records\n",stderr);return false;}
    for(size_t i=0;i<n;i++){
        double v=a[i];
        if(!isfinite(v)||fabs(v)>10000000.0){fputs("ROI fields must be finite frame-coordinate values in ±10000000\n",stderr);return false;}
        if((i%4u==2u||i%4u==3u)&&v<.125){fputs("ROI extents must be at least one eighth of a pixel\n",stderr);return false;}
    }
    return true;
}
static bool bulk_write_exact(int fd,const unsigned char *p,size_t bytes){
    while(bytes){ssize_t n=write(fd,p,bytes);if(n<0&&errno==EINTR)continue;if(n<=0)return false;p+=(size_t)n;bytes-=(size_t)n;}
    return true;
}
/* Publish only a complete new output, never replace an existing path.
 * POSIX link of a closed same-directory staging file is atomic as a name;
 * no crash-durability/fsync promise. If linking is unsupported, fail closed. */
static bool bulk_write_new(const char *name,const double *values,size_t n){
    const char suffix[]=".melloku-XXXXXX";size_t len=strlen(name);
    if(!len||len>4096u){fputs("Invalid output path\n",stderr);return false;}
    char *tmp=malloc(len+sizeof suffix);
    if(!tmp){fputs("Output staging allocation failed\n",stderr);return false;}
    memcpy(tmp,name,len);memcpy(tmp+len,suffix,sizeof suffix);
    int fd=mkstemp(tmp);
    if(fd<0){fputs("Output staging open failed\n",stderr);free(tmp);return false;}
    bool ok=true;
    if(bulk_le())ok=bulk_write_exact(fd,(const unsigned char *)values,n*sizeof(double));
    else{
        for(size_t i=0;i<n&&ok;i++){
            uint64_t bits;unsigned char byte[8];memcpy(&bits,values+i,8);
            for(unsigned j=0;j<8;j++)byte[j]=(unsigned char)(bits>>(8u*j));
            ok=bulk_write_exact(fd,byte,8);
        }
    }
    if(close(fd)!=0)ok=false;
    if(!ok)fputs("Output write failed\n",stderr);
    else if(link(tmp,name)!=0){fputs("Output publish failed (path exists or link unavailable)\n",stderr);ok=false;}
    if(unlink(tmp)!=0)fputs("Warning: could not unlink output staging file\n",stderr);
    free(tmp);return ok;
}
static bool bulk_run_file(const char *input,const char *output,bool roi,BulkLimits lim){
    struct stat st;
    if(lstat(output,&st)==0||errno!=ENOENT){fputs("Output path must be new\n",stderr);return false;}
    double *a=NULL;size_t n=0;if(!bulk_read_file(input,&a,&n))return false;
    bool valid=!roi||bulk_validate_roi(a,n);BulkResult r={NULL,0,0};
    if(valid)r=bulk_invoke(a,n,lim);
    v_bulk_wipe(a,n*sizeof(double));free(a);
    bool ok=r.ok&&bulk_write_new(output,r.values,r.length);bulk_release(&r);return ok;
}
static bool bulk_parse_limit(const char *s,uint64_t *v){
    if(!s||!*s)return false;
    uint64_t n=0;
    for(;*s;s++){
        if(*s<'0'||*s>'9')return false;
        unsigned d=(unsigned)(*s-'0');
        if(n>((uint64_t)V_INT_MAX-d)/10u)return false;
        n=n*10u+d;
    }
    *v=n;return true;
}
#ifndef MELLOKU_BULK_NO_MAIN
static int bulk_usage(void){
    fputs("usage: executable run [--roi-pairs] [--fuel N] [--allocation N] [--output N] [--timeout-ms N] [--cancel] -- INPUT OUTPUT\n",stderr);
    return 2;
}
int main(int argc,char **argv){
    if(argc<2||strcmp(argv[1],"run")!=0)return bulk_usage();
    BulkLimits lim=bulk_defaults();bool roi=false;_Atomic int32_t cancelled=1;
    int i=2;for(;i<argc&&strncmp(argv[i],"--",2)==0;i++){
        const char *opt=argv[i];if(!strcmp(opt,"--")){i++;break;}
        if(!strcmp(opt,"--roi-pairs")){roi=true;continue;}
        if(!strcmp(opt,"--cancel")){lim.cancel=&cancelled;continue;}
        uint64_t v;if(++i>=argc||!bulk_parse_limit(argv[i],&v))return bulk_usage();
        if(!strcmp(opt,"--fuel"))lim.steps=v;
        else if(!strcmp(opt,"--allocation"))lim.allocation=v;
        else if(!strcmp(opt,"--output"))lim.output=v;
        else if(!strcmp(opt,"--timeout-ms"))lim.timeout=(double)v;
        else return bulk_usage();
    }
    if(argc-i!=2)return bulk_usage();
    return bulk_run_file(argv[i],argv[i+1],roi,lim)?0:1;
}
#endif
#endif
