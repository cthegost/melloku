// Independent buffered Rust control; no guest fuel, allocator or cancellation contract.
use std::{env,fs::File,io::{self,BufRead,BufReader,Read}};
fn main()->io::Result<()>{
    let mut r=BufReader::new(File::open(env::args_os().nth(1).unwrap())?);
    let mut b=Vec::new();let(mut valid,mut bad,mut slow,mut total)=(0u64,0u64,0u64,0u64);
    loop{
        b.clear();if r.by_ref().take(1_048_578).read_until(b'\n',&mut b)?==0{break;}
        let lf=b.last()==Some(&b'\n');if lf{b.pop();}if b.len()>1_048_576{return Err(io::Error::other("line limit"));}
        if lf&&b.last()==Some(&b'\r'){b.pop();}
        let line=std::str::from_utf8(&b).map_err(|e|io::Error::new(io::ErrorKind::InvalidData,e))?;
        let n=line.split_once('\t').and_then(|(name,s)|{
            let digits=s.strip_prefix('-').unwrap_or(s);
            if name.is_empty()||digits.is_empty()||!digits.bytes().all(|c|c.is_ascii_digit()){return None;}
            let mut n=0u64;for d in digits.bytes(){n=n*10+u64::from(d-b'0');if n>600000{return None;}}
            if s.starts_with('-')&&n!=0{None}else{Some(n)}
        });
        if let Some(n)=n{valid+=1;total+=n;if n>16{slow+=1;}}else{bad+=1;}
    }
    println!("frames={valid} rejected={bad} slow={slow} total_ms={total}");Ok(())
}
