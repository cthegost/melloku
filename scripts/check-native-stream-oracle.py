#!/usr/bin/env python3
"""Independent deterministic byte/Unicode oracle against real native CLI, after npm run build."""
import os,random,subprocess,tempfile,pathlib,sys
ROOT=str(pathlib.Path(__file__).resolve().parent.parent)
env={k:v for k,v in os.environ.items() if not k.startswith(('VIBE_','MELLOKU_'))}
with tempfile.TemporaryDirectory() as td:
 p=pathlib.Path(td)
 s=p/'source.mku';s.write_text('fn main():int {let line=""; let previous=""; while(io::has_line()){ if(!io::has_line()){return 99;} previous=line; line=read_line(); print(previous+"|"+line); print(string_length(line)); } return 0;}',encoding='utf8')
 dest=p/'pkg';subprocess.run(['node',ROOT+'/dist/src/cli.js','build-native',str(s),'main',str(dest)],check=True,env={**env,'MELLOKU_NATIVE_ABI':'cli-stream-v1'})
 binary=dest/'program'; inp=p/'input';r=random.Random(741095)
 tokens=['a','z','\u0000','𝄞','\u0301','ё','עברית','😀','\r','\t','\ufeff','\U0010ffff']
 def expected(data):
  lines=data.split(b'\n')
  if not data or data.endswith(b'\n'):lines=lines[:-1]
  result=bytearray();prev=''
  for i,line in enumerate(lines):
   if len(line)>1024*1024:return bytes(result),'Input line byte limit exceeded'
   terminated=i<len(lines)-1 or data.endswith(b'\n')
   if terminated and line.endswith(b'\r'):line=line[:-1]
   try:decoded=line.decode('utf8','strict')
   except UnicodeDecodeError:return bytes(result),'Invalid UTF-8 input'
   result.extend((prev+'|'+decoded+'\n'+str(len(decoded))+'\n').encode());prev=decoded
  return bytes(result),None
 def check(data):
  inp.write_bytes(data);out,err=expected(data)
  got=subprocess.run([binary,'run','--output','10000000','--input',inp,'--'],env=env,capture_output=True,timeout=10)
  assert got.stdout==out,(len(data),repr(data[:100]),got.stdout[:100],out[:100],got.stderr)
  if err:assert got.returncode!=0 and err.encode() in got.stderr,(got.returncode,got.stderr,err)
  else:assert got.returncode==0,(got.returncode,got.stderr)
 cases=[b'',b'\n',b'\r\n',b'\r',b'abc\n\n',b'\xef\xbb\xbf\n',b'\x00\n',b'x\r\r\n']
 for boundary in [8192,16384,32768,65536,131072]:
  for delta in range(-4,5):
   for suffix in [b'\r\nnext\n','😀𐐷\n\r'.encode(),b'\xf0\x9f\n',b'\xc0\x80',b'\x00\n']:cases.append(b'a'*(boundary+delta)+suffix)
 for n in [1048575,1048576,1048577]:
  for suffix in [b'',b'\r',b'\n',b'\r\n']:cases.append(b'a'*n+suffix)
 for bad in [b'\x80',b'\xc0\x80',b'\xc2',b'\xe0\x80\x80',b'\xed\xa0\x80',b'\xef\xbb',b'\xf4\x90\x80\x80',b'\xff',b'\xf5\x80\x80\x80']:cases.append(b'prefix\n'+bad+b'\n')
 for _ in range(120):
  lines=[''.join(r.choice(tokens) for j in range(r.randrange(0,200))) for i in range(r.randrange(1,20))]
  data='\n'.join(lines).encode()
  if r.randrange(2): data+=b'\n'
  if r.randrange(3)==0:data+=b'\xff'
  cases.append(data)
 for case in cases:check(case)
 print('PASS',len(cases),'actual native stream CLI cases incl chunk boundaries, invalid UTF8 and max line bounds')
