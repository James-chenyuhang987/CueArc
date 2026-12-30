import { playbackOutput } from "./volume";

/** The recorder taps the mix before the listener's volume control. */
const outputs = new WeakMap<AudioContext, GainNode>();
const inputs = new WeakMap<AudioContext, GainNode>();

function practiceOutput(ctx: AudioContext) {
  let output = outputs.get(ctx);
  if (!output) {
    output = ctx.createGain();
    output.connect(playbackOutput(ctx));
    outputs.set(ctx, output);
  }
  return output;
}

export function practiceInput(ctx: AudioContext) {
  let input = inputs.get(ctx);
  if (!input) {
    input = ctx.createGain();
    input.connect(practiceOutput(ctx));
    inputs.set(ctx, input);
  }
  return input;
}

/** Drop scheduled demo notes on pause/replay without replacing the recording track. */
export function resetPracticeInput(ctx: AudioContext) {
  inputs.get(ctx)?.disconnect();
  inputs.delete(ctx);
}

export function capturePracticeAudio(ctx: AudioContext, latency: number) {
  const output = practiceOutput(ctx);
  // The recording branch receives rendered audio before it reaches the
  // speakers. Delay only this copy to match what the conductor heard.
  const delay = ctx.createDelay();
  delay.delayTime.value = Math.min(1, Math.max(0, latency));
  const destination = ctx.createMediaStreamDestination();
  const track = destination.stream.getAudioTracks()[0];
  const release = () => {
    delay.disconnect();
    track?.stop();
    try { output.disconnect(delay); } catch { /* Already detached. */ }
  };
  try {
    if (!track || track.readyState !== "live") throw new Error("无法录制伴奏");
    output.connect(delay).connect(destination);
    return { track, release };
  } catch (error) {
    release();
    throw error;
  }
}
