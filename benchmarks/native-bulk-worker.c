/* Compile beside the actual generated Melloku program.c. No handwritten
 * geometry: all calls use the native package's exact file runner + code. */
#define MELLOKU_BULK_NO_MAIN
#include "program.c"
static const size_t sizes[]={1024,4096,16384,32768};
static bool paths(char *input,char *output,size_t cap,const char *dir,const char *mode,size_t size,int row,bool check){
    int a=snprintf(input,cap,"%s/input-%zu-%d.bin",dir,size,row);
    int b=check?snprintf(output,cap,"%s/%s-check-%zu-%d.bin",dir,mode,size,row):
        snprintf(output,cap,"%s/%s-temp.bin",dir,mode);
    return a>=0&&b>=0&&(size_t)a<cap&&(size_t)b<cap;
}
/* Diagnostic only: replay the same invocation functions and observe the
 * actual context residuals. Not a timing path or a separate fake kernel. */
static int audit_file(const char *file){
    double *a=NULL;size_t n=0;if(!bulk_read_file(file,&a,&n))return 1;
    if(!bulk_validate_roi(a,n)){v_bulk_wipe(a,n*sizeof(double));free(a);return 1;}
    VBulkCtx *b=calloc(1,sizeof *b);if(!b){v_bulk_wipe(a,n*sizeof(double));free(a);return 1;}
    VCtx *c=&b->core;v_init(c,V_DEFAULT_STEPS,V_DEFAULT_ALLOCATION,V_DEFAULT_OUTPUT,-1,NULL);
    int ok=0;
    if(setjmp(c->trap)==0){
        vi in=v_bulk_snapshot(c,a,n,VIBE_EXIT_LOCATION),out=vibe_bulk_entry(c,in);
        v_bulk_prepare_result(c,out,VIBE_EXIT_LOCATION);
        printf("AUDIT %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",V_DEFAULT_STEPS-c->steps,V_DEFAULT_ALLOCATION-c->allocation,V_DEFAULT_OUTPUT-c->output);ok=1;
    }
    v_bulk_wipe(a,n*sizeof(double));free(a);v_bulk_destroy(b);free(b);return ok?0:1;
}
int main(int argc,char **argv){
    if(argc!=3)return 2;
    if(strcmp(argv[1],"--audit")==0)return audit_file(argv[2]);
    const char *dir=argv[1],*mode=argv[2];BulkLimits lim=bulk_defaults();
    if(strcmp(mode,"native-active")==0)lim.timeout=60000;
    else if(strcmp(mode,"native-quiet")!=0)return 2;
    char input[4096],output[4096];
    for(size_t si=0;si<sizeof sizes/sizeof sizes[0];si++){
        size_t size=sizes[si];
        for(int row=0;row<3;row++){
            if(!paths(input,output,sizeof input,dir,mode,size,row,true)||!bulk_run_file(input,output,true,lim))return 1;
        }
        for(int pass=0;pass<7;pass++){
            if(!paths(input,output,sizeof input,dir,mode,size,pass%3,false))return 1;
            double start,end;if(!v_now(&start)||!bulk_run_file(input,output,true,lim)||!v_now(&end))return 1;
            if(unlink(output)!=0)return 1;
            if(pass>=2)printf("S %zu %.9f\n",size,(end-start)*1000.0);
        }
    }
    return 0;
}
