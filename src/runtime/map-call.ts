import { Location,VibeError } from '../compiler/diagnostics';
import { VibeRecord } from './record';
import { VibeRecordMap,mapValue } from './record-map';
import type { ExecutionBudget } from './limits';
import type { ImmutableValue,Value } from './index';

// Shared by the AST and IR runtimes (checked guest programs only).
export function callMap(name:string,args:Value[],loc:Location,budget:ExecutionBudget):Value{
  if(name.startsWith('map::new<')){
    if(args.length)throw new VibeError(loc,'Invalid map constructor arguments');
    return new VibeRecordMap<VibeRecord<ImmutableValue>,string>(name.slice(9,-1),loc,budget);
  }
  const m=args[0],k=args[1],v=args[2];
  if(!(m instanceof VibeRecordMap))throw new VibeError(loc,'Invalid map access');
  if(name==='map::len'&&args.length===1)return m.length(loc,budget);
  if(args.length===2){
    if(typeof k==='string'){
      if(name==='map::index')return m.index(k,loc,budget);
      if(name==='map::has')return m.index(k,loc,budget)>=0;
      if(name==='map::get')return m.get(k,loc,budget);
    }
    if(typeof k==='number'){
      if(name==='map::get_at')return m.getAt(k,loc,budget);
      if(name==='map::key_at')return m.keyAt(k,loc,budget);
    }
  }
  if(args.length===3&&v instanceof VibeRecord){
    if(name==='map::set'&&typeof k==='string'){mapValue(m,v,loc);return m.set(k,k,v,loc,budget);}
    if(name==='map::set_at'&&typeof k==='number'){mapValue(m,v,loc);return m.setAt(k,v,loc,budget);}
  }
  throw new VibeError(loc,'Invalid map operation arguments');
}
