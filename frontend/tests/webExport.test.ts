import test from "node:test";
import assert from "node:assert/strict";
import { scoreMidi } from "../src/lib/webMidi";
import { webProjectScore } from "../src/lib/webScore";
import { answerFromGuide } from "../src/lib/webGuide";
import type { Project } from "../src/lib/api";

test("网页版导出 MIDI 保留所有声部、换拍时刻、拍号分母和乐曲时长", async () => {
  const project: Project = {
    name: "变拍", project_id: "check", created_at: "", key: "G major", style_description: "",
    time_signature: "4/4", meter_changes: [{ at: 10, time_signature: "6/8" }], bpm: 90,
    segment_duration: 48, instruments: ["violin", "cello", "percussion"].map(id => ({
      id, library_key: id, display_name: id, family: "", role: id === "cello" ? "bass" : "melody",
      takes: [], current_take_id: null,
    })),
  };
  const midi = Buffer.from(await scoreMidi(webProjectScore(project)).arrayBuffer());
  assert.equal(midi.toString("ascii", 0, 4), "MThd");
  assert.equal(midi.readUInt16BE(8), 1);
  assert.equal(midi.readUInt16BE(10), 4);
  const ppq = midi.readUInt16BE(12);
  let pos = 14;
  const readNumber = () => {
    let n = 0, byte: number;
    do { byte = midi.readUInt8(pos++); n = (n << 7) | (byte & 127); } while (byte >= 128);
    return n;
  };
  const meters = [], channels = new Set();
  for (let t = 0; t < 4; t++) {
    assert.equal(midi.toString("ascii", pos, pos + 4), "MTrk");
    const end = pos + 8 + midi.readUInt32BE(pos + 4);
    pos += 8;
    let tick = 0;
    while (pos < end) {
      tick += readNumber();
      const status = midi[pos++];
      if (status === 0xff) {
        const kind = midi[pos++];
        const length = readNumber();
        if (kind === 0x58) meters.push([tick, midi[pos], 2 ** midi[pos + 1]]);
        pos += length;
      } else if ((status & 0xf0) === 0xc0) pos++;
      else {
        if ((status & 0xf0) === 0x90) channels.add(status & 15);
        pos += 2;
      }
    }
    assert.equal(pos, end);
    assert.equal(tick, ppq * 72);
  }
  assert.equal(pos, midi.length);
  assert.deepEqual(meters, [[0, 4, 4], [15 * ppq, 6, 8]]);
  assert.deepEqual([...channels], [0, 1, 9]);
});

test("网页版助手按当前课程解释动作，并区分拍号和单拍问题", () => {
  assert.match(answerFromGuide("四拍怎么打？", null), /第二拍向内/);
  assert.match(answerFromGuide("6／8 拍如何落手？", null), /两个大拍/);
  assert.match(answerFromGuide("每一拍朝哪个方向挥手？", "three-beat"), /下落、向外、回升/);
  assert.match(answerFromGuide("这个动作容易在哪里出错？", "two-beat"), /两拍滑成一拍/);
  assert.match(answerFromGuide("怎样指挥自己制作的乐曲？", null), /创作与指挥/);
});
