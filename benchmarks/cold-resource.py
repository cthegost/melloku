"""One child per fresh wrapper; Linux ru_maxrss in KiB.
Wrapper startup is excluded; result includes target startup/loading/IO.
"""
import json,resource,subprocess,sys,time
before=time.perf_counter()
p=subprocess.run(sys.argv[1:],stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60,check=False)
elapsed=(time.perf_counter()-before)*1000
if p.returncode:
    sys.stderr.write(p.stderr.decode('utf8','replace'));sys.exit(p.returncode)
print(json.dumps({'ms':round(elapsed,3),'peak_rss_kib':resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,'out':p.stdout.decode('utf8')}))
