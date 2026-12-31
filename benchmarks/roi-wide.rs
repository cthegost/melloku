// Original matched scalar geometry reference, same public roi_overlap
// semantics; no third-party dependencies and no private app source.
use std::{fs,hint::black_box,time::Instant};
const FIXTURES:usize=7;
fn overlap(ax:f64,ay:f64,aw:f64,ah:f64,bx:f64,by:f64,bw:f64,bh:f64)->f64{
 let mut left=ax;let mut top=ay;let mut right=ax+aw;let mut bottom=ay+ah;
 if bx>left{left=bx;}if by>top{top=by;}if bx+bw<right{right=bx+bw;}if by+bh<bottom{bottom=by+bh;}
 if right<=left||bottom<=top{return 0.0;}
 (right-left)*(bottom-top)/(aw*ah)
}
fn score(input:&[f64])->Vec<f64>{
 assert!(input.len()<=1_000_000&&input.len()%8==0);
 for (i,&v) in input.iter().enumerate(){assert!(v.is_finite()&&v.abs()<=10_000_000.0);if i%4==2||i%4==3{assert!(v>=0.125);}}
 let owned=black_box(input.to_vec());
 black_box(owned.as_slice()).chunks_exact(8).map(|p|overlap(p[0],p[1],p[2],p[3],p[4],p[5],p[6],p[7])).collect()
}
fn main(){
 let root=std::env::args().nth(1).unwrap();let mut sink=0.0;
 for size in [256usize,512,1023,1024,2048,4096,5119,5120]{
  let data=fs::read(format!("{root}/{size}.bin")).unwrap();assert_eq!(data.len(),FIXTURES*size*8*8);
  let rows:Vec<Vec<f64>>=data.chunks_exact(size*8*8).map(|r|r.chunks_exact(8).map(|p|f64::from_le_bytes(p.try_into().unwrap())).collect()).collect();
  for (j,a) in rows.iter().enumerate(){let out=score(a);let bits:Vec<_>=out.iter().map(|x|format!("{:016x}",x.to_bits())).collect();println!("CHECK {size} {j} {}",bits.join(","));}
  let reps=if size==256{2}else{1};
  for pass in 0..12{let start=Instant::now();let mut sum=0.0;
   for j in 0..reps {let out=black_box(score(&rows[(pass+j)%FIXTURES]));sum+=out[0]+out[out.len()-1];}
   let us=start.elapsed().as_secs_f64()*1_000_000.0/reps as f64;sink+=black_box(sum);if pass>=3{println!("S {size} {us:.12}");}
  }
 }
 println!("SINK {}",black_box(sink));
}
