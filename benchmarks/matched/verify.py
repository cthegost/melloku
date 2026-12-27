#!/usr/bin/env python3
"""Verify historical or fresh raw measurement records without executing code."""
import argparse
import hashlib
import json
import math
import random
import statistics
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORK = {0:'trivial-export',1:'integer-arithmetic',2:'recursive-calls',4:'insertion-sort',5:'array-allocation',6:'synthetic-frame-delta',7:'long-arithmetic'}
MODES = ['stock', 's1']
CONTROLS = ['js-matched', 'rust-matched']
POLLED = MODES + ['js-polled', 'rust-polled']
MAX=9007199254740991
FUEL=50_000_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def check_manifest():
    """Manifest contains only distributed files, never generated run output."""
    data=load(HERE/'manifest.json')
    entries=list(HERE.rglob('*'))
    require(not any(p.is_symlink() for p in entries),'unexpected symlink in benchmark bundle')
    present={p.relative_to(HERE).as_posix() for p in entries if p.is_file()}
    require(present==set(data)|{'manifest.json'},'unexpected/missing bundle files')
    for name, info in data.items():
        path=HERE/name
        require(path.is_file() and not path.is_symlink(), f'missing or unsafe bundle path: {name}')
        content=path.read_bytes()
        require(len(content)==info['bytes'] and hashlib.sha256(content).hexdigest()==info['sha256'], f'bundle digest mismatch: {name}')
    return len(data)


def summarize(values):
    values=sorted(values)
    require(bool(values) and all(math.isfinite(x) and x>=0 for x in values), 'invalid or missing timings')
    return {'n':len(values),'p50':statistics.median(values),'p95':values[math.ceil(.95*len(values))-1]}


def sequence(seed=631):
    rng=random.Random(seed)
    orders=[]
    for _ in range(30):
        order=MODES+CONTROLS
        rng.shuffle(order)
        orders.append(order)
    return orders


def row_block(rows, k, modes, series, rep, refs):
    """Check every mode, seed, series, order and checksum (no dropped outliers)."""
    require(len(rows)==len(modes)*7,'wrong block count')
    for mode,n in zip(modes,range(len(modes))):
        for j,r in enumerate(rows[n*7:(n+1)*7]):
            seed=116+10*rep+j
            require(r['k']==k and r['mode']==mode and r['series']==series and r['rep']==rep and r['seed']==seed,
                    f'bad row ordering: k={k} mode={mode} series={series} seed={seed}')
            require(r['checksum']==refs[f'{k}:{seed}'],f'checksum mismatch: work{k}:{seed}')
            require(isinstance(r['ms'],(int,float)) and math.isfinite(r['ms']) and r['ms']>=0,'invalid duration')


def confirm_stats(rows):
    modes=MODES+CONTROLS
    stats={m:summarize([r['ms'] for r in rows if r['mode']==m]) for m in modes}
    require(all(v['n']==210 for v in stats.values()), 'not 210 measurements per mode')
    med={(m,i):statistics.median([r['ms'] for r in rows if r['mode']==m and r['series']==i]) for m in modes for i in range(30)}
    rand=random.Random(199);ratios={}
    for y in ['stock','js-matched','rust-matched']:
        require(all(med[y,i]>0 for i in range(30)), 'zero denominator in paired ratios')
        vals=[med['s1',i]/med[y,i] for i in range(30)]
        boot=sorted(statistics.median(rand.choices(vals,k=len(vals))) for _ in range(5000))
        ratios['s1 / '+y]={'medianRatio':statistics.median(vals),'interval95':[boot[124],boot[4874]],
            'seriesXfaster':sum(v<1 for v in vals),'pairedRatios':vals}
    return stats,ratios


def verify_confirm(data,refs):
    orders=sequence()
    require(data['orders']==orders,'30 randomized series order mismatch')
    rows=data['rows'];require(len(rows)==840,'expected 840 strict rows')
    for i,order in enumerate(orders):row_block(rows[i*28:(i+1)*28],1,order,i,i%3,refs)
    stats,ratios=confirm_stats(rows)
    require(stats==data['stats'],'strict p50/p95 mismatch')
    require(ratios==data['ratios'],'strict paired ratio or bootstrap mismatch')
    return {'stats':stats,'ratios':{k:{kk:vv for kk,vv in v.items() if kk!='pairedRatios'} for k,v in ratios.items()}}


def verify_poll(data,refs):
    rows=data['rows'];require(len(rows)==84,'expected 84 polled rows')
    for rep in range(3):row_block(rows[rep*28:(rep+1)*28],1,POLLED[rep:]+POLLED[:rep],rep,rep,refs)
    result={m:summarize([r['ms'] for r in rows if r['mode']==m]) for m in POLLED}
    require(result==data['summary'],'polled p50/p95 mismatch');return result


def broad_stats(rows,procs):
    stats={}
    for k in list(WORK)[1:]:
        stats[WORK[k]]={}
        for mode in MODES+(CONTROLS if k==1 else []):
            d=summarize([r['ms'] for r in rows if r['k']==k and r['mode']==mode]);rr=[p['rssBytes'] for p in procs if p['k']==k and p['mode']==mode]
            require(d['n']==21 and len(rr)==3,'bad broad samples')
            if all(x is not None for x in rr):
                require(all(isinstance(x,int) and x>0 for x in rr),'invalid RSS')
                rr=[x/(1024**2) for x in rr];d['rssP50MiB']=statistics.median(rr);d['maxRssMiB']=max(rr)
            else:require(all(x is None for x in rr),'inconsistent RSS support');d['rssP50MiB']=None;d['maxRssMiB']=None
            stats[WORK[k]][mode]=d
    return stats


def verify_broad(data,refs):
    rows=data['rows'];procs=data['processes'];cold=data['cold'];builds=data['builds']
    require(len(rows)==294 and len(procs)==42 and len(cold)==20 and len(builds)==14,'broad counts mismatch')
    index=0;pidx=0
    for k in list(WORK)[1:]:
        modes=MODES+(CONTROLS if k==1 else [])
        for rep in range(3):
            rot=rep%len(modes);order=modes[rot:]+modes[:rot]
            count=len(order)*7;row_block(rows[index:index+count],k,order,rep,rep,refs);index+=count
            for mode in order:
                p=procs[pidx];pidx+=1
                require((p['k'],p['mode'],p['rep'])==(k,mode,rep),'broad process order mismatch')
                require(math.isfinite(p['wallMs']) and p['wallMs']>=0,'bad process wall duration')
    for i,b in enumerate(builds):
        require((b['k'],b['mode'])==(list(WORK)[i//2],MODES[i%2]),'bad build order')
        require(math.isfinite(b['cliBuildMs']) and b['cliBuildMs']>=0 and b['binaryBytes']>0,'bad build metrics')
    for rep in range(10):
        for j,mode in enumerate(MODES[rep%2:]+MODES[:rep%2]):
            r=cold[rep*2+j]
            require((r['rep'],r['seed'],r['mode'])==(rep,113+rep,mode),'cold order mismatch')
            require(r.get('peakRssBytes') is None or r['peakRssBytes']>0,'bad cold RSS')
            if 'checksum' in r:require(r['checksum']==refs[f'0:{113+rep}'],'bad cold checksum')
    stats=broad_stats(rows,procs)
    cold_stats={m:summarize([r['processWallMs'] for r in cold if r['mode']==m]) for m in MODES}
    require(stats==data['stats'] and cold_stats==data['coldStats'],'broad/RSS/cold p50/p95 mismatch')
    return {'stats':stats,'coldStats':cold_stats}


def boundary_inputs():
    cases=[(116,f) for f in (0,1,2,3,4,5,6,7,1_200_004,1_200_005)]
    return cases+[(s,FUEL) for s in (-MAX,MAX,529835250278881,-529835250278881,529835250278882,-529835250278882,-2147483649,-2147483648,2147483647,2147483648,-116,0,1)]


def boundary_reference(seed,fuel):
    # Independent mathematical integer oracle for this single workload, not
    # an interpreter of arbitrary input. Python modulo differs for negatives.
    def fail(message,col):raise ArithmeticError(f'work1.vibe:2:{col}: {message}')
    def step(col):
        nonlocal fuel
        if fuel==0:fail('Execution step limit exceeded',col)
        fuel-=1
    def checked(n,col):
        if abs(n)>MAX:fail('Integer overflow',col)
        return n
    def rem(n):return abs(n)%1000003 if n>=0 else -(abs(n)%1000003)
    try:
        step(21);x=seed;step(29);a=0;step(38);i=0
        while True:
            step(47)
            if i>=300000:break
            step(63);x=rem(checked(checked(x*17,67)+13,70))
            step(84);a=rem(checked(a+x,88));step(101);i=checked(i+1,104)
        step(109);return str(a)
    except ArithmeticError as error:return str(error)


def verify_fresh(directory):
    info=load(directory/'run-info.json');scope=info['scope']
    require(scope in ('all','strict') and info['historical'] is False,'invalid fresh scope')
    builds=load(directory/'builds.json');keys=list(WORK) if scope=='all' else [1]
    require([(r['k'],r['mode']) for r in builds]==[(k,m) for k in keys for m in MODES],'fresh build matrix mismatch')
    require(all(r['target']==info['target'] and r['binaryBytes']>0 and len(r['binarySHA256'])==64 for r in builds),'fresh build metadata mismatch')
    require((directory/'benchmark.json').exists()==(scope=='all'),'fresh scope and broad output mismatch')
    if scope=='all':require(load(directory/'benchmark.json')['builds']==builds,'fresh broad build metadata mismatch')
    boundary=load(directory/'boundary.json');cases=boundary_inputs()
    require([(r['seed'],r['fuel']) for r in boundary]==cases,'fresh boundary matrix mismatch')
    for r in boundary:require(r['result']==boundary_reference(r['seed'],r['fuel']),'fresh boundary reference mismatch')
    return {'scope':scope,'boundaryCases':len(cases)}


def verify_results(directory, historical=False):
    refs=load(HERE/'raw/reference-checksums.json');suffix='-canonical' if historical else ''
    result={'strict':verify_confirm(load(directory/f'confirm{suffix}.json'),refs),
            'polled':verify_poll(load(directory/f'polled{suffix}.json'),refs)}
    broad=directory/f'benchmark{suffix}.json'
    if broad.exists():result['broad']=verify_broad(load(broad),refs)
    if not historical:result['freshVerification']=verify_fresh(directory)
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--results',type=Path,help='fresh reproduce.py output directory; default verifies historical raw')
    args=parser.parse_args();count=check_manifest()
    result=verify_results(args.results.resolve() if args.results else HERE/'raw', historical=args.results is None)
    print(json.dumps({'status':'PASS','manifestFiles':count,'scope':'fresh' if args.results else 'historical S1 canonical','result':result},indent=2))

if __name__=='__main__':main()
