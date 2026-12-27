// Simulation time is independent from rendering and remains bounded after backgrounding.
export function elapsedGameTime(elapsed:number,paused:boolean,speed:number):number {
  return paused?0:Math.min(Math.max(0,elapsed),100)*speed;
}
