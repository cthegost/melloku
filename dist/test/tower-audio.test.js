"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const audio_1 = require("../examples/tower-defense/audio");
const game_clock_1 = require("../examples/tower-defense/game-clock");
(0, node_test_1.test)('audio volume is bounded and invalid values are silent', () => {
    node_assert_1.strict.equal((0, audio_1.clampVolume)(-1), 0);
    node_assert_1.strict.equal((0, audio_1.clampVolume)(2), 1);
    node_assert_1.strict.equal((0, audio_1.clampVolume)(.35), .35);
    node_assert_1.strict.equal((0, audio_1.clampVolume)(NaN), 0);
});
(0, node_test_1.test)('sound cues use valid frequencies and finite durations', () => {
    for (const cue of Object.values(audio_1.soundPresets)) {
        node_assert_1.strict.ok(cue.frequency > 0 && cue.end > 0 && cue.duration > .012 && cue.duration <= 1);
        node_assert_1.strict.ok(cue.volume > 0 && cue.volume <= 1);
    }
});
(0, node_test_1.test)('audio stays silent before unlocking and when muted', async () => {
    let starts = 0;
    const param = { value: 0, setValueAtTime() { }, exponentialRampToValueAtTime() { }, setTargetAtTime() { } };
    const gain = () => ({ gain: param, connect() { }, disconnect() { } });
    const context = { state: 'running', currentTime: 1, destination: {}, createGain: gain, createOscillator: () => ({ type: 'sine', frequency: param, connect() { }, disconnect() { }, start() { starts++; }, stop() { }, onended: null }) };
    const audio = new audio_1.GameAudio(() => context);
    audio.play('arrow');
    node_assert_1.strict.equal(starts, 0);
    node_assert_1.strict.equal(await audio.unlock(), true);
    audio.play('arrow');
    node_assert_1.strict.equal(starts, 1);
    audio.setMuted(true);
    audio.play('magic');
    audio.update(true);
    node_assert_1.strict.equal(starts, 1);
    audio.setMuted(false);
    audio.play('magic');
    audio.update(true);
    node_assert_1.strict.equal(starts, 3);
});
(0, node_test_1.test)('pause freezes simulation and double speed advances twice as fast', () => {
    node_assert_1.strict.equal((0, game_clock_1.elapsedGameTime)(20, true, 1), 0);
    node_assert_1.strict.equal((0, game_clock_1.elapsedGameTime)(20, false, 1), 20);
    node_assert_1.strict.equal((0, game_clock_1.elapsedGameTime)(20, false, 2), 40);
    node_assert_1.strict.equal((0, game_clock_1.elapsedGameTime)(1000, false, 2), 200);
});
