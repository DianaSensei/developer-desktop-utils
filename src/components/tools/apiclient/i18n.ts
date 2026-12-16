import { interpolate } from '@/lib/i18n';
import MESSAGES from './ApiClient.messages';

export type ApiMessageKey = keyof typeof MESSAGES;

/**
 * Translates an API Client key. Not a hook, so it works in nested components
 * and pure functions. The tool is English-only: both locale columns of the
 * dictionary hold the same text, and `en` is always the one read.
 */
export function t(key: ApiMessageKey, params?: Record<string, string | number>): string {
  const entry = MESSAGES[key];
  return entry ? interpolate(entry.en, params) : key;
}
