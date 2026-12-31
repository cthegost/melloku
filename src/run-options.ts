import { snapshotGuestArgs } from './runtime/guest-args';

export type RunOptions=Readonly<{input?:string;output?:string;guestArgs:readonly string[]}>;
/** Only the first -- separates host flags from guest values. Nothing after
 * it is interpreted as a capability or flag, even if named --output. */
export function parseRunOptions(args:readonly string[]):RunOptions{
  let input:string|undefined,output:string|undefined,guestArgs:readonly string[]=[];
  for(let i=0;i<args.length;i++){
    const flag=args[i]!;
    if(flag==='--'){guestArgs=args.slice(i+1);break;}
    if(flag!=='--input'&&flag!=='--output')throw new Error('Invalid run option: '+flag);
    const path=args[++i];if(!path||path==='--'||path==='--input'||path==='--output')throw new Error('Missing path for '+flag);
    if(flag==='--input'){if(input!==undefined)throw new Error('Duplicate --input');input=path;}
    else{if(output!==undefined)throw new Error('Duplicate --output');output=path;}
  }
  return {input,output,guestArgs:snapshotGuestArgs(guestArgs)};
}
