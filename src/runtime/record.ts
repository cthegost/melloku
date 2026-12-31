import { Location, VibeError } from '../compiler/diagnostics';
import type { ExecutionBudget } from './limits';

// Immutable nominal records, possibly containing other immutable values. A reference can be shared internally
// precisely because no guest operation can mutate a field. Charge logical
// payload before copying, not at each read/assignment of the immutable value.
export class VibeRecord<T> {
  private readonly fields:readonly T[];
  constructor(private readonly nominal:string,values:readonly T[],loc:Location,budget:ExecutionBudget){
    if(values.length<1||values.length>32)throw new VibeError(loc,'Invalid record constructor arguments');
    budget.check(loc);budget.reserve(16+8*values.length,loc);this.fields=Object.freeze([...values]);Object.freeze(this);budget.check(loc);
  }
  isNominal(name:string):boolean{return name===this.nominal;}
  get(name:string,index:number,loc:Location):T {
    if(name!==this.nominal||!Number.isSafeInteger(index)||index<0||index>=this.fields.length)throw new VibeError(loc,'Invalid record access');
    return this.fields[index]!;
  }
}
