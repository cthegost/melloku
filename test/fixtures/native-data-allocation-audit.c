/* Only direct generated C/runtime allocations (not libc internals). */
#include <stdlib.h>
#include <stdio.h>
#include <stddef.h>
#include <unistd.h>
void *__real_malloc(size_t);
void *__real_calloc(size_t,size_t);
void *__real_realloc(void *,size_t);
void __real_free(void *);
static void *live[32768];
static size_t attempts=0,used=0;
static int rejected(void) {
    ++attempts;
    const char *s=getenv("AUDIT_FAIL_AT");
    return s && strtoul(s,NULL,10)==attempts;
}
static size_t find(void *p) {
    for(size_t i=0;i<used;++i)if(live[i]==p)return i;
    abort();
}
static void add(void *p) {
    if(!p)return;
    if(used>=sizeof live/sizeof live[0])abort();
    live[used++]=p;
}
void *__wrap_malloc(size_t n) {
    if(rejected())return NULL;
    void *p=__real_malloc(n);add(p);return p;
}
void *__wrap_calloc(size_t n,size_t s) {
    if(rejected())return NULL;
    void *p=__real_calloc(n,s);add(p);return p;
}
void *__wrap_realloc(void *old,size_t n) {
    if(!n)abort(); /* runtime operations must request nonzero physical capacity */
    if(rejected())return NULL;
    size_t i=old?find(old):0;
    void *p=__real_realloc(old,n);
    if(p){if(old)live[i]=p;else add(p);}
    return p;
}
void __wrap_free(void *p) {
    if(p){size_t i=find(p);live[i]=live[--used];}
    __real_free(p);
}
__attribute__((destructor)) static void audit(void) {
    fprintf(stderr,"AUDIT attempts=%zu live=%zu\n",attempts,used);
    if(used)_exit(125);
}
