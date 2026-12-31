'use strict';
// Matched host/control for the public fixed stride-eight ROI kernel, not
// a general language VM. Both copied controls decode, validate, copy in,
// allocate guest result, copy out, encode and atomically publish a new file.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const sizes=[1024,4096,16384,32768],fixtures=3,MAX=1_000_000;
assert.equal(new Uint8Array(new Uint16Array([1]).buffer)[0],1,'little-endian matched host required');
let serial=0;
function readFile(input){
 const fd=fs.openSync(input,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK);
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size<0||st.size>MAX*8||st.size%8!==0)throw new Error('Invalid binary64 file');
  const a=new Float64Array(st.size/8),bytes=Buffer.from(a.buffer);let off=0;
  while(off<bytes.length){const got=fs.readSync(fd,bytes,off,bytes.length-off,null);if(got<=0)throw new Error('Input truncated');off+=got;}
  if(fs.readSync(fd,Buffer.alloc(1),0,1,null)!==0)throw new Error('Input grew');
  return a;
 }finally{fs.closeSync(fd);}
}
function mustBeNew(out){try{fs.lstatSync(out);throw new Error('Output exists');}catch(e){if(e.code!=='ENOENT')throw e;}}
function writeNew(out,a){
 const tmp=out+'.stage-'+process.pid+'-'+serial++,fd=fs.openSync(tmp,'wx',0o600);
 try{
  try{const b=Buffer.from(a.buffer,a.byteOffset,a.byteLength);let off=0;while(off<b.length){const n=fs.writeSync(fd,b,off,b.length-off);if(n<=0)throw new Error('Output write failed');off+=n;}}
  finally{fs.closeSync(fd);}
  fs.linkSync(tmp,out);
 }finally{fs.unlinkSync(tmp);}
}
function validateRoiPairs(input){
 if(!(input instanceof Float64Array)||input.length>MAX||input.length%8!==0)throw new RangeError('ROI input must be a Float64Array of eight-value records (at most 1000000 values)');
 for(let i=0;i<input.length;i++){const v=input[i];if(!Number.isFinite(v)||Math.abs(v)>10_000_000)throw new RangeError('Invalid ROI coordinate');if((i%4===2||i%4===3)&&v<.125)throw new RangeError('Invalid ROI extent');}
}
function copiedScore(input){
 // Practical direct JS reference. No disabled-budget closures or Melloku
 // compiler on this path. Validation proves the packed loop bounds.
 validateRoiPairs(input);const p=new Float64Array(input),out=new Float64Array(p.length/8);
 for(let i=0;i<out.length;i++){
  const j=i*8,ax=p[j],ay=p[j+1],aw=p[j+2],ah=p[j+3],bx=p[j+4],by=p[j+5],bw=p[j+6],bh=p[j+7];
  let left=ax,top=ay,right=ax+aw,bottom=ay+ah;
  if(bx>left)left=bx;if(by>top)top=by;if(bx+bw<right)right=bx+bw;if(by+bh<bottom)bottom=by+bh;
  out[i]=right<=left||bottom<=top?0:(right-left)*(bottom-top)/(aw*ah);
 }
 const result=new Float64Array(out);p.fill(0);out.fill(0);return result;
}
function score(input,mode,audit){
 if(mode==='js-copy')return copiedScore(input);
 validateRoiPairs(input);
 const enabled=mode!=='js-copy',active=mode==='js-active';
 let fuel=5_000_000,alloc=64*1024*1024,output=1024*1024,depth=1;
 const until=active?performance.now()+60000:Infinity;
 const check=()=>{if(active&&performance.now()>=until)throw new Error('Execution deadline exceeded');};
 const step=()=>{if(enabled){check();if(fuel===0)throw new Error('Execution step limit exceeded');fuel--;}};
 const reserve=n=>{if(enabled){if(n>alloc)throw new Error('Execution allocation limit exceeded');alloc-=n;}};
 const get=(a,i)=>{check();if(i<0||i>=a.length||!Number.isSafeInteger(i))throw new Error('Array index');const v=a[i];check();return v;};
 const set=(a,i,v)=>{check();if(i<0||i>=a.length||!Number.isSafeInteger(i))throw new Error('Array index');a[i]=v;check();};
 const add=(a,b)=>{const n=a+b;if(!Number.isSafeInteger(n))throw new Error('Integer overflow');return n;};
 check();reserve(16+input.length*8);const owned=new Float64Array(input);check();
 step();check();const n=owned.length;check();step();check();reserve(16+n);const out=new Float64Array(n/8);check();
 step();let p=0;step();let i=0;
 // Same source markers and original conditional order as roi_overlap.mku.
 while(true){
  step();if(p>=n)break;
  step();const ax=get(owned,p),ay=get(owned,add(p,1)),aw=get(owned,add(p,2)),ah=get(owned,add(p,3)),bx=get(owned,add(p,4)),by=get(owned,add(p,5)),bw=get(owned,add(p,6)),bh=get(owned,add(p,7));
  if(enabled&&depth>=256)throw new Error('Call depth limit exceeded');depth++;
  step();let left=ax;step();if(bx>left){step();left=bx;}
  step();let top=ay;step();if(by>top){step();top=by;}
  step();let right=ax+aw;step();if(bx+bw<right){step();right=bx+bw;}
  step();let bottom=ay+ah;step();if(by+bh<bottom){step();bottom=by+bh;}
  step();let value;if(right<=left||bottom<=top){step();value=0;}else{step();value=(right-left)*(bottom-top)/(aw*ah);}
  depth--;step();set(out,i,value);step();p=add(p,8);step();i=add(i,1);
 }
 step();check();reserve(16+8*out.length);check();
 if(enabled){if(out.length*8>output)throw new Error('Execution output limit exceeded');output-=out.length*8;}check();
 const result=new Float64Array(out);check();
 if(audit)Object.assign(audit,{steps:5_000_000-fuel,alloc:64*1024*1024-alloc,output:1024*1024-output});
 owned.fill(0);out.fill(0);return result;
}
const isWasm=mode=>mode==='wasm-quiet';
function pipeline(mode,rt,input,output){
 mustBeNew(output);const a=readFile(input);
 let r;
 try{r=isWasm(mode)?rt.score(a):score(a,mode);writeNew(output,r);}
 finally{a.fill(0);if(r)r.fill(0);}
}
if(require.main===module){
 const mode=process.argv[3],rt=isWasm(mode)?require('../examples/roi-batch-host.cjs').createRoiBatchRuntime({},'linear-wide'):null;
 if(process.argv[2]==='--audit'){const a=readFile(process.argv[4]),audit={};score(a,mode,audit);console.log('AUDIT',audit.steps,audit.alloc,audit.output);}
 else if(process.argv[2]==='--once'){pipeline(mode,rt,process.argv[4],process.argv[5]);}
 else if(process.argv[2]==='--worker'){
  const dir=process.argv[4];
  for(const size of sizes){
   const file=row=>path.join(dir,`input-${size}-${row}.bin`);
   for(let row=0;row<fixtures;row++)pipeline(mode,rt,file(row),path.join(dir,`${mode}-check-${size}-${row}.bin`));
   for(let pass=0;pass<7;pass++){
    const out=path.join(dir,mode+'-temp.bin'),start=process.hrtime.bigint();
    pipeline(mode,rt,file(pass%fixtures),out);const elapsed=Number(process.hrtime.bigint()-start)/1000;
    fs.unlinkSync(out);if(pass>=2)console.log('S',size,elapsed);
   }
  }
 }else throw new Error('Expected --worker or --once');
}
module.exports={score,readFile,pipeline};
