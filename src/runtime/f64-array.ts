import type { ExecutionBudget } from './limits';
import { Location,VibeError } from '../compiler/diagnostics';

export const MAX_F64_ARRAY_LENGTH=1_000_000;
export class VibeF64Array {
  private readonly values:Float64Array;
  constructor(length:number,loc:Location,budget:ExecutionBudget,input?:Float64Array,ownedStorage?:Float64Array){
    if(!Number.isSafeInteger(length)||length<0||length>MAX_F64_ARRAY_LENGTH)
      throw new VibeError(loc,`f64_array length must be between 0 and ${MAX_F64_ARRAY_LENGTH}`);
    if(input&&(input.length!==length||!(input instanceof Float64Array)||
      (typeof SharedArrayBuffer!=='undefined'&&input.buffer instanceof SharedArrayBuffer)))
      throw new VibeError(loc,'Invalid f64_array input buffer');
    // Internal WASM host optimization: only its trusted allocator supplies
    // a private, exclusive, unshared view. Input is still copied; an empty
    // guest allocation is zeroed before it becomes visible.
    if(ownedStorage&&(!(ownedStorage instanceof Float64Array)||ownedStorage.length!==length||
      (input&&ownedStorage.buffer===input.buffer)||(typeof SharedArrayBuffer!=='undefined'&&ownedStorage.buffer instanceof SharedArrayBuffer)))
      throw new VibeError(loc,'Invalid private f64_array backing');
    budget.check(loc);budget.reserve(16+length*8,loc);
    // One dense private buffer; shared inputs are never accepted.
    if(ownedStorage){if(input)ownedStorage.set(input);else ownedStorage.fill(0);this.values=ownedStorage;}
    else this.values=input?new Float64Array(input):new Float64Array(length);
    budget.check(loc);
  }
  length():number{return this.values.length;}
  /** A separate, non-shared copy-out. Never expose a private VM backing
   * view, even when returning the input handle. Charge logical allocation
   * and transferred payload bytes before allocating it. */
  copyOut(loc:Location,budget:ExecutionBudget):Float64Array {
    const bytes=this.values.length*8;
    budget.check(loc);budget.reserve(16+bytes,loc);budget.reserveBinaryOutput(bytes,loc);
    const copy=new Float64Array(this.values);budget.check(loc);return copy;
  }
  private index(index:number,loc:Location):number{
    if(!Number.isSafeInteger(index)||index<0||index>=this.values.length)
      throw new VibeError(loc,`Array index ${index} out of bounds (length ${this.values.length})`);
    return index;
  }
  get(index:number,loc:Location):number{return this.values[this.index(index,loc)]!;}
  set(index:number,value:number,loc:Location):number{
    const i=this.index(index,loc);
    if(typeof value!=='number')throw new VibeError(loc,'f64_array value must be a number');
    this.values[i]=value;return value;
  }
}
