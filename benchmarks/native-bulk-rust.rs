// Fixed public ROI control. All paths validate/privately copy input and
// produce independent output. budget/active modes emulate this kernel's
// literal source-step markers, checked int operations and logical budgets.
use std::{fs::{self,File,OpenOptions},io::{Read,Write},os::unix::fs::OpenOptionsExt,path::Path,hint::black_box,time::{Instant,Duration},sync::atomic::{AtomicUsize,Ordering}};
const MAX:usize=1_000_000;
const SIZES:[usize;4]=[1024,4096,16384,32768];
const FIXTURES:usize=3;
static SERIAL:AtomicUsize=AtomicUsize::new(0);
fn read_file(input:&Path)->Vec<f64>{
    let mut f=File::open(input).unwrap();let m=f.metadata().unwrap();
    assert!(m.is_file()&&m.len()<=MAX as u64*8&&m.len()%8==0);
    let bytes=m.len() as usize;let mut a=vec![0.0f64;bytes/8];
    // Owned, initialized allocation, exactly its byte length, no aliasing;
    // all binary64 bit patterns valid. Same direct little-endian file
    // read as C/Node controls. No unaligned pointer dereference or escape.
    let raw=unsafe{std::slice::from_raw_parts_mut(a.as_mut_ptr().cast::<u8>(),bytes)};
    f.read_exact(raw).unwrap();let mut extra=[0u8;1];assert_eq!(f.read(&mut extra).unwrap(),0);
    if cfg!(target_endian="big"){for v in &mut a{*v=f64::from_bits(u64::from_le(v.to_bits()));}}
    a
}
fn validate(a:&[f64]){
    assert!(a.len()<=MAX&&a.len()%8==0);
    for (i,&v) in a.iter().enumerate(){assert!(v.is_finite()&&v.abs()<=10_000_000.0);if i%4==2||i%4==3{assert!(v>=0.125);}}
}
fn wipe(a:&mut [f64]){
    // Same owned-buffer intent as the native C experiment, not a guarantee
    // of physical-memory erasure. Bounded volatile writes to live elements.
    for v in a{unsafe{std::ptr::write_volatile(v,0.0);}}
}
struct Budget{enabled:bool,steps:u64,alloc:u64,output:u64,depth:u32,until:Option<Instant>}
impl Budget{
    fn new(mode:&str)->Self{Self{enabled:mode!="rust-copy",steps:5_000_000,alloc:64*1024*1024,output:1024*1024,depth:1,until:if mode=="rust-active"{Some(Instant::now()+Duration::from_secs(60))}else{None}}}
    #[inline] fn check(&self){if let Some(until)=self.until{assert!(Instant::now()<until,"deadline");}}
    #[inline] fn step(&mut self){if self.enabled{self.check();assert!(self.steps>0,"fuel");self.steps-=1;}}
    #[inline] fn reserve(&mut self,n:u64){if self.enabled{assert!(n<=self.alloc,"alloc");self.alloc-=n;}}
    #[inline] fn get(&self,a:&[f64],i:usize)->f64{self.check();let v=a[i];self.check();v}
    #[inline] fn set(&self,a:&mut [f64],i:usize,v:f64){self.check();a[i]=v;self.check();}
    #[inline] fn add(a:usize,b:usize)->usize{let v=a.checked_add(b).unwrap();assert!(v<=9_007_199_254_740_991usize);v}
}
fn copied_score(input:&[f64])->Vec<f64>{
    // Practical direct Rust reference, no generic fuel scaffolding.
    validate(input);let mut p=black_box(input.to_vec());let mut out=vec![0.0;p.len()/8];
    for (i,r) in p.chunks_exact(8).enumerate(){
        let (ax,ay,aw,ah,bx,by,bw,bh)=(r[0],r[1],r[2],r[3],r[4],r[5],r[6],r[7]);
        let (mut left,mut top,mut right,mut bottom)=(ax,ay,ax+aw,ay+ah);
        if bx>left{left=bx;}if by>top{top=by;}if bx+bw<right{right=bx+bw;}if by+bh<bottom{bottom=by+bh;}
        out[i]=if right<=left||bottom<=top{0.0}else{(right-left)*(bottom-top)/(aw*ah)};
    }
    let result=black_box(out.clone());wipe(&mut p);wipe(&mut out);result
}
fn score(input:&[f64],mode:&str,audit:Option<&mut [u64;3]>)->Vec<f64>{
    if mode=="rust-copy"{return copied_score(input);}
    validate(input);let mut b=Budget::new(mode);
    b.check();b.reserve((16+input.len()*8) as u64);let mut owned=black_box(input.to_vec());b.check();
    b.step();b.check();let n=owned.len();b.check();
    b.step();b.check();b.reserve((16+n) as u64);let mut out=vec![0.0;n/8];b.check();
    b.step();let mut p=0; b.step();let mut i=0;
    loop{
        b.step();if p>=n{break}
        b.step();let ax=b.get(&owned,p);let ay=b.get(&owned,Budget::add(p,1));
        let aw=b.get(&owned,Budget::add(p,2));let ah=b.get(&owned,Budget::add(p,3));
        let bx=b.get(&owned,Budget::add(p,4));let by=b.get(&owned,Budget::add(p,5));
        let bw=b.get(&owned,Budget::add(p,6));let bh=b.get(&owned,Budget::add(p,7));
        if b.enabled{assert!(b.depth<256);}b.depth+=1;
        b.step();let mut left=ax;b.step();if bx>left{b.step();left=bx;}
        b.step();let mut top=ay;b.step();if by>top{b.step();top=by;}
        b.step();let mut right=ax+aw;b.step();if bx+bw<right{b.step();right=bx+bw;}
        b.step();let mut bottom=ay+ah;b.step();if by+bh<bottom{b.step();bottom=by+bh;}
        b.step();let value=if right<=left||bottom<=top{b.step();0.0}else{b.step();(right-left)*(bottom-top)/(aw*ah)};
        b.depth-=1;b.step();b.set(&mut out,i,value);b.step();p=Budget::add(p,8);b.step();i=Budget::add(i,1);
    }
    b.step();b.check();let bytes=8*out.len() as u64;b.reserve(16+bytes);b.check();
    if b.enabled{assert!(bytes<=b.output);b.output-=bytes;}b.check();
    let result=black_box(out.clone());b.check();
    if let Some(a)=audit{*a=[5_000_000-b.steps,64*1024*1024-b.alloc,1024*1024-b.output];}
    wipe(&mut owned);wipe(&mut out);result
}
fn write_new(out:&Path,a:&[f64]){
    let tmp=out.with_file_name(format!("{}.stage-{}-{}",out.file_name().unwrap().to_string_lossy(),std::process::id(),SERIAL.fetch_add(1,Ordering::Relaxed)));
    let mut f=OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).unwrap();
    if cfg!(target_endian="little"){
        // Stable immutable f64 slice; serialized exactly its byte length.
        let raw=unsafe{std::slice::from_raw_parts(a.as_ptr().cast::<u8>(),a.len()*8)};
        f.write_all(raw).unwrap();
    }else{for &v in a{f.write_all(&v.to_le_bytes()).unwrap();}}
    drop(f);fs::hard_link(&tmp,out).unwrap();fs::remove_file(tmp).unwrap();
}
fn pipeline(mode:&str,input:&Path,output:&Path){
    assert!(fs::symlink_metadata(output).is_err(),"Output exists");
    let mut a=read_file(input);let mut r=score(&a,mode,None);wipe(&mut a);
    write_new(output,&r);wipe(&mut r);
}
fn main(){
    let a:Vec<_>=std::env::args().collect();let mode=&a[2];
    assert!(matches!(mode.as_str(),"rust-copy"|"rust-budget"|"rust-active"));
    if a[1]=="--audit"{let data=read_file(Path::new(&a[3]));let mut counts=[0u64;3];score(&data,mode,Some(&mut counts));println!("AUDIT {} {} {}",counts[0],counts[1],counts[2]);return}
    if a[1]=="--once"{pipeline(mode,Path::new(&a[3]),Path::new(&a[4]));return}
    assert_eq!(a[1],"--worker");let dir=Path::new(&a[3]);
    for size in SIZES{
        let file=|row|dir.join(format!("input-{size}-{row}.bin"));
        for row in 0..FIXTURES{pipeline(mode,&file(row),&dir.join(format!("{mode}-check-{size}-{row}.bin")));}
        for pass in 0..7{
            let out=dir.join(format!("{mode}-temp.bin"));let start=Instant::now();
            pipeline(mode,&file(pass%FIXTURES),&out);let us=start.elapsed().as_secs_f64()*1_000_000.0;
            fs::remove_file(out).unwrap();if pass>=2{println!("S {size} {us:.12}");}
        }
    }
}
