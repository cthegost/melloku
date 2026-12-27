export type CombatEnemy = {x:number;z:number;health:number;slowTicks:number};
export type CombatRules = (name:string,...args:number[])=>number;
// x/z and radii use hundredths of a world unit, matching the VIBE ABI.
export function applyTowerHit<T extends CombatEnemy>(kind:number,level:number,target:T,enemies:readonly T[],rules:CombatRules):T[] {
  if(target.health<=0) return [];
  const damage=rules('tower_damage',kind,level);
  target.health=rules('hit_health',target.health,damage);
  const hit=[target];
  if(kind===2){
    const radius=rules('splash_radius',level),splash=rules('splash_damage',damage);
    for(const enemy of enemies){
      if(enemy===target||enemy.health<=0)continue;
      if(rules('in_range',target.x,target.z,enemy.x,enemy.z,radius)===1){enemy.health=rules('hit_health',enemy.health,splash);hit.push(enemy);}
    }
  } else if(kind===3){
    target.slowTicks=rules('slow_duration',level);
  }
  return hit;
}
