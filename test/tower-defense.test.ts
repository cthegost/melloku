import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { compile } from '../src/compiler';
import { lower } from '../src/ir';
import { buildWasm, createWasmRuntime } from '../src/wasm';
function rules(){return createWasmRuntime(buildWasm(lower(compile(readFileSync('examples/tower-defense/game.vibe','utf8'),'tower-defense/game.vibe'))),()=>{});}
test('tower defense rules cover prices, upgrades, damage, ranges and waves',()=>{
 const vm=rules(),c=(n:string,...a:number[])=>vm.callInt(n,a);
 assert.equal(c('tower_cost',1),65);assert.equal(c('upgrade_cost',1,1),48);assert.ok(c('tower_damage',2,1)>c('tower_damage',1,1));
 assert.ok(c('tower_damage',1,3)>c('tower_damage',1,1));assert.equal(c('in_range',0,0,250,0,250),1);assert.equal(c('in_range',0,0,251,0,250),0);
 for(let wave=1;wave<=8;wave++){assert.ok(c('wave_size',wave)>0);assert.ok(c('enemy_health',wave,1)>0);}assert.ok(c('enemy_health',8,1)>c('enemy_health',1,1));
});
// Asset-only checks are honest skips in the lean release when no third-party pack is present.
const optionalAssetPack=readdirSync('examples/tower-defense/assets').some(name=>name.endsWith('.glb'));
const modelPackSkip=optionalAssetPack?false:'Optional third-party GLB pack deliberately omitted from the core RC';
test('all supplied models contain their own images for offline play',{skip:modelPackSkip},()=>{
 const dir='examples/tower-defense/assets'; const models=readdirSync(dir).filter(name=>name.endsWith('.glb'));assert.ok(models.length>=10);
 for(const name of models){const file=readFileSync(`${dir}/${name}`);assert.equal(file.toString('ascii',0,4),'glTF');const size=file.readUInt32LE(12);const json=JSON.parse(file.subarray(20,20+size).toString('utf8')) as {images?:{uri?:string;bufferView?:number}[]};for(const img of json.images??[])assert.ok(img.bufferView!==undefined||img.uri?.startsWith('data:'),`${name} has an external texture`);}
});
test('an affordable basic-tower strategy can survive all eight waves',()=>{
 const vm=rules(),c=(n:string,...a:number[])=>vm.callInt(n,a);
 const path:[number,number][]=[[-7,-2],[-3,-2],[-3,1],[0,1],[0,-2],[4,-2],[4,2],[7,2]];
 const lengths=path.slice(1).map((p,i)=>Math.hypot(p[0]-path[i]![0],p[1]-path[i]![1])),total=lengths.reduce((a,b)=>a+b,0);
 function point(p:number):[number,number]{let d=p/100;for(let i=0;i<lengths.length;i++){const len=lengths[i]!,a=path[i]!,b=path[i+1]!;if(d<=len){const t=d/len;return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];}d-=len;}return path[path.length-1]!;}
 const pads:[number,number][]=[[-5,-.35],[-5,-3.65],[-1.4,-3.6],[-1.5,2.7],[1.6,.1],[2.5,-3.65],[5.6,-.4],[5.5,3.8]];
 const towers:{pad:number;level:number;cool:number}[]=[],enemies:{kind:number;health:number;progress:number}[]=[],shots:{target:typeof enemies[number];delay:number;damage:number}[]=[];let gold=220,lives=20;
 for(let wave=1;wave<=8;wave++){
  for(let pad=0;pad<pads.length;pad++)if(gold>=c('tower_cost',1)&&!towers.some(t=>t.pad===pad)){gold-=c('tower_cost',1);towers.push({pad,level:1,cool:0});}
  for(const t of towers)while(t.level<3&&gold>=c('upgrade_cost',1,t.level)){gold-=c('upgrade_cost',1,t.level);t.level++;}
  let remaining=c('wave_size',wave),timer=0,tick=0;
  for(;tick<20000&&(remaining>0||enemies.length>0);tick++){
   for(let i=shots.length-1;i>=0;i--){const shot=shots[i]!;if(--shot.delay<=0){if(enemies.includes(shot.target)&&shot.target.health>0)shot.target.health=c('hit_health',shot.target.health,shot.damage);shots.splice(i,1);}}
   if(remaining>0&&--timer<=0){const kind=wave<2?1:remaining%7===0?2:remaining%4===0?3:1;enemies.push({kind,health:c('enemy_health',wave,kind),progress:0});remaining--;timer=36;}
   for(let i=enemies.length-1;i>=0;i--){const e=enemies[i]!;e.progress+=c('enemy_speed',e.kind);if(e.progress>=total*100){enemies.splice(i,1);lives--;}}
   for(const t of towers){if(t.cool>0){t.cool--;continue;}const [x,z]=pads[t.pad]!;let target:typeof enemies[number]|undefined;
    for(const e of enemies){const [ex,ez]=point(e.progress);if(e.health>0&&c('in_range',Math.round(x*100),Math.round(z*100),Math.round(ex*100),Math.round(ez*100),c('tower_range',1,t.level))===1&&(!target||e.progress>target.progress))target=e;}
    if(target){shots.push({target,delay:18,damage:c('tower_damage',1,t.level)});t.cool=c('tower_reload',1);}}
   for(let i=enemies.length-1;i>=0;i--)if(enemies[i]!.health<=0){gold+=c('enemy_reward',enemies[i]!.kind);enemies.splice(i,1);}
   assert.ok(lives>0,`lost during wave ${wave}`);
  }
  assert.ok(tick<20000,`wave ${wave} did not end`);gold+=30+wave*5;
 }
 assert.ok(lives>0);
});
test('base upgrades and mine income increase predictably',()=>{
 const vm=rules(),c=(n:string,...args:number[])=>vm.callInt(n,args);
 assert.equal(c('mine_income',1),8);assert.equal(c('mine_income',5),40);assert.equal(c('mine_upgrade_cost',1),80);assert.equal(c('mine_upgrade_cost',2),160);
 assert.equal(c('fortify_cost',1),90);assert.equal(c('base_max_health',1),20);assert.equal(c('base_max_health',2),25);assert.equal(c('base_max_health',5),40);
});
test('unit walking, defender shooting and catapult animation assets are present',{skip:modelPackSkip},()=>{
 function glb(name:string):{animations?:{name?:string}[];nodes?:{name?:string}[]} {const file=readFileSync(`examples/tower-defense/assets/${name}.glb`);return JSON.parse(file.subarray(20,20+file.readUInt32LE(12)).toString('utf8')) as {animations?:{name?:string}[];nodes?:{name?:string}[]};}
 for(const name of ['character-zombie','character-skeleton','character-ghost']) {assert.ok(glb(name).animations?.some(clip=>clip.name==='walk'),`${name} has no walk clip`);assert.ok(glb(name).animations?.some(clip=>clip.name==='die'),`${name} has no die clip`);}
 assert.ok(glb('character-keeper').animations?.some(clip=>clip.name==='holding-both-shoot'));
 assert.ok(glb('weapon-catapult').nodes?.some(node=>node.name==='catapult'));
 assert.ok(glb('weapon-ballista').nodes?.some(node=>node.name==='arrow'));
});
