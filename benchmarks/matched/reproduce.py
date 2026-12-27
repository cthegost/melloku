#!/usr/bin/env python3
"""Reproduce matched benchmark from a separately built Melloku 0.2.0 checkout."""
import argparse
import hashlib
import json
import math
import os
import platform
import re
import shutil
import statistics
import subprocess as sp
import sys
import time
from pathlib import Path
sys.dont_write_bytecode=True
from verify import HERE,WORK,MODES,CONTROLS,POLLED,check_manifest,load,require,summarize,sequence,confirm_stats,broad_stats,verify_results,boundary_inputs

MAX=9007199254740991
FUEL=50_000_000
RUST_FLAGS=['--edition=2021','-C','opt-level=3','-C','overflow-checks=yes']
TARGETS={
 'darwin-arm64': {'platform':'darwin','compiler':'/usr/bin/clang','flags':['-arch','arm64']},
 'darwin-x64': {'platform':'darwin','compiler':'/usr/bin/clang','flags':['-arch','x86_64']},
 'linux-x64': {'platform':'linux','compiler':'/usr/bin/gcc','flags':['-m64','-march=x86-64','-mtune=generic']},
}


def clean_env(extra=None):
    env={k:v for k,v in os.environ.items() if not k.startswith(('VIBE_','MELLOKU_')) and k not in ('RUSTFLAGS','CARGO_ENCODED_RUSTFLAGS','RUSTC_WRAPPER','NODE_OPTIONS')}
    env['LC_ALL']='C'
    env.update(extra or {})
    return env


def public_compiler_env(output):
    # Same fixed-system toolchain model as build-native. No caller-supplied
    # include/linker/loader flags; all generated files stay in the output tree.
    return {'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','HOME':str(Path.home()),'LC_ALL':'C','TMPDIR':str(output)}


def cmd(args,cwd,timeout=120,env=None,required=True):
    result=sp.run([str(x) for x in args],cwd=cwd,env=env if env is not None else clean_env(),capture_output=True,text=True,timeout=timeout)
    if required and result.returncode!=0:
        raise RuntimeError(f'command failed ({Path(str(args[0])).name}, exit {result.returncode}): {result.stderr[-1800:]}')
    return result


def save(path,data):
    with path.open('x',encoding='utf-8') as f:json.dump(data,f,indent=2);f.write('\n')


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def existing_executable(value):
    exe=Path(value).expanduser().resolve(strict=True)
    require(exe.is_file() and os.access(exe,os.X_OK),'existing executable required')
    return exe


def measured(args,cwd,target):
    # Historical Mac run used BSD time -l; GNU time -v reports KiB, not bytes.
    # Strict core timings come from the program, not this outer process timer.
    timed=Path('/usr/bin/time').is_file()
    wrapper=['/usr/bin/time','-l' if target.startswith('darwin-') else '-v'] if timed else []
    t=time.perf_counter();r=cmd(wrapper+list(args),cwd);wall=(time.perf_counter()-t)*1000
    rss=None
    if timed:
        match=re.search(r'(\d+)\s+maximum resident set size',r.stderr) if target.startswith('darwin-') else re.search(r'Maximum resident set size \(kbytes\):\s*(\d+)',r.stderr)
        require(match is not None,'system time utility present but RSS format not recognized; do not guess')
        rss=int(match[1])*(1 if target.startswith('darwin-') else 1024)
        require(rss>0,'nonpositive RSS')
    else:require(not r.stderr.strip(),'unexpected stderr from benchmark')
    return r.stdout,wall,rss


def parse_rows(result,k,mode,rep,series,refs):
    rows=[];matched=mode in CONTROLS
    for j,line in enumerate(result.splitlines()):
        fields=line.split();require(len(fields)==3,'bad result row')
        sd,a,b=fields;seed=int(sd);ms=float(b if matched else a);value=int(a if matched else b)
        require(seed==116+10*rep+j and value==refs[f'{k}:{seed}'],f'wrong seed/checksum work{k}:{seed} ({mode})')
        require(math.isfinite(ms) and ms>=0,'invalid sample duration')
        rows.append({'k':k,'mode':mode,'series':series,'rep':rep,'seed':seed,'ms':ms,'checksum':value})
    require(len(rows)==7,'expected seven post-warmup samples');return rows


def target_package(project,cli,node,output,target,k,mode):
    d=output/'build'/f'{k}-{mode}';source=HERE/'src'/f'work{k}.vibe'
    t=time.perf_counter();cmd([node,cli,'build-native',source,'work',d],output,timeout=60,env=clean_env({'MELLOKU_NATIVE_OPTIMIZATION':mode,'MELLOKU_NATIVE_TARGET':target}));elapsed=(time.perf_counter()-t)*1000
    require(sorted(x.name for x in d.iterdir())==['program','program.c','runner.h','runtime.h','target.json'],'unexpected native output package')
    meta=load(d/'target.json');require(meta['formatVersion']==1 and meta['target']==target and meta['optimization']==mode,'wrong native target metadata')
    require(meta['binary']['bytes']==(d/'program').stat().st_size and meta['binary']['sha256']==sha(d/'program'),'native executable digest mismatch')
    for name in ('program.c','runtime.h','runner.h'):require(meta['inputs'][name]==sha(d/name),'native package input digest mismatch')
    return {'k':k,'mode':mode,'cliBuildMs':elapsed,'binaryBytes':(d/'program').stat().st_size,'target':target,'compiler':meta['compiler']['version'],'binarySHA256':meta['binary']['sha256'],'inputs':meta['inputs']}


def build_polled(output,target,mode):
    d=output/'build'/f'1-{mode}'; meta=load(d/'target.json');spec=TARGETS[target];launcher=meta['compiler']['launcher']
    require(meta['compiler']['path']==spec['compiler'],'unexpected compiler path')
    expected=[spec['compiler']]
    actual=[launcher['path'],*launcher['prefix']]
    # Apple Silicon executing a translated Node can invoke native clang by
    # the fixed arch launcher. Never execute arbitrary metadata paths/flags.
    allowed=[expected]
    if target=='darwin-x64':allowed.append(['/usr/bin/arch','-arm64','/usr/bin/clang'])
    require(actual in allowed,'unexpected platform compiler launcher')
    flags=['-std=c17','-D_POSIX_C_SOURCE=200809L','-O3',*spec['flags'],'-I',str(d),str(HERE/'controls/polled.c'),'-o',str(d/'polled')]
    if target=='linux-x64':flags.append('-lm')
    cmd(actual+flags,output,timeout=60,env=public_compiler_env(output))


def boundary_cases(node,project,output):
    # Fuel boundaries include the precise complete-work cost. Also exercise
    # safe-int multiplication thresholds and guarded vs wide fallback seeds.
    cases=boundary_inputs()
    results=[];file=HERE/'src/work1.vibe'
    for seed,fuel in cases:
        oracle=cmd([node,HERE/'controls/oracle.cjs',project,file,seed,fuel],output,timeout=30).stdout.strip()
        js=cmd([node,HERE/'controls/matched.cjs','js-matched','case',seed,fuel],output).stdout.strip()
        rust=cmd([output/'matched-rust','case',seed,fuel],output).stdout.strip()
        require(oracle==js==rust,f'checked-control oracle mismatch seed={seed}, fuel={fuel}')
        for mode in MODES:
            r=cmd([output/'build'/f'1-{mode}'/'program','run','--fuel',fuel,'--',seed],output,required=False)
            if r.returncode==0:
                require(r.stderr=='' and re.fullmatch(r'RESULT -?\d+\n',r.stdout) is not None,'invalid native ABI return')
                observed=r.stdout.removeprefix('RESULT ').strip()
            else:
                require(r.returncode==1 and not r.stdout,'invalid native failure status/output')
                # Exclude machine-private absolute path from portable report,
                # but compare exact source line, column and error detail.
                err=r.stderr.strip();prefix=str(file)+':'
                require(err.startswith(prefix) or err.startswith('work1.vibe:'),'unexpected diagnostic file')
                observed=('work1.vibe:'+err[len(prefix):]) if err.startswith(prefix) else err
            require(observed==oracle,f'{mode} boundary mismatch seed={seed}, fuel={fuel}')
        results.append({'seed':seed,'fuel':fuel,'result':oracle})
    return results


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--project',required=True,type=Path,help='already built source RC root; read-only, no installs')
    ap.add_argument('--output',required=True,type=Path,help='NEW output directory outside project and benchmark bundle')
    ap.add_argument('--rustc',required=True,help='explicit path to an existing rustc binary (not an installer)')
    ap.add_argument('--node',default=shutil.which('node'),help='existing Node executable, default PATH node')
    ap.add_argument('--scope',choices=['all','strict'],default='all',help='all replicates historical broad/cold first; strict only work1 strict+polled')
    args=ap.parse_args();count=check_manifest();project=args.project.resolve(strict=True);cli=project/'dist/src/cli.js'
    require(cli.is_file(),'prebuilt dist/src/cli.js missing; build the RC using existing local tools before measuring')
    require(load(project/'package.json')['name']=='melloku','expected Melloku release tree')
    require(args.node is not None,'an existing Node executable is required');node=existing_executable(args.node);rustc=existing_executable(args.rustc)
    require(rustc.name!='rustup','pass a real installed rustc executable, not rustup')
    output=args.output.resolve();require(output!=project and project not in output.parents and output!=HERE and HERE not in output.parents,'output must be outside project and benchmark bundle')
    output.mkdir(exist_ok=False);(output/'build').mkdir()
    info=json.loads(cmd([node,'-p','JSON.stringify({platform:process.platform,arch:process.arch,version:process.version})'],output).stdout)
    target=info['platform']+'-'+info['arch'];require(target in TARGETS,'unsupported native target')
    rust_version=cmd([rustc,'--version','--verbose'],output).stdout.strip()
    # Require Rust's host triple to match the measured native process target;
    # avoid comparing x64 Rosetta with ARM64 controls in the same run.
    rust_host=next((x.split(': ',1)[1] for x in rust_version.splitlines() if x.startswith('host: ')),None)
    expected_arch='aarch64' if target.endswith('arm64') else 'x86_64'
    expected_os='apple-darwin' if target.startswith('darwin') else 'linux'
    require(rust_host is not None and rust_host.startswith(expected_arch+'-') and expected_os in rust_host,'Rust host triple does not match target')
    metadata={'scope':args.scope,'manifestFiles':count,'target':target,'node':info,'rustcVersion':rust_version,'rustFlags':RUST_FLAGS,'pythonVersion':platform.python_version(),'kernelRelease':platform.release(),'fuel':FUEL,'pollDeadlineMs':60000,'pollFlagInitial':0,'timestampUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'historical':False}
    save(output/'run-info.json',metadata)
    print(f'{target}, Node {info["version"]}, {rust_version.splitlines()[0]}',flush=True)
    for control in ('matched','polled'):
        cmd([rustc,*RUST_FLAGS,HERE/'controls'/f'{control}.rs','-o',output/f'{control}-rust'],output,timeout=90)
    refs=load(HERE/'raw/reference-checksums.json')
    builds=[target_package(project,cli,node,output,target,k,m) for k in (WORK if args.scope=='all' else [1]) for m in MODES]
    save(output/'builds.json',builds)
    save(output/'boundary.json',boundary_cases(node,project,output))
    def command(k,mode,seed=113,warm=3,n=7,rep=0):
        if mode in MODES:return [output/'build'/f'{k}-{mode}'/'program','bench',seed,warm,n]
        if mode=='js-matched':return [node,HERE/'controls/matched.cjs','js-matched','run',rep,0]
        if mode=='rust-matched':return [output/'matched-rust','run',rep,0]
        raise ValueError(mode)
    if args.scope=='all':
        rows=[];cold=[];procs=[]
        for k in list(WORK)[1:]:
            variants=MODES+CONTROLS if k==1 else MODES
            for rep in range(3):
                order=variants[rep%len(variants):]+variants[:rep%len(variants)]
                for mode in order:
                    result,wall,rss=measured(command(k,mode,113+10*rep,3,7,rep),output,target)
                    procs.append({'k':k,'mode':mode,'rep':rep,'wallMs':wall,'rssBytes':rss});rows.extend(parse_rows(result,k,mode,rep,rep,refs))
            print(f'{WORK[k]} broad checksum verified',flush=True)
        for rep in range(10):
            for mode in MODES[rep%2:]+MODES[:rep%2]:
                result,wall,rss=measured(command(0,mode,113+rep,0,1),output,target);sd,t,v=result.strip().split()
                require(int(sd)==int(v)==113+rep and math.isfinite(float(t)) and float(t)>=0,'cold checksum mismatch')
                cold.append({'mode':mode,'rep':rep,'seed':int(sd),'checksum':int(v),'processWallMs':wall,'peakRssBytes':rss})
        require(len(rows)==294 and len(cold)==20,'broad counts mismatch')
        stats=broad_stats(rows,procs);cold_stats={m:summarize([r['processWallMs'] for r in cold if r['mode']==m]) for m in MODES}
        save(output/'benchmark.json',{'builds':builds,'stats':stats,'coldStats':cold_stats,'rows':rows,'processes':procs,'cold':cold})
    confirm=[];orders=sequence()
    for i,order in enumerate(orders):
        rep=i%3
        for m in order:
            result,_,_=measured(command(1,m,113+10*rep,3,7,rep),output,target)
            confirm.extend(parse_rows(result,1,m,rep,i,refs))
        if (i+1)%10==0:print(f'{i+1}/30 strict matched series',flush=True)
    require(len(confirm)==840,'strict sample count');cs,ratios=confirm_stats(confirm)
    save(output/'confirm.json',{'stats':cs,'ratios':ratios,'orders':orders,'rows':confirm})
    for m in MODES:build_polled(output,target,m)
    poll=[]
    for rep in range(3):
        for m in POLLED[rep:]+POLLED[:rep]:
            argv=([output/'build'/f'1-{m}'/'polled'] if m in MODES else [node,HERE/'controls/polled.js'] if m=='js-polled' else [output/'polled-rust'])+[113+10*rep,3,7]
            result,_,_=measured(argv,output,target);poll.extend(parse_rows(result,1,m,rep,rep,refs))
    require(len(poll)==84,'polled sample count');ps={m:summarize([r['ms'] for r in poll if r['mode']==m]) for m in POLLED}
    save(output/'polled.json',{'summary':ps,'rows':poll})
    result=verify_results(output);save(output/'verified-summary.json',{'status':'PASS','result':result})
    print(json.dumps({'status':'PASS','result':result},indent=2))

if __name__=='__main__':main()
