// Independent direct JS control for native-cli-data.py; no guest metering.
const fs = require('node:fs');
const [file] = process.argv.slice(2);
const threshold = 16;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const fd = fs.openSync(file, 'r');
let accepted=0, slow=0, skipped=0, missing=0, nonnumeric=0, outofrange=0, total=0, peak=0, points=0, utilizationSum=0;
function scalarLength(label) {
  let count=0;
  for(const _ of label)count++;
  return count;
}
function consume(bytes, terminated) {
  if(bytes.length > 1024*1024) throw Error('Input line byte limit exceeded');
  if(terminated && bytes.at(-1)===13)bytes=bytes.subarray(0,-1);
  const line=decoder.decode(bytes);
  const sep=line.indexOf('=');
  if(sep<=0 || sep===line.length-1){missing++;return;}
  const label=line.slice(0,sep);
  const raw=line.slice(sep+1);
  if(raw==='skip'){skipped++;points+=scalarLength(label);return;}
  if(!/^-?[0-9]+$/.test(raw)){nonnumeric++;return;}
  const n=Number(raw);
  if(!Number.isSafeInteger(n)){nonnumeric++;return;}
  if(n<0||n>600000){outofrange++;return;}
  accepted++;total+=n;slow+=Number(n>threshold);
  peak=Math.max(peak,n);points+=scalarLength(label);
  utilizationSum+=Math.trunc(n/threshold*1000);

}
try {
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size>64*1024*1024)throw Error('invalid input file');
  const buf=Buffer.allocUnsafe(32768);let carry=Buffer.alloc(0),remaining=64*1024*1024;
  process.stdout.write('typed frame audit\n');
  for(;;){
    const count=fs.readSync(fd,buf,0,buf.length,null);if(!count)break;
    remaining-=count;if(remaining<0)throw Error('input byte cap');
    const data=carry.length?Buffer.concat([carry,buf.subarray(0,count)]):buf.subarray(0,count);
    let at=0;
    for(;;){const lf=data.indexOf(10,at);if(lf<0)break;consume(data.subarray(at,lf),true);at=lf+1;}
    carry=Buffer.from(data.subarray(at));
    if(carry.length>1024*1024)throw Error('line cap');
  }
  if(carry.length)consume(carry,false);
  process.stdout.write(`accepted=${accepted};slow=${slow};skipped=${skipped}\nmissing=${missing};nonnumeric=${nonnumeric};outofrange=${outofrange}\nmean_ms=${accepted?Math.trunc(total/accepted):0};peak_ms=${peak};mean_utilization_permille=${accepted?Math.trunc(utilizationSum/accepted):0};label_points=${points}\n`);
} finally {fs.closeSync(fd);}
