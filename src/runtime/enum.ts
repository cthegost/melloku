import { Location,VibeError } from '../compiler/diagnostics';
import type { ExecutionBudget } from './limits';

// Nominal immutable tagged value, with at most one primitive payload.
// A same-layout variant of a different enum cannot be inspected as this enum.
export class VibeEnum<T extends number|boolean|string> {
  constructor(private readonly nominal:string,private readonly index:number,private readonly count:number,
    private readonly payload:T|undefined,loc:Location,budget:ExecutionBudget){
    if(!Number.isSafeInteger(index)||!Number.isSafeInteger(count)||count<1||count>32||index<0||index>=count)
      throw new VibeError(loc,'Invalid enum construction');
    budget.check(loc);budget.reserve(16+(payload===undefined?0:8),loc);Object.freeze(this);budget.check(loc);
  }
  tag(name:string,loc:Location):number{
    if(name!==this.nominal||this.index<0||this.index>=this.count)throw new VibeError(loc,'Invalid enum match');
    return this.index;
  }
  get(name:string,tag:number,loc:Location):T {
    if(this.tag(name,loc)!==tag||this.payload===undefined)throw new VibeError(loc,'Invalid enum payload access');
    return this.payload;
  }
}
