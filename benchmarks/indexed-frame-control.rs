// Direct Rust control, hash-indexed first-seen vector lookup and checked finite rows.
// No Melloku fuel, allocation or cancellation contract.
use std::{collections::HashMap,env,fs::File,io::{self,BufRead,BufReader,Read,Write}};
struct Clip{name:String,frames:u64,slow:u64,total:u64}
fn main()->io::Result<()>{
    let mut r=BufReader::new(File::open(env::args_os().nth(1).unwrap())?);
    let mut b=Vec::new();let mut clips:Vec<Clip>=Vec::new();let mut index:HashMap<String,usize>=HashMap::new();let mut bad=0u64;
    loop{
        b.clear();if r.by_ref().take(1_048_578).read_until(b'\n',&mut b)?==0{break;}
        let lf=b.last()==Some(&b'\n');if lf{b.pop();}if b.len()>1_048_576{return Err(io::Error::other("line limit"));}
        if lf&&b.last()==Some(&b'\r'){b.pop();}
        let line=std::str::from_utf8(&b).map_err(|e|io::Error::new(io::ErrorKind::InvalidData,e))?;
        let row=line.split_once('\t').and_then(|(name,s)|{
            let digits=s.strip_prefix('-').unwrap_or(s);
            if name.is_empty()||digits.is_empty()||!digits.bytes().all(|c|c.is_ascii_digit()){return None;}
            let mut n=0u64;for d in digits.bytes(){n=n*10+u64::from(d-b'0');if n>600000{return None;}}
            if s.starts_with('-')&&n!=0{None}else{Some((name,n))}
        });
        if let Some((name,n))=row{
            if let Some(&i)=index.get(name){let c=&mut clips[i];c.frames+=1;c.total+=n;c.slow+=u64::from(n>16);}
            else{index.insert(name.to_string(),clips.len());clips.push(Clip{name:name.to_string(),frames:1,slow:u64::from(n>16),total:n});}
        }else{bad+=1;}
    }
    let mut out=io::stdout().lock();
    for c in clips {writeln!(out,"{}\t{}\t{}\t{}",c.name,c.frames,c.slow,c.total)?;}
    writeln!(out,"rejected={bad}")?;Ok(())
}
