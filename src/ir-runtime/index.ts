import { callMap } from '../runtime/map-call';
import { isVectorCall,isMapCall } from '../compiler';
import { callVector } from '../runtime/vector-call';
import { VibeEnum } from '../runtime/enum';
import { VibeRecord } from '../runtime/record';
import { ExecutionBudget, ExecutionOptions, MAX_CALL_DEPTH } from '../runtime/limits';
import { Location, VibeError } from '../compiler';
import { IRFunction, IRProgram } from '../ir';
import { NativeFunction, Value, isImmutableValue } from '../runtime';

// This executor accepts trusted IR produced by lower(), not arbitrary bytecode.
export function runIR(program:IRProgram, natives:ReadonlyMap<string,NativeFunction>,options?:ExecutionOptions):Value {
  if(program.meteringVersion!==1)throw new Error('Rebuild unmetered VIBE IR');
  const budget=new ExecutionBudget(options);
  const functions=new Map(program.functions.map(fn=>[fn.name,fn])),enums=new Map((program.enums??[]).map(d=>[d.name,d]));
  const targets=new Map<IRFunction,Map<number,number>>();
  for (const fn of program.functions) {
    const labels=new Map<number,number>();
    fn.code.forEach((instruction,index)=>{ if (instruction.op==='label') labels.set(instruction.label,index); });
    targets.set(fn,labels);
  }
  function integer(v:Value,loc:Location):number { if (typeof v !== 'number') throw new VibeError(loc,'Expected integer'); return v; }
  function boolean(v:Value,loc:Location):boolean { if (typeof v !== 'boolean') throw new VibeError(loc,'Expected boolean'); return v; }
  function checked(v:number,loc:Location):number { if (!Number.isSafeInteger(v)) throw new VibeError(loc,'Integer overflow'); return Object.is(v,-0) ? 0 : v; }
  function binary(op:string,a:Value,b:Value,loc:Location,float:boolean):Value {
    if (op==='==' || op==='!=') { if (typeof a !== typeof b) throw new VibeError(loc,'Equality operands must have the same type'); return op==='==' ? a===b : a!==b; }
    if (op==='+' && typeof a==='string' && typeof b==='string') return budget.concat(a,b,loc);
    const x=integer(a,loc), y=integer(b,loc);
    switch(op) {
      case '+': return float?x+y:checked(x+y,loc); case '-': return float?x-y:checked(x-y,loc); case '*': return float?x*y:checked(x*y,loc);
      case '/': if(float)return x/y; if (y===0) throw new VibeError(loc,'Division by zero'); return checked(Math.trunc(x/y),loc);
      case '%': if(float)return x%y; if (y===0) throw new VibeError(loc,'Division by zero'); return checked(x%y,loc);
      case '<': return x<y; case '<=': return x<=y; case '>': return x>y; case '>=': return x>=y;
      default: throw new VibeError(loc,`Unknown operator '${op}'`);
    }
  }
  let depth=0;
  function call(name:string,args:Value[],loc:Location):Value {
    if(isMapCall(name))return callMap(name,args,loc,budget);
    if(isVectorCall(name))return callVector(name,args,loc,budget);
    const native=natives.get(name); if (native) { budget.check(loc); const v=native(args,loc,budget); budget.check(loc); return v; }
    if (depth >= MAX_CALL_DEPTH) throw new VibeError(loc,'Call depth limit exceeded');
    depth++; try { return invoke(name,args,loc); } finally { depth--; }
  }
  function invoke(name:string,args:Value[],loc:Location):Value {
    const fn=functions.get(name); if (!fn) throw new VibeError(loc,`Unknown function '${name}'`);
    if (args.length!==fn.params.length) throw new VibeError(loc,`Function '${name}' expects ${fn.params.length} arguments, got ${args.length}`);
    const locals:(Value | undefined)[]=new Array(fn.locals.length); args.forEach((v,i)=>{locals[i]=v;});
    const stack:Value[]=[]; const labels=targets.get(fn)!, steps=fn.steps;
    const pop=():Value=>{ const value=stack.pop(); if (value===undefined) throw new Error('IR stack underflow'); return value; };
    const target=(id:number):number=>{ const index=labels.get(id); if (index===undefined) throw new Error(`IR unknown label ${id}`); return index; };
    for (let pc=0;pc<fn.code.length;pc++) {
      const ins=fn.code[pc]!;
      const step=steps[pc]; if(step!==undefined)budget.step(step);
      switch(ins.op) {
        case 'const': stack.push(ins.value); break;
        case 'load': { const v=locals[ins.slot]; if (v===undefined) throw new Error('IR uninitialized local'); stack.push(v); break; }
        case 'store': locals[ins.slot]=pop(); break;
        case 'pop': pop(); break;
        case 'unary': { const v=pop(); stack.push(ins.operator==='!' ? !boolean(v,ins.loc) : ins.operandType==='f64' ? -integer(v,ins.loc) : checked(-integer(v,ins.loc),ins.loc)); break; }
        case 'binary': { const b=pop(), a=pop(); stack.push(binary(ins.operator,a,b,ins.loc,ins.operandType==='f64')); break; }
        case 'enum_new': {
          const decl=enums.get(ins.name),variant=decl?.variants[ins.variant],payload=ins.hasPayload?pop():undefined;
          if(!decl||!variant||ins.hasPayload!==(variant.payload!==undefined)||(payload!==undefined&&!isImmutableValue(payload)))throw new VibeError(ins.loc,'Invalid enum construction');
          stack.push(new VibeEnum(ins.name,ins.variant,decl.variants.length,payload,ins.loc,budget));break;
        }
        case 'enum_tag': {
          const v=pop();if(!(v instanceof VibeEnum))throw new VibeError(ins.loc,'Invalid enum match');
          stack.push(v.tag(ins.name,ins.loc));break;
        }
        case 'enum_get': {
          const v=pop();if(!(v instanceof VibeEnum))throw new VibeError(ins.loc,'Invalid enum match');
          stack.push(v.get(ins.name,ins.variant,ins.loc));break;
        }
        case 'record_new': {
          const values:Value[]=[];for(let i=0;i<ins.fieldTypes.length;i++)values.push(pop());values.reverse();
          if(!values.every(isImmutableValue))throw new VibeError(ins.loc,'Invalid record constructor arguments');
          stack.push(new VibeRecord(ins.name,values,ins.loc,budget));break;
        }
        case 'record_get': {
          const value=pop();if(!(value instanceof VibeRecord))throw new VibeError(ins.loc,'Invalid record access');
          stack.push(value.get(ins.name,ins.index,ins.loc));break;
        }
        case 'call': { const params:Value[]=[]; for (let i=0;i<ins.argumentTypes.length;i++) params.push(pop()); params.reverse(); stack.push(call(ins.name,params,ins.loc)); break; }
        case 'jump': pc=target(ins.label); break;
        case 'jump_if_false': if (!boolean(pop(),ins.loc)) pc=target(ins.label); break;
        case 'jump_if_true': if (boolean(pop(),ins.loc)) pc=target(ins.label); break;
        case 'label': break;
        case 'return': return pop();
      }
    }
    throw new VibeError(fn.loc,`Function '${name}' ended without return`);
  }
  const entry=functions.get('main')?.loc ?? {file:'<input>',line:1,column:1};
  const value=call('main',[],entry); budget.check(entry); return value;
}
