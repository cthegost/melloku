'use strict';
// Anonymized public ROI fixture adapter, not Lumina application code.
// Ordinary bounded frame rectangles, eighth-pixel or larger positive extent.
const fs=require('node:fs'),path=require('node:path');
const {compile}=require('../dist/src/compiler'),{lower}=require('../dist/src/ir'),{buildWasm,createWasmRuntime}=require('../dist/src/wasm');
const maxArrayLength=1_000_000;
function validateRoiPairs(input){
 if(!(input instanceof Float64Array)||input.length>maxArrayLength||input.length%8!==0)
  throw new RangeError('ROI input must be a Float64Array of eight-value records (at most 1000000 values)');
 if(typeof SharedArrayBuffer!=='undefined'&&input.buffer instanceof SharedArrayBuffer)throw new TypeError('ROI input must not use shared memory');
 for(let i=0;i<input.length;i++){
  const v=input[i];
  if(!Number.isFinite(v)||Math.abs(v)>10_000_000)throw new RangeError('ROI fields must be finite frame-coordinate values in ±10000000');
  if((i%4===2||i%4===3)&&v<.125)throw new RangeError('ROI extents must be at least one eighth of a pixel');
 }
}
function overlap(ax,ay,aw,ah,bx,by,bw,bh){
 let left=ax,top=ay,right=ax+aw,bottom=ay+ah;
 if(bx>left)left=bx;if(by>top)top=by;
 if(bx+bw<right)right=bx+bw;if(by+bh<bottom)bottom=by+bh;
 if(right<=left||bottom<=top)return 0;
 return (right-left)*(bottom-top)/(aw*ah);
}
function scoreJs(input,copy=false){
 validateRoiPairs(input);const p=copy?new Float64Array(input):input,out=new Float64Array(p.length/8);
 for(let i=0;i<out.length;i++){const j=i*8;out[i]=overlap(p[j],p[j+1],p[j+2],p[j+3],p[j+4],p[j+5],p[j+6],p[j+7]);}
 return out;
}
function createRoiBatchRuntime(options={},buffer='linear'){
 const source=path.join(__dirname,'roi-overlap-batch.mku'),ir=lower(compile(fs.readFileSync(source,'utf8'),'roi-overlap-batch.mku'));
 const artifact=buildWasm(ir,{controlFlow:'structured',meter:'inline',buffer,depth:'inline',loop:'proved'});
 const vm=createWasmRuntime(artifact,()=>{},undefined,options);
 return {
  // One invocation, validated packed private snapshot and typed private output.
  score(input){validateRoiPairs(input);const out=vm.callF64ArrayResult('roi_overlap_batch',input);if(out.length!==input.length/8)throw new Error('Invalid ROI result length');return out;},
  // Matched numeric host API baseline, one invocation per rectangle.
  scoreScalar(input){validateRoiPairs(input);const out=new Float64Array(input.length/8);for(let i=0;i<out.length;i++){const j=i*8;out[i]=vm.callNumeric('roi_overlap',[input[j],input[j+1],input[j+2],input[j+3],input[j+4],input[j+5],input[j+6],input[j+7]]);}return out;},
  proof:artifact.provenLoops??[],
 };
}
module.exports={validateRoiPairs,overlap,scoreJs,createRoiBatchRuntime};
