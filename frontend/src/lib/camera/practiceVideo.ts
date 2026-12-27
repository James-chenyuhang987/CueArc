import { create } from "zustand";

export interface PracticeClip {
  title: string;
  video: Blob;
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

export class PracticeVideo {
  private recorder?: MediaRecorder;
  private finishing = false;
  private timer?: number;

  constructor(private readonly title: string, track?: MediaStreamTrack, manual = false) {
    if (!manual && !usePracticeVideo.getState().enabled) return;
    try {
      if (!track || track.readyState !== "live") { this.fail(); return; }
      // Let the browser choose its own supported container. Only the video
      // track is borrowed, and the camera owner remains responsible for it.
      const recorder = new MediaRecorder(new MediaStream([track]), { videoBitsPerSecond: 1_500_000 });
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
        update({ status: "idle", clip: { title: this.title, video } });
      };
      recorder.start();
      update({ status: "recording" });
    } catch {
      this.fail();
    }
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

export function beginPracticeVideo(title: string, track?: MediaStreamTrack, manual = false) {
  current?.cancel();
  current = new PracticeVideo(title, track, manual);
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
