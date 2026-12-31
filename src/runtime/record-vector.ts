import { Location,VibeError } from '../compiler/diagnostics';
import type { ExecutionBudget } from './limits';
import { VibeRecord } from './record';

// The vector owns mutable slots, not the immutable records stored in them.
// Every newly reserved capacity is charged once; reclaimed slots never refund
// the invocation's allocation budget. The platform heap is not the meter.
export const MAX_RECORD_VECTOR_LENGTH=1_000_000;
export class VibeRecordVector<T> {
  private items:(T|undefined)[];
  private size=0;
  constructor(readonly nominal:string,capacity:number,loc:Location,budget:ExecutionBudget){
    if(!Number.isSafeInteger(capacity)||capacity<0||capacity>MAX_RECORD_VECTOR_LENGTH)
      throw new VibeError(loc,`Vector capacity must be between 0 and ${MAX_RECORD_VECTOR_LENGTH}`);
    budget.check(loc);budget.reserve(16+8*capacity,loc);this.items=new Array<T|undefined>(capacity).fill(undefined);budget.check(loc);
  }
  length(loc:Location,budget:ExecutionBudget):number{budget.check(loc);return this.size;}
  private index(i:number,loc:Location):number{
    if(!Number.isSafeInteger(i)||i<0||i>=this.size)throw new VibeError(loc,`Vector index ${i} out of bounds (length ${this.size})`);
    return i;
  }
  get(index:number,loc:Location,budget:ExecutionBudget):T{
    budget.check(loc);return this.items[this.index(index,loc)]!;
  }
  set(index:number,value:T,loc:Location,budget:ExecutionBudget):T{
    budget.check(loc);this.items[this.index(index,loc)]=value;budget.check(loc);return value;
  }
  push(value:T,loc:Location,budget:ExecutionBudget):number{
    budget.check(loc);
    if(this.size===MAX_RECORD_VECTOR_LENGTH)throw new VibeError(loc,'Vector length limit exceeded');
    if(this.size===this.items.length){
      const capacity=Math.min(MAX_RECORD_VECTOR_LENGTH,Math.max(4,this.size*2));
      budget.reserve(capacity*8,loc);const next=new Array<T|undefined>(capacity).fill(undefined);
      for(let i=0;i<this.size;i++){if((i&4095)===0)budget.check(loc);next[i]=this.items[i];}
      budget.check(loc);this.items=next;
    }
    this.items[this.size++]=value;budget.check(loc);return this.size;
  }
  pop(loc:Location,budget:ExecutionBudget):T{
    budget.check(loc);
    if(this.size===0)throw new VibeError(loc,'Cannot pop an empty vector');
    const value=this.items[--this.size]!;this.items[this.size]=undefined;budget.check(loc);return value;
  }
}
export function vectorValue<T>(vector:VibeRecordVector<T>,value:VibeRecord<unknown>|undefined,loc:Location):void {
  if(!value||!value.isNominal(vector.nominal))throw new VibeError(loc,'Invalid vector element type');
}
