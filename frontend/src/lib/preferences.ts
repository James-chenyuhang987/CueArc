const legacyKeys = {
  theme: "mw.theme",
  conductMode: "mw.conductMode",
  "agent.open": "mw.agent.open",
  "agent.pos": "mw.agent.pos",
  audioLatencyMs: "mw.audioLatencyMs",
  disabledPlugins: undefined,
  trailStyle: undefined,
  volume: undefined,
  batonLatencyMs: undefined,
  batonVibration: undefined,
  batonSensitivity: undefined,
};

type Preference = keyof typeof legacyKeys;

export function readPreference(name: Preference): string | null {
  try {
    const current = localStorage.getItem(`cuearc.${name}`);
    if (current !== null) return current;

    const oldKey = legacyKeys[name];
    const previous = oldKey ? localStorage.getItem(oldKey) : null;
    if (previous !== null) savePreference(name, previous);
    return previous;
  } catch {
    return null;
  }
}

export function savePreference(name: Preference, value: string | null): boolean {
  try {
    const key = `cuearc.${name}`;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    const oldKey = legacyKeys[name];
    if (oldKey) localStorage.removeItem(oldKey);
    return true;
  } catch {
    // 浏览器可能禁用存储或配额已满。
    return false;
  }
}
