import { Location, VibeError } from '../compiler/diagnostics';

// Includes main; native functions do not consume a VIBE call frame.
export const MAX_CALL_DEPTH = 256;

/** Legacy readers still work; programs using io::has_line need the optional probe. */
export type LineInput = (()=>string)&{hasLine?:()=>boolean};

/** A budget applies to one run, not to the total lifetime of a VM. */
export interface ExecutionOptions {
  readonly maxSteps?: number;
  readonly maxAllocationBytes?: number;
  readonly maxOutputBytes?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** A non-zero flag[0] cancels a running worker even while its event loop is busy. */
  readonly cancelFlag?: Int32Array;
}

export const DEFAULT_EXECUTION_LIMITS = Object.freeze({
  maxSteps: 5_000_000,
  maxAllocationBytes: 64 * 1024 * 1024,
  maxOutputBytes: 1024 * 1024,
});

function executionLimit(name:string, value:number):number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(name+' must be a non-negative safe integer');
  return value;
}

/** Read a version-compatible environment alias. A defined empty value is not
 * the same as an unset value. Conflicts are errors, never silently preferred. */
export function readMellokuEnvironment(env:Readonly<Record<string,string|undefined>>, legacyName:`VIBE_${string}`):{name:string;value:string}|undefined {
  const name='MELLOKU_'+legacyName.slice('VIBE_'.length);
  const legacy=env[legacyName], current=env[name];
  if(legacy!==undefined&&current!==undefined&&legacy!==current)
    throw new RangeError(`Conflicting environment variables ${name} and ${legacyName}`);
  if(current!==undefined)return {name,value:current};
  if(legacy!==undefined)return {name:legacyName,value:legacy};
  return undefined;
}

/** Parse CLI/portable runner limits without depending on Node in the browser host. */
export function executionOptionsFromEnv(env:Readonly<Record<string,string|undefined>>):ExecutionOptions {
  function read(legacyName:`VIBE_${string}`):number|undefined {
    const option=readMellokuEnvironment(env,legacyName);
    if(option===undefined)return undefined;
    const {name,value}=option;
    if(!/^\d+$/.test(value))throw new RangeError(name+' must contain decimal digits');
    return executionLimit(name,Number(value));
  }
  return {
    maxSteps:read('VIBE_MAX_STEPS'), maxAllocationBytes:read('VIBE_MAX_ALLOCATION_BYTES'),
    maxOutputBytes:read('VIBE_MAX_OUTPUT_BYTES'), timeoutMs:read('VIBE_TIMEOUT_MS'),
  };
}

/** Logical payload bytes, not a process heap limit. Native callbacks are trusted. */
export class ExecutionBudget {
  private steps:number;
  private allocation:number;
  private output:number;
  private readonly interruptible:boolean;
  private readonly until:number | undefined;
  private readonly signal:AbortSignal | undefined;
  private readonly cancelFlag:Int32Array | undefined;
  constructor(options:ExecutionOptions = {}) {
    this.steps=executionLimit('maxSteps',options.maxSteps ?? DEFAULT_EXECUTION_LIMITS.maxSteps);
    this.allocation=executionLimit('maxAllocationBytes',options.maxAllocationBytes ?? DEFAULT_EXECUTION_LIMITS.maxAllocationBytes);
    this.output=executionLimit('maxOutputBytes',options.maxOutputBytes ?? DEFAULT_EXECUTION_LIMITS.maxOutputBytes);
    this.interruptible=options.signal!==undefined || options.cancelFlag!==undefined || options.timeoutMs!==undefined;
    this.signal=options.signal;
    if(options.cancelFlag!==undefined) {
      const flag=options.cancelFlag;
      if(!(flag instanceof Int32Array) || flag.length<1 || typeof SharedArrayBuffer==='undefined' || !(flag.buffer instanceof SharedArrayBuffer))
        throw new TypeError('cancelFlag must be a non-empty shared Int32Array');
      this.cancelFlag=flag;
    }
    if(options.timeoutMs!==undefined) this.until=performance.now()+executionLimit('timeoutMs',options.timeoutMs);
  }
  check(loc:Location):void {
    if(this.signal?.aborted || (this.cancelFlag && Atomics.load(this.cancelFlag,0)!==0)) throw new VibeError(loc,'Execution cancelled');
    if(this.until!==undefined && performance.now()>=this.until) throw new VibeError(loc,'Execution deadline exceeded');
  }
  supportsQuietFastPath():boolean { return !this.interruptible; }
  /** Deliberately transfer remaining exact fuel to a quiet WASM instance.
   * Any accidental subsequent host step fails closed (host remainder zero).
   * Interactive signal/cancel/deadline runs keep the original meter. */
  takeQuietFuel():number|undefined {
    if(this.interruptible)return undefined;
    const remaining=this.steps;this.steps=0;return remaining;
  }
  step(loc:Location):void {
    if(this.interruptible)this.check(loc);
    if(this.steps===0) throw new VibeError(loc,'Execution step limit exceeded');
    this.steps--;
  }
  reserve(bytes:number,loc:Location):void {
    if(bytes>this.allocation) throw new VibeError(loc,'Execution allocation limit exceeded');
    this.allocation-=bytes;
  }
  /** Logical binary payload transferred to the host by an explicit typed
   * result API. Text and binary payload share the invocation output budget. */
  reserveBinaryOutput(bytes:number,loc:Location):void {
    executionLimit('binary output bytes',bytes);
    this.check(loc);
    if(bytes>this.output)throw new VibeError(loc,'Execution output limit exceeded');
    this.output-=bytes;
    this.check(loc);
  }
  string(units:number,loc:Location):void { this.reserve(16 + 2 * units,loc); }
  concat(a:string,b:string,loc:Location):string {
    this.string(a.length+b.length,loc); return a+b;
  }
  /** Count UTF-8 bytes incl LF without constructing an oversized encoded buffer. */
  writeLine(value:string,write:(line:string)=>void,loc:Location):void {
    this.check(loc);
    if(value.length+1>this.output) throw new VibeError(loc,'Execution output limit exceeded');
    let bytes=1;
    for(let i=0;i<value.length;i++) {
      const c=value.charCodeAt(i);
      if(c<=0x7f) bytes++;
      else if(c<=0x7ff) bytes+=2;
      else if(c>=0xd800 && c<=0xdbff && i+1<value.length && value.charCodeAt(i+1)>=0xdc00 && value.charCodeAt(i+1)<=0xdfff) {bytes+=4; i++;}
      else bytes+=3;
      if(bytes>this.output) throw new VibeError(loc,'Execution output limit exceeded');
    }
    this.check(loc);
    this.output-=bytes;
    write(value+'\n');
    this.check(loc);
  }
  inputAvailable(read:LineInput|undefined,loc:Location):boolean {
    this.check(loc);
    if(!read?.hasLine)throw new VibeError(loc,'Input lookahead unavailable');
    let ready:boolean;
    try{ready=read.hasLine();}catch(e){if(e instanceof VibeError)throw e;throw new VibeError(loc,e instanceof Error?e.message:String(e));}
    this.check(loc);
    if(typeof ready!=='boolean')throw new VibeError(loc,'Input lookahead returned an invalid result');
    return ready;
  }
  readText(read:(()=>string)|undefined,loc:Location):string {
    this.check(loc);
    if(!read) throw new VibeError(loc,'Input is unavailable');
    let value:string;
    try { value=read(); }
    catch(error:unknown) {
      if(error instanceof VibeError) throw error;
      throw new VibeError(loc,error instanceof Error?error.message:String(error));
    }
    this.check(loc);
    this.string(value.length,loc);
    return value;
  }
}

