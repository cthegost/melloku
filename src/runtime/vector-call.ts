import { Location,VibeError } from '../compiler/diagnostics';
import { VibeRecord } from './record';
import { VibeRecordVector,vectorValue } from './record-vector';
import type { ExecutionBudget } from './limits';
import type { ImmutableValue,Value } from './index';

// Shared operations for the AST and IR runtimes. Only trusted checked AST/IR
// can reach this path; preserve type/handle checks at the runtime boundary too.
export function callVector(name:string,args:Value[],loc:Location,budget:ExecutionBudget):Value{
  if(name.startsWith('vec::new<')){
    const cap=args[0]??0;if(args.length>1||typeof cap!=='number')throw new VibeError(loc,'Invalid vector constructor arguments');
    return new VibeRecordVector<VibeRecord<ImmutableValue>>(name.slice(9,-1),cap,loc,budget);
  }
  const v=args[0];if(!(v instanceof VibeRecordVector))throw new VibeError(loc,'Invalid vector access');
  if(name==='vec::len'&&args.length===1)return v.length(loc,budget);
  if(name==='vec::pop'&&args.length===1)return v.pop(loc,budget);
  if(name==='vec::get'&&args.length===2&&typeof args[1]==='number')return v.get(args[1],loc,budget);
  if(name==='vec::push'&&args.length===2&&args[1] instanceof VibeRecord){
    vectorValue(v,args[1],loc);return v.push(args[1],loc,budget);
  }
  if(name==='vec::set'&&args.length===3&&typeof args[1]==='number'&&args[2] instanceof VibeRecord){
    vectorValue(v,args[2],loc);return v.set(args[1],args[2],loc,budget);
  }
  throw new VibeError(loc,'Invalid vector operation arguments');
}
