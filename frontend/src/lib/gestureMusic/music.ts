export interface MusicBar {
  meter: 2 | 3 | 4;
  bpm: number;
  amplitude: number;
  harmony: boolean;
}

// 三个原音各占三秒，取自项目随附的 FluidR3_GM。WAV 的 ICOP 字段附有原许可。
const sampleUrl = new URL("./forest-instruments.wav", import.meta.url);
const ROOTS = { 2: 50, 3: 74, 4: 69 } as const;
type Note = readonly [atBeat: number, pitch: number, beats: number];

// 「林间清晨」的三个原创动机均用 D 大调，可以按任意小节顺序接奏。
const MELODIES: Record<MusicBar["meter"], readonly Note[]> = {
  2: [[0, 50, 0.74], [1, 57, 0.38], [1.5, 54, 0.43]],
  3: [[0, 74, 0.47], [0.5, 76, 0.45], [1, 78, 0.68], [1.75, 81, 0.21], [2, 78, 0.92]],
  4: [[0, 69, 1.4], [1.5, 71, 0.46], [2, 73, 0.46], [2.5, 74, 1.44]],
};

const HARMONIES: Record<MusicBar["meter"], readonly Note[]> = {
  2: [[0, 62, 0.9], [1, 66, 0.92]],
  3: [[0, 50, 1.45], [1.5, 57, 1.4]],
  4: [[0, 50, 1.4], [1.5, 55, 0.9], [2.5, 57, 0.45], [3, 50, 0.95]],
};

export class GestureMusicPlayer {
  private context: AudioContext | null = null;
  private samples: Promise<AudioBuffer> | null = null;
  private readonly loading = new AbortController();
  private scheduling = Promise.resolve();
  private generation = 0;
  private nextBarAt = 0;
  private voices = new Set<AudioScheduledSourceNode>();
  private cues: { at: number; callback: () => void }[] = [];

  private async prepare() {
    if (this.loading.signal.aborted) throw new Error("播放器已关闭");
    const ctx = this.context ??= new AudioContext();
    const resumed = ctx.state === "running" ? Promise.resolve() : ctx.resume();
    if (!this.samples) {
      this.samples = fetch(sampleUrl, { signal: this.loading.signal })
        .then((response) => {
          if (!response.ok) throw new Error("乐器音色加载失败，请再试一次");
          return response.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data))
        .catch((error) => {
          this.samples = null;
          throw error;
        });
    }
    const [, samples] = await Promise.all([resumed, this.samples]);
    return { ctx, samples };
  }

  /** 在点击或第一次按下画板时调用，以解锁声音。 */
  async prime(): Promise<void> {
    await this.prepare();
  }

  enqueue(bar: MusicBar, onStart: () => void, onEnd: () => void): Promise<void> {
    const generation = this.generation;
    const scheduled = Promise.all([this.prepare(), this.scheduling]).then(([{ ctx, samples }]) => {
      if (generation !== this.generation) return;
      const beatSeconds = 60 / Math.min(168, Math.max(48, bar.bpm));
      const volume = 0.26 + 0.50 * Math.min(1, Math.max(0, bar.amplitude));
      const start = Math.max(ctx.currentTime + 0.025, this.nextBarAt);
      const end = start + beatSeconds * bar.meter;
      const playNotes = (score: readonly Note[], voice: MusicBar["meter"], level: number) => {
        const offset = (voice - 2) * 3;
        for (const [atBeat, pitch, beats] of score) {
          const at = start + atBeat * beatSeconds;
          const source = ctx.createBufferSource();
          source.buffer = samples;
          const rate = 2 ** ((pitch - ROOTS[voice]) / 12);
          source.playbackRate.value = rate;
          const duration = Math.min(beats * beatSeconds, 2.98 / rate);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, at);
          gain.gain.linearRampToValueAtTime(level, at + Math.min(0.01, duration / 5));
          const release = Math.min(0.09, duration / 3);
          gain.gain.setValueAtTime(level, at + duration - release);
          gain.gain.linearRampToValueAtTime(0, at + duration);
          source.connect(gain).connect(ctx.destination);
          this.track(source, () => gain.disconnect());
          source.start(at, offset);
          source.stop(at + duration);
        }
      };
      playNotes(MELODIES[bar.meter], bar.meter, volume);
      if (bar.harmony) playNotes(HARMONIES[bar.meter], bar.meter === 2 ? 4 : 2, volume * 0.40);
      this.marker(ctx, start, generation, onStart);
      this.marker(ctx, end, generation, onEnd);
      this.nextBarAt = end;
    });
    this.scheduling = scheduled.catch(() => {});
    return scheduled;
  }

  private track(node: AudioScheduledSourceNode, ended: () => void): void {
    this.voices.add(node);
    node.onended = () => {
      this.voices.delete(node);
      node.disconnect();
      ended();
    };
  }

  // 无声节点让界面回调也使用音频时钟；切到后台或暂停 AudioContext 后仍跟声音同步。
  private marker(ctx: AudioContext, at: number, generation: number, callback: () => void): void {
    // 相邻小节在同一采样时刻交接。合用一个节点，保证先结束上一句再点亮下一句。
    const sameTime = this.cues[this.cues.length - 1]?.at === at;
    this.cues.push({ at, callback });
    if (sameTime) return;
    const marker = ctx.createConstantSource();
    marker.offset.value = 0;
    marker.connect(ctx.destination);
    this.track(marker, () => {
      while (generation === this.generation && this.cues.length && this.cues[0].at <= at) {
        this.cues.shift()!.callback();
      }
    });
    marker.start(at);
    marker.stop(at + 0.001);
  }

  stop(): void {
    this.generation++;
    this.scheduling = Promise.resolve();
    this.nextBarAt = 0;
    this.cues = [];
    for (const node of this.voices) {
      node.stop();
      node.disconnect();
    }
    this.voices.clear();
  }

  dispose(): void {
    this.stop();
    this.loading.abort();
    if (this.context) void this.context.close();
    this.context = null;
    this.samples = null;
  }
}
