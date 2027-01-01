#!/usr/bin/env python3
"""Compare packed immutable line pages against per-line allocations.
Run alongside native-cli-stream.py after npm run build:
  python3 benchmarks/native-cli-stream-arena.py [path/to/melloku]
Linux x64. Only temporary generated package code is modified. Both use the
same metered guest program; timings are not instrumented.
"""
import importlib.util
import json
from pathlib import Path
import platform
import shutil
import statistics
import subprocess
import tempfile

spec = importlib.util.spec_from_file_location("stream_bench", Path(__file__).with_name("native-cli-stream.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

ORIGINAL = """    char *dest=v3_allocate_line(c,n,l);
    v2_copy(c,dest,p,n,l);
    const V2Ref r={{dest,n,units,scalars},dest,0};
    v_check(c,l);
    return v2_append(c,r,false,l);"""
CONTROL = """    const V2Ref r={{NULL,n,units,scalars},NULL,0};
    const vi result=v2_append(c,r,true,l);
    const V2Ref allocated=v2_ref(c,result,l);
    v2_copy(c,(char *)allocated.text.bytes,p,n,l);
    v_check(c,l);
    return result;"""
COUNTER = r'''
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
static uint64_t nm,nc,nr,nf;
void *__real_malloc(size_t n);
void *__real_calloc(size_t n,size_t s);
void *__real_realloc(void *p,size_t n);
void __real_free(void *p);
void *__wrap_malloc(size_t n){++nm;return __real_malloc(n);}
void *__wrap_calloc(size_t n,size_t s){++nc;return __real_calloc(n,s);}
void *__wrap_realloc(void *p,size_t n){++nr;return __real_realloc(p,n);}
void __wrap_free(void *p){if(p)++nf;__real_free(p);}
__attribute__((destructor)) static void report(void){
    fprintf(stderr,"alloc_calls:%llu:%llu:%llu:%llu\n",(unsigned long long)nm,(unsigned long long)nc,(unsigned long long)nr,(unsigned long long)nf);
}
'''

def main():
    if platform.machine() != "x86_64":
        raise SystemExit("Linux x64 only")
    root=base.ROOT
    records,data=base.fixture(); expected=base.oracle(records)
    with tempfile.TemporaryDirectory(prefix="mku-stream-arena-") as directory:
        temp=Path(directory); input_file=temp/"frames.log";input_file.write_bytes(data)
        helper=temp/"measure";helper_source=temp/"measure.c";helper_source.write_text(base.HELPER)
        subprocess.run(["cc","-std=c17","-O2",helper_source,"-o",helper],check=True)
        arena=temp/"arena"; manual=temp/"manual"
        base.run(helper,[base.NODE,root/"dist/src/cli.js","build-native",root/"examples/stream-frame-summary.mku","main",arena],{"MELLOKU_NATIVE_ABI":"cli-stream-v1"})
        shutil.copytree(arena,manual)
        text=(manual/"stream-ops.h").read_text(); assert text.count(ORIGINAL)==1
        (manual/"stream-ops.h").write_text(text.replace(ORIGINAL,CONTROL))
        metadata=json.loads((arena/"target.json").read_text())
        launcher=metadata["compiler"]["launcher"]
        compiler=[launcher["path"],*launcher["prefix"],*metadata["compiler"]["argv"]]
        subprocess.run(compiler,cwd=manual,check=True)
        options=["run","--input",str(input_file)]
        guest=["--","16"]
        def command(pkg,budget=None,binary="program"):
            flags=[] if budget is None else ["--allocation",str(budget)]
            return [str(pkg/binary),*options,*flags,*guest]
        def probe(pkg,budget):
            r=subprocess.run(command(pkg,budget),env=base.ENV,capture_output=True,timeout=60)
            if r.returncode==0:
                assert r.stdout==expected
                return True
            assert b"Execution allocation limit exceeded" in r.stderr,r.stderr
            return False
        lo,hi=0,64*1024*1024
        assert not probe(arena,lo) and probe(arena,hi)
        while lo+1<hi:
            mid=(lo+hi)//2
            if probe(arena,mid):hi=mid
            else:lo=mid
        for pkg in (arena,manual):
            assert probe(pkg,hi) and not probe(pkg,hi-1)
        failed=[subprocess.run(command(pkg,hi-1),env=base.ENV,capture_output=True,timeout=60) for pkg in (arena,manual)]
        assert (failed[0].returncode,failed[0].stdout,failed[0].stderr)==(failed[1].returncode,failed[1].stdout,failed[1].stderr)
        rows=[]
        for i in range(13):
            row={}
            for name,pkg in ([("arena",arena),("per_line",manual)] if i%2==0 else [("per_line",manual),("arena",arena)]):
                sample,stdout=base.run(helper,command(pkg,hi));assert stdout==expected
                row[name]=sample
            if i>=2: rows.append(row)
        counts={}
        for name,pkg in (("arena",arena),("per_line",manual)):
            (pkg/"allocation-count.c").write_text(COUNTER)
            opts=list(compiler); index=opts.index("-o");opts[index+1]="program-count"
            opts.extend(["allocation-count.c","-Wl,--wrap=malloc,--wrap=calloc,--wrap=realloc,--wrap=free"])
            subprocess.run(opts,cwd=pkg,check=True)
            result=subprocess.run(command(pkg,hi,"program-count"),env=base.ENV,capture_output=True,check=True,timeout=60)
            assert result.stdout==expected
            match=base.re.search(rb"alloc_calls:(\d+):(\d+):(\d+):(\d+)",result.stderr)
            assert match,result.stderr
            counts[name]=dict(zip(("malloc","calloc","realloc","non_null_free"),map(int,match.groups())))
        medians={k:{metric:statistics.median(r[k][metric] for r in rows) for metric in rows[0][k]} for k in rows[0]}
        print(json.dumps({"version":1,"melloku":metadata["entryABI"],"compiler":metadata["compiler"],"platform":platform.platform(),"stream_ops_sha256":base.sha((arena/"stream-ops.h").read_bytes()),
            "input_utf8_bytes":len(data),"records":len(records),"input_sha256":base.sha(data),"stdout_sha256":base.sha(expected),"report":expected.decode(),
            "allocation_exact_bytes":hi,"allocation_minus_one_identical_failure":True,
            "method":"Identical native program with temporary per-line allocation control; only final immutable line storage changed. 2 warm-ups, 11 alternating timed pairs with exact same logical limit and verified output. Fresh C wait4 measurement; separate GNU ld wrapped allocation-call counts (excludes libc internals), not included in timing.",
            "allocation_calls":counts,"medians":medians,"pairs_arena_faster":sum(r["arena"]["wall_ms"]<r["per_line"]["wall_ms"] for r in rows),"series":rows},indent=2))

if __name__=="__main__":
    main()
