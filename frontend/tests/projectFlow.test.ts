import assert from "node:assert/strict";
import test from "node:test";
import type { Instrument, Project, Take } from "../src/lib/api";
import { currentTake, missingScoreParts, modelTracks, projectSteps, resumeStep, stepDestination, trackChange, trackCount } from "../src/lib/projectFlow";

const take: Take = {
  take_id: "v1", created_at: "", audio_file: "voice.wav", url: "/voice.wav",
  task_type_used: "score", params: {},
};
const violin: Instrument = {
  id: "v", library_key: "violin", display_name: "小提琴", family: "strings", role: "melody",
  takes: [take], current_take_id: "v1",
};
const cello: Instrument = {
  id: "c", library_key: "cello", display_name: "大提琴", family: "strings", role: "bass",
  takes: [], current_take_id: null,
};
function project(...instruments: Instrument[]): Project {
  return {
    project_id: "demo", name: "晨光", key: "G major", time_signature: "4/4", bpm: 76,
    created_at: "", style_description: "", segment_duration: 16, instruments,
  };
}

test("the project guide has five ordered views and never sends a new user to an empty stage", () => {
  assert.deepEqual(projectSteps.map((s) => s.id), ["file", "formation", "generate", "browse", "output"]);
  assert.equal(resumeStep(null), "file");
  for (const step of projectSteps) assert.equal(stepDestination(step.id, null), "file");
});

test("a new project starts at formation and a saved template needs to be applied", () => {
  const fresh = project();
  assert.equal(resumeStep(fresh), "formation");
  assert.equal(stepDestination("output", fresh), "formation");
  assert.equal(stepDestination("browse", fresh), "formation");
  // Blank projects may still add individual instruments without a template.
  assert.equal(stepDestination("generate", fresh), "generate");
  const draft = { ...fresh, formation: { revision: 0 } } as Project;
  assert.equal(stepDestination("generate", draft), "formation");
  assert.equal(stepDestination("output", draft), "formation");
  const edited = { ...project(violin), formation: { revision: 1, dirty: true } } as Project;
  assert.equal(resumeStep(edited), "formation");
  for (const step of ["generate", "browse", "output"] as const) {
    assert.equal(stepDestination(step, edited), "formation");
  }
});

test("instruments without selected recordings lead to generation, even with historical takes", () => {
  for (const instrument of [
    cello, { ...violin, current_take_id: null }, { ...violin, current_take_id: "old" },
    { ...violin, takes: [{ ...take, url: "" }] },
  ]) {
    const p = project(instrument);
    assert.equal(currentTake(instrument), null);
    assert.equal(trackCount(p), 0);
    assert.equal(resumeStep(p), "generate");
    assert.equal(stepDestination("browse", p), "generate");
    assert.equal(stepDestination("output", p), "generate");
  }
});

test("one selected take unlocks audition and conducting, without locking earlier steps", () => {
  const p = project(cello, violin);
  assert.equal(currentTake(violin), take);
  assert.equal(trackCount(p), 1);
  assert.equal(resumeStep(p), "browse");
  for (const step of projectSteps) assert.equal(stepDestination(step.id, p), step.id);
});

test("keep existing recordings playable while explaining changes to timing or arrangement", () => {
  const p = project(violin);
  const recorded = { ...take, created_at: "2026-12-20T10:00:00Z", params: { bpm: 76, time_signature: "4/4" } };
  assert.equal(trackChange(p, recorded), null);
  assert.equal(trackChange({ ...p, time_signature: "6/8" }, recorded), "settings");
  assert.equal(trackChange({ ...p, bpm: 97 }, recorded), "settings");
  p.formation = { updated_at: "2026-12-20T10:01:00Z" } as Project["formation"];
  assert.equal(trackChange(p, recorded), "formation");
  assert.equal(trackChange(p, null), null);
  assert.equal(trackCount(p), 1);
});

test("only current model tracks join the version switch and the new phrasing supersedes older settings", () => {
  const model: Take = { ...take, task_type_used: "text2music", created_at: "2026-12-19", params: { bpm: 76 } };
  const aligned = { ...model, ensemble_file: "v1.ensemble.wav" };
  const song = project({ ...violin, takes: [aligned] }, cello,
    { ...violin, takes: [{ ...model, task_type_used: "demo" }] },
    { ...violin, takes: [{ ...model, params: { bpm: 97 } }] }, violin);
  assert.deepEqual(modelTracks(song), [aligned]);
  song.formation = { updated_at: "2026-12-20" } as Project["formation"];
  assert.equal(trackChange(song, model), "formation");
  assert.equal(trackChange(song, aligned), null);
  assert.equal(trackChange({ ...song, bpm: 88 }, aligned), "settings");
});

test("filling missing parts keeps current tracks, respects orchestration order and includes manual additions once", () => {
  const p = project(violin, cello, { ...cello, id: "flute" }, { ...cello, id: "oboe" });
  p.generation_order = ["flute", "removed", "v", "flute", "c"];
  assert.deepEqual(missingScoreParts(p).map(i => i.id), ["flute", "c", "oboe"]);
  assert.deepEqual(missingScoreParts(project(violin)), []);
});
