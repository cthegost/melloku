import { parentPort,workerData } from 'node:worker_threads';
import { compile } from '../../src/compiler';
import { lower } from '../../src/ir';
import { run } from '../../src/runtime';
import { runIR } from '../../src/ir-runtime';
import { runWasm,buildWasm } from '../../src/wasm';
import { standardLibrary } from '../../src/stdlib';
const {engine,flag}=workerData as {engine:'ast'|'ir'|'wasm';flag:Int32Array};
const program=compile('fn main():int {print(1); let i=0; while(i<100000000){i=i+1;} return i;}','worker.vibe');
const options={maxSteps:300_000_000,cancelFlag:flag};
const write=()=>parentPort!.postMessage('running');
try {
  if(engine==='ast')run(program,standardLibrary(write),options);
  else if(engine==='ir')runIR(lower(program),standardLibrary(write),options);
  else runWasm(buildWasm(lower(program)),write,undefined,options);
  parentPort!.postMessage('returned');
} catch(e:unknown) {parentPort!.postMessage(e instanceof Error?e.message:String(e));}

