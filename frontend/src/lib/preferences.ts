const legacyKeys = {
  theme: "mw.theme",
  conductMode: "mw.conductMode",
  "agent.open": "mw.agent.open",
  "agent.pos": "mw.agent.pos",
  audioLatencyMs: "mw.audioLatencyMs",
};

type Preference = keyof typeof legacyKeys | "disabledPlugins";

function legacyKey(name: Preference): string | undefined {
  return name === "disabledPlugins" ? undefined : legacyKeys[name];
}

export function readPreference(name: Preference): string | null {
  try {
    const current = localStorage.getItem(`cuearc.${name}`);
    if (current !== null) return current;

    const oldKey = legacyKey(name);
    const previous = oldKey ? localStorage.getItem(oldKey) : null;
    if (previous !== null) savePreference(name, previous);
    return previous;
  } catch {
    return null;
  }
}

export function savePreference(name: Preference, value: string | null): void {
  try {
    const key = `cuearc.${name}`;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    const oldKey = legacyKey(name);
    if (oldKey) localStorage.removeItem(oldKey);
  } catch {
    // 浏览器可能禁用存储或配额已满。写入失败时，旧设置仍然可读。
  }
}
