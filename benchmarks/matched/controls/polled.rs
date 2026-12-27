use std::{env,hint::black_box,time::{Instant,Duration},sync::atomic::{AtomicI32,Ordering}};
type E=(&'static str,usize);
const M:i64=9_007_199_254_740_991;
#[inline(always)] fn poll(flag:&AtomicI32,deadline:Instant,col:usize)->Result<(),E>{if flag.load(Ordering::SeqCst)!=0{return Err(("Execution cancelled",col))}if Instant::now()>=deadline{return Err(("Execution deadline exceeded",col))}Ok(())}
#[inline(always)] fn fuel(n:&mut i64,col:usize,flag:&AtomicI32,deadline:Instant)->Result<(),E>{poll(flag,deadline,col)?;if *n==0{return Err(("Execution step limit exceeded",col))}*n-=1;Ok(())}
#[inline(always)] fn add(a:i64,b:i64,col:usize)->Result<i64,E>{let v=a.checked_add(b).ok_or(("Integer overflow",col))?;if v < -M||v>M{return Err(("Integer overflow",col))}Ok(v)}
#[inline(always)] fn mul(a:i64,b:i64,col:usize)->Result<i64,E>{let v=a.checked_mul(b).ok_or(("Integer overflow",col))?;if v < -M||v>M{return Err(("Integer overflow",col))}Ok(v)}
fn work(s:i64,mut n:i64,flag:&AtomicI32,deadline:Instant)->Result<i64,E>{
 assert!((-M..=M).contains(&s));
 fuel(&mut n,21,flag,deadline)?;let mut x=s;fuel(&mut n,29,flag,deadline)?;let mut a=0;
 fuel(&mut n,38,flag,deadline)?;let mut i=0;
 loop{fuel(&mut n,47,flag,deadline)?;if i>=300000{break}
    fuel(&mut n,63,flag,deadline)?;x=add(mul(x,17,67)?,13,70)?%1000003;
    fuel(&mut n,84,flag,deadline)?;a=add(a,x,88)?%1000003;
    fuel(&mut n,101,flag,deadline)?;i=add(i,1,104)?;
 }
 fuel(&mut n,109,flag,deadline)?;poll(flag,deadline,4)?;Ok(a)
}
fn main(){
 let args:Vec<i64>=env::args().skip(1).map(|x|x.parse().unwrap()).collect();
 let flag=AtomicI32::new(0);
 for i in 0..args[1]+args[2]{
   let s=args[0]+i;let t=Instant::now();let d=t+Duration::from_secs(60);
   let v=work(black_box(s),black_box(50_000_000),black_box(&flag),d).unwrap();
   let ms=t.elapsed().as_secs_f64()*1000.0;if i>=args[1]{println!("{s} {ms:.9} {v}");}
 }
}
