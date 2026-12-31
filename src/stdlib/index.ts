import { GuestArguments } from '../runtime/guest-args';
import { VibeF64Array } from '../runtime/f64-array';
import { VibeIntArray } from '../runtime/int-array';
import { VibeError } from '../compiler';
import { type LineInput, ExecutionBudget } from '../runtime/limits';
import { NativeFunction } from '../runtime';
import { isInteger, parseInteger, floatToInteger } from '../runtime/conversion';
import { stringFind, stringLength, stringSlice } from '../runtime/strings';
export function standardLibrary(write:(text:string)=>void, readLine?:LineInput,guestArgs?:readonly string[]): ReadonlyMap<string,NativeFunction> {
  const argv=new GuestArguments(guestArgs);
  return new Map<string,NativeFunction>([
    ['int_array_new',(args,loc,budget=new ExecutionBudget())=>{if(args.length!==1||typeof args[0]!=='number')throw new VibeError(loc,'int_array_new expects one int');return new VibeIntArray(args[0],loc,budget);}],
    ['int_array_length',(args,loc)=>{if(args.length!==1||!(args[0] instanceof VibeIntArray))throw new VibeError(loc,'int_array_length expects an array');return args[0].length();}],
    ['int_array_get',(args,loc)=>{if(args.length!==2||!(args[0] instanceof VibeIntArray)||typeof args[1]!=='number')throw new VibeError(loc,'int_array_get expects array and int');return args[0].get(args[1],loc);}],
    ['int_array_set',(args,loc)=>{if(args.length!==3||!(args[0] instanceof VibeIntArray)||typeof args[1]!=='number'||typeof args[2]!=='number')throw new VibeError(loc,'int_array_set expects array, int, int');return args[0].set(args[1],args[2],loc);}],
    ['f64_array_new',(args,loc,budget=new ExecutionBudget())=>{if(args.length!==1||typeof args[0]!=='number')throw new VibeError(loc,'f64_array_new expects one int');return new VibeF64Array(args[0],loc,budget);}],
    ['f64_array_length',(args,loc)=>{if(args.length!==1||!(args[0] instanceof VibeF64Array))throw new VibeError(loc,'f64_array_length expects a f64_array');return args[0].length();}],
    ['f64_array_get',(args,loc)=>{if(args.length!==2||!(args[0] instanceof VibeF64Array)||typeof args[1]!=='number')throw new VibeError(loc,'f64_array_get expects f64_array and int');return args[0].get(args[1],loc);}],
    ['f64_array_set',(args,loc)=>{if(args.length!==3||!(args[0] instanceof VibeF64Array)||typeof args[1]!=='number'||typeof args[2]!=='number')throw new VibeError(loc,'f64_array_set expects f64_array, int, f64');return args[0].set(args[1],args[2],loc);}],
    ['string_length',(args,loc)=>{if(args.length!==1||typeof args[0]!=='string')throw new VibeError(loc,'string_length expects one string');return stringLength(args[0]);}],
    ['text::find',(args,loc,budget=new ExecutionBudget())=>{if(args.length!==2||typeof args[0]!=='string'||typeof args[1]!=='string')throw new VibeError(loc,'text::find expects two strings');budget.check(loc);const i=stringFind(args[0],args[1]);budget.check(loc);return i;}],
    ['string_slice',(args,loc,budget=new ExecutionBudget())=>{if(args.length!==3||typeof args[0]!=='string'||typeof args[1]!=='number'||typeof args[2]!=='number')throw new VibeError(loc,'string_slice expects string, int, int');return stringSlice(args[0],args[1],args[2],loc,budget);}],
    ['is_int',(args,loc)=>{ if (args.length!==1 || typeof args[0]!=='string') throw new VibeError(loc,'is_int expects one string'); return isInteger(args[0]); }],
    ['parse_int',(args,loc)=>{ if (args.length!==1 || typeof args[0]!=='string') throw new VibeError(loc,'parse_int expects one string'); return parseInteger(args[0],loc); }],
    ['to_f64',(args,loc)=>{if(args.length!==1||typeof args[0]!=='number'||!Number.isSafeInteger(args[0]))throw new VibeError(loc,'to_f64 expects one int');return args[0]===0?0:args[0];}],
    ['to_int',(args,loc)=>{if(args.length!==1||typeof args[0]!=='number')throw new VibeError(loc,'to_int expects one f64');return floatToInteger(args[0],loc);}],
    ['sqrt',(args,loc)=>{if(args.length!==1||typeof args[0]!=='number')throw new VibeError(loc,'sqrt expects one f64');return Math.sqrt(args[0]);}],
    ['is_finite',(args,loc)=>{if(args.length!==1||typeof args[0]!=='number')throw new VibeError(loc,'is_finite expects one f64');return Number.isFinite(args[0]);}],
    ['to_string',(args,loc,budget=new ExecutionBudget())=>{ if (args.length!==1 || (typeof args[0]!=='number' && typeof args[0]!=='boolean')) throw new VibeError(loc,'to_string expects one int, f64 or bool'); const value=String(args[0]);budget.string(value.length,loc);return value; }],
    ['print',(args,loc,budget=new ExecutionBudget())=>{ if (args.length !== 1) throw new VibeError(loc,`Function 'print' expects 1 argument, got ${args.length}`); const value=args[0]!; budget.writeLine(String(value),write,loc); return value; }],
    ['io::arg_count',(args,loc,budget=new ExecutionBudget())=>{if(args.length)throw new VibeError(loc,'io::arg_count expects no arguments');return argv.count(loc,budget);}],
    ['io::arg',(args,loc,budget=new ExecutionBudget())=>{if(args.length!==1||typeof args[0]!=='number')throw new VibeError(loc,'io::arg expects one int');return argv.get(args[0],loc,budget);}],
    ['io::has_line',(args,loc,budget=new ExecutionBudget())=>{if(args.length)throw new VibeError(loc,'io::has_line expects no arguments');return budget.inputAvailable(readLine,loc);}],
    ['read_line',(args,loc,budget=new ExecutionBudget())=>{ if (args.length !== 0) throw new VibeError(loc,`Function 'read_line' expects 0 arguments, got ${args.length}`); return budget.readText(readLine,loc); }],
  ]);
}
