import { BigIntStats,closeSync,fstatSync,fsyncSync,linkSync,lstatSync,mkdtempSync,openSync,realpathSync,rmdirSync,unlinkSync,writeSync } from 'node:fs';
import { basename,dirname,join,resolve } from 'node:path';
import { ExecutionBudget,ExecutionOptions } from './runtime/limits';
import type { Location } from './compiler/diagnostics';

export const OUTPUT_BUFFER_BYTES=32768;
function isMissing(e:unknown):boolean{return e instanceof Error&&'code' in e&&e.code==='ENOENT';}
function isExists(e:unknown):boolean{return e instanceof Error&&'code' in e&&e.code==='EEXIST';}
function sameFile(a:BigIntStats,b:BigIntStats):boolean{return a.dev===b.dev&&a.ino===b.ino;}
function missingStat(path:string):BigIntStats|undefined{
  try{return lstatSync(path,{bigint:true});}catch(e){if(isMissing(e))return undefined;throw e;}
}
function noOutput(path:string):void{if(missingStat(path))throw new Error('Output already exists: '+path);}

// Encode at most one bounded window at a time, never splitting a valid
// surrogate pair. Only initialized bytes are written, including partial writes.
export function makeBufferedOutput(fd:number,check:()=>void=()=>{}):{write:(text:string)=>void;flush:()=>void}{
  const buffer=Buffer.allocUnsafe(OUTPUT_BUFFER_BYTES),encoder=new TextEncoder();let used=0;
  function flush():void{
    if(!used)return;
    check();let offset=0;
    while(offset<used){
      const n=writeSync(fd,buffer,offset,used-offset,null);
      if(n<=0)throw new Error('Output write made no progress');
      offset+=n;check();
    }
    used=0;
  }
  function write(text:string):void{
    for(let i=0;i<text.length;){
      let end=Math.min(text.length,i+OUTPUT_BUFFER_BYTES);
      if(end<text.length&&text.charCodeAt(end-1)>=0xd800&&text.charCodeAt(end-1)<=0xdbff&&text.charCodeAt(end)>=0xdc00&&text.charCodeAt(end)<=0xdfff)end++;
      const part=i===0&&end===text.length?text:text.slice(i,end);
      const encoded=encoder.encodeInto(part,buffer.subarray(used));
      if(encoded.read===0&&used===0)throw new Error('Output encoder made no progress');
      i+=encoded.read;used+=encoded.written;
      if(encoded.read<part.length||used===buffer.length)flush();
    }
  }
  return {write,flush};
}

/** Host-selected, no-overwrite publication. The guest supplies text only via
 * its existing budgeted print callback. Hard-link commit requires same FS and
 * never falls back to overwrite-capable rename/copy. Destination directory is
 * trusted; concurrent creation of a final file is safe, hostile replacement
 * of ancestors by a same-user process is outside this host API's guarantees. */
export function withOutput<T>(path:string|undefined,options:ExecutionOptions|undefined,fn:(write:(text:string)=>void)=>T):T{
  if(path===undefined)return fn(text=>process.stdout.write(text));
  const loc:Location={file:'<output>',line:1,column:1};
  const guard=new ExecutionBudget({timeoutMs:options?.timeoutMs,signal:options?.signal,cancelFlag:options?.cancelFlag});
  const check=()=>guard.check(loc);check();
  const absolute=resolve(path),parent=realpathSync(dirname(absolute)),target=join(parent,basename(absolute));
  const parentIdentity=lstatSync(parent,{bigint:true});if(!parentIdentity.isDirectory())throw new Error('Output parent must be a directory');
  noOutput(target);
  const dir=mkdtempSync(join(parent,'.melloku-output-')),temp=join(dir,'content.tmp');
  let dirIdentity:BigIntStats|undefined;
  let fd:number|undefined,fileIdentity:BigIntStats|undefined,committed=false,failed:unknown;
  function close():void{if(fd!==undefined){const handle=fd;fd=undefined;closeSync(handle);}}
  try{
    dirIdentity=lstatSync(dir,{bigint:true});check();fd=openSync(temp,'wx',0o600);fileIdentity=fstatSync(fd,{bigint:true});
    const writer=makeBufferedOutput(fd,check);let active=true;let result:T;
    try{result=fn(text=>{if(!active)throw new Error('Output writer closed');writer.write(text);});}
    finally{active=false;}
    check();writer.flush();fsyncSync(fd);check();close();
    const p=lstatSync(parent,{bigint:true}),d=lstatSync(dir,{bigint:true}),f=lstatSync(temp,{bigint:true});
    if(!p.isDirectory()||!sameFile(p,parentIdentity)||!d.isDirectory()||!sameFile(d,dirIdentity)||!f.isFile()||!sameFile(f,fileIdentity))
      throw new Error('Output staging path changed');
    check();
    try{linkSync(temp,target);}catch(e){if(isExists(e))throw new Error('Output already exists: '+target);throw e;}
    committed=true;
    return result;
  }catch(e){failed=e;throw e;}
  finally{
    const cleanup:string[]=[];
    try{close();}catch(e){cleanup.push(String(e));}
    try{
      const currentDir=missingStat(dir);
      if(currentDir){
        if(!dirIdentity||!currentDir.isDirectory()||!sameFile(currentDir,dirIdentity))throw new Error('Output staging directory changed');
        const currentFile=missingStat(temp);
        if(currentFile){
          if(!fileIdentity||!currentFile.isFile()||!sameFile(currentFile,fileIdentity))throw new Error('Output staging file changed');
          unlinkSync(temp);
        }
        rmdirSync(dir);
      }
    }catch(e){cleanup.push(String(e));}
    if(cleanup.length)throw new Error((committed?'Output published, but cleanup failed':failed?'Output failed: '+String(failed)+'; cleanup failed':'Output cleanup failed')+': '+cleanup.join('; '));
  }
}
