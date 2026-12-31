import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { compileProject, type Program } from './compiler';
import { snapshotGuestArgs } from './runtime/guest-args';

type ProjectCase = {name:string; args:readonly string[]; lines:string[]; stdout:string; result:number};
export type Project = {program:Program; tests:ProjectCase[]; sources:number};
const MANIFEST_BYTES=128*1024, SOURCE_BYTES=1024*1024, TOTAL_BYTES=4*SOURCE_BYTES;

function object(value:unknown,keys:string[],label:string):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid '+label);
  const fields=value as Record<string,unknown>;
  for(const key of Object.keys(fields))if(!keys.includes(key))throw new Error('Unknown '+label+' field: '+key);
  return fields;
}
function strings(value:unknown,limit:number,label:string):string[] {
  if(!Array.isArray(value)||value.length>limit||value.some(x=>typeof x!=='string'))throw new Error('Invalid '+label);
  return value;
}
// A canonical, portable ID is also the compiler's location name. No host paths in artifacts.
function sourceId(value:unknown):string {
  if(typeof value!=='string'||value.length>240||!(/\.(mku|vibe)$/.test(value))
    ||value.split('/').some(s=>!(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(s))||s.endsWith('.')||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(s)))
    throw new Error('Expected a portable project-relative module path');
  return value;
}
function readUtf8(file:string,limit:number):{text:string;bytes:number} {
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
  try{
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.size>limit)throw new Error('Project input exceeds limit or is not a regular file');
    const parts:Buffer[]=[];let total=0;
    while(total<=limit){
      const buf=Buffer.allocUnsafe(Math.min(32768,limit-total+1)),n=readSync(fd,buf,0,buf.length,null);
      if(!n)break;
      total+=n;if(total>limit)throw new Error('Project input exceeds byte limit');
      parts.push(buf.subarray(0,n));
    }
    return {text:new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,total)),bytes:total};
  }finally{closeSync(fd);}
}
function parseManifest(text:string){
  const m=object(JSON.parse(text),['schemaVersion','entry','modules','tests'],'manifest');
  if(m.schemaVersion!==1)throw new Error('Unsupported Melloku project schemaVersion');
  const entry=sourceId(m.entry),modules=strings(m.modules,64,'module list').map(sourceId),allowed=new Set(modules);
  if(!allowed.has(entry))throw new Error('Entry must be declared in modules');
  if(new Set(modules.map(x=>x.toLowerCase())).size!==modules.length)throw new Error('Duplicate or case-colliding module');
  if(!Array.isArray(m.tests)||!m.tests.length||m.tests.length>32)throw new Error('Expected 1..32 project tests');
  const names=new Set<string>();
  const tests:ProjectCase[]=m.tests.map((value:unknown)=>{
    const t=object(value,['name','args','lines','stdout','result'],'test');
    if(typeof t.name!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(t.name)||names.has(t.name))throw new Error('Invalid or duplicate test name');
    names.add(t.name);
    const args=snapshotGuestArgs(t.args===undefined?[]:strings(t.args,128,'test arguments'));
    const lines=t.lines===undefined?[]:strings(t.lines,1024,'test lines');
    if(lines.some(x=>/[\r\n]/.test(x)||Buffer.from(x).toString('utf8')!==x))throw new Error('Invalid test input line');
    if(typeof t.stdout!=='string'||!Number.isSafeInteger(t.result))throw new Error('A test requires expected stdout and a safe integer result');
    return {name:t.name,args,lines,stdout:t.stdout,result:t.result as number};
  });
  return {entry,allowed,tests};
}
/** The selected manifest's directory is the host trust root, not the current directory. */
export function loadProject(manifest:string):Project {
  const absolute=resolve(manifest),root=realpathSync(dirname(absolute));
  const file=join(root,basename(absolute));
  if(lstatSync(file).isSymbolicLink())throw new Error('Symlink manifest not allowed');
  const {entry,allowed,tests}=parseManifest(readUtf8(file,MANIFEST_BYTES).text);
  const visited=new Set<string>();let total=0;
  const program=compileProject(entry,id=>{
    if(!allowed.has(id))throw new Error('Undeclared project module: '+id);
    let path=root;
    for(const segment of id.split('/')){
      path=join(path,segment);
      if(lstatSync(path).isSymbolicLink())throw new Error('Symlink module path not allowed: '+id);
    }
    const source=readUtf8(path,Math.min(SOURCE_BYTES,TOTAL_BYTES-total));
    total+=source.bytes;visited.add(id);return source.text;
  },(from,spec)=>{
    // Reject ambient/absolute paths; ".." may refer to another declared module inside the project.
    if(!spec||spec.includes('\\')||spec.startsWith('/')||/[:\x00-\x1f]/.test(spec))throw new Error('Invalid project import');
    const id=sourceId(posix.join(posix.dirname(from),spec));
    if(!allowed.has(id))throw new Error('Undeclared project module: '+id);
    return id;
  });
  for(const id of allowed)if(!visited.has(id))throw new Error('Unreachable project module: '+id);
  return {program,tests,sources:visited.size};
}
