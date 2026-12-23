import * as React from 'react';
import { cn } from '@/lib/utils';

type IconComponent = React.ComponentType<{ className?: string; style?: React.CSSProperties }>;

export interface IconSwapProps {
  /** Which of the two icons is showing. */
  on: boolean;
  /** Icon while `on` is false. */
  off: IconComponent;
  /** Icon while `on` is true. */
  icon: IconComponent;
  /** Size, applied to both icons. */
  className?: string;
  /** Extra class for the `on` icon only (e.g. `text-ok` for a check). */
  onClassName?: string;
}

/**
 * One glyph that stands for a two-state button (show/hide, start/stop,
 * format/done). Both icons share one box and cross-fade, so the eye reads
 * "this button changed" instead of "a different button appeared".
 */
export function IconSwap({ on, off: Off, icon: On, className = 'h-4 w-4', onClassName }: IconSwapProps) {
  const layer = 'absolute inset-0 transition-[opacity,transform] motion-reduce:transition-none';
  return (
    <span aria-hidden="true" className={cn('relative inline-flex shrink-0', className)}>
      <Off
        className={cn(
          layer, 'h-full w-full',
          on ? 'scale-50 opacity-0 duration-fast ease-in-soft' : 'scale-100 opacity-100 duration-base ease-spring',
        )}
      />
      <On
        className={cn(
          layer, 'h-full w-full', onClassName,
          on ? 'scale-100 opacity-100 duration-base ease-spring' : 'scale-50 opacity-0 duration-fast ease-in-soft',
        )}
      />
    </span>
  );
}

export interface IconTurnProps {
  icon: IconComponent;
  /** How many times the action has run; each step turns the icon once more. */
  turns: number;
  /** Degrees per step: 180 for a swap, 360 for "again" (default). */
  by?: 180 | 360;
  className?: string;
}

/**
 * Turns the icon once per action, for actions whose result can look the same
 * as before (generate again, swap two similar sides): the turn confirms the
 * click was taken. For work that takes time use `busy` on the button instead.
 */
export function IconTurn({ icon: Icon, turns, by = 360, className = 'h-4 w-4' }: IconTurnProps) {
  return (
    <Icon
      className={cn('shrink-0 motion-safe:transition-transform motion-safe:duration-slow motion-safe:ease-out-soft', className)}
      style={{ transform: `rotate(${turns * by}deg)` }}
    />
  );
}

/** True for `ms` after `flash()`, for a button that briefly says "done". */
export function useFlash(ms = 1400): [boolean, () => void] {
  const [on, setOn] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const flash = React.useCallback(() => {
    setOn(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOn(false), ms);
  }, [ms]);
  return [on, flash];
}
