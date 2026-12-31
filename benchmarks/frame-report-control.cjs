'use strict';
// Independent ordinary Node control for fixed, prevalidated benchmark files.
// It materialises the file and does NOT emulate Melloku execution/resource limits.
const {readFileSync}=require('node:fs');
const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(process.argv[2]));
const lines=text.split('\n');if(lines.at(-1)==='')lines.pop();
let valid=0,bad=0,slow=0,total=0;
for(let i=0;i<lines.length;i++){
 let row=lines[i];if((i<lines.length-1||text.endsWith('\n'))&&row.endsWith('\r'))row=row.slice(0,-1);
 const at=row.indexOf('\t'),s=row.slice(at+1),n=Number(s);
 if(at<=0||!/^[-]?[0-9]+$/u.test(s)||!Number.isSafeInteger(n)||n<0||n>600000){bad++;continue;}
 valid++;total+=n;if(n>16)slow++;
}
console.log('frames='+valid+' rejected='+bad+' slow='+slow+' total_ms='+total);
