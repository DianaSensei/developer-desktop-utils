import { afterEach, describe, expect, it, vi } from 'vitest';
import { handOffText, subscribeHandoff, takeHandedText } from '@/lib/toolHandoff';

afterEach(() => { vi.useRealTimers(); });

describe('toolHandoff', () => {
  it('gives the text to its target, once', () => {
    handOffText({ target: 'json', text: '{}' });
    expect(takeHandedText('qrcode')).toBeNull();
    expect(takeHandedText('json')?.text).toBe('{}');
    expect(takeHandedText('json')).toBeNull();
  });

  it('forgets text that nobody took in time', () => {
    vi.useFakeTimers();
    handOffText({ target: 'json', text: '{}' });
    vi.advanceTimersByTime(60_000);
    expect(takeHandedText('json')).toBeNull();
  });

  it('tells a tool that is already open', () => {
    const seen: string[] = [];
    const stop = subscribeHandoff(() => { seen.push(takeHandedText('json')?.text ?? ''); });
    handOffText({ target: 'json', text: '[1]' });
    stop();
    expect(seen).toEqual(['[1]']);
  });
});
