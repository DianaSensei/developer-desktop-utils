// Scrubbing of secret values from text that is stored or displayed. Lives
// apart from store.ts (a React module) so the request engine can use it.

import type { Environment } from './types';

export const REDACTED_PLACEHOLDER = '••••••••';
// Values shorter than this are too likely to collide with ordinary response
// text (e.g. a one-character vault entry) to redact safely.
const MIN_REDACTABLE_LENGTH = 4;

// Best-effort scrub of literal secret values from response text. The request
// snapshot in a HistoryEntry is always the pre-substitution original (still
// holding literal `{{...}}` tokens, never the resolved secret), but the
// response is the real one the server sent back — if a vault/secret-flagged
// value happens to be echoed by the server (a redirect Location, a debug
// endpoint, an error message), it would otherwise sit in plaintext History
// across restarts. This can only catch exact, unencoded matches — a
// transformed/encoded echo won't be caught — so it's a mitigation, not a
// guarantee.
export function redactText(text: string, sensitiveValues: string[]): string {
  let out = text;
  for (const v of sensitiveValues) {
    if (v.length >= MIN_REDACTABLE_LENGTH) out = out.split(v).join(REDACTED_PLACEHOLDER);
  }
  return out;
}

/** Literal values that must never leave the app in plaintext: vault values
 *  and secret-flagged variables of the environments a run used. */
export function sensitiveValuesFor(
  vaultVars: Record<string, string>,
  collectionEnv: Environment | null,
  globalEnv: Environment | null,
): string[] {
  const secretEnvValues = [...(collectionEnv?.variables ?? []), ...(globalEnv?.variables ?? [])]
    .filter((v) => v.secret && v.value).map((v) => v.value);
  return [...Object.values(vaultVars), ...secretEnvValues];
}
