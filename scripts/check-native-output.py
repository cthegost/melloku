#!/usr/bin/env python3
"""Independent fault checks on generated output package; Linux/GNU linker + ASan/UBSan."""
import os,pathlib,subprocess,tempfile,sys,re
ROOT=pathlib.Path(__file__).resolve().parent.parent
QA=ROOT/'test'/'fixtures'
ENV={k:v for k,v in os.environ.items() if not k.startswith(('VIBE_','MELLOKU_','FAULT_','AUDIT_'))}
SAN={'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1'}
def invoke(args,extra={},check=True):
 r=subprocess.run(list(map(str,args)),env={**ENV,**SAN,**extra},stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40)
 assert b'AddressSanitizer' not in r.stderr and b'runtime error:' not in r.stderr,r.stderr
 if check:assert r.returncode==0,(args,r.returncode,r.stderr)
 return r
with tempfile.TemporaryDirectory() as td:
 p=pathlib.Path(td)
 src=p/'copy.mku';src.write_text('fn main():int {while(io::has_line()){print(read_line());}return 7;}')
 pkg=p/'pkg';invoke(['node',ROOT/'dist/src/cli.js','build-native',src,'main',pkg],{'MELLOKU_NATIVE_ABI':'cli-output-v1'})
 exe=p/'audit'
 flags=['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer','-fsanitize=address,undefined','-no-pie',pkg/'program.c']
 wrappers=['read','write','fsync','linkat','close','malloc','calloc','realloc','free']
 invoke(flags+[QA/'native-output-fault.c',QA/'native-output-allocation-audit.c', '-Wl,'+','.join('--wrap='+w for w in wrappers),'-o',exe,'-lm'])
 inp=p/'input';data=('שלום😀'+'x'*130+'\n').encode()*600;inp.write_bytes(data)
 outparent=p/'out';outparent.mkdir();out=outparent/'result'
 cmd=[exe,'run','--input',inp,'--output-file',out,'--']
 def check(extra={},expected=None,optional=False):
  r=invoke(cmd,extra,check=False)
  assert not r.stdout,r.stdout[:100]
  assert b'live=0' in r.stderr,r.stderr
  found=out.read_bytes() if out.exists() else None
  if optional:assert found in (None,data), (r.returncode,found and len(found),r.stderr)
  else:assert found==expected,(extra,r.returncode,found and len(found),r.stderr)
  assert list(outparent.iterdir())==([out] if out.exists() else []),(extra,list(outparent.iterdir()),r.stderr)
  if found is not None:out.unlink()
  return r
 r=check(expected=data);assert r.returncode==0,r.stderr
 counts=dict(zip(('read','write','fsync','link','close'),map(int,re.search(rb'IO read=(\d+) write=(\d+) fsync=(\d+) link=(\d+) close=(\d+)',r.stderr).groups())))
 n=int(re.search(rb'AUDIT attempts=(\d+) live=0',r.stderr).group(1));print('normal counts',counts,'allocs',n,flush=True)
 for name in ('read','write','fsync','link'):
  assert counts[name]>0,(name,counts)
  for i in range(1,counts[name]+1):
   r=check({'FAULT_MODE':name,'FAULT_AT':str(i)})
   assert r.returncode!=0,(name,i,r.stderr)
 for name in ('eintr','short'):
  for i in range(1,counts['write']+1):
   r=check({'FAULT_MODE':name,'FAULT_AT':str(i)},expected=data);assert r.returncode==0,r.stderr
 r=check({'FAULT_MODE':'zero','FAULT_AT':'1'});assert r.returncode!=0
 r=check({'FAULT_MODE':'race','FAULT_AT':'1'},expected=b'racer');assert r.returncode!=0
 for i in range(1,n+1):
  r=check({'AUDIT_FAIL_AT':str(i)});assert r.returncode!=0,(i,r.stderr)
 for i in range(1,counts['close']+1):check({'FAULT_MODE':'close','FAULT_AT':str(i)},optional=True)
 print('PASS injected read/write/fsync/link/alloc errors, short/interrupt recovery, concurrent no-replace, all close points, staging cleanup',flush=True)
 direct=p/'direct'
 invoke(['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer',
         '-fsanitize=address,undefined','-no-pie','-I',pkg,QA/'native-output-direct.c','-o',direct,'-lm'])
 r=invoke([direct,p/'parent',p/'parent'/'result',p/'renamed'])
 print(r.stdout.decode().strip())

 helper=p/'helper'
 invoke(['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer',
         '-fsanitize=address,undefined','-no-pie','-I',ROOT/'support'/'native',
         QA/'native-output-audit.c','-o',helper,'-lm'])
 r=invoke([helper])
 print(r.stdout.decode().strip())
