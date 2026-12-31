import { Location,VibeError } from '../compiler/diagnostics';
import type { ExecutionBudget } from './limits';

export const MAX_GUEST_ARGS=128;
export const MAX_GUEST_ARG_BYTES=65_536;

// Validate before exposing arguments to guest code. The byte tally is exact
// UTF-8 for valid scalars, without building another encoded argument block.
export function snapshotGuestArgs(values:readonly string[]=[]):readonly string[]{
  if(!Array.isArray(values)||values.length>MAX_GUEST_ARGS)throw new RangeError(`Guest argument count exceeds ${MAX_GUEST_ARGS}`);
  const result:string[]=[];let bytes=0;
  for(const s of values){
    if(typeof s!=='string')throw new TypeError('Guest argument must be a string');
    if(s.length>MAX_GUEST_ARG_BYTES-bytes)throw new RangeError(`Guest argument byte limit exceeds ${MAX_GUEST_ARG_BYTES}`);
    for(let i=0;i<s.length;i++){
      const c=s.charCodeAt(i);
      if(c<=0x7f)bytes++;
      else if(c<=0x7ff)bytes+=2;
      else if(c>=0xd800&&c<=0xdbff){
        const tail=s.charCodeAt(++i);if(!(tail>=0xdc00&&tail<=0xdfff))throw new RangeError('Invalid Unicode scalar in guest argument');
        bytes+=4;
      }else if(c>=0xdc00&&c<=0xdfff)throw new RangeError('Invalid Unicode scalar in guest argument');
      else bytes+=3;
      if(bytes>MAX_GUEST_ARG_BYTES)throw new RangeError(`Guest argument byte limit exceeds ${MAX_GUEST_ARG_BYTES}`);
    }
    result.push(s);
  }
  return Object.freeze(result);
}
const EMPTY_ARGS:readonly string[]=Object.freeze([]);
export class GuestArguments {
  private readonly values:readonly string[];
  constructor(values?:readonly string[]){this.values=values===undefined?EMPTY_ARGS:snapshotGuestArgs(values);}
  count(loc:Location,budget:ExecutionBudget):number{budget.check(loc);return this.values.length;}
  get(index:number,loc:Location,budget:ExecutionBudget):string{
    budget.check(loc);
    if(!Number.isSafeInteger(index)||index<0||index>=this.values.length)
      throw new VibeError(loc,`Guest argument index ${index} out of bounds (count ${this.values.length})`);
    const value=this.values[index]!;
    // Identical per-use logical string charge across AST, IR and WASM.
    budget.string(value.length,loc);budget.check(loc);return value;
  }
}
