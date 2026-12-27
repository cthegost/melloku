import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { GameAudio, clampVolume, soundPresets } from '../examples/tower-defense/audio';
import { elapsedGameTime } from '../examples/tower-defense/game-clock';

test('audio volume is bounded and invalid values are silent',()=>{
  assert.equal(clampVolume(-1),0);assert.equal(clampVolume(2),1);
  assert.equal(clampVolume(.35),.35);assert.equal(clampVolume(NaN),0);
});
test('sound cues use valid frequencies and finite durations',()=>{
  for(const cue of Object.values(soundPresets)){
    assert.ok(cue.frequency>0&&cue.end>0&&cue.duration>.012&&cue.duration<=1);
    assert.ok(cue.volume>0&&cue.volume<=1);
  }
});
test('audio stays silent before unlocking and when muted',async()=>{
  let starts=0;
  const param={value:0,setValueAtTime(){},exponentialRampToValueAtTime(){},setTargetAtTime(){}};
  const gain=()=>({gain:param,connect(){},disconnect(){}});
  const context={state:'running',currentTime:1,destination:{},createGain:gain,createOscillator:()=>({type:'sine',frequency:param,connect(){},disconnect(){},start(){starts++;},stop(){},onended:null})} as unknown as AudioContext;
  const audio=new GameAudio(()=>context);
  audio.play('arrow');assert.equal(starts,0);
  assert.equal(await audio.unlock(),true);audio.play('arrow');assert.equal(starts,1);
  audio.setMuted(true);audio.play('magic');audio.update(true);assert.equal(starts,1);
  audio.setMuted(false);audio.play('magic');audio.update(true);assert.equal(starts,3);
});
test('pause freezes simulation and double speed advances twice as fast',()=>{
  assert.equal(elapsedGameTime(20,true,1),0);
  assert.equal(elapsedGameTime(20,false,1),20);
  assert.equal(elapsedGameTime(20,false,2),40);
  assert.equal(elapsedGameTime(1000,false,2),200);
});
