'use strict';
const [variant,action,u,v]=process.argv.slice(2);
if(variant!=='js-matched')throw Error('only the standalone checked JS control is included');
function js(s,n){
 if(!Number.isSafeInteger(s))throw Error('invalid seed');
 const fail=(m,c)=>{throw Error('work1.vibe:2:'+c+': '+m);};
 const step=c=>{if(n===0)fail('Execution step limit exceeded',c);n--;};
 const check=(v,c)=>{if(!Number.isSafeInteger(v))fail('Integer overflow',c);return Object.is(v,-0)?0:v;};
 step(21);let x=s;step(29);let a=0;step(38);let i=0;
 while(true){step(47);if(i>=300000)break;
  step(63);x=check(check(x*17,67)+13,70)%1000003;x=x===0?0:x;
  step(84);a=check(a+x,88)%1000003;a=a===0?0:a;
  step(101);i=check(i+1,104);
 }
 step(109);return a;
}
const run=(s,f)=>js(s,f);
if(action==='case'){try{console.log(run(Number(u),Number(v)));}catch(e){console.log(e.message);}return;}
const rep=Number(u);
for(let i=0;i<10;i++){const s=113+rep*10+i;const t=performance.now(),v=run(s,50000000),d=performance.now()-t;if(i>=3)console.log(s,v,d.toFixed(9));}
