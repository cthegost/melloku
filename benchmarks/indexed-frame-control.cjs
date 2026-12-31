'use strict';
// Direct Node control; indexed first-seen lookup as the Melloku example.
// This materializes a fixed file and does NOT emulate guest fuel/memory limits.
const {readFileSync}=require('node:fs');
const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(process.argv[2]));
const lines=text.split('\n');if(lines.at(-1)==='')lines.pop();
const clips=[],index=new Map();let bad=0;
for(let i=0;i<lines.length;i++){
 let row=lines[i];if((i<lines.length-1||text.endsWith('\n'))&&row.endsWith('\r'))row=row.slice(0,-1);
 const at=row.indexOf('\t'),s=row.slice(at+1),n=Number(s);
 if(at<=0||!/^[-]?[0-9]+$/u.test(s)||!Number.isSafeInteger(n)||n<0||n>600000){bad++;continue;}
 const name=row.slice(0,at),k=index.get(name);
 if(k===undefined){index.set(name,clips.length);clips.push({name,frames:1,slow:Number(n>16),total:n});}
 else {const c=clips[k];clips[k]={name:c.name,frames:c.frames+1,slow:c.slow+Number(n>16),total:c.total+n};}
}
for(const c of clips)console.log(c.name+'\t'+c.frames+'\t'+c.slow+'\t'+c.total);
console.log('rejected='+bad);
