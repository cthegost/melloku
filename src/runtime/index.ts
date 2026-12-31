import { VibeRecordMap } from './record-map';
import { callMap } from './map-call';
import { VibeRecordVector } from './record-vector';
import { isVectorCall,isMapCall } from '../compiler';
import { callVector } from './vector-call';
import { VibeEnum } from './enum';
import { VibeRecord } from './record';
import { VibeF64Array } from './f64-array';
import { VibeIntArray } from './int-array';
import { ExecutionBudget, ExecutionOptions, MAX_CALL_DEPTH } from './limits';
import { Expr, Fn, Location, Program, Stmt, VibeError, displayType } from '../compiler';
import { check, knownExpressionTypes } from '../compiler/check';
import { standardSignatures } from '../stdlib/signatures';
export type ImmutableValue = number | boolean | string | VibeRecord<ImmutableValue> | VibeEnum<ImmutableValue>;
export type Value = ImmutableValue | VibeIntArray | VibeF64Array | VibeRecordVector<VibeRecord<ImmutableValue>> | VibeRecordMap<VibeRecord<ImmutableValue>,string>;
export function isImmutableValue(v:Value):v is ImmutableValue {
  return typeof v==='number'||typeof v==='string'||typeof v==='boolean'||v instanceof VibeRecord||v instanceof VibeEnum;
}
export type NativeFunction = (args: Value[], loc: Location, budget?:ExecutionBudget) => Value;
class Scope { private readonly values=new Map<string,Value>(); constructor(private readonly parent?: Scope) {} define(name:string,value:Value,loc:Location):void { if (this.values.has(name)) throw new VibeError(loc,`Duplicate variable '${name}'`); this.values.set(name,value); } get(name:string,loc:Location):Value { if (this.values.has(name)) return this.values.get(name)!; if (this.parent) return this.parent.get(name,loc); throw new VibeError(loc,`Unknown variable '${name}'`); } set(name:string,value:Value,loc:Location):void { if (this.values.has(name)) this.values.set(name,value); else if (this.parent) this.parent.set(name,value,loc); else throw new VibeError(loc,`Unknown variable '${name}'`); } }
type Returned = { value: Value };
export function run(program:Program, natives:ReadonlyMap<string,NativeFunction>,options?:ExecutionOptions): Value {
  const types=knownExpressionTypes(program) ?? check(program,standardSignatures,program.functions[0]?.loc ?? {file:'<input>',line:1,column:1});
  const budget=new ExecutionBudget(options);
  const funcs=new Map<string,Fn>(),records=new Map((program.records??[]).map(d=>[d.name,d])),enums=new Map((program.enums??[]).map(d=>[d.name,d]));
  for (const fn of program.functions) { if (funcs.has(fn.name) || natives.has(fn.name)) throw new VibeError(fn.loc,`Duplicate function '${fn.name}'`); const seen=new Set<string>(); for (const p of fn.params) { if (seen.has(p.name)) throw new VibeError(fn.loc,`Duplicate parameter '${p.name}'`); seen.add(p.name); } funcs.set(fn.name,fn); }
  const fallback:Location={file:'<input>',line:1,column:1};
  let depth=0;
  function call(name:string,args:Value[],loc:Location):Value {
    if(isMapCall(name))return callMap(name,args,loc,budget);
    if(isVectorCall(name))return callVector(name,args,loc,budget);
    const decl=records.get(name);
    if(decl){if(args.length!==decl.fields.length||!args.every(isImmutableValue))throw new VibeError(loc,'Invalid record constructor arguments');
      return new VibeRecord(name,args,loc,budget);}
    const native=natives.get(name); if (native) { budget.check(loc); const v=native(args,loc,budget); budget.check(loc); return v; } if (depth >= MAX_CALL_DEPTH) throw new VibeError(loc,'Call depth limit exceeded'); depth++; try { return invoke(name,args,loc); } finally { depth--; } }
  function invoke(name:string,args:Value[],loc:Location):Value { const fn=funcs.get(name); if (!fn) throw new VibeError(loc,`Unknown function '${name}'`); if (fn.params.length !== args.length) throw new VibeError(loc,`Function '${name}' expects ${fn.params.length} arguments, got ${args.length}`); const scope=new Scope(); fn.params.forEach((p,i)=>scope.define(p.name,args[i]!,p.loc)); const result=block(fn.body,scope); if (!result) throw new VibeError(fn.loc,`Function '${name}' ended without return`); return result.value; }
  function num(v:Value,loc:Location):number { if (typeof v !== 'number') throw new VibeError(loc,'Expected integer'); return v; }
  function bool(v:Value,loc:Location):boolean { if (typeof v !== 'boolean') throw new VibeError(loc,'Expected boolean'); return v; }
  function checked(v:number,loc:Location):number { if (!Number.isSafeInteger(v)) throw new VibeError(loc,'Integer overflow'); return Object.is(v,-0) ? 0 : v; }
  function evalExpr(e:Expr,s:Scope):Value { switch(e.kind) {
    case 'literal': return e.value; case 'var': return s.get(e.name,e.loc);
    case 'variant': {
      const decl=enums.get(e.enumName);
      if(!decl)throw new VibeError(e.loc,'Invalid enum construction');
      const index=decl.variants.findIndex(v=>v.name===e.variant),variant=decl.variants[index];
      const values=e.args.map(a=>evalExpr(a,s));const payload=values[0];
      if(!variant||values.length!==(variant.payload===undefined?0:1)||(payload!==undefined&&!isImmutableValue(payload)))throw new VibeError(e.loc,'Invalid enum construction');
      return new VibeEnum(decl.name,index,decl.variants.length,payload,e.loc,budget);
    }
    case 'field': {
      const value=evalExpr(e.target,s),type=types.get(e.target),decl=type&&records.get(displayType(type));
      if(!(value instanceof VibeRecord)||!decl)throw new VibeError(e.loc,'Invalid record access');
      return value.get(decl.name,decl.fields.findIndex(f=>f.name===e.name),e.loc);
    }
    case 'call': return call(e.name,e.args.map(a=>evalExpr(a,s)),e.loc);
    case 'unary': { const v=evalExpr(e.value,s); return e.op === '!' ? !bool(v,e.loc) : types.get(e.value)==='f64' ? -num(v,e.loc) : checked(-num(v,e.loc),e.loc); }
    case 'binary': { const a=evalExpr(e.left,s); if (e.op === '&&') return bool(a,e.loc) && bool(evalExpr(e.right,s),e.loc); if (e.op === '||') return bool(a,e.loc) || bool(evalExpr(e.right,s),e.loc); const b=evalExpr(e.right,s); if (e.op === '==' || e.op === '!=') { if (typeof a !== typeof b) throw new VibeError(e.loc,'Equality operands must have the same type'); return e.op === '==' ? a===b : a!==b; } if (e.op === '+' && typeof a === 'string' && typeof b === 'string') return budget.concat(a,b,e.loc); const x=num(a,e.loc), y=num(b,e.loc); const float=types.get(e.left)==='f64'; switch(e.op) { case '+': return float?x+y:checked(x+y,e.loc); case '-': return float?x-y:checked(x-y,e.loc); case '*': return float?x*y:checked(x*y,e.loc); case '/': if(float)return x/y; if (y===0) throw new VibeError(e.loc,'Division by zero'); return checked(Math.trunc(x/y),e.loc); case '%': if(float)return x%y; if (y===0) throw new VibeError(e.loc,'Division by zero'); return checked(x%y,e.loc); case '<': return x<y; case '<=': return x<=y; case '>': return x>y; case '>=': return x>=y; default: throw new VibeError(e.loc,`Unknown operator '${e.op}'`); } }
  } }
  function block(stmts:Stmt[],s:Scope):Returned | undefined { for (const st of stmts) { if(st.kind!=='while') budget.step(st.loc); switch(st.kind) { case 'let': s.define(st.name,evalExpr(st.value,s),st.loc); break; case 'assign': s.set(st.name,evalExpr(st.value,s),st.loc); break; case 'expr': evalExpr(st.value,s); break; case 'return': return {value:evalExpr(st.value,s)};
    case 'match': {
      const value=evalExpr(st.value,s),type=types.get(st.value),decl=type&&enums.get(displayType(type));
      if(!(value instanceof VibeEnum)||!decl)throw new VibeError(st.loc,'Invalid enum match');
      const tag=value.tag(decl.name,st.loc),variant=decl.variants[tag]!,arm=st.arms.find(a=>a.variant===variant.name);
      if(!arm)throw new VibeError(st.loc,'Invalid enum match');
      const child=new Scope(s);if(arm.binding!==undefined)child.define(arm.binding,value.get(decl.name,tag,arm.loc),arm.loc);
      const r=block(arm.body,child);if(r)return r;break;
    }
    case 'if': { const r=block(bool(evalExpr(st.condition,s),st.loc) ? st.yes : st.no,new Scope(s)); if (r) return r; break; } case 'while': while (true) { budget.step(st.loc); if(!bool(evalExpr(st.condition,s),st.loc))break; const r=block(st.body,new Scope(s)); if (r) return r; } break; } } return undefined; }
  const entry=funcs.get('main')?.loc ?? fallback;
  const value=call('main',[],entry); budget.check(entry); return value;
}
