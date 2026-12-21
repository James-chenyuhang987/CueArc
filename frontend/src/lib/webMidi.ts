import type { ProjectScore } from "./api";

type Event = { tick: number; bytes: number[] };
const PPQ = 960;
function vlq(value: number) {
  const bytes = [value & 127];
  for (let n = value >>> 7; n > 0; n >>>= 7) bytes.unshift(128 | (n & 127));
  return bytes;
}

function track(events: Event[], end: number) {
  let cursor = 0;
  const body: number[] = [];
  // 同一 tick 先结束旧音，避免同音高的连续两拍互相截断。
  events.sort((a, b) => a.tick - b.tick || (a.bytes[0] >> 4) - (b.bytes[0] >> 4));
  for (const { tick, bytes } of events) {
    body.push(...vlq(tick - cursor), ...bytes);
    cursor = tick;
  }
  body.push(...vlq(Math.max(0, end - cursor)), 0xff, 0x2f, 0);
  const n = body.length;
  return new Uint8Array([77, 84, 114, 107, n >>> 24, n >>> 16, n >>> 8, n, ...body]);
}

/** MIDI 格式 1。速度按四分音符计算，换拍可落在小节中途。每件乐器独立一轨。 */
export function scoreMidi(score: ProjectScore) {
  const bp = score.blueprint;
  if (!bp?.bar_grid) throw new Error("缺少小节时间表。");
  const ticks = (quarter: number) => Math.round(quarter * PPQ);
  const end = ticks(bp.exact_duration * bp.bpm / 60);
  const tempo = Math.round(60_000_000 / bp.bpm);
  const meta: Event[] = [{ tick: 0, bytes: [0xff, 0x51, 3, tempo >>> 16, tempo >>> 8, tempo] }];
  for (const { at, time_signature } of [{ at: 0, time_signature: bp.time_signature }, ...(bp.meter_changes ?? [])]) {
    const [n, d] = time_signature.split("/").map(Number);
    meta.push({ tick: ticks(at * bp.bpm / 60), bytes: [0xff, 0x58, 4, n, Math.log2(d), 24, 8] });
  }
  const count = 1 + score.parts.length;
  const header = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, count >> 8, count, PPQ >> 8, PPQ]);
  const programs = new Map<number, number>();
  const parts = score.parts.map(part => {
    // GM 的第十通道留给打击乐，同音色的重复声部共享通道。
    if (!programs.has(part.gm_program) && part.channel !== 9)
      programs.set(part.gm_program, programs.size >= 9 ? programs.size + 1 : programs.size);
    const ch = part.channel === 9 ? 9 : programs.get(part.gm_program)!;
    const name = Array.from(new TextEncoder().encode(part.library_key));
    const events: Event[] = [{ tick: 0, bytes: [0xff, 3, ...vlq(name.length), ...name] }];
    if (ch !== 9) events.push({ tick: 0, bytes: [0xc0 + ch, part.gm_program] });
    for (const [bar, beat, length, pitch, velocity] of part.notes) {
      const row = bp.bar_grid![bar - 1];
      const quarter = row.start_q + (beat - 1) * 4 / row.beat_unit;
      const start = ticks(quarter);
      if (start >= end) continue;
      const stop = Math.min(end, Math.max(start + 1, ticks(quarter + length * 4 / row.beat_unit)));
      events.push({ tick: start, bytes: [0x90 + ch, pitch, Math.max(1, velocity)] },
        { tick: stop, bytes: [0x80 + ch, pitch, 0] });
    }
    return track(events, end);
  });
  return new Blob([header, track(meta, end), ...parts], { type: "audio/midi" });
}

export function downloadScore(score: ProjectScore, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(scoreMidi(score));
  link.download = (name || "CueArc") + ".mid";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
