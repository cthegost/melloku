import { Location, VibeError } from '../compiler/diagnostics';

type ParseResult = { ok:true; value:number } | { ok:false; reason:'Invalid integer format' | 'Integer out of range' };
// One implementation defines the acceptance criteria for validation and parsing.
function parse(text:string):ParseResult {
  const negative=text.startsWith('-');
  const digits=negative ? text.slice(1) : text;
  if (digits.length===0 || /[^0-9]/.test(digits)) return {ok:false,reason:'Invalid integer format'};
  const magnitude=digits.replace(/^0+/, '') || '0';
  const max='9007199254740991';
  if (magnitude.length>max.length || (magnitude.length===max.length && magnitude>max)) return {ok:false,reason:'Integer out of range'};
  const value=Number(magnitude);
  return {ok:true,value:negative && value!==0 ? -value : value};
}
// IEEE f64 -> checked safe int. Truncate toward zero, never wrap/saturate.
export function floatToInteger(value:number,loc:Location):number {
  const truncated=Math.trunc(value);
  if(!Number.isSafeInteger(truncated))throw new VibeError(loc,'f64 to int out of range');
  return truncated===0?0:truncated;
}
export function isInteger(text:string):boolean { return parse(text).ok; }
export function parseInteger(text:string,loc:Location):number {
  const result=parse(text);
  if (!result.ok) throw new VibeError(loc,result.reason);
  return result.value;
}
