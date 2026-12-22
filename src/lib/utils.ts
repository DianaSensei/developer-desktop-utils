import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge only knows Tailwind's own scales. Without the kit's names,
 * `cn('h-ctl', 'h-6')` kept both classes and the stylesheet order decided
 * (`h-ctl` won), so every `h-6` override on a button rendered at 34px; and
 * `text-dense` was taken for a text color and dropped next to one.
 */
const twMerge = extendTailwindMerge({
  extend: { theme: { spacing: ['ctl', 'ctl-lg'], text: ['dense'] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Zero-pad a number to (at least) two digits, e.g. 5 → "05". */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
