// Matched subset: work1.vibe::work(s), 300000 rounds, fuel + checked safe ints.
// Signed operations are bounded to 53 bits even though this implementation uses i64.
use std::{env,hint::black_box,time::Instant};
type E=(&'static str,usize);
const M:i64=9_007_199_254_740_991;
#[inline(always)] fn fuel(n:&mut i64,col:usize)->Result<(),E>{if *n==0{return Err(("Execution step limit exceeded",col))}*n-=1;Ok(())}
#[inline(always)] fn add(a:i64,b:i64,col:usize)->Result<i64,E>{let v=a.checked_add(b).ok_or(("Integer overflow",col))?;if v < -M||v>M{return Err(("Integer overflow",col))} Ok(v)}
#[inline(always)] fn mul(a:i64,b:i64,col:usize)->Result<i64,E>{let v=a.checked_mul(b).ok_or(("Integer overflow",col))?;if v < -M||v>M{return Err(("Integer overflow",col))} Ok(v)}
fn work(s:i64,mut n:i64)->Result<i64,E>{
    assert!((-M..=M).contains(&s));
    fuel(&mut n,21)?;let mut x=s;fuel(&mut n,29)?;let mut a=0;
    fuel(&mut n,38)?;let mut i=0;
    loop{fuel(&mut n,47)?;if i>=300000{break}
        fuel(&mut n,63)?;x=add(mul(x,17,67)?,13,70)?%1000003;
        fuel(&mut n,84)?;a=add(a,x,88)?%1000003;
        fuel(&mut n,101)?;i=add(i,1,104)?;
    }
    fuel(&mut n,109)?;Ok(a)
}
fn main(){
 let args:Vec<String>=env::args().skip(1).collect();
 if args[0]=="case"{
    let s:i64=args[1].parse().unwrap();let f:i64=args[2].parse().unwrap();
    match work(black_box(s),black_box(f)){Ok(v)=>println!("{v}"),Err((e,c))=>println!("work1.vibe:2:{c}: {e}")};return
 }
 let rep:i64=args[1].parse().unwrap();
 for i in 0..10 {let s=113+rep*10+i;let fuel=black_box(50_000_000);let t=Instant::now();
 let v=work(black_box(s),fuel).unwrap();let ms=t.elapsed().as_secs_f64()*1000.0;
 if i>=3 {println!("{s} {v} {ms:.9}");}}
}