#!/usr/bin/env python3
"""Independent collections oracle; native CLI plus sanitizers and allocator injection."""
import os,pathlib,random,subprocess,tempfile,sys,re
ROOT=pathlib.Path(__file__).resolve().parent.parent
QA=ROOT/'test'/'fixtures'
ENV={k:v for k,v in os.environ.items() if not k.startswith(('VIBE_','MELLOKU_'))}
SAN={'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1'}
R=random.Random(741095)
def invoke(cmd,extra={},check=True):
 r=subprocess.run(list(map(str,cmd)),env={**ENV,**extra},stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60)
 if check:assert r.returncode==0,(cmd,r.returncode,r.stderr[:4000])
 return r

SOURCE='''
struct P { name:string; n:int; }
fn retain(m:map<P>,v:vec<P>,key:string,n:int):int {
 let at=map::index(m,key);
 if(at<0){map::set(m,key,P(key,n));}
 else{let old=map::get(m,key);map::set_at(m,at,P(old.name,old.n+n));}
 vec::push(v,P(key,n));
 return map::index(m,key);
}
fn alias_map(m:map<P>):map<P>{return m;}
fn alias_vec(v:vec<P>):vec<P>{return v;}
fn main():int{
 let m=map::new<P>();let v=vec::new<P>();
 let a=alias_map(m);let b=alias_vec(v);
 let i=0;let checksum=0;let keysum=0;
 retain(a,b,"\0😀",1);i=1;
 while(io::has_line()){
  let k=read_line();let at=retain(a,b,k,i+1);
  checksum=checksum+at;keysum=keysum+string_length(k);
  if(!map::has(m,k)){return 1;}
  i=i+1;
 }
 let at=0;let sum=0;let labels=0;
 while(at<map::len(m)){
  let key=map::key_at(m,at);
  let p=map::get_at(m,at);
  if(key!=p.name){return 2;}
  if(map::get(m,key).n!=p.n){return 3;}
  labels=labels+string_length(key);
  sum=sum+p.n*(at+1);
  at=at+1;
 }
 let vs=0;
 while(vec::len(v)>0){
  let j=vec::len(v)-1;
  let p=vec::get(b,j);
  vec::set(v,j,P(p.name,p.n+1));
  let q=vec::pop(b);
  vs=vs+q.n*j;
 }
 print(i);print(map::len(m));print(checksum);print(keysum);print(sum);print(labels);print(vs);print(vec::len(v));
 return 0;
}
'''
CAP=r'''
struct P {n:int;}
fn main():int{
 let mode=io::arg(0);
 let p=P(1);
 if(mode=="vec"){
  let v=vec::new<P>(1000000);let i=0;
  while(i<1000000){vec::push(v,p);i=i+1;}
  print(vec::len(v));vec::push(v,p);
 }else{
  let m=map::new<P>();let i=0;
  while(i<65536){map::set(m,to_string(i),p);i=i+1;}
  print(map::len(m));map::set(m,"excess",p);
 }
 return 0;
}
'''
def oracle(xs):
 rows=['\0😀']+xs
 values={};indices={};checksum=0
 for i,k in enumerate(rows):
  if k not in values:indices[k]=len(values);values[k]=0
  values[k]+=i+1
  if i:checksum+=indices[k]
 return ('\n'.join(map(str,[len(rows),len(values),checksum,sum(map(len,xs)),sum(v*(i+1) for i,v in enumerate(values.values())),sum(map(len,values)),sum((i+2)*i for i in range(len(rows))),0]))+'\n').encode()
def native(source,p,name):
 src=p/(name+'.mku');src.write_text(source)
 dest=p/name
 r=invoke(['node',ROOT/'dist/src/cli.js','build-native',src,'main',dest],{'MELLOKU_NATIVE_ABI':'cli-collections-v1'})
 return src,dest
with tempfile.TemporaryDirectory() as td:
 p=pathlib.Path(td)
 src,dest=native(SOURCE,p,'collections')
 binary=dest/'program';san=p/'san';audit=p/'audit'
 flags=['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer','-fsanitize=address,undefined','-no-pie',dest/'program.c']
 invoke(flags+['-o',san,'-lm'])
 f=p/'input'
 keys=['','😀','\ue000','\uffff','\U0010ffff','\U00010000','a','A','a\u0301','á','👩\u200d💻','שם','שלום','Сцена','x'*2047+'😀','x'*2047+'\ue000','\0😀','\0','🦄']
 ordered=sorted(keys,key=lambda s:s.encode('utf-16-be'))
 cases=[[],keys,ordered,ordered[::-1],['key%05d'%i for i in range(12000)],['key%05d'%i for i in reversed(range(12000))],['q'*2048+'😀','q'*2048+'\ue000']*16]
 # Randomized key repeats, astral vs BMP, NUL, and interleaving insert orders.
 cases += [[R.choice(keys[:14]+[f'key{R.randrange(100)}']) for _ in range(R.randrange(0,200))] for _ in range(64)]
 for j,rows in enumerate(cases):
  f.write_bytes(''.join(k+'\n' for k in rows).encode())
  expected=oracle(rows)
  for exe in (binary,san):
   r=invoke([exe,'run','--input',f,'--'],SAN)
   assert r.stdout==expected,(j,r.stdout,expected)
  if j<4:
   r=invoke(['node',ROOT/'dist/src/cli.js','run',src,'--input',f])
   assert r.stdout==expected,(r.stdout,expected)
 print('PASS',len(cases),'independent collection oracles ×2 ordinary/ASan+UBSan; 4 AST references')
 f.write_bytes(('abc\n'*12).encode())
 for opts in [['--allocation','0'],['--allocation','100'],['--allocation','1000'],['--fuel','0'],['--fuel','100'],['--output','0'],['--output','6'],['--timeout-ms','0'],['--cancel']]:
  r=invoke([san,'run','--input',f,*opts,'--'],SAN,check=False)
  assert r.returncode==1,(opts,r.returncode,r.stderr)
  assert b'AddressSanitizer' not in r.stderr and b'runtime error:' not in r.stderr,r.stderr
 print('PASS 9 sanitized trap exits')
 invoke(flags+[QA/'native-collections-allocation-audit.c','-Wl,--wrap=malloc,--wrap=calloc,--wrap=realloc,--wrap=free','-o',audit,'-lm'])
 f.write_bytes(''.join(k+'\n' for k in keys).encode())
 result=invoke([audit,'run','--input',f,'--'],SAN)
 n=int(re.search(rb'AUDIT attempts=(\d+) live=0',result.stderr).group(1))
 for attempt in range(1,n+1):
  r=invoke([audit,'run','--input',f,'--'],{**SAN,'AUDIT_FAIL_AT':str(attempt)},check=False)
  assert r.returncode==1 and b'live=0' in r.stderr,(attempt,r.returncode,r.stderr)
  assert b'AddressSanitizer' not in r.stderr and b'runtime error:' not in r.stderr,r.stderr
 print('PASS',n,'injected direct allocator failures, no outstanding traced allocations')
 _,cap=native(CAP,p,'caps')
 for mode,n,msg in [('vec',1000000,b'Vector length limit exceeded'),('map',65536,b'Map entry limit exceeded')]:
  r=invoke([cap/'program','run','--fuel','20000000','--',mode],check=False)
  assert r.returncode==1 and r.stdout==f'{n}\n'.encode() and msg in r.stderr,(mode,r.returncode,r.stdout,r.stderr)
 print('PASS exact map/vector full capacity then overflow')

 for kind in ('map','vector'):
  direct=p/('direct-'+kind)
  invoke(['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer',
          '-fsanitize=address,undefined','-no-pie','-I',ROOT/'support'/'native',
          QA/('native-'+kind+'-audit.c'),'-o',direct,'-lm'])
  r=invoke([direct],SAN)
  print(r.stdout.decode().strip())
