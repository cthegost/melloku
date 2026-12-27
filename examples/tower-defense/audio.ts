export type SoundName='build'|'error'|'arrow'|'stone'|'magic'|'impact'|'coin'|'wave'|'hurt'|'victory'|'defeat'|'select';
type Tone={frequency:number;end:number;duration:number;volume:number;type:OscillatorType};
// Small synthesized cues keep the game self-contained and available offline.
export const soundPresets:Record<SoundName,Tone>={
 build:{frequency:220,end:330,duration:.13,volume:.14,type:'triangle'},error:{frequency:180,end:115,duration:.18,volume:.10,type:'square'},
 arrow:{frequency:700,end:250,duration:.09,volume:.08,type:'sawtooth'},stone:{frequency:145,end:62,duration:.22,volume:.16,type:'triangle'},
 magic:{frequency:420,end:880,duration:.20,volume:.10,type:'sine'},impact:{frequency:150,end:55,duration:.11,volume:.10,type:'triangle'},
 coin:{frequency:900,end:1250,duration:.11,volume:.08,type:'sine'},wave:{frequency:175,end:260,duration:.35,volume:.12,type:'sawtooth'},
 hurt:{frequency:170,end:75,duration:.25,volume:.14,type:'sawtooth'},victory:{frequency:440,end:880,duration:.55,volume:.14,type:'triangle'},
 defeat:{frequency:240,end:90,duration:.60,volume:.12,type:'sawtooth'},select:{frequency:520,end:620,duration:.045,volume:.05,type:'sine'},
};
export function clampVolume(value:number):number { return Number.isFinite(value)?Math.max(0,Math.min(1,value)):0; }
export class GameAudio {
  constructor(private readonly createContext:()=>AudioContext=()=>new AudioContext()) {}
  private context:AudioContext|undefined;
  private master:GainNode|undefined;
  private muted=false;
  private volume=.35;
  private nextNote=0;
  private note=0;
  private lastPlayed=new Map<SoundName,number>();
  async unlock():Promise<boolean> {
    try { if(!this.context){this.context=this.createContext();this.master=this.context.createGain();this.master.gain.value=this.muted?0:this.volume;this.master.connect(this.context.destination);}if(this.context.state==='suspended')await this.context.resume();return this.context.state==='running'; } catch {return false;}
  }
  setMuted(muted:boolean):void {this.muted=muted;this.applyVolume();}
  isMuted():boolean{return this.muted;}
  setVolume(volume:number):void {this.volume=clampVolume(volume);this.applyVolume();}
  private applyVolume():void {if(this.context&&this.master)this.master.gain.setTargetAtTime(this.muted?0:this.volume,this.context.currentTime,.02);}
  play(name:SoundName):void {
    const ctx=this.context,master=this.master;if(!ctx||!master||ctx.state!=='running'||this.muted)return;
    const now=ctx.currentTime,previous=this.lastPlayed.get(name)??-Infinity;if(now-previous<.045)return;this.lastPlayed.set(name,now);
    const preset=soundPresets[name];const oscillator=ctx.createOscillator(),gain=ctx.createGain();oscillator.type=preset.type;
    oscillator.frequency.setValueAtTime(preset.frequency,now);oscillator.frequency.exponentialRampToValueAtTime(preset.end,now+preset.duration);
    gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(preset.volume,now+.012);gain.gain.exponentialRampToValueAtTime(.0001,now+preset.duration);
    oscillator.connect(gain);gain.connect(master);oscillator.start(now);oscillator.stop(now+preset.duration+.01);oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
  }
  update(musicActive:boolean):void {
    const ctx=this.context,master=this.master;if(!ctx||!master||ctx.state!=='running'||this.muted||!musicActive)return;
    const now=ctx.currentTime;if(now<this.nextNote)return;this.nextNote=now+1.6;
    const notes=[110,130.81,164.81,146.83,110,130.81,98,123.47],freq=notes[this.note++%notes.length]!;
    const osc=ctx.createOscillator(),gain=ctx.createGain();osc.type='sine';osc.frequency.value=freq;gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.035,now+.35);gain.gain.exponentialRampToValueAtTime(.0001,now+1.55);osc.connect(gain);gain.connect(master);osc.start(now);osc.stop(now+1.6);osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }
}
