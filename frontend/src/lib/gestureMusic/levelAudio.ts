import { practiceInput } from "../practiceAudio";
import { outputLatency } from "../teaching/metronome";
import { levelBeatAt, musicEndBeat, type ConductingLevel, type LevelVoice } from "./levelChart";

const sampleUrl = new URL("./forest-instruments.wav", import.meta.url);
const chords = [[50, 57], [47, 54], [43, 50], [45, 52]];

export class LevelAudio {
  private context: AudioContext | null = null;
  private readonly buffers = new Map<string, Promise<AudioBuffer>>();
  private loading = new AbortController();
  private sources = new Set<AudioScheduledSourceNode>();
  private tracks: GainNode | null = null;
  private samples: AudioBuffer | null = null;
  private zero = 0;
  private beatSeconds = 1;
  private deviceLatency = 0;
  private volume = 0.60;
  private dynamicsAnchor: { kind: "crescendo" | "diminuendo"; volume: number } | null = null;

  get recordingContext() { return this.context; }

  async prepare(level: ConductingLevel): Promise<AudioBuffer> {
    const Constructor = window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) throw new Error("当前浏览器无法播放关卡音乐。");
    const ctx = this.context ??= new Constructor({ latencyHint: "interactive" });
    const resumed = ctx.state === "running" ? Promise.resolve() : ctx.resume();
    const url = level.recording?.url ?? sampleUrl.href;
    let request = this.buffers.get(url);
    if (!request) {
      request = fetch(url, { signal: this.loading.signal }).then((response) => {
        if (!response.ok) throw new Error("关卡音乐未加载，请重试。");
        return response.arrayBuffer();
      }).then((data) => ctx.decodeAudioData(data)).catch((error) => {
        if (this.buffers.get(url) === request) this.buffers.delete(url);
        throw error;
      });
      this.buffers.set(url, request);
    }
    const [, buffer] = await Promise.all([resumed, request]);
    return buffer;
  }

  start(level: ConductingLevel, bpm: number, buffer: AudioBuffer, fromBeat = 0): void {
    this.stop();
    const ctx = this.context;
    if (!ctx) return;
    this.beatSeconds = 60 / bpm;
    this.deviceLatency = outputLatency(ctx);
    this.zero = ctx.currentTime + 0.10 + (level.meter - fromBeat) * this.beatSeconds;
    const mix = ctx.createGain();
    mix.gain.value = level.recording ? 0.78 : 0.60;
    mix.connect(practiceInput(ctx));
    this.tracks = mix;
    this.volume = mix.gain.value;
    this.dynamicsAnchor = null;

    for (let b = fromBeat - level.meter; b < fromBeat; b++) {
      this.click(this.at(b), b === fromBeat - level.meter, 0.15);
    }
    if (level.recording) {
      const { offset, bpm: original } = level.recording;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = bpm / original;
      // The final fade must not override the gain controlled by the left hand.
      const fade = ctx.createGain();
      source.connect(fade);
      fade.connect(mix);
      this.track(source, () => fade.disconnect());
      source.start(this.at(fromBeat), offset + fromBeat * 60 / original);
      const end = this.at(level.totalBeats - 0.10);
      fade.gain.setValueAtTime(1, end - 0.10);
      fade.gain.linearRampToValueAtTime(0, end);
      source.stop(end);
      return;
    }

    this.samples = buffer;
    const phraseEnd = musicEndBeat(level);
    for (let b = fromBeat; b < phraseEnd; b++) {
      const [root, fifth] = chords[Math.floor(b / level.meter) % chords.length];
      const down = b % level.meter === 0;
      if (level.id === "patterns") this.click(this.at(b), down, 0.085);
      if (level.id === "rehearsal" && b >= phraseEnd - 2) break;
      this.note(this.at(b), down ? root : fifth, this.beatSeconds * 0.90, 0.35, "bass");
      if (down) this.note(this.at(b), root + 12, this.beatSeconds * (level.meter - 0.09), 0.12, "woodwind");
    }
    if (level.id === "rehearsal") {
      this.note(this.at(phraseEnd - 2), 50, this.beatSeconds * 2.55, 0.38, "bass");
      this.note(this.at(phraseEnd - 2), 62, this.beatSeconds * 2.55, 0.18, "woodwind");
    }
  }

  beat(latency: number, frameAgeMs = 0) {
    const ctx = this.context;
    if (!ctx) return 0;
    this.deviceLatency = outputLatency(ctx, this.deviceLatency);
    return levelBeatAt(ctx.currentTime - this.zero, this.beatSeconds,
      latency + this.deviceLatency * 1000, frameAgeMs);
  }

  async pause(): Promise<void> {
    if (this.context?.state === "running") await this.context.suspend();
  }

  async resume(): Promise<void> {
    if (this.context?.state === "suspended") await this.context.resume();
  }

  dynamics(kind: "crescendo" | "diminuendo", progress: number): void {
    // A late frame of the left-hand diminuendo must not undo the right-hand cutoff.
    if (this.volume === 0) return;
    if (this.dynamicsAnchor?.kind !== kind) this.dynamicsAnchor = { kind, volume: this.volume };
    const from = this.dynamicsAnchor.volume;
    const target = kind === "crescendo" ? 1 : 0.38;
    this.setVolume(from + (target - from) * progress);
  }

  private setVolume(volume: number): void {
    const ctx = this.context;
    if (!this.tracks || !ctx || Math.abs(volume - this.volume) < 0.01) return;
    this.volume = volume;
    this.tracks.gain.setTargetAtTime(volume, ctx.currentTime, 0.045);
  }

  enter(voice: LevelVoice): void {
    const ctx = this.context;
    if (!ctx) return;
    const melody = voice === "woodwind" ? [74, 76, 78, 81] : [62, 57, 59, 62];
    melody.forEach((pitch, i) => this.note(ctx.currentTime + i * 0.48 * this.beatSeconds, pitch,
      this.beatSeconds * (i === 3 ? 0.94 : 0.42), voice === "woodwind" ? 0.55 : 0.25, voice));
  }

  release(): void {
    this.setVolume(0);
  }

  hit(): void {
    const ctx = this.context;
    if (ctx?.state === "running") this.click(ctx.currentTime, true, 0.12, true);
  }

  private at(beat: number) {
    return this.zero + beat * this.beatSeconds;
  }

  private track(node: AudioScheduledSourceNode, cleanup?: () => void): void {
    this.sources.add(node);
    node.onended = () => {
      this.sources.delete(node);
      node.disconnect();
      cleanup?.();
    };
  }

  private click(at: number, accent: boolean, level: number, confirm = false): void {
    const ctx = this.context;
    if (!ctx) return;
    const tone = ctx.createOscillator();
    tone.frequency.value = accent ? 1220 : 780;
    if (confirm) tone.frequency.exponentialRampToValueAtTime(1515, at + 0.035);
    const gain = this.envelope(at, 0.055, level, practiceInput(ctx));
    tone.connect(gain);
    this.track(tone, () => gain.disconnect());
    tone.start(at);
    tone.stop(at + 0.056);
  }

  private envelope(at: number, duration: number, level: number, target: AudioNode): GainNode {
    const gain = this.context!.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.008);
    gain.gain.setValueAtTime(level, at + Math.max(0.009, duration - 0.048));
    gain.gain.linearRampToValueAtTime(0, at + duration);
    gain.connect(target);
    return gain;
  }

  private note(at: number, pitch: number, length: number, level: number, voice: LevelVoice | "bass"): void {
    const ctx = this.context;
    if (!ctx || !this.tracks) return;
    if (voice === "brass") {
      const tone = ctx.createOscillator();
      tone.type = "triangle";
      tone.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
      const gain = this.envelope(at, length, level, this.tracks);
      tone.connect(gain);
      this.track(tone, () => gain.disconnect());
      tone.start(at);
      tone.stop(at + length);
      return;
    }
    if (!this.samples) return;
    const isWind = voice === "woodwind";
    const source = ctx.createBufferSource();
    source.buffer = this.samples;
    source.playbackRate.value = 2 ** ((pitch - (isWind ? 74 : 50)) / 12);
    const duration = Math.min(length, 2.97 / source.playbackRate.value);
    const gain = this.envelope(at, duration, level, this.tracks);
    source.connect(gain);
    this.track(source, () => gain.disconnect());
    source.start(at, isWind ? 3 : 0);
    source.stop(at + duration);
  }

  stop(): void {
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
    this.tracks?.disconnect();
    this.tracks = null;
  }

  close(): void {
    this.stop();
    this.buffers.clear();
    this.loading.abort();
    this.loading = new AbortController();
    const ctx = this.context;
    this.context = null;
    if (ctx) void ctx.close().catch(() => {});
  }
}
