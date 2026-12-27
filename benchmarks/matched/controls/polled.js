'use strict';
const max=Number.MAX_SAFE_INTEGER;
const flag=new Int32Array(new SharedArrayBuffer(4));
function work(s,n,until){
 const fail=(m,c)=>{throw Error('work1.vibe:2:'+c+': '+m);};
 const checkNow=c=>{if(Atomics.load(flag,0)!==0)fail('Execution cancelled',c);if(performance.now()>=until)fail('Execution deadline exceeded',c);};
 const step=c=>{checkNow(c);if(n===0)fail('Execution step limit exceeded',c);n--;};
 const check=(v,c)=>{if(!Number.isSafeInteger(v))fail('Integer overflow',c);return Object.is(v,-0)?0:v;};
 step(21);let x=s;step(29);let a=0;step(38);let i=0;
 while(true){step(47);if(i>=300000)break;
  step(63);x=check(check(x*17,67)+13,70)%1000003;x=x===0?0:x;
  step(84);a=check(a+x,88)%1000003;a=a===0?0:a;
  step(101);i=check(i+1,104);
 }
 step(109);checkNow(4);return a;
}
const [seed,warm,n]=process.argv.slice(2).map(Number);
for(let i=0;i<warm+n;i++){const s=seed+i,t=performance.now(),ans=work(s,50000000,t+60000),ms=performance.now()-t;if(i>=warm)console.log(s,ms.toFixed(9),ans);}
