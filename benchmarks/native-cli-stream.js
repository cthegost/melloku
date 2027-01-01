// Independent direct JS control for native-cli-stream.py; no guest metering.
const fs = require('node:fs');
const [file, thresholdText] = process.argv.slice(2);
const threshold = Number(thresholdText);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const fd = fs.openSync(file, 'r');
let accepted=0, slow=0, skipped=0, rejected=0, total=0;
function consume(bytes, terminated) {
  if(bytes.length > 1024*1024) throw Error('Input line byte limit exceeded');
  if(terminated && bytes.at(-1)===13)bytes=bytes.subarray(0,-1);
  const line=decoder.decode(bytes);
  const sep=line.indexOf('=');
  if(sep<=0 || sep===line.length-1){rejected++;return;}
  const raw=line.slice(sep+1);
  if(raw==='skip'){skipped++;return;}
  if(!/^-?[0-9]+$/.test(raw)){rejected++;return;}
  const n=Number(raw);
  if(!Number.isSafeInteger(n)||n<0||n>600000){rejected++;return;}
  accepted++;total+=n;slow+=Number(n>threshold);
}
try {
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size>64*1024*1024)throw Error('invalid input file');
  const buf=Buffer.allocUnsafe(32768);let carry=Buffer.alloc(0),remaining=64*1024*1024;
  process.stdout.write('frame audit\n');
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
  process.stdout.write(`accepted=${accepted};slow=${slow};skipped=${skipped};rejected=${rejected}\nmean_ms=${accepted?Math.trunc(total/accepted):0}\n`);
} finally {fs.closeSync(fd);}
