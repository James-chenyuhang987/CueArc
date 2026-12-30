import assert from "node:assert/strict";
import test from "node:test";
import { settingsPages } from "../src/lib/settingsPages";
import { useAppStore } from "../src/state/store";

test("each setting is reachable once at both widths, with desktop services excluded on the web", () => {
  for (const web of [false, true]) {
    const topics = web
      ? ["theme", "trail", "volume", "conduct", "latency", "plugins", "storage"]
      : ["device", "updates", "theme", "trail", "volume", "conduct", "latency", "plugins",
         "language", "weights", "composer", "sound", "system"];
    for (const compact of [false, true]) {
      const pages = settingsPages(web, compact);
      assert.deepEqual(pages.flatMap(page => page.topics), topics);
      assert.deepEqual(pages.find(page => page.title === "声音")?.topics, ["volume"]);
      assert.ok(pages.every(page => page.topics.length <= (compact ? 1 : 2)));
      assert.equal(new Set(pages.map(page => page.title)).size, pages.length);
    }
  }
});

test("opening a setting goes to its page without adding each page turn to navigation history", () => {
  const state = useAppStore.getState;
  state().setActivePage("formation");
  state().openSettings("language");
  assert.equal(state().activePage, "settings");
  assert.equal(state().settingsTopic, "language");
  state().openSettings("latency");
  assert.equal(state().settingsTopic, "latency");
  state().goBack();
  assert.equal(state().activePage, "formation");
});
