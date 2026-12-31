import { Expr, Fn, Location, Program, Stmt, VibeType, RecordDecl, EnumDecl, displayType } from '../compiler';
import { check } from '../compiler/check';
import { standardSignatures } from '../stdlib/signatures';

type Base = { loc: Location };
export type Instruction = Base & (
  | { op:'const'; value:number | boolean | string; type:VibeType }
  | { op:'load' | 'store'; slot:number }
  | { op:'unary' | 'binary'; operator:string; operandType:VibeType; resultType:VibeType }
  | { op:'call'; name:string; argumentTypes:VibeType[]; resultType:VibeType }
  | { op:'record_new'; name:string; fieldTypes:VibeType[] }
  | { op:'record_get'; name:string; index:number; resultType:VibeType }
  | { op:'enum_new'; name:string; variant:number; hasPayload:boolean }
  | { op:'enum_tag'; name:string }
  | { op:'enum_get'; name:string; variant:number; resultType:VibeType }
  | { op:'label' | 'jump' | 'jump_if_false' | 'jump_if_true'; label:number }
  | { op:'pop' | 'return' }
);
export type IRFunction = { name:string; params:VibeType[]; result:VibeType; locals:VibeType[]; code:Instruction[]; steps:(Location | undefined)[]; loc:Location };
export type IRProgram = { functions:IRFunction[]; meteringVersion:1; records?:RecordDecl[]; enums?:EnumDecl[] };
class Scope {
  private slots=new Map<string,number>();
  constructor(private parent?:Scope) {}
  define(name:string,slot:number):void { this.slots.set(name,slot); }
  get(name:string):number { const slot=this.slots.get(name); if (slot !== undefined) return slot; if (this.parent) return this.parent.get(name); throw new Error(`IR lowering: unknown local ${name}`); }
}
export function lower(program:Program):IRProgram {
  const types=check(program,standardSignatures,program.functions[0]?.loc ?? {file:'<input>',line:1,column:1});
  const records=new Map((program.records??[]).map(d=>[d.name,d])),enums=new Map((program.enums??[]).map(d=>[d.name,d]));
  const typeOf=(expr:Expr):VibeType => { const type=types.get(expr); if (!type) throw new Error('IR lowering: missing expression type'); return type; };
  function lowerFunction(fn:Fn):IRFunction {
    const code:Instruction[]=[], steps:(Location|undefined)[]=[]; const locals:VibeType[]=[]; let nextLabel=0;
    const label=():number=>nextLabel++;
    const root=new Scope();
    for (const param of fn.params) { root.define(param.name,locals.length); locals.push(param.type); }
    function expression(e:Expr,scope:Scope):void {
      switch(e.kind) {
        case 'literal': code.push({op:'const',value:e.value,type:typeOf(e),loc:e.loc}); break;
        case 'var': code.push({op:'load',slot:scope.get(e.name),loc:e.loc}); break;
        case 'variant': {
          for(const arg of e.args)expression(arg,scope);
          const decl=enums.get(e.enumName)!;
          code.push({op:'enum_new',name:decl.name,variant:decl.variants.findIndex(v=>v.name===e.variant),hasPayload:e.args.length===1,loc:e.loc});break;
        }
        case 'field': {
          expression(e.target,scope);const name=displayType(typeOf(e.target)),decl=records.get(name)!;
          code.push({op:'record_get',name,index:decl.fields.findIndex(f=>f.name===e.name),resultType:typeOf(e),loc:e.loc});break;
        }
        case 'call':
          for (const arg of e.args) expression(arg,scope);
          if(records.has(e.name))code.push({op:'record_new',name:e.name,fieldTypes:e.args.map(typeOf),loc:e.loc});
          else code.push({op:'call',name:e.name,argumentTypes:e.args.map(typeOf),resultType:typeOf(e),loc:e.loc});break;
        case 'unary': expression(e.value,scope); code.push({op:'unary',operator:e.op,operandType:typeOf(e.value),resultType:typeOf(e),loc:e.loc}); break;
        case 'binary': {
          if (e.op === '&&' || e.op === '||') {
            const short=label(), end=label(); expression(e.left,scope);
            code.push({op:e.op === '&&' ? 'jump_if_false' : 'jump_if_true',label:short,loc:e.loc});
            expression(e.right,scope); code.push({op:'jump',label:end,loc:e.loc},{op:'label',label:short,loc:e.loc},{op:'const',value:e.op === '||',type:'bool',loc:e.loc},{op:'label',label:end,loc:e.loc});
          } else { expression(e.left,scope); expression(e.right,scope); code.push({op:'binary',operator:e.op,operandType:typeOf(e.left),resultType:typeOf(e),loc:e.loc}); }
          break;
        }
      }
    }
    function block(statements:Stmt[],scope:Scope):void {
      for (const st of statements) {
        // A while is charged at its test, after the loop's branch-target label.
        const first=code.length+(st.kind==='while'?1:0);
        switch(st.kind) {
        case 'let': { expression(st.value,scope); const slot=locals.length; locals.push(typeOf(st.value)); scope.define(st.name,slot); code.push({op:'store',slot,loc:st.loc}); break; }
        case 'assign': expression(st.value,scope); code.push({op:'store',slot:scope.get(st.name),loc:st.loc}); break;
        case 'expr': expression(st.value,scope); code.push({op:'pop',loc:st.loc}); break;
        case 'return': expression(st.value,scope); code.push({op:'return',loc:st.loc}); break;
        case 'match': {
          // The typed checker proved exactly one arm per variant. Evaluate the
          // scrutinee once, validate its nominal tag, then branch in source
          // arm order. No extra source fuel for synthetic comparisons/storage.
          const type=typeOf(st.value),name=displayType(type),decl=enums.get(name)!;
          expression(st.value,scope);const object=locals.length;locals.push(type);code.push({op:'store',slot:object,loc:st.loc});
          const tag=locals.length;locals.push('int');
          code.push({op:'load',slot:object,loc:st.loc},{op:'enum_tag',name,loc:st.loc},{op:'store',slot:tag,loc:st.loc});
          const end=label();
          st.arms.forEach((arm,i)=>{
            const index=decl.variants.findIndex(v=>v.name===arm.variant),variant=decl.variants[index]!,last=i===st.arms.length-1,otherwise=label(),child=new Scope(scope);
            if(!last)code.push({op:'load',slot:tag,loc:arm.loc},{op:'const',type:'int',value:index,loc:arm.loc},{op:'binary',operator:'==',operandType:'int',resultType:'bool',loc:arm.loc},{op:'jump_if_false',label:otherwise,loc:arm.loc});
            if(arm.binding!==undefined&&variant.payload!==undefined){
              const slot=locals.length;locals.push(variant.payload);child.define(arm.binding,slot);
              code.push({op:'load',slot:object,loc:arm.loc},{op:'enum_get',name,variant:index,resultType:variant.payload,loc:arm.loc},{op:'store',slot,loc:arm.loc});
            }
            block(arm.body,child);code.push({op:'jump',label:end,loc:arm.loc});
            if(!last)code.push({op:'label',label:otherwise,loc:arm.loc});
          });
          code.push({op:'label',label:end,loc:st.loc});break;
        }
        case 'if': { const otherwise=label(), end=label(); expression(st.condition,scope); code.push({op:'jump_if_false',label:otherwise,loc:st.loc}); block(st.yes,new Scope(scope)); code.push({op:'jump',label:end,loc:st.loc},{op:'label',label:otherwise,loc:st.loc}); block(st.no,new Scope(scope)); code.push({op:'label',label:end,loc:st.loc}); break; }
        case 'while': { const start=label(), end=label(); code.push({op:'label',label:start,loc:st.loc}); expression(st.condition,scope); code.push({op:'jump_if_false',label:end,loc:st.loc}); block(st.body,new Scope(scope)); code.push({op:'jump',label:start,loc:st.loc},{op:'label',label:end,loc:st.loc}); break; }
        }
        steps[first]=st.loc;
      }
    }
    block(fn.body,root); return {name:fn.name,params:fn.params.map(p=>p.type),result:fn.result,locals,code,steps,loc:fn.loc};
  }
  return {functions:program.functions.map(lowerFunction),meteringVersion:1,...(program.records?.length?{records:program.records}:{}),...(program.enums?.length?{enums:program.enums}:{})};
}
