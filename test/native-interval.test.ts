import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { compile } from '../src/compiler';
import { lower, type IRFunction } from '../src/ir';
import { prove } from '../src/native/interval';

const main='\nfn main():int{return 0;}';
function fn(source:string,addMain=true):IRFunction {
  const found=lower(compile(source+(addMain?main:''),'proof.vibe')).functions.find(f=>f.name==='work');
  assert.ok(found);return found;
}
function report(f:IRFunction,narrow:boolean):boolean[] {
  const proofs=prove(f,narrow);
  return f.code.flatMap((v,i)=>v.op==='binary'&&['+','-','*'].includes(v.operator)?[proofs.has(i)]:[]);
}

test('Native interval analysis proves the actual work1 kernel without seed-specific assumptions',()=>{
  const source='fn rec(n:int,x:int):int { if (n<=1) {return (x*7+n)%1000003;} return (rec(n-1,x+1)+rec(n-2,x+2))%1000003; }\n'+
    'fn work(s:int):int {let x=s;let a=0; let i=0; while(i<300000){x=(x*17+13)%1000003; a=(a+x)%1000003; i=i+1;} return a;}\n'+
    'fn main():int {return work(parse_int(read_line()));}';
  const work=fn(source,false);
  assert.deepEqual([...prove(work,false)],[21,27]);
  assert.deepEqual([...prove(work,true)],[13,15,21,27]);
  assert.deepEqual(report(work,false),[false,false,true,true]);
  assert.deepEqual(report(work,true),[true,true,true,true]);
});

const cases:[string,boolean,boolean[]][]=[
  ['fn work(s:int):int{return s*0;}',false,[true]],
  ['fn work(s:int):int{return s*-1;}',false,[true]],
  ['fn work(s:int):int{return s+9007199254740991;}',true,[false]],
  ['fn work(s:int):int{return s-9007199254740991;}',true,[false]],
  ['fn work(s:int):int{return s*9007199254740991;}',true,[false]],
  ['fn work(s:int):int{return 9007199254740991+1;}',false,[false]],
  ['fn work(s:int):int{return -9007199254740991-1;}',false,[false]],
  ['fn work(s:int):int{return 4294967296*4294967296;}',false,[false]],
  ['fn work(s:int):int{return s%1000003+1000002;}',false,[true]],
  ['fn work(s:int):int{return s%(-1000003)-1000002;}',false,[true]],
  ['fn work(s:int):int{return s%0+1;}',false,[false]],
  ['fn work(s:int):int{let x=9007199254740991;if(s==0){x=1;}return x+1;}',true,[false]],
  ['fn work(s:int):int{let i=0;let x=0;while(i<s){x=x+9007199254740991;i=i+1;}return x;}',true,[false,false]],
  ['fn work(s:int):int{let i=0;while(i<1000){i=i+1;}return i;}',false,[true]],
  ['fn work(s:int):int{let a=int_array_new(1);let b=a;int_array_set(b,0,9007199254740991);return int_array_get(a,0)+1;}',true,[false]],
  ['fn helper(s:int):int{return s+9007199254740991;} fn work(s:int):int{return helper(s)+1;}',true,[false]],
  ['fn work(s:int):int{if(s<9007199254740991){return s+1;}return s+1;}',false,[true,false]],
  ['fn work(s:int):int{if(s> -9007199254740991){return s-1;}return s-1;}',false,[false,false]],
  // Further regressions: subtraction via a positive threshold, paired branch
  // complements, and a checked overflow result that must not be clipped.
  ['fn work(s:int):int{if(s>=1){return s-1;}return s-1;}',false,[true,false]],
  ['fn work(s:int):int{if(s==9007199254740991){return s-1;}return s+1;}',false,[true,false]],
  ['fn work(s:int):int{return (s+9007199254740991)+1;}',true,[false,false]],
  ['fn work(s:int):int{return int_array_length(int_array_new(s))+1;}',false,[true]],
  ['fn work(s:int):int{return s/(s+1)+1;}',true,[true,false]],
];
// Each case tests exact removed checks, including negative decisions.
for(let i=0;i<cases.length;i++){
  const [source,narrow,expected]=cases[i]!;
  test(`Native interval bounds fixture ${i+1}`,()=>assert.deepEqual(report(fn(source),narrow),expected,source));
}

test('Native interval analysis falls back completely for unsupported types or malformed IR',()=>{
  const strings=fn('fn work(s:int):int{let x="string";return s+1;}');assert.deepEqual([...prove(strings,true)],[]);
  const booleanParam=fn('fn work(s:bool):int{return 1+2;}');assert.deepEqual([...prove(booleanParam,true)],[]);
  const valid=fn('fn work(s:int):int{return s+1;}');
  const malformed:IRFunction={...valid,code:[...valid.code,{op:'jump',label:98765,loc:valid.loc}]};
  assert.deepEqual([...prove(malformed,true)],[]);
});
