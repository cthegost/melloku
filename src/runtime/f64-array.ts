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
    // Internal WASM host optimization: the caller supplies an exclusively
    // owned unshared view, not the public input (which is still copied).
    if(ownedStorage&&(!input||!(ownedStorage instanceof Float64Array)||ownedStorage.length!==length||
      ownedStorage.buffer===input.buffer||(typeof SharedArrayBuffer!=='undefined'&&ownedStorage.buffer instanceof SharedArrayBuffer)))
      throw new VibeError(loc,'Invalid private f64_array backing');
    budget.check(loc);budget.reserve(16+length*8,loc);
    // One dense private buffer; shared inputs are never accepted.
    if(ownedStorage){ownedStorage.set(input!);this.values=ownedStorage;}
    else this.values=input?new Float64Array(input):new Float64Array(length);
    budget.check(loc);
  }
  length():number{return this.values.length;}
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
