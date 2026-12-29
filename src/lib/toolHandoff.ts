/**
 * Hands a piece of text to the tool that is about to open, e.g. what ⌘K
 * recognised in the clipboard. One slot, in memory only: clipboard text can be
 * a token, so it never goes into the URL or into storage.
 *
 * A tool takes it through `useHandedText` (hooks/useHandedText.ts). A slot
 * nobody took is dropped after `TTL_MS`, so text does not turn up in a tool
 * opened much later.
 */
export interface Handoff {
  /** Tool id, or `<tool id>:<tab>` when one tab of the tool takes it. */
  target: string;
  text: string;
  /** What the sender recognised, e.g. `hex` or `base64`. */
  kind?: string;
}

const TTL_MS = 10_000;

let pending: (Handoff & { at: number }) | null = null;
const listeners = new Set<() => void>();

export function handOffText(handoff: Handoff): void {
  pending = { ...handoff, at: Date.now() };
  for (const listener of listeners) listener();
}

/** True while text waits for `target`, without taking it. */
export function hasHandedText(target: string): boolean {
  return pending?.target === target && Date.now() - pending.at <= TTL_MS;
}

/** Returns the text meant for `target` once, then forgets it. */
export function takeHandedText(target: string): Handoff | null {
  if (!pending) return null;
  if (Date.now() - pending.at > TTL_MS) pending = null;
  if (pending?.target !== target) return null;
  const { at: _at, ...handoff } = pending;
  pending = null;
  return handoff;
}

export function subscribeHandoff(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
