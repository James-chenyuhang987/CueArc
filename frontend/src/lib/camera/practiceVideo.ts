import { create } from "zustand";
import { capturePracticeAudio } from "../practiceAudio";
import { outputLatency } from "../teaching/metronome";

export interface PracticeClip {
  title: string;
  video: Blob;
  audioUnavailable: boolean;
}

type VideoState = {
  enabled: boolean;
  clip: PracticeClip | null;
  status: "idle" | "recording" | "paused" | "finishing" | "failed";
};

// Shared by lessons and levels for this page lifetime only. Never persist video
// in preferences, the project store or an API payload.
export const usePracticeVideo = create<VideoState>(() => ({
  enabled: true, clip: null, status: "idle",
}));

const update = usePracticeVideo.setState;

// Chromium buffers several frames of audio per Opus packet. PCM keeps the
// attack of each beat closer to the camera timestamp, including after resume.
const PCM_VIDEO = "video/webm;codecs=vp8,pcm";

function startEncoder(stream: MediaStream, mimeType?: string) {
  const recorder = new MediaRecorder(stream, { videoBitsPerSecond: 1_500_000, mimeType });
  recorder.start();
  return recorder;
}

type RecordingOptions = {
  context?: AudioContext | null;
  calibrationMs?: number;
  manual?: boolean;
};

export class PracticeVideo {
  private audio?: ReturnType<typeof capturePracticeAudio>;
  private recorder?: MediaRecorder;
  private finishing = false;
  private timer?: number;

  constructor(private readonly title: string, track?: MediaStreamTrack, options: RecordingOptions = {}) {
    if (!options.manual && !usePracticeVideo.getState().enabled) return;
    try {
      if (!track || track.kind !== "video" || track.readyState !== "live") { this.fail(); return; }
      // Only borrow the camera's video. The sole audio source is our Web Audio graph.
      const context = options.context;
      if (context) {
        try {
          // Use the same device delay and saved correction as this round's beat grid.
          const delay = outputLatency(context) + (options.calibrationMs ?? 0) / 1000;
          this.audio = capturePracticeAudio(context, delay);
        } catch { /* Some browsers support video recording only. */ }
      }
      try {
        this.start(track);
      } catch (error) {
        if (!this.audio) throw error;
        // A browser may expose a destination but reject the combined codec.
        this.dispose();
        this.start(track);
      }
      update({ status: "recording" });
    } catch {
      this.fail();
    }
  }

  private start(track: MediaStreamTrack) {
    const audioUnavailable = !this.audio;
    const stream = new MediaStream(this.audio ? [track, this.audio.track] : [track]);
    let recorder: MediaRecorder | undefined;
    if (this.audio && MediaRecorder.isTypeSupported?.(PCM_VIDEO)) {
      try {
        recorder = startEncoder(stream, PCM_VIDEO);
      } catch { /* Retry the same two tracks with the browser's default codec. */ }
    }
    recorder ??= startEncoder(stream);
    this.recorder = recorder;
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => this.fail();
    recorder.onstop = () => {
      if (!this.finishing || !chunks.length) return this.fail();
      const video = new Blob(chunks, { type: chunks[0].type || recorder.mimeType });
      this.dispose();
      update({ status: "idle", clip: { title: this.title, video, audioUnavailable } });
    };
  }

  pause() {
    if (this.recorder?.state !== "recording") return;
    try {
      this.recorder.pause();
      update({ status: "paused" });
    } catch { this.fail(); }
  }

  resume() {
    if (this.recorder?.state !== "paused") return;
    try {
      this.recorder.resume();
      update({ status: "recording" });
    } catch { this.fail(); }
  }

  finish() {
    if (this.finishing) return;
    this.finishing = true;
    // Never present an older round as the one just completed, even on failure.
    update({ clip: null });
    if (!this.recorder) return;
    update({ status: "finishing" });
    try {
      this.recorder.stop();
      this.timer = window.setTimeout(() => this.fail(), 5000);
    } catch { this.fail(); }
  }

  cancel() {
    this.dispose();
    update({ status: "idle" });
  }

  private fail() {
    this.dispose();
    update({ status: "failed" });
  }

  private dispose() {
    window.clearTimeout(this.timer);
    this.audio?.release();
    this.audio = undefined;
    const recorder = this.recorder;
    this.recorder = undefined;
    if (!recorder) return;
    recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch { /* Camera already disconnected. */ }
  }
}

let current: PracticeVideo | undefined;

export function beginPracticeVideo(title: string, track?: MediaStreamTrack, options: RecordingOptions = {}) {
  current?.cancel();
  current = new PracticeVideo(title, track, options);
  return current;
}

export function clearPracticeVideo(enabled = usePracticeVideo.getState().enabled) {
  current?.cancel();
  current = undefined;
  update({ clip: null, enabled, status: "idle" });
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => clearPracticeVideo());
}
