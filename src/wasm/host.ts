import { GuestArguments } from '../runtime/guest-args';
import { isInteger, parseInteger, floatToInteger } from '../runtime/conversion';
import { VibeEnum } from '../runtime/enum';
import { VibeF64Array,MAX_F64_ARRAY_LENGTH } from '../runtime/f64-array';
import { VibeRecordMap,mapValue } from '../runtime/record-map';
import { VibeRecordVector,vectorValue } from '../runtime/record-vector';
import { VibeRecord } from '../runtime/record';
import { VibeIntArray } from '../runtime/int-array';
import { stringFind, stringLength, stringSlice } from '../runtime/strings';
import { type LineInput, ExecutionBudget, ExecutionOptions, MAX_CALL_DEPTH } from '../runtime/limits';
import { Location, VibeError } from '../compiler/diagnostics';
import type { WasmArtifact } from './index';
import { LINEAR_BUFFER_PAGE_BYTES,LINEAR_BUFFER_ACTIVE,LINEAR_BUFFER_LENGTH,LINEAR_BUFFER_DATA,LINEAR_BUFFER_CAPACITY,INLINE_DEPTH_OFFSET,WIDE_LINEAR_MEMORY_BYTES,WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE,WIDE_LINEAR_OUTPUT_DATA,WIDE_LINEAR_INPUT_CAPACITY,WIDE_LINEAR_OUTPUT_CAPACITY } from './linear-buffer';
// WASM loads little-endian. Keep the original host representation on a
// hypothetical big-endian JS host, and avoid exotic typed-array inputs.
const linearBufferLittleEndian=new Uint8Array(new Uint16Array([1]).buffer)[0]===1;
function ordinaryLinearInput(input:Float64Array,capacity:number):boolean {
  return linearBufferLittleEndian&&Object.getPrototypeOf(input)===Float64Array.prototype&&
    !Object.prototype.hasOwnProperty.call(input,'length')&&!Object.prototype.hasOwnProperty.call(input,'buffer')&&
    input.length>0&&input.length<=capacity;
}

export function createWasmRuntime(artifact:WasmArtifact,write:(text:string)=>void,readLine?:LineInput,options?:ExecutionOptions,guestArgs?:readonly string[]): {runMain:()=>number; callInt:(name:string,args:number[])=>number; callNumeric:(name:string,args:number[])=>number; callF64Array:(name:string,input:Float64Array)=>number; callF64ArrayResult:(name:string,input:Float64Array)=>Float64Array} {
  const loc=(id:number):Location=>{ const found=artifact.locations[id]; if (!found) throw new Error(`Unknown WASM location ${id}`); return found; };
  const checked=(value:number,id:number):number=>{ if (!Number.isSafeInteger(value)) throw new VibeError(loc(id),'Integer overflow'); return Object.is(value,-0) ? 0 : value; };
  const arrays:VibeIntArray[]=[];const f64Arrays:VibeF64Array[]=[];
  const floatArray=(id:number):VibeF64Array=>{const value=f64Arrays[id];if(!value)throw new Error(`Unknown WASM f64_array ${id}`);return value;};
  const array=(id:number):VibeIntArray=>{const value=arrays[id];if(!value)throw new Error(`Unknown WASM array ${id}`);return value;};
  const argv=new GuestArguments(guestArgs);
  const strings=[...artifact.strings], literalCount=strings.length;
  const records:VibeRecord<number>[]=[];const descriptors=artifact.records??[];
  const maps:VibeRecordMap<number,number>[]=[];
  const vectors:VibeRecordVector<number>[]=[];
  const enumValues:VibeEnum<number>[]=[],enumDescriptors=artifact.enums??[];
  let depth=1, active=false;
  // Imports run only during a call to a trusted VIBE-compiled export (no start section).
  let budget:ExecutionBudget;
  const intern=(value:string):number=>{const handle=strings.length;strings.push(value);return handle;};
  const stringify=(value:string,id:number):number=>{budget.string(value.length,loc(id));return intern(value);};
  const text=(id:number):string=>{ const v=strings[id]; if(v===undefined) throw new Error(`Unknown WASM string ${id}`); return v; };
  const vibe:Record<string,(...args:number[])=>number|void>={
    add:(a:number,b:number,id:number)=>checked(a+b,id), sub:(a:number,b:number,id:number)=>checked(a-b,id), mul:(a:number,b:number,id:number)=>checked(a*b,id),
    div:(a:number,b:number,id:number)=>{ if (b===0) throw new VibeError(loc(id),'Division by zero'); return checked(Math.trunc(a/b),id); },
    rem:(a:number,b:number,id:number)=>{ if (b===0) throw new VibeError(loc(id),'Division by zero'); return checked(a%b,id); },
    neg:(a:number,id:number)=>checked(-a,id), print:(a:number,id:number)=>{ budget.writeLine(String(a),write,loc(id)); return a; },
    print_bool:(a:number,id:number)=>{ budget.writeLine(a===0?'false':'true',write,loc(id)); return a; },
    print_string:(a:number,id:number)=>{ budget.writeLine(text(a),write,loc(id)); return a; },
    concat:(a:number,b:number,id:number)=>intern(budget.concat(text(a),text(b),loc(id))),
    string_eq:(a:number,b:number,_id:number)=>Number(text(a)===text(b)),
    text_find_v1:(a:number,b:number,id:number)=>{const l=loc(id);budget.check(l);const i=stringFind(text(a),text(b));budget.check(l);return i;},
    arg_count_v1:(id:number)=>argv.count(loc(id),budget),
    arg_v1:(index:number,id:number)=>intern(argv.get(index,loc(id),budget)),
    has_line_v1:(id:number)=>Number(budget.inputAvailable(readLine,loc(id))),
    read_line:(id:number)=>intern(budget.readText(readLine,loc(id))),
    int_array_new:(size:number,id:number)=>{const value=new VibeIntArray(size,loc(id),budget);const handle=arrays.length;arrays.push(value);return handle;},
    int_array_length:(a:number,_id:number)=>array(a).length(),
    int_array_get:(a:number,index:number,id:number)=>array(a).get(index,loc(id)),
    int_array_set:(a:number,index:number,value:number,id:number)=>array(a).set(index,value,loc(id)),
    f64_array_new:(size:number,id:number)=>{
      const handle=f64Arrays.length,source=loc(id);
      // Only a scoped ordinary private input can open slot 1. Never point
      // host-side arrays at a page for active, unscoped or oversized calls.
      if(artifact.wideLinearBuffer&&bufferHeader&&privateBufferLength>0&&handle===1&&budget.supportsQuietFastPath()&&
         Number.isSafeInteger(size)&&size>=0&&size<=WIDE_LINEAR_OUTPUT_CAPACITY){
        privateOutputLength=size;
        const storage=new Float64Array(bufferHeader.buffer,WIDE_LINEAR_OUTPUT_DATA,size);
        const a=new VibeF64Array(size,source,budget,undefined,storage);
        f64Arrays.push(a);bufferHeader.setUint32(WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE,size+1,true);return handle;
      }
      const a=new VibeF64Array(size,source,budget);f64Arrays.push(a);return handle;
    },
    f64_array_length:(a:number,id:number)=>{budget.check(loc(id));const v=floatArray(a).length();budget.check(loc(id));return v;},
    f64_array_get:(a:number,index:number,id:number)=>{budget.check(loc(id));const v=floatArray(a).get(index,loc(id));budget.check(loc(id));return v;},
    f64_array_set:(a:number,index:number,value:number,id:number)=>{budget.check(loc(id));const v=floatArray(a).set(index,value,loc(id));budget.check(loc(id));return v;},
    string_length:(a:number,_id:number)=>stringLength(text(a)),
    string_slice:(a:number,start:number,end:number,id:number)=>intern(stringSlice(text(a),start,end,loc(id),budget)),
    is_int:(a:number,_id:number)=>Number(isInteger(text(a))),
    parse_int:(a:number,id:number)=>parseInteger(text(a),loc(id)),
    to_string_int:(a:number,id:number)=>stringify(String(a),id),
    to_string_bool:(a:number,id:number)=>stringify(a===0?'false':'true',id),
    enter:(id:number)=>{ if(depth>=MAX_CALL_DEPTH) throw new VibeError(loc(id),'Call depth limit exceeded'); depth++; },
    exit:()=>{ depth--; },
    step_v1:(id:number)=>budget.step(loc(id)),
    step_exhausted_v1:(id:number)=>{throw new VibeError(loc(id),'Execution step limit exceeded');},
    depth_exhausted_v1:(id:number)=>{throw new VibeError(loc(id),'Call depth limit exceeded');},
    dispatch_probe:()=>{},
    hot_probe:()=>{}, // lab-only counting import; normal builds never import it
    f64_rem:(a:number,b:number,_id:number)=>a%b,
    f64_to_int:(a:number,id:number)=>{budget.check(loc(id));const v=floatToInteger(a,loc(id));budget.check(loc(id));return v;},
    f64_from_int:(a:number,id:number)=>{budget.check(loc(id));const v=checked(a,id);budget.check(loc(id));return v;},
    f64_sqrt:(a:number,id:number)=>{budget.check(loc(id));const v=Math.sqrt(a);budget.check(loc(id));return v;},
    f64_is_finite:(a:number,id:number)=>{budget.check(loc(id));const v=Number(Number.isFinite(a));budget.check(loc(id));return v;},
  };
  if(descriptors.length){
    vibe.record_get=(handle:number,recordId:number,index:number,id:number)=>{
      const descriptor=descriptors[recordId],value=records[handle];if(!descriptor||!value)throw new VibeError(loc(id),'Invalid record access');
      return value.get(descriptor.name,index,loc(id));
    };
    for(const count of new Set(descriptors.map(d=>d.fields.length))){
      if(count<1||count>32)throw new Error('Invalid compiled record descriptor');
      vibe['record_new_'+count]=(...args:number[])=>{
        const id=args.pop()!,recordId=args.pop()!,descriptor=descriptors[recordId];
        if(!descriptor||descriptor.fields.length!==count||args.length!==count)throw new VibeError(loc(id),'Invalid record constructor arguments');
        const value=new VibeRecord(descriptor.name,args,loc(id),budget),handle=records.length;records.push(value);return handle;
      };
    }
  }
  if(enumDescriptors.length){
    function construct(enumId:number,tag:number,payload:number|undefined,id:number):number{
      const descriptor=enumDescriptors[enumId],variant=descriptor?.variants[tag];
      if(!descriptor||!variant||(payload===undefined)!==(variant.payload===undefined))
        throw new VibeError(loc(id),'Invalid enum construction');
      const value=new VibeEnum(descriptor.name,tag,descriptor.variants.length,payload,loc(id),budget),handle=enumValues.length;
      enumValues.push(value);return handle;
    }
    vibe.enum_new0=(enumId:number,tag:number,id:number)=>construct(enumId,tag,undefined,id);
    vibe.enum_new1=(payload:number,enumId:number,tag:number,id:number)=>construct(enumId,tag,payload,id);
    vibe.enum_tag=(handle:number,enumId:number,id:number)=>{
      const v=enumValues[handle],descriptor=enumDescriptors[enumId];if(!v||!descriptor)throw new VibeError(loc(id),'Invalid enum match');
      return v.tag(descriptor.name,loc(id));
    };
    vibe.enum_get=(handle:number,enumId:number,tag:number,id:number)=>{
      const v=enumValues[handle],descriptor=enumDescriptors[enumId];if(!v||!descriptor)throw new VibeError(loc(id),'Invalid enum match');
      return v.get(descriptor.name,tag,loc(id));
    };
  }
  function vector(handle:number,id:number):VibeRecordVector<number>{
    const v=vectors[handle];if(!v)throw new VibeError(loc(id),'Invalid vector access');return v;
  }
  vibe.vec_new_v1=(capacity:number,recordId:number,id:number)=>{
    const rec=descriptors[recordId];if(!rec)throw new VibeError(loc(id),'Invalid vector record type');
    const v=new VibeRecordVector<number>(rec.name,capacity,loc(id),budget),handle=vectors.length;vectors.push(v);return handle;
  };
  vibe.vec_length_v1=(a:number,id:number)=>vector(a,id).length(loc(id),budget);
  vibe.vec_get_v1=(a:number,i:number,id:number)=>vector(a,id).get(i,loc(id),budget);
  vibe.vec_set_v1=(a:number,i:number,v:number,id:number)=>{const aVec=vector(a,id);vectorValue(aVec,records[v],loc(id));return aVec.set(i,v,loc(id),budget);};
  vibe.vec_push_v1=(a:number,v:number,id:number)=>{const aVec=vector(a,id);vectorValue(aVec,records[v],loc(id));return aVec.push(v,loc(id),budget);};
  vibe.vec_pop_v1=(a:number,id:number)=>vector(a,id).pop(loc(id),budget);
  function recordMap(handle:number,id:number):VibeRecordMap<number,number>{
    const m=maps[handle];if(!m)throw new VibeError(loc(id),'Invalid map access');return m;
  }
  vibe.map_new_v1=(recordId:number,id:number)=>{
    const rec=descriptors[recordId];if(!rec)throw new VibeError(loc(id),'Invalid map record type');
    const m=new VibeRecordMap<number,number>(rec.name,loc(id),budget),handle=maps.length;maps.push(m);return handle;
  };
  vibe.map_length_v1=(a:number,id:number)=>recordMap(a,id).length(loc(id),budget);
  vibe.map_index_v1=(a:number,key:number,id:number)=>recordMap(a,id).index(text(key),loc(id),budget);
  vibe.map_has_v1=(a:number,key:number,id:number)=>Number(recordMap(a,id).index(text(key),loc(id),budget)>=0);
  vibe.map_get_v1=(a:number,key:number,id:number)=>recordMap(a,id).get(text(key),loc(id),budget);
  vibe.map_set_v1=(a:number,key:number,v:number,id:number)=>{const m=recordMap(a,id);mapValue(m,records[v],loc(id));return m.set(text(key),key,v,loc(id),budget);};
  vibe.map_get_at_v1=(a:number,i:number,id:number)=>recordMap(a,id).getAt(i,loc(id),budget);
  vibe.map_set_at_v1=(a:number,i:number,v:number,id:number)=>{const m=recordMap(a,id);mapValue(m,records[v],loc(id));return m.setAt(i,v,loc(id),budget);};
  vibe.map_key_at_v1=(a:number,i:number,id:number)=>recordMap(a,id).keyAt(i,loc(id),budget);
  const module=new WebAssembly.Module(artifact.bytes as Uint8Array<ArrayBuffer>);
  // Backward guard, not a bytecode sandbox. Only accept output from trusted buildWasm.
  if(!WebAssembly.Module.imports(module).some(i=>i.kind==='function' && i.module==='vibe' && i.name==='step_v1'))
    throw new Error('Unmetered VIBE WASM: rebuild this artifact from source');
  const instance=new WebAssembly.Instance(module,{vibe});
  if(artifact.wideLinearBuffer&&!artifact.linearBuffer)throw new Error('Invalid compiled WASM private wide buffer layout');
  const expectedMemoryBytes=artifact.wideLinearBuffer?WIDE_LINEAR_MEMORY_BYTES:LINEAR_BUFFER_PAGE_BYTES;
  const meterMemory=artifact.inlineMeter?instance.exports.vibe_meter:undefined;
  if(artifact.inlineMeter&&(!(meterMemory instanceof WebAssembly.Memory)||meterMemory.buffer.byteLength!==expectedMemoryBytes))
    throw new Error('Invalid compiled WASM meter memory');
  const meterView=meterMemory instanceof WebAssembly.Memory?new DataView(meterMemory.buffer):undefined;
  const bufferMemory=artifact.linearBuffer?instance.exports.vibe_buffer:undefined;
  if(artifact.linearBuffer&&(!(bufferMemory instanceof WebAssembly.Memory)||bufferMemory.buffer.byteLength!==expectedMemoryBytes))
    throw new Error('Invalid compiled WASM private buffer memory');
  if(meterMemory&&bufferMemory&&meterMemory!==bufferMemory)throw new Error('Invalid compiled WASM private memory layout');
  const bufferHeader=bufferMemory instanceof WebAssembly.Memory?new DataView(bufferMemory.buffer):undefined;
  const depthMemory=artifact.inlineDepth?instance.exports.vibe_depth:undefined;
  if(artifact.inlineDepth&&(!(depthMemory instanceof WebAssembly.Memory)||depthMemory.buffer.byteLength!==expectedMemoryBytes))
    throw new Error('Invalid compiled WASM private depth memory');
  if(depthMemory&&((meterMemory&&depthMemory!==meterMemory)||(bufferMemory&&depthMemory!==bufferMemory)))
    throw new Error('Invalid compiled WASM private memory layout');
  const depthHeader=depthMemory instanceof WebAssembly.Memory?new DataView(depthMemory.buffer):undefined;
  let privateBufferLength=0,privateOutputLength=0;
  function validateResult(value:unknown):number { if (typeof value!=='number' || !Number.isSafeInteger(value)) throw new Error('WASM function returned an invalid int'); return Object.is(value,-0) ? 0 : value; }
  function invoke(exportName:string,args:number[],result?:'int'|'f64',prepareArgs?:()=>number[]):number;
  function invoke(exportName:string,args:number[],result:'f64_array',prepareArgs:()=>number[],resultLoc:Location):Float64Array;
  function invoke(exportName:string,args:number[],result:'int'|'f64'|'f64_array'='int',prepareArgs?:()=>number[],resultLoc?:Location):number|Float64Array {
    const fn=instance.exports[exportName]; if (typeof fn!=='function') throw new Error(`Missing WASM export '${exportName}'`);
    if(active)throw new Error('Reentrant VIBE WASM invocation is not allowed');
    active=true;
    try {
      budget=new ExecutionBudget(options);
      if(meterView){
        const quiet=budget.takeQuietFuel();
        meterView.setBigUint64(8,BigInt(quiet??0),true);
        meterView.setUint32(0,quiet===undefined?0:1,true);
      }
      if(depthHeader)depthHeader.setUint32(INLINE_DEPTH_OFFSET,1,true);
      const raw:unknown=fn(...(prepareArgs?prepareArgs():args));
      if(result==='f64_array'){
        // A typed array return is a scoped handle, not a numeric result or
        // raw memory pointer. Validate it before making the budgeted copy.
        const source=resultLoc??artifact.locations[0]??{file:'<wasm>',line:1,column:1};
        if(typeof raw!=='number'||!Number.isSafeInteger(raw)||raw<0||raw>=f64Arrays.length||!f64Arrays[raw])
          throw new VibeError(source,'Invalid WASM f64_array result');
        const value=f64Arrays[raw]!.copyOut(source,budget);
        budget.check(source);
        return value;
      }
      const value=result==='int'?validateResult(raw):raw;
      if(typeof value!=='number')throw new Error('WASM function returned an invalid f64');
      budget.check(artifact.locations[0] ?? {file:'<wasm>',line:1,column:1});
      return value;
    } finally {
      if(meterView){meterView.setUint32(0,0,true);meterView.setBigUint64(8,0n,true);}
      if(depthHeader)depthHeader.setUint32(INLINE_DEPTH_OFFSET,0,true);
      if(bufferHeader){
        bufferHeader.setUint32(LINEAR_BUFFER_ACTIVE,0,true);bufferHeader.setUint32(LINEAR_BUFFER_LENGTH,0,true);
        // Scrub all owned payload, even after a trap or failed copy.
        if(privateBufferLength)new Uint8Array(bufferHeader.buffer,LINEAR_BUFFER_DATA,privateBufferLength*8).fill(0);
        privateBufferLength=0;
        if(artifact.wideLinearBuffer){
          bufferHeader.setUint32(WIDE_LINEAR_OUTPUT_LENGTH_PLUS_ONE,0,true);
          if(privateOutputLength)new Uint8Array(bufferHeader.buffer,WIDE_LINEAR_OUTPUT_DATA,privateOutputLength*8).fill(0);
          privateOutputLength=0;
        }
      }
      arrays.length=0; records.length=0; vectors.length=0; maps.length=0; f64Arrays.length=0; enumValues.length=0;
      strings.length=literalCount;
      depth=1;
      active=false;
    }
  }
  function validateF64Input(input:Float64Array):void {
    if(!(input instanceof Float64Array)||input.length>MAX_F64_ARRAY_LENGTH)
      throw new RangeError(`f64_array input requires Float64Array of length 0..${MAX_F64_ARRAY_LENGTH}`);
    if(typeof SharedArrayBuffer!=='undefined'&&input.buffer instanceof SharedArrayBuffer)
      throw new TypeError('f64_array input must not use shared memory');
  }
  function prepareF64Input(input:Float64Array,source:Location):number[] {
    const handle=f64Arrays.length;
    // Exact same allocation accounting and snapshot as numeric bulk calls.
    // Keep active cancellation/deadline checks in the original host path.
    if(handle===0&&bufferHeader&&budget.supportsQuietFastPath()&&ordinaryLinearInput(input,artifact.wideLinearBuffer?WIDE_LINEAR_INPUT_CAPACITY:LINEAR_BUFFER_CAPACITY)){
      const length=input.length;
      privateBufferLength=length;
      const storage=new Float64Array(bufferHeader.buffer,LINEAR_BUFFER_DATA,length);
      const value=new VibeF64Array(length,source,budget,input,storage);
      f64Arrays.push(value);
      bufferHeader.setUint32(LINEAR_BUFFER_LENGTH,length,true);bufferHeader.setUint32(LINEAR_BUFFER_ACTIVE,1,true);
    }else f64Arrays.push(new VibeF64Array(input.length,source,budget,input));
    return [handle];
  }
  return {
    runMain:()=>invoke('main',[]),
    // One scoped dense input. No raw handles or shared mutable buffers cross
    // this host boundary, and the private copy is included in guest allocation.
    callF64Array:(name:string,input:Float64Array):number=>{
      const signature=artifact.functions?.find(fn=>fn.name===name);
      if(!signature||signature.params.length!==1||signature.params[0]!=='f64_array'||(signature.result!=='int'&&signature.result!=='f64'))
        throw new Error(`No exported f64_array -> numeric function '${name}'`);
      validateF64Input(input);
      const source=signature.entry??artifact.locations[0]??{file:'<wasm>',line:1,column:1};
      return invoke(`vibe_${name}`,[],signature.result,()=>prepareF64Input(input,source));
    },
    // Explicit, separately typed bulk result. Both input and result are
    // private independent copies with one invocation budget; no Guest
    // handles, pointers, shared writable memory or views escape.
    callF64ArrayResult:(name:string,input:Float64Array):Float64Array=>{
      const signature=artifact.functions?.find(fn=>fn.name===name);
      if(!signature||signature.params.length!==1||signature.params[0]!=='f64_array'||signature.result!=='f64_array')
        throw new Error(`No exported f64_array -> f64_array function '${name}'`);
      validateF64Input(input);
      const source=signature.entry??artifact.locations[0]??{file:'<wasm>',line:1,column:1};
      return invoke(`vibe_${name}`,[],'f64_array',()=>prepareF64Input(input,source),source);
    },
    callNumeric:(name:string,args:number[]):number=>{
      const signature=artifact.functions?.find(fn=>fn.name===name);
      if(!signature || (signature.result!=='int'&&signature.result!=='f64') || signature.params.some(p=>p!=='int'&&p!=='f64'))throw new Error(`No exported numeric function '${name}'`);
      if(args.length!==signature.params.length)throw new Error(`Function '${name}' expects ${signature.params.length} arguments, got ${args.length}`);
      for(let i=0;i<args.length;i++)if(typeof args[i]!=='number'||(signature.params[i]==='int'&&!Number.isSafeInteger(args[i])))throw new Error(`Function '${name}' argument ${i+1} requires ${signature.params[i]==='int'?'a safe integer':'a number'}`);
      return invoke(`vibe_${name}`,args,signature.result);
    },
    callInt:(name:string,args:number[]):number=>{
      const signature=artifact.functions?.find(fn=>fn.name===name);
      if (!signature || signature.result!=='int' || signature.params.some(p=>p!=='int')) throw new Error(`No exported int function '${name}'`);
      if (args.length!==signature.params.length) throw new Error(`Function '${name}' expects ${signature.params.length} arguments, got ${args.length}`);
      if (!args.every(Number.isSafeInteger)) throw new Error(`Function '${name}' requires safe integer arguments`);
      return invoke(`vibe_${name}`,args);
    },
  };
}
export function runWasm(artifact:WasmArtifact,write:(text:string)=>void,readLine?:LineInput,options?:ExecutionOptions,guestArgs?:readonly string[]):number {
  return createWasmRuntime(artifact,write,readLine,options,guestArgs).runMain();
}
