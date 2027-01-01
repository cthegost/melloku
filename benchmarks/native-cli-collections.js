// Independent direct JS control for native-cli-collections.py; no guest metering.
const fs = require('node:fs');
const [file] = process.argv.slice(2);
const threshold = 16;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const fd = fs.openSync(file, 'r');
const groups=new Map();
let rejected=0;
function consume(bytes, terminated) {
  if(bytes.length > 1024*1024) throw Error('Input line byte limit exceeded');
  if(terminated && bytes.at(-1)===13)bytes=bytes.subarray(0,-1);
  const line=decoder.decode(bytes);
  const sep=line.indexOf('\t');
  if(sep<=0){rejected++;return;}
  const label=line.slice(0,sep), raw=line.slice(sep+1);
  if(!/^-?[0-9]+$/.test(raw)){rejected++;return;}
  const n=Number(raw);
  if(!Number.isSafeInteger(n)||n<0||n>600000){rejected++;return;}
  let group=groups.get(label);
  if(!group){group=[0,0,0,0];groups.set(label,group);}
  group[0]++;group[1]+=Number(n>threshold);group[2]+=n;group[3]=Math.max(group[3],n);
}
try {
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size>64*1024*1024)throw Error('invalid input file');
  const buf=Buffer.allocUnsafe(32768);let carry=Buffer.alloc(0),remaining=64*1024*1024;
  process.stdout.write('collection frame audit\n');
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
  for(const [name,counts] of groups)process.stdout.write(name+'\t'+counts.join('\t')+'\n');
  process.stdout.write(`groups=${groups.size};rejected=${rejected}\n`);
} finally {fs.closeSync(fd);}
