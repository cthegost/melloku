#!/usr/bin/env python3
"""Compare BMP-only memcmp against scalar-rank UTF-16 comparator.
Run alongside native-cli-collections.py after npm run build:
  python3 benchmarks/native-cli-collections-comparator.py [path/to/melloku]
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
import sys

spec = importlib.util.spec_from_file_location("collections_bench", (Path(sys.argv[1]).resolve()/"benchmarks/native-cli-collections.py" if len(sys.argv)>1 else Path(__file__).with_name("native-cli-collections.py")))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

def replace_once(text, old, new):
    assert text.count(old) == 1, f"Control patch failed: {old}"
    return text.replace(old, new)


def make_control(manual):
    # Scalar-ranked loop is correct for all keys, including BMP-only.
    path=manual/"collections-map.h"
    text=path.read_text()
    old="""    if(a.units==a.scalars&&b.units==b.scalars){
        size_t n=a.n<b.n?a.n:b.n;
        int d=n?memcmp(a.bytes,b.bytes,n):0;
        return d?d:(a.n>b.n)-(a.n<b.n);
    }
"""
    path.write_text(replace_once(text,old,""))

KERNEL = r"""
#define main generated_entry
#include "program.c"
#undef main
#define KEYS 4096u
#define COMMON 512u
#define BYTES (3u*COMMON+4u)
#define REPEATS 250000u
static char keys[KEYS][BYTES];
static uint32_t rng=0x6a2fcc19u;
static uint32_t next(void){rng^=rng<<13;rng^=rng>>17;rng^=rng<<5;return rng;}
__attribute__((noinline)) static int compare_key(const char *a,const char *b){
    return v5_map_cmp((VText){a,BYTES,COMMON+4u,COMMON+4u},
                      (VText){b,BYTES,COMMON+4u,COMMON+4u});
}
int main(void){
    for(size_t i=0;i<KEYS;++i){
        for(size_t j=0;j<COMMON;++j){
            keys[i][3*j]=(char)0xe4; keys[i][3*j+1]=(char)0xb8;keys[i][3*j+2]=(char)0x80;
        }
        unsigned n=(unsigned)i;
        for(size_t j=0;j<4;++j){keys[i][BYTES-1u-j]=(char)('0'+n%10u);n/=10u;}
    }
    int64_t actual=0;
    for(size_t i=0;i<REPEATS;++i){
        uint32_t a=next()%KEYS,b=next()%KEYS;
        int d=compare_key(keys[a],keys[b]),s=(d>0)-(d<0),e=(a>b)-(a<b);
        if(s!=e)abort();actual+=s;
    }
    printf("comparisons=%u;sum=%"PRId64"\n",REPEATS,actual);
    return 0;
}
"""

def main():
    if platform.machine() != "x86_64":
        raise SystemExit("Linux x64 only")
    root=base.ROOT
    records,data=base.fixture(); expected=base.oracle(records)
    with tempfile.TemporaryDirectory(prefix="mku-comparator-ab-") as directory:
        temp=Path(directory); input_file=temp/"frames.log";input_file.write_bytes(data)
        helper=temp/"measure";helper_source=temp/"measure.c";helper_source.write_text(base.HELPER)
        subprocess.run(["cc","-std=c17","-O2",helper_source,"-o",helper],check=True)
        arena=temp/"fast"; manual=temp/"manual"
        base.run(helper,[base.NODE,root/"dist/src/cli.js","build-native",root/"examples/collection-frame-report/main.mku","main",arena],{"MELLOKU_NATIVE_ABI":"cli-collections-v1"})
        shutil.copytree(arena,manual)
        make_control(manual)
        metadata=json.loads((arena/"target.json").read_text())
        launcher=metadata["compiler"]["launcher"]
        compiler=[launcher["path"],*launcher["prefix"],*metadata["compiler"]["argv"]]
        subprocess.run(compiler,cwd=manual,check=True)
        options=["run","--input",str(input_file)]
        guest=["--"]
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
            for name,pkg in ([("fast",arena),("decoded",manual)] if i%2==0 else [("decoded",manual),("fast",arena)]):
                sample,stdout=base.run(helper,command(pkg,hi));assert stdout==expected
                row[name]=sample
            if i>=2: rows.append(row)
        medians={k:{metric:statistics.median(r[k][metric] for r in rows) for metric in rows[0][k]} for k in rows[0]}
        for pkg in (arena,manual):
            (pkg/"compare.c").write_text(KERNEL)
            opts=list(compiler); index=opts.index("program.c");opts[index]="compare.c"
            index=opts.index("-o");opts[index+1]="compare"
            subprocess.run(opts,cwd=pkg,check=True)
        state=0x6a2fcc19
        def next_value():
            nonlocal state
            state^=(state<<13)&0xffffffff;state^=state>>17;state^=(state<<5)&0xffffffff
            return state%4096
        total=0
        for _ in range(250000):
            a,b=next_value(),next_value()
            total+=(a>b)-(a<b)
        kernel_expected=f"comparisons=250000;sum={total}\n".encode()
        kernel=[]
        for i in range(13):
            row={}
            for name,pkg in ([("fast",arena),("decoded",manual)] if i%2==0 else [("decoded",manual),("fast",arena)]):
                sample,stdout=base.run(helper,[str(pkg/"compare")]);assert stdout==kernel_expected
                row[name]=sample
            if i>=2:kernel.append(row)
        kernel_medians={k:{metric:statistics.median(r[k][metric] for r in kernel) for metric in kernel[0][k]} for k in kernel[0]}
        print(json.dumps({"version":1,"abi":metadata["entryABI"],"melloku":json.loads((root/"package.json").read_text())["version"],"compiler":metadata["compiler"],"platform":platform.platform(),"map_header_sha256":base.sha((arena/"collections-map.h").read_bytes()),
            "input_utf8_bytes":len(data),"records":len(records),"input_sha256":base.sha(data),"stdout_sha256":base.sha(expected),"report_summary":expected.decode().splitlines()[-1],
            "allocation_exact_bytes":hi,"allocation_minus_one_identical_failure":True,
            "method":"Identical native program with temporary scalar-rank-only comparator control; only BMP memcmp branch removed. Two warm-ups, eleven alternating timed pairs with exact same logical limit and verified output. Fresh C wait4 measurement. Synthetic direct comparator kernel separately measures long common-prefix BMP keys; includes key initialization and startup, not representative of all inputs.",
            "medians":medians,"pairs_fast_faster":sum(r["fast"]["wall_ms"]<r["decoded"]["wall_ms"] for r in rows),"series":rows,
            "kernel":{"keys":4096,"common_bmp_scalars":512,"bytes_per_key":1540,"comparisons":250000,"oracle_stdout":kernel_expected.decode(),"series":kernel,"medians":kernel_medians,"pairs_fast_faster":sum(r["fast"]["wall_ms"]<r["decoded"]["wall_ms"] for r in kernel)}},indent=2))

if __name__=="__main__":
    main()
