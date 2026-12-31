// Original PCM16 file-level RMS reference. Not an external audio library.
use std::{fs,hint::black_box,time::Instant};
const WINDOW:usize=4096;const WINDOWS:usize=16;
fn run(path:&str)->Vec<f64>{
 let bytes=fs::read(path).unwrap();
 assert_eq!(bytes.len(),44+2*WINDOW*WINDOWS);
 assert_eq!(&bytes[..4],b"RIFF");assert_eq!(&bytes[8..16],b"WAVEfmt ");assert_eq!(&bytes[36..40],b"data");
 assert_eq!(u16::from_le_bytes(bytes[20..22].try_into().unwrap()),1);
 assert_eq!(u16::from_le_bytes(bytes[22..24].try_into().unwrap()),1);
 assert_eq!(u32::from_le_bytes(bytes[24..28].try_into().unwrap()),48000);
 assert_eq!(u16::from_le_bytes(bytes[34..36].try_into().unwrap()),16);
 let decoded:Vec<f64>=bytes[44..].chunks_exact(2).map(|p|i16::from_le_bytes([p[0],p[1]])as f64/32768.0).collect();
 decoded.chunks_exact(WINDOW).map(|a|{
   let copy=black_box(a.to_vec());let mut sum=0.0;
   for &v in black_box(copy.as_slice()){sum+=v*v;}
   (sum/(copy.len()as f64)).sqrt()
 }).collect()
}
fn main(){
 let path=std::env::args().nth(1).unwrap();
 let first=run(&path);for (i,x)in first.iter().enumerate(){println!("CHECK {i} {:016x}",x.to_bits());}
 let mut sink=0.0;
 for pass in 0..12{let start=Instant::now();let out=black_box(run(&path));let ms=start.elapsed().as_secs_f64()*1000.0;
 for (i,&x)in out.iter().enumerate(){assert_eq!(x.to_bits(),first[i].to_bits());sink+=black_box(x);}
 if pass>=3{println!("S {ms:.12}");}}
 println!("SINK {}",black_box(sink));
}
