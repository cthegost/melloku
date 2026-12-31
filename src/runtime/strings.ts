import { Location, VibeError } from '../compiler/diagnostics';
import type { ExecutionBudget } from './limits';
// VIBE strings are Unicode scalar sequences, not UTF-16 code units.
export function stringLength(value:string):number {let count=0;for(const _point of value)count++;return count;}
export function stringSlice(value:string,start:number,end:number,loc:Location,budget?:ExecutionBudget):string {
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>value.length)throw new VibeError(loc,'String slice indices out of bounds');
  let scalar=0, offset=0, begin=0;
  while(scalar<end && offset<value.length) {
    if(scalar===start)begin=offset;
    offset+=value.codePointAt(offset)!>0xffff?2:1;
    scalar++;
  }
  if(scalar!==end)throw new VibeError(loc,'String slice indices out of bounds');
  if(start===end)begin=offset;
  budget?.string(offset-begin,loc);
  return value.slice(begin,offset);
}


// Return the first match as a scalar index, compatible with string_slice.
export function stringFind(text:string,needle:string):number {
  const offset=text.indexOf(needle);if(offset<=0)return offset;
  let count=0;for(let i=0;i<offset;count++)i+=text.codePointAt(i)!>0xffff?2:1;return count;
}
