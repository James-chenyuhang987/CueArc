// 同一个项目的设置和构型依次落盘。跨页时也要等待上一次失焦或松手触发的保存。
const writes = new Map<string, Promise<unknown>>();

export function writeProject<T>(id: string, task: () => Promise<T>): Promise<T> {
  const next = (writes.get(id) ?? Promise.resolve()).then(task, task);
  writes.set(id, next);
  const clear = () => { if (writes.get(id) === next) writes.delete(id); };
  next.then(clear, clear);
  return next;
}

export async function pendingWrites(id: string) {
  while (writes.has(id)) await writes.get(id);
}
