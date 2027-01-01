#!/usr/bin/env python3
"""Independent seeded aggregate stress, checked stdout and ASan/UBSan builds."""
import os,pathlib,random,subprocess,tempfile,sys,json
ROOT=pathlib.Path(__file__).resolve().parent.parent
QA=ROOT/'test'/'fixtures'
ENV={k:v for k,v in os.environ.items() if not k.startswith(('VIBE_','MELLOKU_'))}
R=random.Random(741095)
def invoke(cmd,extra={},check=True):
 r=subprocess.run(list(map(str,cmd)),env={**ENV,**extra},stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=35)
 if check:assert r.returncode==0,(cmd,r.returncode,r.stderr[:4000])
 return r
def generate():
 fields=' '.join('f%d:int;'%i for i in range(32))
 args=','.join(str(i*17-200) for i in range(32))
 sumexpr='+'.join('wide.f%d'%i for i in range(32))
 variants=' '.join('V%d(int);'%i for i in range(32))
 arms=' '.join('Choice.V%d(x){return x+%d;}'%(i,i) for i in reversed(range(32)))
 s=f'''
struct Wide {{ {fields} }}
enum Choice {{ {variants} }}
struct Leaf {{ n:int; coord:f64; ok:bool; title:string; }}
enum E {{ Empty; A(Leaf); I(int); F(f64); T(string); B(bool); }}
struct Wrapper {{ item:E; marker:Leaf; }}
enum Response {{ Value(Wrapper); None; }}
fn relay(x:Response,depth:int):Response {{if(depth==0){{return x;}}return relay(x,depth-1);}}
fn score(r:Response):int {{
 match(r){{
 Response.None(){{return 123;}}
 Response.Value(w){{match(w.item){{
  E.B(b){{if(b){{return 100;}}return -100;}}
  E.F(f){{return to_int(f*2.0);}}
  E.I(i){{return i;}}
  E.T(s){{return string_length(s);}}
  E.Empty(){{return 456;}}
  E.A(a){{if(a.ok){{return a.n+to_int(a.coord*2.0)+string_length(a.title);}}return a.n;}}
 }} }}
 }}
}}
fn wide_choice(c:Choice):int {{match(c){{{arms}}}}}
fn main():int {{
 let wide=Wide({args});
 print({sumexpr});
 print(wide_choice(Choice.V31(17)));
 let retained=relay(Response.Value(Wrapper(E.A(Leaf(8,3.5,true,"旧🌍")),Leaf(9,4.0,false,"keep"))),6);
 let i=0;
 let total=0;
 let last=Response.None();
 while(io::has_line()){{
  let row=read_line();
  let n=parse_int(row);
  let mode=i%6;
  let leaf=Leaf(n,to_f64(n)/2.0,n%2==0,row);
  let e=E.Empty();
  if(mode==0){{e=E.A(leaf);}}
  if(mode==1){{e=E.I(n);}}
  if(mode==2){{e=E.F(to_f64(n)/2.0);}}
  if(mode==3){{e=E.T(row);}}
  if(mode==4){{e=E.B(n%2==0);}}
  last=relay(Response.Value(Wrapper(e,leaf)),2);
  total=total+score(last);i=i+1;
 }}
 print(i);print(total);print(score(retained));print(score(last));
 return 0;
}}
'''
 return s
def oracle(xs):
 total=0;last=123
 for i,n in enumerate(xs):
  mode=i%6
  last=[2*n+len(str(n)) if n%2==0 else n,n,n,len(str(n)),100 if n%2==0 else -100,456][mode]
  total+=last
 return ('%d\n48\n%d\n%d\n17\n%d\n'%(sum(i*17-200 for i in range(32)),len(xs),total,last)).encode()
with tempfile.TemporaryDirectory() as td:
 p=pathlib.Path(td)
 src=p/'stress.mku';src.write_text(generate())
 dest=p/'native';r=invoke(['node',ROOT/'dist/src/cli.js','build-native',src,'main',dest],{'MELLOKU_NATIVE_ABI':'cli-data-v1'})
 print(r.stdout.decode().strip())
 binary=dest/'program';san=p/'san'
 # Build emitted C independently, preserving ABI and sanitizer checks.
 invoke(['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer','-fsanitize=address,undefined','-no-pie',dest/'program.c','-o',san,'-lm'])
 f=p/'input';count=0
 cases=[[],[0],[-2,-3,31,9,-30,18],[R.randrange(-20000,20001) for _ in range(12000)]]
 cases += [[R.randrange(-1000000,1000001) for _ in range(R.randrange(0,200))] for k in range(96)]
 for xs in cases:
  f.write_text(''.join(f'{x}\n' for x in xs))
  expected=oracle(xs)
  for exe in (binary,san):
   r=invoke([exe,'run','--input',f,'--'],{'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1'})
   assert r.stdout==expected,(len(xs),r.stdout,expected)
  count+=1
  if count<=4:
   r=invoke(['node',ROOT/'dist/src/cli.js','run',src,'--input',f]);assert r.stdout==expected,(r.stdout,expected)
 print('PASS',count,'independent arithmetic/aggregate oracles x2 native builds; 4 AST references; 32 fields, 32 variants, nested records/enums, mixed scalar types, retained handle after growth and recursion')
 f.write_text('1\n2\n3\n4\n')
 for flags in [['--allocation','0'],['--allocation','200'],['--allocation','1000'],['--fuel','0'],['--fuel','100'],['--output','0'],['--output','6'],['--timeout-ms','0'],['--cancel']]:
  r=invoke([san,'run','--input',f,*flags,'--'],{'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1'},check=False)
  assert r.returncode==1,(flags,r.returncode,r.stderr)
  assert b'AddressSanitizer' not in r.stderr and b'runtime error:' not in r.stderr,r.stderr
 print('PASS 9 ASan/UBSan trap exits, LSan disabled due environment restrictions')
 audit=p/'audit'
 invoke(['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer','-fsanitize=address,undefined','-no-pie',dest/'program.c',QA/'native-data-allocation-audit.c','-Wl,--wrap=malloc,--wrap=calloc,--wrap=realloc,--wrap=free','-o',audit,'-lm'])
 f.write_text(''.join(f'{x}\n' for x in range(12)))
 extra={'ASAN_OPTIONS':'detect_leaks=0','UBSAN_OPTIONS':'halt_on_error=1'}
 success=invoke([audit,'run','--input',f,'--'],extra)
 import re
 n=int(re.search(rb'AUDIT attempts=(\d+) live=0',success.stderr).group(1))
 for attempt in range(1,n+1):
  r=invoke([audit,'run','--input',f,'--'],{**extra,'AUDIT_FAIL_AT':str(attempt)},check=False)
  assert r.returncode==1 and b'live=0' in r.stderr,(attempt,r.returncode,r.stderr)
  assert b'AddressSanitizer' not in r.stderr and b'runtime error:' not in r.stderr,r.stderr
 print('PASS',n,'injected direct allocator failures, no outstanding traced allocations')

 direct=p/'direct'
 invoke(['gcc','-std=c17','-D_POSIX_C_SOURCE=200809L','-O1','-g','-fno-omit-frame-pointer',
         '-fsanitize=address,undefined','-no-pie','-I',ROOT/'support'/'native',
         QA/'native-data-direct-audit.c','-o',direct,'-lm'])
 r=invoke([direct],extra)
 print(r.stdout.decode().strip())
