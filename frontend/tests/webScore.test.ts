import assert from "node:assert/strict";
import test from "node:test";
import type { Instrument, MusicFormation, Project } from "../src/lib/api";
import { createMeterTimeline, METER_OPTIONS } from "../src/lib/meter";
import { renderWebTrack, webProjectScore } from "../src/lib/webScore";
import instruments from "../src/lib/webInstruments.json";
import { looksLikeWav } from "../src/lib/wavDecode";

function part(library_key: string, role: Instrument["role"]): Instrument {
  return { id: library_key, family: "", display_name: library_key, library_key, role, current_take_id: null, takes: [] };
}

function project(seconds = 48): Project {
  return {
    project_id: "test", name: "变拍练习", created_at: "", style_description: "",
    key: "G major", time_signature: "4/4", meter_changes: [{ at: 10, time_signature: "3/4" }],
    bpm: 76, segment_duration: 16, total_duration: seconds,
    instruments: [part("violin", "melody"), part("cello", "bass"), part("percussion", "rhythm")],
  };
}

test("网页版编曲与指挥逐拍一致，半小节换拍后每轨同一时刻起拍", () => {
  for (const seconds of [16, 48, 120, 180]) {
    const p = project(seconds);
    const { blueprint, parts } = webProjectScore(p);
    assert.equal(blueprint?.exact_duration, seconds);
    const grid = blueprint!.bar_grid!;
    const start = ([bar, beat]: number[]) => {
      const b = grid[bar - 1];
      return (b.start_q + (beat - 1) * 4 / b.beat_unit) * 60 / p.bpm;
    };
    for (const { notes } of parts) {
      assert.ok(notes.some(n => Math.abs(start(n) - 10) < 1e-8 && n[1] === 1));
      for (const n of notes) {
        assert.ok(n.every(Number.isFinite));
        assert.ok(n[2] > 0 && n[4] > 0 && n[4] <= 127);
        const row = grid[n[0] - 1];
        assert.ok(row.start_q + (n[1] - 1 + n[2]) * 4 / row.beat_unit <= row.end_q + 1e-8);
      }
    }
    const guide = createMeterTimeline(p.bpm, p.time_signature, p.meter_changes, seconds, "once");
    const strikes = parts[2].notes.map(start);
    const pulses = guide.pulses.filter(t => t.gradeable);
    assert.equal(strikes.length, pulses.length);
    assert.ok(strikes.every((at, i) => Math.abs(pulses[i].at - at) < 1e-8));
    assert.deepEqual(webProjectScore({ ...p, instruments: [...p.instruments].reverse() }).parts.reverse(), parts);
  }
});

test("网页版全拍号及慢速长音不越过相邻采样，终止式回到主音", () => {
  const instrumentsList = Object.keys(instruments).map(k => part(k, "melody"));
  for (const [i, time_signature] of METER_OPTIONS.entries()) {
    const p = { ...project(48), bpm: i % 2 ? 20 : 300, key: "Bb minor", time_signature, instruments: instrumentsList };
    const score = webProjectScore({ ...p, meter_changes: [{ at: 12.4, time_signature: "7/8" }] });
    const grid = score.blueprint!.bar_grid!;
    for (const { library_key, notes } of score.parts) {
      const { pitches } = instruments[library_key as keyof typeof instruments];
      for (const [bar, , length, pitch] of notes) {
        assert.ok(pitches.some(anchor => Math.abs(pitch - anchor) <= 2));
        assert.ok(length * 4 / grid[bar - 1].beat_unit * 60 / p.bpm <= 1.600001);
      }
    }
    assert.equal(score.parts.find(part => part.library_key === "violin")!.notes.at(-1)![3] % 12, 10);
  }
});

test("静音段没有音符，渐强与重拍进入谱面，全静音给出明确提示", async () => {
  const p = { ...project(16), bpm: 120, meter_changes: [] };
  p.formation = { instruments: [], sections: [
    { duration: 8, intensity: .3, shape: "flat" },
    { duration: 8, intensity: 1, shape: "rise" },
  ] } as unknown as MusicFormation;
  p.instruments[0].participation = [0, 1];
  p.instruments[1].participation = [0, 0];
  const { parts } = webProjectScore(p);
  assert.ok(parts[0].notes.every(([bar]) => bar >= 5));
  assert.equal(parts[1].notes.length, 0);
  assert.ok(parts[2].notes[0][4] > parts[2].notes[1][4]);
  const downbeats = parts[0].notes.filter(n => n[1] === 1);
  assert.ok(downbeats[0][4] < downbeats.at(-1)![4]);
  await assert.rejects(renderWebTrack(p, p.instruments[1]), /参与度/);
});

test("采样请求失败可重新生成，浏览器输出标准 44.1 kHz PCM 音轨", async () => {
  const p = project(16);
  const original = globalThis.fetch;
  const sample = new ArrayBuffer(44 + instruments.violin.pitches.length * 64000 * 2);
  new Uint8Array(sample).set(new TextEncoder().encode("RIFF    WAVE"));
  new Int16Array(sample, 44).fill(1234);
  let count = 0;
  globalThis.fetch = async () => count++ === 0 ? new Response("not audio") : new Response(sample);
  try {
    await assert.rejects(renderWebTrack(p, p.instruments[0]), /采样加载失败/);
    const track = await renderWebTrack(p, p.instruments[0]);
    const bytes = await track.arrayBuffer();
    assert.equal(track.type, "audio/wav");
    assert.ok(looksLikeWav(bytes));
    assert.equal(new DataView(bytes).getUint32(24, true), 44100);
    const pcm = new Int16Array(bytes, 44);
    assert.equal(pcm.length, 44100 * 16);
    assert.ok(pcm.some(v => v > 0));
    assert.equal(pcm[0], 0);
    assert.equal(pcm.at(-1), 0);
  } finally {
    globalThis.fetch = original;
  }
});
