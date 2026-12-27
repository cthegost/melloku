import type { VibeType } from '../compiler';
import type { IRFunction, Instruction } from '../ir';

// A proof refers to an instruction index of trusted typed IR. The caller must
// enforce the int32 entry guard before invoking a narrow-parameter version.
type Interval = readonly [bigint,bigint];
type State = {locals:Interval[];stack:Interval[]};
type Edge = readonly [number,State];
const M=9007199254740991n;
const TOP:Interval=[-M,M], INT32:Interval=[-2147483648n,2147483647n], BOOL:Interval=[0n,1n];
const min=(a:bigint,b:bigint):bigint=>a<b?a:b;
const max=(a:bigint,b:bigint):bigint=>a>b?a:b;
const covers=(a:Interval,b:Interval):boolean=>a[0]<=b[0]&&a[1]>=b[1];
const safe=(a:Interval):boolean=>covers(TOP,a);
function valid(condition:unknown,message:string):asserts condition {if(!condition)throw new Error(message);}
function type(t:VibeType):Interval {
  valid(['int','bool','int_array'].includes(t),'unsupported type');return t==='bool'?BOOL:TOP;
}
function intersect(a:Interval,b:Interval):Interval|null {
  const lo=max(a[0],b[0]),hi=min(a[1],b[1]);return lo<=hi?[lo,hi]:null;
}
const abs=(n:bigint):bigint=>n<0n?-n:n;
function raw(op:string,a:Interval,b:Interval):Interval {
  if(op==='+')return [a[0]+b[0],a[1]+b[1]];
  if(op==='-')return [a[0]-b[1],a[1]-b[0]];
  if(op==='*'){const p=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];return [p.reduce(min),p.reduce(max)];}
  throw new Error('not arithmetic');
}
function remainder(a:Interval,b:Interval):Interval {
  // Only derive a tight result for an exactly known, nonzero divisor. The
  // runtime still executes its checked remainder. No arithmetic trap is removed.
  if(b[0]!==b[1]||b[0]===0n)return TOP;
  const n=min(max(abs(a[0]),abs(a[1])),abs(b[0])-1n);
  return [a[0]>=0n?0n:-n,a[1]<=0n?0n:n];
}
function copy(state:State):State {return {locals:state.locals.slice(),stack:state.stack.slice()};}
function vectorJoin(prev:Interval[],next:Interval[],widen:boolean):Interval[] {
  valid(prev.length===next.length,'join height mismatch');
  return prev.map((a,i)=>{const b=next[i]!;return [b[0]<a[0]&&widen?-M:min(a[0],b[0]),b[1]>a[1]&&widen?M:max(a[1],b[1])];});
}
function vectorCovers(a:Interval[],b:Interval[]):boolean {return a.length===b.length&&a.every((v,i)=>covers(v,b[i]!));}
function stateCovers(a:State|undefined,b:State):boolean {return a!==undefined&&vectorCovers(a.locals,b.locals)&&vectorCovers(a.stack,b.stack);}
const complements:Readonly<Record<string,string>>={'<':'>=','<=':'>','>':'<=','>=':'<','==':'!=','!=':'=='};
// Refinement is deliberately restricted to a contiguous load-local, integer
// constant, int comparison, conditional branch sequence. In trusted IR only a
// label is a jump target; no path can enter the middle of this sequence.
function refine(code:Instruction[],i:number,state:State,truth:boolean):State|null {
  if(i<3)return state;
  const load=code[i-3]!,constant=code[i-2]!,cmp=code[i-1]!;
  if(load.op!=='load'||constant.op!=='const'||constant.type!=='int'||cmp.op!=='binary'||cmp.operandType!=='int'||cmp.resultType!=='bool'||typeof constant.value!=='number'||!Number.isSafeInteger(constant.value))return state;
  const op=truth?cmp.operator:complements[cmp.operator];
  const k=BigInt(constant.value),a=state.locals[load.slot];if(!a)return state;
  let restriction:Interval;
  if(op==='<')restriction=[-M,k-1n];
  else if(op==='<=')restriction=[-M,k];
  else if(op==='>')restriction=[k+1n,M];
  else if(op==='>=')restriction=[k,M];
  else if(op==='==')restriction=[k,k];
  else if(op==='!=')return a[0]===k&&a[1]===k?null:state; // no disjoint abstract values
  else return state;
  const narrowed=intersect(a,restriction);if(!narrowed)return null;
  const result=copy(state);result.locals[load.slot]=narrowed;return result;
}

/** Compute only proven-safe checked integer +, -, * sites. Any analysis
 * failure falls back to zero optimizations. This is not a verifier for
 * arbitrary hand-crafted IR and must never be used to validate raw C. */
export function prove(fn:IRFunction,narrowParams=false):Set<number> {
  try{
    const code=fn.code;
    valid(code.length>0&&code.length<=2048&&fn.locals.length<=256&&fn.params.length<=fn.locals.length,'IR limits');
    if(narrowParams)valid(fn.params.every(t=>t==='int'),'narrow entry needs int params');
    const labels=new Map<number,number>();
    for(let i=0;i<code.length;i++){
      const ins=code[i]!;if(ins.op==='label'){valid(!labels.has(ins.label),'duplicate label');labels.set(ins.label,i);}
    }
    function target(n:number):number {const j=labels.get(n);valid(j!==undefined,'missing label');return j;}
    function slot(n:number):number {valid(Number.isInteger(n)&&n>=0&&n<fn.locals.length,'invalid local');return n;}
    const loopHeaders=new Set<number>();
    for(let i=0;i<code.length;i++){
      const ins=code[i]!;
      if(ins.op==='jump'||ins.op==='jump_if_true'||ins.op==='jump_if_false'){
        const j=target(ins.label);if(j<=i)loopHeaders.add(j);
      }
    }
    const initial:State={locals:fn.locals.map((t,i)=>narrowParams&&i<fn.params.length?INT32:type(t)),stack:[]};
    function transfer(i:number,input:State):Edge[] {
      const v=code[i]!,s=copy(input),edges:Edge[]=[];
      function pop():Interval {const a=s.stack.pop();valid(a!==undefined,'stack underflow');return a;}
      function push(a:Interval):void {valid(a&&safe(a)&&a[0]<=a[1]&&s.stack.length<256,'invalid value');s.stack.push(a);}
      function edge(j:number,state:State|null=s):void {if(!state)return;valid(Number.isInteger(j)&&j>=0&&j<code.length,'fallthrough');edges.push([j,state]);}
      switch(v.op){
        case 'const':{
          if(v.type==='bool'){valid(typeof v.value==='boolean','invalid bool');const b=v.value?1n:0n;push([b,b]);}
          else {valid(v.type==='int'&&typeof v.value==='number'&&Number.isSafeInteger(v.value),'invalid literal');const n=BigInt(v.value);push([n,n]);}break;
        }
        case 'load':push(s.locals[slot(v.slot)]!);break;
        case 'store':s.locals[slot(v.slot)]=pop();break;
        case 'pop':pop();break;
        case 'unary':{const a=pop();if(v.operator==='-'&&v.operandType==='int')push([-a[1],-a[0]]);else if(v.operator==='!'&&v.operandType==='bool')push(BOOL);else throw new Error('unknown unary');break;}
        case 'binary':{
          const b=pop(),a=pop();
          if(v.operandType==='int'&&v.resultType==='int'&&['+','-','*'].includes(v.operator)){
            const r=raw(v.operator,a,b);
            // No clipping might accidentally be reused as a safety proof. If
            // raw result is not wholly safe, retain check and forget the bound.
            push(safe(r)?r:TOP);
          }else if(v.operandType==='int'&&v.resultType==='int'&&v.operator==='%')push(remainder(a,b));
          else if(v.operandType==='int'&&v.resultType==='int'&&v.operator==='/')push(TOP);
          else if(v.resultType==='bool'&&['==','!=','<','>','<=','>='].includes(v.operator))push(BOOL);
          else throw new Error('unknown binary');break;
        }
        case 'call':{
          valid(Array.isArray(v.argumentTypes),'invalid call');
          for(let j=0;j<v.argumentTypes.length;j++)pop();
          // No interprocedural assumptions, no tracked array contents/aliases.
          // Only the builtin length has a language-level successful-result bound.
          push(v.name==='int_array_length'&&v.resultType==='int'?[0n,1000000n]:type(v.resultType));break;
        }
        case 'label':break;
        case 'jump':edge(target(v.label));return edges;
        case 'jump_if_false':case 'jump_if_true':{
          pop();const trueJump=v.op==='jump_if_true';
          edge(target(v.label),refine(code,i,s,trueJump));edge(i+1,refine(code,i,s,!trueJump));return edges;
        }
        case 'return':pop();valid(s.stack.length===0,'invalid return stack');return edges;
        default:throw new Error('unsupported IR');
      }
      edge(i+1);return edges;
    }
    const states:(State|undefined)[]=new Array(code.length),changes=new Uint16Array(code.length),pending=new Set<number>([0]);states[0]=initial;
    let iterations=0;
    while(pending.size){
      if(++iterations>50000)throw new Error('analysis budget');
      const i=pending.values().next().value;valid(i!==undefined,'pending');pending.delete(i);
      const input=states[i];valid(input!==undefined,'missing state');
      for(const [j,out] of transfer(i,input)){
        const prev=states[j];if(prev&&stateCovers(prev,out))continue;
        if(!prev)states[j]=out;
        else{
          // Delayed widening gives finite modular recurrences time to settle.
          // Apply widening only at backedge targets so refinement after a
          // conditional remains meaningful. Never contract a stored state.
          let widen=false;
          if(loopHeaders.has(j)){const count=changes[j]!+1;changes[j]=count;widen=count>3;}
          states[j]={locals:vectorJoin(prev.locals,out.locals,widen),stack:vectorJoin(prev.stack,out.stack,widen)};
        }
        pending.add(j);
      }
    }
    // Independently verify the reached post-fixpoint against every transfer
    // and both branch edges before trusting any individual arithmetic proof.
    valid(stateCovers(states[0],initial),'missing initial state');
    const proofs=new Set<number>();
    for(let i=0;i<code.length;i++){
      const state=states[i];if(!state)continue;
      for(const [j,out] of transfer(i,state))valid(stateCovers(states[j],out),'not a fixed point');
      const v=code[i]!;
      if(v.op==='binary'&&v.operandType==='int'&&v.resultType==='int'&&['+','-','*'].includes(v.operator)){
        const n=state.stack.length;valid(n>=2,'invalid arithmetic stack');
        if(safe(raw(v.operator,state.stack[n-2]!,state.stack[n-1]!)))proofs.add(i);
      }
    }
    return proofs;
  }catch{return new Set<number>();}
}
