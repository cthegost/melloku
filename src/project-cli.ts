import { loadProject } from './project';

const usage='Usage: melloku project check|test <manifest>  /  melloku project build <manifest> <new directory>';
export function projectCommand(args:string[]):void {
  const [command,file,destination]=args;
  if(!file||file.startsWith('-')||!['check','test','build'].includes(command!)||
     (command==='build'?args.length!==3||!destination||destination.startsWith('-'):args.length!==2)){
    console.error(usage);process.exitCode=2;return;
  }
  try{
    const {program,tests,sources}=loadProject(file);
    if(command==='check'){console.log('OK: '+sources+' source module(s), '+tests.length+' declared case(s)');return;}
    const {lower}=require('./ir') as typeof import('./ir');
    const {buildWasm}=require('./wasm') as typeof import('./wasm');
    const artifact=buildWasm(lower(program)); // Schema 1 uses pinned defaults, not ambient build flags.
    if(command==='build'){
      const {packageWasm}=require('./wasm/package') as typeof import('./wasm/package');
      packageWasm(artifact,destination!);console.log('Built: '+destination);return;
    }
    const {run}=require('./runtime') as typeof import('./runtime');
    const {runWasm}=require('./wasm/host') as typeof import('./wasm/host');
    const {standardLibrary}=require('./stdlib') as typeof import('./stdlib');
    const {executionOptionsFromEnv}=require('./runtime/limits') as typeof import('./runtime/limits');
    const host=executionOptionsFromEnv(process.env);
    const options={...host,maxSteps:Math.min(host.maxSteps??1_000_000,1_000_000),
      maxAllocationBytes:Math.min(host.maxAllocationBytes??8_388_608,8_388_608),
      maxOutputBytes:Math.min(host.maxOutputBytes??131_072,131_072)};
    for(const t of tests){
      for(const backend of ['AST','WASM']){
        let pos=0,outputPos=0;
        const read=Object.assign(()=>{if(pos>=t.lines.length)throw new Error('End of input');return t.lines[pos++]!;},
          {hasLine:()=>pos<t.lines.length});
        const write=(line:string)=>{
          if(!t.stdout.startsWith(line,outputPos))throw new Error('stdout mismatch at output offset '+outputPos);
          outputPos+=line.length;
        };
        try{
          const result=backend==='AST'?run(program,standardLibrary(write,read,t.args),options):runWasm(artifact,write,read,options,t.args);
          if(outputPos!==t.stdout.length)throw new Error('stdout ended at output offset '+outputPos);
          if(result!==t.result)throw new Error('expected main result '+t.result+', got '+result);
        }catch(e){throw new Error(t.name+' ['+backend+']: '+(e instanceof Error?e.message:String(e)));}
      }
      console.log('PASS '+t.name+' (AST + WASM)');
    }
    console.log(tests.length+' case(s) passed');
  }catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=1;}
}
