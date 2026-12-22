import {test} from "node:test";
import assert from "node:assert/strict";
import { suggestedMode, qualitySummary } from "../src/lib/quality";
import type { HealthInfo, InstallInfo } from "../src/lib/api";

const local = { generation_backend:"local", acestep_api_url:"http://127.0.0.1:8001", acestep_state:"idle" } as HealthInfo;
const installed = { installed:true, enabled:true, device:{ profile:"4B" }, model:"acestep-v15-turbo",
  next_lm:"acestep-5Hz-lm-1.7B" } as InstallInfo;

test("with no local AI or an unavailable service a new project stays usable", () => {
  assert.equal(suggestedMode(null,null),"score");
  assert.equal(suggestedMode(local,{...installed, installed:false}),"score");
  for (const state of ["manual","busy","failed","timeout","incomplete","unreachable"] as const)
    assert.equal(suggestedMode({...local,acestep_state:state},installed),"score");
  assert.equal(suggestedMode(local,{...installed,device:{...installed.device!,profile:"standard"}}),"score");
});

test("prefer available models, respecting explicit choices, remote addresses and actual LM", () => {
  assert.equal(suggestedMode(local,installed),"multitrack");
  assert.equal(suggestedMode(local,{...installed, running:true, include_boost:true}), "score");
  assert.match(qualitySummary(installed,local), /1\.7B/);
  const ready = {...local, generation_backend_ready:true, acestep_lm:"acestep-5Hz-lm-4B"};
  assert.equal(suggestedMode(ready,null),"multitrack");
  assert.match(qualitySummary(installed,ready), /4B/);
  assert.equal(suggestedMode({...ready,auto_quality:false},installed),"score");
  assert.equal(suggestedMode({...ready,acestep_api_url:"http://example.com"},installed),"score");
  assert.equal(suggestedMode({...ready,generation_backend:"tme"},installed),"score");
});
