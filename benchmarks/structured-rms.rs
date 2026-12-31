// Original bounded RMS reference for the structured-flow experiment.
// Includes one private Vec copy per invocation, no Melloku VM budget.
use std::hint::black_box;
use std::time::Instant;

fn rms_copy(input: &[f64]) -> f64 {
    let owned = black_box(input.to_vec());
    let data = black_box(owned.as_slice());
    let mut sum = 0.0f64;
    for &v in data {
        sum += v*v;
    }
    (sum/(data.len() as f64)).sqrt()
}
fn main() {
    let round:u32=std::env::args().nth(1).unwrap().parse().unwrap();
    let mut sink=0.0f64;
    for size in [256usize,4096] {
        let mut seed=round.wrapping_add(19551).wrapping_add(size as u32);
        let mut data=Vec::new();
        for _ in 0..13 {
            let mut row=Vec::with_capacity(size);
            for _ in 0..size {
                seed=seed.wrapping_mul(1664525).wrapping_add(1013904223);
                row.push(((seed%2049) as i32-1024) as f64/1024.0);
            }
            data.push(row);
        }
        for (i,row) in data.iter().enumerate() { println!("CHECK {size} {i} {:016x}",rms_copy(row).to_bits()); }
        let reps=if size==256{64}else{16};
        for pass in 0..27 {
            let timer=Instant::now();
            let mut block=0.0f64;
            for j in 0..reps { block+=black_box(rms_copy(black_box(&data[(pass+j)%data.len()]))); }
            let us=timer.elapsed().as_nanos() as f64/(1000.0*reps as f64);
            sink+=black_box(block);
            if pass>=6 { println!("S {size} {us:.12}"); }
        }
    }
    println!("SINK {}",black_box(sink));
}
