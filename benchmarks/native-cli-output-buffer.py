#!/usr/bin/env python3
"""A/B test same native atomic transaction with/without batching across guest prints.

Usage: python3 native-cli-output-buffer.py /absolute/path/to/built/melloku
Linux/GNU ld only. Uses native-cli-project-output.py's independent fixture and oracle.
Only temporary generated package copies are edited; no source checkout edits.
"""
import importlib.util
import json
from pathlib import Path
import platform
import re
import shutil
import statistics
import subprocess
import sys
import tempfile


def main():
    root = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parent.parent
    bench_path = root / 'benchmarks/native-cli-project-output.py'
    spec = importlib.util.spec_from_file_location('projectbench', bench_path)
    bench = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bench)
    records, data = bench.fixture()
    expected = bench.oracle(records)
    nbytes = len(expected)
    keys = ('buffered_32k', 'flush_after_each_print')
    marker = 'v6_write(c,p,n,l);v6_write(c,"\\n",1u,l);v_check(c,l);'
    counter_source = r'''
#include <stdio.h>
#include <unistd.h>
static unsigned long long calls, successes, bytes;
ssize_t __real_write(int fd, const void *buf, size_t count);
ssize_t __wrap_write(int fd, const void *buf, size_t count) {
    calls++;
    ssize_t n=__real_write(fd, buf, count);
    if(n>=0){successes++;bytes+=(unsigned long long)n;}
    return n;
}
__attribute__((destructor)) static void report(void) {
    fprintf(stderr,"write-counter:%llu:%llu:%llu\n",calls,successes,bytes);
}
'''
    with tempfile.TemporaryDirectory(prefix='melloku-output-buffer-') as temporary:
        temp = Path(temporary)
        input_file = temp / 'frames.log'
        input_file.write_bytes(data)
        helper = temp / 'measure'
        helper_source = temp / 'measure.c'
        helper_source.write_text(bench.HELPER)
        subprocess.run(['cc','-std=c17','-O2',helper_source,'-o',helper],check=True,timeout=30)
        original = temp / 'original'
        subprocess.run([bench.NODE, root/'dist/src/cli.js','project','build-native',bench.MANIFEST,original],env=bench.ENV,check=True,capture_output=True,timeout=120)
        meta = json.loads((original/'target.json').read_text())
        assert meta['entryABI']=='cli-output-v1',meta['entryABI']
        compiler = meta['compiler']['path']
        argv = meta['compiler']['argv']
        assert argv[argv.index('-o')+1]=='program', argv
        packages = {}
        for key in keys:
            package=temp/key
            shutil.copytree(original,package)
            ops=package/'output-ops.h'
            baseline=ops.read_text()
            assert baseline.count(marker)==1
            if key=='flush_after_each_print':
                modified=baseline.replace(marker, marker+'v6_flush(c,l);')
                ops.write_text(modified)
                assert modified.replace(marker+'v6_flush(c,l);',marker)==baseline
            subprocess.run([compiler,*argv],cwd=package,env=bench.ENV,check=True,capture_output=True,timeout=120)
            packages[key]=package
        # All generated header/source bytes equal except the single intentional flush call.
        for p in (packages[keys[0]]).iterdir():
            if p.suffix in ('.h','.c') and p.name!='output-ops.h':
                assert p.read_bytes()==(packages[keys[1]]/p.name).read_bytes(),p.name
        def cmd(exe,dest,limit):
            return [exe,'run','--input',input_file,'--output',str(limit),'--fuel','5000000',
                    '--allocation',str(64*1024*1024),'--output-file',dest,'--']
        def verify(dest,stdout,before):
            assert stdout==b'' and dest.read_bytes()==expected
            assert set(temp.iterdir())==before|{dest}
            assert dest.stat().st_mode & 0o777==0o600
            dest.unlink()
        rows = []
        for i in range(12):
            row={}
            for key in keys[i%2:]+keys[:i%2]:
                dest=temp/f'{key}-{i}.txt'
                before=set(temp.iterdir())
                sample,stdout=bench.run(helper,cmd(packages[key]/'program',dest,nbytes))
                verify(dest,stdout,before)
                row[key]=sample
            if i>=2: rows.append(row)
        # Separate instrumented binaries; no wrapper in timed runs.
        counts={}
        failure_probes={}
        for key,pkg in packages.items():
            (pkg/'write-counter.c').write_text(counter_source)
            wrap_argv=list(argv)
            wrap_argv[wrap_argv.index('-o')+1]='program-count'
            subprocess.run([compiler,*wrap_argv,'write-counter.c','-Wl,--wrap=write'],cwd=pkg,env=bench.ENV,check=True,capture_output=True,timeout=120)
            dest=temp/f'{key}-count.txt'
            before=set(temp.iterdir())
            proc=subprocess.run(cmd(pkg/'program-count',dest,nbytes),env=bench.ENV,capture_output=True,check=True,timeout=120)
            verify(dest,proc.stdout,before)
            match=re.fullmatch(rb'write-counter:(\d+):(\d+):(\d+)\n',proc.stderr)
            assert match,proc.stderr
            calls,successes,nwritten=map(int,match.groups())
            assert calls==successes and nwritten==nbytes
            counts[key]={'calls':calls,'successful_calls':successes,'bytes':nwritten}
            dest=temp/f'{key}-limit-short.txt'
            before=set(temp.iterdir())
            proc=subprocess.run(cmd(pkg/'program',dest,nbytes-1),env=bench.ENV,capture_output=True,timeout=120)
            assert proc.returncode!=0 and proc.stdout==b'' and not dest.exists() and set(temp.iterdir())==before
            assert b'output limit' in proc.stderr.lower(),proc.stderr
            dest.write_bytes(b'preserve existing file')
            before=set(temp.iterdir())
            collision=subprocess.run(cmd(pkg/'program',dest,nbytes),env=bench.ENV,capture_output=True,timeout=120)
            assert collision.returncode!=0 and collision.stdout==b'' and dest.read_bytes()==b'preserve existing file' and set(temp.iterdir())==before
            assert b'output already exists' in collision.stderr.lower(),collision.stderr
            dest.unlink()
            failure_probes[key]={'limit_minus_1_exit':proc.returncode,'limit_minus_1_stderr':proc.stderr.decode().strip(),'collision_exit':collision.returncode,'collision_stderr':collision.stderr.decode().strip(),'collision_preserved':True,'no_staging_leftovers':True}
        medians={k:{m:statistics.median(r[k][m] for r in rows) for m in ['wall_ms','peak_rss_kib']} for k in keys}
        paired_ratios=[r[keys[1]]['wall_ms']/r[keys[0]]['wall_ms'] for r in rows]
        print(json.dumps({'version':1,'melloku':json.loads((root/'package.json').read_text())['version'],
              'platform':platform.platform(),'cpu':next((line.partition(':')[2].strip() for line in Path('/proc/cpuinfo').read_text().splitlines() if line.startswith('model name')),platform.processor()),
              'compiler':meta['compiler']['version'],'compiler_argv':argv,'entryABI':meta['entryABI'],
              'records':len(records),'input_bytes':len(data),'input_sha256':bench.sha(data),'output_bytes':nbytes,'output_sha256':bench.sha(expected),
              'measurement':'Two warm-up pairs then 10 alternating-order cold subprocess pairs; warm filesystem. Identical 32 KiB buffer allocation, exact output/fuel/allocation budgets, compiler flags, write/fsync/link/no-overwrite/cleanup semantics. Control adds a flush after each guest print; no sync changes. Independent oracle and SHA, empty stdout, mode 0600, staging cleanup checked outside timing. Separate GNU ld --wrap=write binaries count explicit guest runtime writes only; library-internal syscalls not observed. All wrapped writes succeeded with exact total bytes. Exact output budget minus one fails with no destination or staging leftovers in both. Fresh wait4 helper records peak RSS. No general speed guarantee.',
              'medians':medians,'median_paired_wall_ratio_control_over_buffered':statistics.median(paired_ratios),
              'write_syscalls':counts,'write_call_reduction_ratio':counts[keys[1]]['calls']/counts[keys[0]]['calls'],
              'failure_probes':failure_probes,'pairs':rows},indent=2))

if __name__=='__main__':
    main()
