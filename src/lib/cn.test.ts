import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';

describe('cn: kit sizes', () => {
  it('a later height or width replaces the kit control size', () => {
    expect(cn('h-ctl w-ctl', 'h-6 w-6')).toBe('h-6 w-6');
    expect(cn('h-ctl', 'h-ctl-lg')).toBe('h-ctl-lg');
    expect(cn('h-6', 'h-ctl')).toBe('h-ctl');
  });

  it('text-dense is a size, not a color', () => {
    expect(cn('text-dense', 'text-fg')).toBe('text-dense text-fg');
    expect(cn('text-dense', 'text-xs')).toBe('text-xs');
  });
});
