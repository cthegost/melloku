export type Point3 = {x:number;y:number;z:number};
// Parabolic flight and its tangent share the same equation, so a projectile
// can orient itself along the path rather than toward its initial target.
export function projectilePath(start:Point3,end:Point3,arc:number,t:number):{position:Point3;direction:Point3} {
  const progress=Math.max(0,Math.min(1,t));
  return {
    position:{x:start.x+(end.x-start.x)*progress,y:start.y+(end.y-start.y)*progress+4*arc*progress*(1-progress),z:start.z+(end.z-start.z)*progress},
    direction:{x:end.x-start.x,y:end.y-start.y+4*arc*(1-2*progress),z:end.z-start.z},
  };
}
