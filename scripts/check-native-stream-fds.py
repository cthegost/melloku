#!/usr/bin/env python3
"""Linux x64 / GNU linker ASan+UBSan descriptor and cap audit, after npm run build. LSan disabled on ptrace-restricted hosts; fd closure is instrumented."""
import os,subprocess,tempfile,pathlib,sys
ROOT=str(pathlib.Path(__file__).resolve().parent.parent);QA=pathlib.Path(ROOT)/'test'/'fixtures'
env={k:v for k,v in os.environ.items() if not k.startswith(('VIBE_','MELLOKU_'))}
with tempfile.TemporaryDirectory() as td:
 p=pathlib.Path(td)
 s=p/'source.mku';s.write_text('fn main():int {let line=""; let previous=""; while(io::has_line()){previous=line;line=read_line();print(previous+"|"+line);}return 0;}')
 dest=p/'pkg';subprocess.run(['node',ROOT+'/dist/src/cli.js','build-native',s,'main',dest],check=True,env={**env,'MELLOKU_NATIVE_ABI':'cli-stream-v1'})
 binary=p/'audit'
 subprocess.run(['gcc','-D_POSIX_C_SOURCE=200809L','-std=c17','-O1','-g','-fno-omit-frame-pointer','-fsanitize=address,undefined','-no-pie',str(dest/'program.c'),QA/'native-stream-fd-audit.c','-Wl,--wrap=open,--wrap=close,--wrap=read','-lm','-o',binary],check=True)
 file=p/'source-input';count=0
 def check(data,args,expected,failread=None):
  file.write_bytes(data);e={**env,'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1','AUDIT_INPUT':str(file)}
  if failread:e['AUDIT_FAIL_READ']=str(failread)
  q=subprocess.run([binary,'run','--input',file,*args,'--'],env=e,capture_output=True,timeout=10)
  assert q.returncode==expected,(q.returncode,q.stderr)
  assert b'AUDIT opens=1 closes=1' in q.stderr,q.stderr
  assert b'runtime error:' not in q.stderr and b'AddressSanitizer' not in q.stderr,q.stderr
 for data,args,expected in [(b'',[],0), (b'abc\n\xc3\xa9\nlast\r\n',[],0),(b'\xff\n',[],1),(b'valid\n\xff\n',[],1),(b'a'*(1024*1024+1),[],1),(b'line\n',['--allocation','1'],1),(b'line\n',['--fuel','0'],1),(b'line\n',['--output','0'],1),(b'line\n',['--timeout-ms','0'],1),(b'line\n',['--cancel'],1)]:
  check(data,args,expected);count+=1
 for fail in range(1,5):check((b'a'*1000+b'\n')*130,[],1,fail);count+=1
 print('PASS',count,'process checks of fd open/close under ASan/UBSan including injected read errors')
 for kind in ['fifo','directory','oversized']:
  target=p/kind
  if kind=='fifo':os.mkfifo(target)
  elif kind=='directory':target.mkdir()
  else:
   with target.open('wb') as f:f.truncate(64*1024*1024+1)
  q=subprocess.run([binary,'run','--input',target,'--'],env={**env,'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1','AUDIT_INPUT':str(target)},capture_output=True,timeout=2)
  assert q.returncode==1 and not q.stdout,(q.returncode,q.stderr)
  if kind=='oversized':assert b'AUDIT opens=1 closes=1' in q.stderr,q.stderr
  else:assert b'AUDIT opens=' not in q.stderr,q.stderr
 print('PASS 3 regular-file/cap rejection checks (FIFO/directory before open, oversized fd cleaned)')
 growth=p/'growth'
 subprocess.run(['gcc','-D_POSIX_C_SOURCE=200809L','-std=c17','-O1','-g','-fno-omit-frame-pointer','-fsanitize=address,undefined','-no-pie','-I',dest,QA/'native-stream-growth-audit.c','-lm','-o',growth],check=True)
 subprocess.run([growth,p/'growth-input'],env={**env,'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1'},check=True,timeout=10)
