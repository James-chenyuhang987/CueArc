import type { Instrument, Project, ProjectScore, ScoreBlueprint, ScoreNote, ScorePart } from "./api";
import { totalDuration } from "./duration";
import { sectionPosition, sectionStarts, shapeValue, SILENT_THRESHOLD } from "./formation";
import { createMeterTimeline } from "./meter";
import { assetUrl } from "./site";
import { looksLikeWav } from "./wavDecode";
import instruments from "./webInstruments.json";

function voiceOf(instrument: Instrument) {
  const key = instrument.library_key;
  return Object.prototype.hasOwnProperty.call(instruments, key) ? key as keyof typeof instruments : "strings";
}

// 每件乐器都从项目本身重建相同的曲式。先生成哪一轨、录音版本数均不影响和声与拍点。
function arrangement(project: Project) {
  const total = totalDuration(project);
  const { bpm, time_signature, meter_changes, key } = project;
  if (!(bpm >= 20 && bpm <= 300 && total > 0 && total <= 600)) throw new Error("请检查速度与乐曲时长。");
  const { pulses, spans } = createMeterTimeline(bpm, time_signature, meter_changes, total, "once");
  const quarter = 60 / bpm;
  const downbeats = pulses.filter(p => p.inBar === 1);
  const grid = downbeats.map(({ at, span, beat }, i) => {
    const [beats_per_bar, beat_unit] = spans[span].timeSignature.split("/").map(Number);
    return { start_q: at / quarter, end_q: (downbeats[i + 1]?.at ?? total) / quarter,
      beats_per_bar, beat_unit, change: span > 0 && beat === 0 };
  });

  const rootPitch: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const tonic = (rootPitch[key[0]] ?? 0) + (key[1] === "#" ? 1 : key[1] === "b" ? -1 : 0);
  const minor = key.toLowerCase().includes("min");
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const note = (degree: number) => tonic + scale[(degree % 7 + 7) % 7] + 12 * Math.floor(degree / 7);
  // 新项目可以有新的动机。同一项目更换乐器或重新生成时不改变已经录好的乐句。
  const variation = Array.from(project.project_id).reduce((n, ch) => n + ch.charCodeAt(0), 0);
  const progression = minor
    ? (variation % 2 ? [0, 5, 2, 6, 3, 0, 5, 4] : [0, 6, 5, 4, 0, 2, 3, 4])
    : (variation % 2 ? [0, 4, 5, 2, 3, 0, 1, 4] : [0, 5, 3, 4, 2, 5, 1, 4]);
  const cadence = grid.length - (downbeats[downbeats.length - 1].gradeable ? 1 : 2);
  const roots = grid.map((_, i) => {
    if (i >= cadence) return 0;
    if (i > 0 && i === cadence - 1) return 4;
    return progression[i % progression.length];
  });
  const chords = roots.map(r => {
    const pitch = (note(r) + 12) % 12;
    const name = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"][pitch];
    return name + (note(r + 2) - note(r) === 3 ? "m" : "");
  });

  const sections = project.formation?.sections ?? [];
  const starts = sectionStarts(sections);
  const blueprint: ScoreBlueprint = {
    schema_version: 1, revision: project.formation?.revision ?? 1,
    bpm, key, time_signature, meter_changes, exact_duration: total, bars: grid.length,
    bar_grid: grid, beats_per_bar: grid[0].beats_per_bar, beat_unit: grid[0].beat_unit, chords,
    sections: sections.map(({ id, label, intensity, shape, duration }, i) => {
      const start = starts[i], end = start + duration;
      return { id, label, intensity, shape, start_time: start, end_time: end,
        start_bar: grid.filter(b => b.end_q * quarter <= start + 1e-8).length + 1,
        end_bar: grid.filter(b => b.start_q * quarter < end - 1e-8).length };
    }),
  };

  function compose(instrument: Instrument): ScorePart {
    const voice = voiceOf(instrument);
    const { pitches, program } = instruments[voice];
    const low = pitches[0], high = pitches[pitches.length - 1];
    const drums = voice === "percussion";
    const weights = instrument.participation ?? project.formation?.instruments.find(i => i.id === instrument.id)?.participation;
    const notes: ScoreNote[] = [];
    let bar = -1;
    const center = (low + high) / 2 + 2;
    let melody = center;
    const motifs = [[0, 1, 2, 4], [2, 1, 0, 2], [4, 3, 2, 1], [2, 3, 4, 2]];

    for (const pulse of pulses) {
      const { at, inBar, span } = pulse;
      const first = inBar === 1;
      if (first) bar++;
      if (!pulse.gradeable) continue;
      const info = spans[span];
      const unit = info.unitSeconds;
      const seconds = Math.min(pulse.length, info.end - at);
      const root = roots[bar];
      const secondary = info.meter === 4 && inBar === 3;
      const accent = first ? 1 : secondary ? .84 : .68;
      const nearest = (degree: number, target: number) => {
        let pitch = note(degree);
        pitch += 12 * Math.round((target - pitch) / 12);
        return pitch < low ? pitch + 12 : pitch > high ? pitch - 12 : pitch;
      };
      const write = (pitch: number, gain: number, offset = 0, length = seconds) => {
        const time = at + offset;
        const pos = sectionPosition(sections, time);
        const weight = pos ? weights?.[pos.index] ?? 1 : 1;
        if (weight <= SILENT_THRESHOLD) return;
        const intensity = pos
          ? shapeValue(pos.section, pos.progress, sections[pos.index - 1]?.intensity ?? 0) : .65;
        const velocity = Math.min(127, Math.max(1, Math.round((39 + 81 * intensity) * weight * gain * accent)));
        const beat = 1 + (time - downbeats[bar].at) / unit;
        // 参与度变为零的地方收声，不让上一段持续的长音盖住休止。
        let end = Math.min(time + length, info.end);
        if (pos && weights) {
          for (let i = pos.index + 1; i < starts.length && starts[i] < end; i++) {
            if (weights[i] <= SILENT_THRESHOLD) end = starts[i];
          }
        }
        const duration = end - time;
        if (duration < .015) return;
        const repeats = Math.ceil(duration / 1.6);
        const step = duration / repeats / unit;
        for (let j = 0; j < repeats; j++) {
          notes.push([bar + 1, beat + j * step, step, pitch, Math.round(velocity * (j ? .72 : 1))]);
        }
      };

      if (drums) {
        write(first ? 35 : secondary || info.meter === 2 ? 38 : 81, first ? .95 : .58, 0, Math.min(seconds, .55));
      } else if (voice === "timpani" || instrument.role === "bass" || instrument.role === "rhythm") {
        // 三拍的低音只落在第一拍。四拍第三拍改为五音，重拍和次强拍可分别听见。
        if (first || secondary) {
          write(nearest(root + (secondary ? 4 : 0), low + 8), .95, 0, Math.min(seconds * 1.35, info.end - at,
            grid[bar].end_q * quarter - at));
        }
      } else if (instrument.role === "harmony") {
        const target = (low + high) / 2;
        const group = ["brass", "woodwind", "strings"].includes(voice);
        write(nearest(root + ((bar + inBar) % 2 ? 2 : 4), target), group ? .50 : .66, 0, seconds * .82);
        if (group) write(nearest(root, target - 4), .44, 0, seconds * .82);
      } else {
        // 重拍取和弦音，弱拍走级进。上一音与乐器中心音域共同决定转位，避免一路升高后突然跳低八度。
        const motif = motifs[(bar + Math.floor(bar / 8) + variation + program) % motifs.length];
        const degree = bar === cadence ? root : root + motif[inBar - 1];
        melody = nearest(degree, melody * .65 + center * .35);
        const split = bar !== cadence && !first && seconds >= .42 && (bar + inBar + variation) % 3 === 0;
        write(melody, 1, 0, split ? seconds / 2 : seconds);
        if (split) {
          melody = nearest(degree + (melody > center ? -1 : 1), melody);
          write(melody, .85, seconds / 2, seconds / 2);
        }
      }
    }
    return { instrument_id: instrument.id, library_key: instrument.library_key, gm_program: program,
      channel: drums ? 9 : 0, blueprint_revision: blueprint.revision, notes };
  }
  return { blueprint, grid, compose };
}

/** 钢琴卷帘、MIDI 和浏览器采样器共用同一份逐小节乐谱。 */
export function webProjectScore(project: Project): ProjectScore {
  const { blueprint, compose } = arrangement(project);
  return { blueprint, parts: project.instruments.map(compose) };
}

const RATE = 44_100;
const SAMPLE_RATE = 32_000;
const SAMPLE_FRAMES = 2 * SAMPLE_RATE;
const banks = new Map<string, Promise<Int16Array>>();

function loadBank(voice: keyof typeof instruments) {
  const cached = banks.get(voice);
  if (cached) return cached;
  const loaded = fetch(assetUrl("samples/" + voice + ".wav")).then(async response => {
    if (!response.ok) throw new Error();
    const data = await response.arrayBuffer();
    if (!looksLikeWav(data) || data.byteLength !== 44 + instruments[voice].pitches.length * SAMPLE_FRAMES * 2) {
      throw new Error();
    }
    return new Int16Array(data, 44);
  }).catch(() => {
    banks.delete(voice);
    throw new Error("乐器采样加载失败，请检查网络后重新生成。");
  });
  banks.set(voice, loaded);
  return loaded;
}

function wav(samples: Int16Array) {
  const header = new DataView(new ArrayBuffer(44));
  const label = (at: number, value: string) => [...value].forEach((ch, i) => header.setUint8(at + i, ch.charCodeAt(0)));
  label(0, "RIFF");
  header.setUint32(4, samples.byteLength + 36, true);
  label(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, RATE, true);
  header.setUint32(28, RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  label(36, "data");
  header.setUint32(40, samples.byteLength, true);
  return new Blob([header, samples.buffer as ArrayBuffer], { type: "audio/wav" });
}

/** 各声部按绝对秒数落到同一个采样点，保留配器相对响度，不做逐轨峰值归一化。 */
export async function renderWebTrack(project: Project, instrument: Instrument): Promise<Blob> {
  const { blueprint, grid, compose } = arrangement(project);
  const { notes } = compose(instrument);
  if (!notes.length) throw new Error(instrument.display_name + " 没有可演奏的音符，请在构型里提高段落参与度。");
  const voice = voiceOf(instrument);
  const bank = await loadBank(voice);
  const { pitches } = instruments[voice];
  const pcm = new Int16Array(Math.round(blueprint.exact_duration * RATE));
  const quarter = 60 / blueprint.bpm;
  const percussive = voice === "percussion" || voice === "timpani";
  let lastYield = performance.now();
  for (const [bar, beat, duration, pitch, velocity] of notes) {
    const { start_q, beat_unit } = grid[bar - 1];
    const unit = 4 / beat_unit;
    const start = Math.round((start_q + (beat - 1) * unit) * quarter * RATE);
    const length = Math.min(pcm.length - start, Math.round(duration * unit * quarter * RATE));
    const anchor = pitches.reduce((a, b) => Math.abs(a - pitch) <= Math.abs(b - pitch) ? a : b);
    const offset = pitches.indexOf(anchor) * SAMPLE_FRAMES;
    const step = 2 ** ((pitch - anchor) / 12) * SAMPLE_RATE / RATE;
    const attack = RATE * (percussive ? .001 : .012);
    const release = Math.min(RATE * (percussive ? .17 : .09), length * .33);
    const gain = velocity / 127 * (percussive ? .58 : .50);
    for (let i = 0; i < length; i++) {
      const pos = i * step;
      const a = Math.floor(pos);
      const value = bank[offset + a] + (bank[offset + a + 1] - bank[offset + a]) * (pos - a);
      const envelope = Math.min(1, i / attack, (length - 1 - i) / release);
      const next = pcm[start + i] + Math.round(gain * envelope * value);
      pcm[start + i] = Math.max(-32768, Math.min(32767, next));
    }
    // 在主线程分批渲染，长乐曲生成时保留 UI 响应。
    if (performance.now() - lastYield > 12) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  return wav(pcm);
}
