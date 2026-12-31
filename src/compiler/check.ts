import { Expr, Location, Program, Stmt, VibeError, VibeType, recordType, isRecordType, displayType, RecordDecl } from './index';
import type { Signature } from '../stdlib/signatures';
// Only suggest one unambiguous nearby spelling; ties produce no guess.
function suggestion(name:string, candidates:Iterable<string>):string {
  if (name.length < 3) return '';
  const distance=(a:string,b:string):number => {
    let row=Array.from({length:b.length+1},(_,i)=>i);
    for (let i=1;i<=a.length;i++) {
      const next=[i];
      for (let j=1;j<=b.length;j++) next[j]=Math.min(next[j-1]!+1,row[j]!+1,row[j-1]!+(a[i-1] === b[j-1] ? 0 : 1));
      row=next;
    }
    return row[b.length]!;
  };
  const limit=name.length >= 6 ? 2 : 1;
  let best=limit+1; let match:string | undefined; let tie=false;
  for (const candidate of new Set(candidates)) {
    if (Math.abs(candidate.length-name.length)>limit) continue;
    const d=distance(name,candidate);
    if (d<best) { best=d; match=candidate; tie=false; }
    else if (d===best) tie=true;
  }
  return match && !tie && best<=limit ? `; did you mean '${match}'?` : '';
}
class Scope {
  private readonly names = new Map<string,VibeType>();
  constructor(private readonly parent?: Scope) {}
  define(name:string, type:VibeType, loc:Location):void { if (this.names.has(name)) throw new VibeError(loc,`Duplicate variable '${name}'`); this.names.set(name,type); }
  private lookup(name:string):VibeType | undefined { return this.names.get(name) ?? this.parent?.lookup(name); }
  private *visible():Iterable<string> { yield* this.names.keys(); if (this.parent) yield* this.parent.visible(); }
  get(name:string,loc:Location):VibeType { const value=this.lookup(name); if (value) return value; throw new VibeError(loc,`Unknown variable '${name}'${suggestion(name,this.visible())}`,'MK_UNKNOWN_NAME'); }
}
// The compiler returns a trusted checked AST. Keep its static types separately,
 // rather than adding runtime tags to every numeric value or serializing a map.
const checkedTypes=new WeakMap<Program,WeakMap<Expr,VibeType>>();
export function knownExpressionTypes(program:Program):WeakMap<Expr,VibeType>|undefined {return checkedTypes.get(program);}
export function check(program:Program, builtins:ReadonlyMap<string,readonly Signature[]>, fallback:Location):WeakMap<Expr,VibeType> {
  checkedTypes.delete(program);const types=new WeakMap<Expr,VibeType>();
  const signatures=new Map(builtins),records=new Map<string,RecordDecl>();
  for(const decl of program.records??[]){
    if(decl.name==='f64'||decl.name==='f64_array'||decl.name==='main'||signatures.has(decl.name)||records.has(decl.name))throw new VibeError(decl.loc,`Duplicate or reserved record name '${decl.name}'`,'MK_TYPE');
    if(decl.fields.length<1||decl.fields.length>32)throw new VibeError(decl.loc,'Record must have 1..32 fields','MK_TYPE');
    const names=new Set<string>();
    for(const field of decl.fields){
      if(names.has(field.name))throw new VibeError(field.loc,`Duplicate field '${field.name}'`,'MK_TYPE');
      names.add(field.name);
      if(isRecordType(field.type)||field.type==='int_array'||field.type==='f64_array')throw new VibeError(field.loc,'Record fields must be int, f64, bool or string (flat immutable records for now)','MK_TYPE');
    }
    records.set(decl.name,decl);signatures.set(decl.name,[{params:decl.fields.map(f=>f.type),result:recordType(decl.name)}]);
  }
  function known(type:VibeType,loc:Location):void{
    if(isRecordType(type)&&!records.has(displayType(type)))throw new VibeError(loc,`Unknown type '${displayType(type)}'`,'MK_TYPE');
  }
  for (const fn of program.functions) {
    known(fn.result,fn.loc);for(const p of fn.params)known(p.type,p.loc);
    if (signatures.has(fn.name)) throw new VibeError(fn.loc,`Duplicate function '${fn.name}'`);
    signatures.set(fn.name,[{params:fn.params.map(p=>p.type),result:fn.result}]);
  }
  const main=program.functions.find(fn=>fn.name === 'main');
  if (!main) throw new VibeError(fallback,"Missing function 'main'");
  if (main.params.length !== 0 || main.result !== 'int') throw new VibeError(main.loc,"Function 'main' must have signature fn main(): int");
  function expect(actual:VibeType, expected:VibeType, loc:Location):void { if (actual !== expected) throw new VibeError(loc,`Expected ${displayType(expected)}, got ${displayType(actual)}`,'MK_TYPE'); }
  function expression(e:Expr,scope:Scope):VibeType { const result=infer(e,scope); types.set(e,result); return result; }
  function infer(e:Expr,scope:Scope):VibeType {
    switch(e.kind) {
      case 'literal': return e.literalType==='f64'?'f64':typeof e.value === 'number' ? 'int' : typeof e.value === 'boolean' ? 'bool' : 'string';
      case 'var': return scope.get(e.name,e.loc);
      case 'field': {
        const type=expression(e.target,scope),decl=records.get(displayType(type));
        if(!isRecordType(type)||!decl)throw new VibeError(e.loc,`Cannot access field '${e.name}' on ${displayType(type)}`,'MK_TYPE');
        const field=decl.fields.find(f=>f.name===e.name);
        if(!field)throw new VibeError(e.loc,`Unknown field '${e.name}' on ${decl.name}${suggestion(e.name,decl.fields.map(f=>f.name))}`,'MK_TYPE');
        return field.type;
      }
      case 'call': {
        const options=signatures.get(e.name); if (!options) throw new VibeError(e.loc,`Unknown function '${e.name}'${suggestion(e.name,signatures.keys())}`,'MK_UNKNOWN_NAME');
        const arity=options.filter(sig=>sig.params.length === e.args.length);
        if (!arity.length) throw new VibeError(e.loc,`Function '${e.name}' expects ${options[0]!.params.length} arguments, got ${e.args.length}`);
        const types=e.args.map(arg=>expression(arg,scope));
        const match=arity.find(sig=>sig.params.every((type,i)=>type === types[i]));
        if (!match) { const expected=arity.map(sig=>`${e.name}(${sig.params.map(displayType).join(', ')}): ${displayType(sig.result)}`).join(' or '); throw new VibeError(e.loc,`No matching signature for '${e.name}(${types.map(displayType).join(', ')})'; expected ${expected}`,'MK_TYPE'); }
        return match.result;
      }
      case 'unary': {
        const operand=expression(e.value,scope);
        if(e.op==='!'){expect(operand,'bool',e.loc);return 'bool';}
        if(operand==='f64')return 'f64';
        expect(operand,'int',e.loc);return 'int';
      }
      case 'binary': {
        const left=expression(e.left,scope), right=expression(e.right,scope);
        if (e.op === '==' || e.op === '!=') { expect(right,left,e.loc); if(left==='int_array'||left==='f64_array')throw new VibeError(e.loc,'Array equality is not supported'); if(isRecordType(left))throw new VibeError(e.loc,'Record equality is not supported; compare fields','MK_TYPE'); return 'bool'; }
        if (e.op === '&&' || e.op === '||') { expect(left,'bool',e.loc); expect(right,'bool',e.loc); return 'bool'; }
        if (e.op === '+' && left === 'string') { expect(right,'string',e.loc); return 'string'; }
        if(left==='f64'){expect(right,'f64',e.loc);return ['<','<=','>','>='].includes(e.op)?'bool':'f64';}
        expect(left,'int',e.loc); expect(right,'int',e.loc);
        return ['<','<=','>','>='].includes(e.op) ? 'bool' : 'int';
      }
    }
  }
  function block(stmts:Stmt[],scope:Scope,result:VibeType):boolean {
    let returns=false;
    for (const st of stmts) {
      switch(st.kind) {
        case 'let': { const type=expression(st.value,scope); scope.define(st.name,type,st.loc); break; }
        case 'assign': { const type=scope.get(st.name,st.loc); expect(expression(st.value,scope),type,st.loc); break; }
        case 'expr': expression(st.value,scope); break;
        case 'return': expect(expression(st.value,scope),result,st.loc); returns=true; break;
        case 'if': { expect(expression(st.condition,scope),'bool',st.condition.loc); const yes=block(st.yes,new Scope(scope),result); const no=block(st.no,new Scope(scope),result); returns ||= yes && no; break; }
        case 'while': expect(expression(st.condition,scope),'bool',st.condition.loc); block(st.body,new Scope(scope),result); break;
      }
    }
    return returns;
  }
  for (const fn of program.functions) { const scope=new Scope(); for (const param of fn.params) scope.define(param.name,param.type,param.loc); if (!block(fn.body,scope,fn.result)) throw new VibeError(fn.loc,`Function '${fn.name}' may end without return`); }
  checkedTypes.set(program,types);return types;
}
