import { practiceInput } from "../practiceAudio";
/**
 * 跟练中的弦乐声部。和伴奏共用时钟与音频上下文，音量、收束由左手实时控制。
 * 两小节一句，取 Bm → G、D → A（尾句 D → D）共有的音，跨小节无需重新起音。
 */
export class ExpressionVoice {
  private readonly bow: OscillatorNode;
  private readonly vibrato: OscillatorNode;
  private readonly depth: GainNode;
  private readonly volume: GainNode;
  private lastLevel = 0;
  private lastUpdate = 0;

  constructor(private readonly context: AudioContext) {
    this.volume = context.createGain();
    this.volume.gain.value = 0;
    this.volume.connect(practiceInput(context));
    this.bow = context.createOscillator();
    const harmonics = new Float32Array([0, 1, .6, .32, .22, .13, .08, .05, .02]);
    this.bow.setPeriodicWave(context.createPeriodicWave(new Float32Array(harmonics.length), harmonics));
    this.bow.connect(this.volume);
    this.vibrato = context.createOscillator();
    this.vibrato.frequency.value = 5.3;
    this.depth = context.createGain();
    this.depth.gain.value = 7;
    this.vibrato.connect(this.depth).connect(this.bow.detune);
    this.vibrato.start();
    this.bow.start();
  }

  play(phrase: number, level: number) {
    const at = this.context.currentTime;
    this.bow.frequency.setTargetAtTime(phrase % 2 === 0 ? 493.88 : 440, at, .008);
    this.level(level);
  }

  level(value: number) {
    if (!value && !this.lastLevel) return;
    const volume = this.volume.gain;
    const now = this.context.currentTime;
    if (value && now - this.lastUpdate < .16 && Math.abs(this.lastLevel - value) < .015) return;
    this.lastLevel = value;
    this.lastUpdate = now;
    volume.cancelScheduledValues(now);
    volume.setTargetAtTime(value * .19, now, value ? .024 : .012);
    // 视频流整段停住时，即使没有新手势帧也自动淡出。
    if (value) volume.setTargetAtTime(0, now + .46, .06);
  }

  stop() {
    this.bow.stop();
    this.vibrato.stop();
    this.bow.disconnect();
    this.vibrato.disconnect();
    this.depth.disconnect();
    this.volume.disconnect();
  }
}
