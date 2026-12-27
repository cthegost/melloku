import type { ExecutionBudget } from './limits';
import { Location, VibeError } from '../compiler/diagnostics';
// A fixed upper bound makes allocation failures deterministic across executors.
export const MAX_INT_ARRAY_LENGTH=1_000_000;
export class VibeIntArray {
  private readonly values:number[];
  constructor(length:number,loc:Location,budget?:ExecutionBudget) {
    if(!Number.isSafeInteger(length)||length<0||length>MAX_INT_ARRAY_LENGTH)throw new VibeError(loc,`Array length must be between 0 and ${MAX_INT_ARRAY_LENGTH}`);
    budget?.reserve(16+length*8,loc);
    this.values=Array<number>(length).fill(0);
  }
  length():number{return this.values.length;}
  private index(index:number,loc:Location):number {if(!Number.isSafeInteger(index)||index<0||index>=this.values.length)throw new VibeError(loc,`Array index ${index} out of bounds (length ${this.values.length})`);return index;}
  get(index:number,loc:Location):number{return this.values[this.index(index,loc)]!;}
  set(index:number,value:number,loc:Location):number {const i=this.index(index,loc);if(!Number.isSafeInteger(value))throw new VibeError(loc,'Array value must be an integer');this.values[i]=value;return value;}
}
