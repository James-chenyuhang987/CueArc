import assert from "node:assert/strict";
import test from "node:test";
import type { MusicFormation, Take } from "../src/lib/api";
import {
  changeWebSettings, commitWebArrangement, saveWebDraft, webRenderPlan, webTemplate, type StoredProject,
} from "../src/lib/webArrangement";
import { sectionsSpan } from "../src/lib/formation";

function project(): StoredProject {
  return {
    project_id: "w", name: "test", key: "D major", created_at: "", style_description: "",
    total_duration: 48, segment_duration: 48, bpm: 90, time_signature: "4/4", instruments: [],
  };
}

function template(keys: string[]): MusicFormation {
  return {
    schema_version: 1, revision: 0, created_by: "template", dirty: false, updated_at: "", warnings: [],
    global: {
      total_duration: 100, bpm: 120, key: "G major", time_signature: "3/4", meter_changes: [],
      style_description: "", global_prompt: "", mood_tags: [], ensemble_size: "chamber", dynamic_range: "narrow",
    },
    sections: [25, 75].map(duration => ({
      id: "", kind: "main", duration, intensity: .6, label: "主题", shape: "arch", is_climax: false,
    })),
    instruments: keys.map(key => ({
      id: "", library_key: key, display_name: key, role: "melody",
      tier: "core", participation: [.5, 1], instrument_prompt: "", prominence: .75,
    })),
  };
}

function recording(p: StoredProject, name: string): Take {
  return {
    take_id: name, task_type_used: "score", created_at: "", audio_file: name, url: "",
    params: { key: p.key, bpm: p.bpm, time_signature: p.time_signature, duration: p.total_duration,
      meter_changes: p.meter_changes },
  };
}

test("web presets preserve edited meters, resize drafts and restore the matching take", () => {
  const p = project();
  changeWebSettings(p, { meter_changes: [{ at: 10, time_signature: "3/4" }], tempo_locked: true });
  p.formation = webTemplate(p, template(["violin"]));
  const draft = structuredClone(p.formation);
  draft.global.meter_changes![0].at = 12;
  p.formation = saveWebDraft(p, draft);
  p.formation = webTemplate(p, template(["oboe"]));
  commitWebArrangement(p);
  assert.equal(p.time_signature, "4/4");
  assert.equal(p.bpm, 90);
  assert.equal(p.meter_changes![0].at, 12);
  const part = p.instruments[0];
  part.takes.push(recording(p, "48s"));
  for (const duration of [16, 120, 180, 37.5, 600, 48]) {
    changeWebSettings(p, { total_duration: duration });
    assert.equal(p.segment_duration, duration);
    assert.equal(sectionsSpan(p.formation.sections), duration);
    assert.equal(p.formation.global.meter_changes![0].at, duration / 4);
    assert.equal(p.meter_changes![0].at, duration / 4);
    assert.equal(part.current_take_id, duration === 48 ? "48s" : null);
  }
  changeWebSettings(p, { total_duration: 16, meter_changes: [{ at: 5, time_signature: "6/8" }] });
  assert.equal(p.formation.global.meter_changes![0].at, 5);
});

test("saving a web draft without a meter edit allows the next template to choose its own meter", () => {
  const p = project();
  const f = template(["violin"]);
  delete f.global.meter_changes;
  p.formation = f;
  p.formation = saveWebDraft(p, f);
  assert.equal(!!p.formation.global.meter_edited, false);
  const next = template(["cello"]);
  next.global.time_signature = "2/4";
  assert.equal(webTemplate(p, next).global.time_signature, "2/4");
});

test("unused tracks leave the orchestra after a template change, and recorded parts can be restored", () => {
  const p = project();
  p.formation = webTemplate(p, template(["violin", "oboe", "flute"]));
  commitWebArrangement(p);
  const [violin, oboe] = p.instruments;
  violin.takes.push(recording(p, "violin"));
  p.formation = webTemplate(p, template(["cello", "oboe"]));
  const swapped = commitWebArrangement(p);
  assert.equal(swapped.created, 1);
  assert.deepEqual(swapped.unmatched, [{ id: violin.id, display_name: "violin" }]);
  assert.deepEqual(p.instruments.map(i => i.library_key), ["cello", "oboe"]);
  assert.equal(p.instruments[1].id, oboe.id);
  assert.deepEqual(p.generation_order, p.instruments.map(i => i.id));
  p.formation = webTemplate(p, template(["violin", "violin"]));
  assert.equal(commitWebArrangement(p).created, 1);
  assert.equal(p.instruments[0].current_take_id, "violin");
  assert.notEqual(p.instruments[1].id, violin.id);
  assert.equal(p.archive!.length, 0);
});

test("saving a second browser track never invalidates a concurrent render, changing musical settings does", () => {
  const p = project();
  p.formation = webTemplate(p, template(["violin", "oboe"]));
  commitWebArrangement(p);
  const plan = webRenderPlan(p, p.instruments[0]);
  p.instruments[1].takes.push(recording(p, "oboe"));
  assert.equal(webRenderPlan(p, p.instruments[0]), plan);
  changeWebSettings(p, { key: "C major" });
  assert.notEqual(webRenderPlan(p, p.instruments[0]), plan);
  assert.equal(p.instruments[1].current_take_id, null);
  changeWebSettings(p, { key: "G major" });
  assert.equal(p.instruments[1].current_take_id, "oboe");
});

test("a newer recording in another tab invalidates the same part, without cancelling other instruments", () => {
  const p = project();
  p.formation = webTemplate(p, template(["violin", "oboe"]));
  commitWebArrangement(p);
  const [a, b] = p.instruments;
  const original = webRenderPlan(p, a);
  b.current_take_id = "other";
  assert.equal(webRenderPlan(p, a), original);
  a.current_take_id = "newer";
  assert.notEqual(webRenderPlan(p, a), original);
});
