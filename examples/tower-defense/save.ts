export type SavedTower={kind:number;level:number;x:number;z:number;spent:number};
export type Checkpoint={version:1;gold:number;lives:number;wave:number;mineLevel:number;fortLevel:number;incomeTimer:number;towers:SavedTower[]};
export type Statistics={started:number;won:number;lost:number;kills:number;bestWave:number};
export const emptyStatistics=():Statistics=>({started:0,won:0,lost:0,kills:0,bestWave:0});
const integer=(n:unknown,min:number,max:number):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max;
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export function parseCheckpoint(text:string|null):Checkpoint|null {
  try {const v:unknown=JSON.parse(text??'null');if(!record(v)||v.version!==1||!integer(v.gold,0,1000000000)||!integer(v.lives,1,100)||!integer(v.wave,0,7)||!integer(v.mineLevel,1,5)||!integer(v.fortLevel,1,5)||!integer(v.incomeTimer,0,299)||!Array.isArray(v.towers)||v.towers.length>100)return null;
    const towers:SavedTower[]=[];for(const t of v.towers){if(!record(t)||!integer(t.kind,1,3)||!integer(t.level,1,3)||!integer(t.spent,0,1000000)||typeof t.x!=='number'||!Number.isFinite(t.x)||Math.abs(t.x)>7.15||typeof t.z!=='number'||!Number.isFinite(t.z)||Math.abs(t.z)>4.15)return null;towers.push({kind:t.kind,level:t.level,x:t.x,z:t.z,spent:t.spent});}
    return {version:1,gold:v.gold,lives:v.lives,wave:v.wave,mineLevel:v.mineLevel,fortLevel:v.fortLevel,incomeTimer:v.incomeTimer,towers};
  }catch{return null;}
}
export function parseStatistics(text:string|null):Statistics {try{const v:unknown=JSON.parse(text??'null');if(record(v)&&integer(v.started,0,1000000000)&&integer(v.won,0,1000000000)&&integer(v.lost,0,1000000000)&&integer(v.kills,0,1000000000)&&integer(v.bestWave,0,8))return {started:v.started,won:v.won,lost:v.lost,kills:v.kills,bestWave:v.bestWave};}catch{}return emptyStatistics();}
export function readStorage(storage:Pick<Storage,'getItem'>,key:string):string|null {try{return storage.getItem(key);}catch{return null;}}
export function writeStorage(storage:Pick<Storage,'setItem'>,key:string,value:string):boolean {try{storage.setItem(key,value);return true;}catch{return false;}}
