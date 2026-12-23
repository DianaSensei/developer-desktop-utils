import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label?: React.ReactNode;
  icon?: LucideIcon;
  title?: string;
}

export interface SegmentedProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: SegmentedOption<T>[];
  size?: 'sm' | 'md';
  /**
   * `solid` (default) for a tool's main mode switch. `quiet` (raised card
   * thumb, no accent fill) for switches below it, so one screen has one
   * solid pill and the main action button still stands out.
   */
  tone?: 'solid' | 'quiet';
  /**
   * When the full row does not fit its parent, show only the icon of the
   * options that are not selected (their label becomes the hint). Needs an
   * `icon` on every option, and a Segmented that is alone in its row.
   */
  collapse?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** Fades the side that has more options, so a clipped row looks scrollable. */
function fadeEdges({ start, end }: { start: boolean; end: boolean }): React.CSSProperties | undefined {
  if (!start && !end) return undefined;
  const mask = `linear-gradient(to right, ${start ? 'transparent, #000 28px' : '#000 0'}, ${end ? '#000 calc(100% - 28px), transparent' : '#000 100%'})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Pill / segmented toggle, the standard mode switch for tools.
 *
 * - The selected item is a solid accent thumb with inverted text, which is
 *   unambiguous in both themes and every accent tone (`tone="quiet"` for
 *   secondary switches).
 * - Options that do not fit scroll sideways; a fade marks the hidden side.
 * - The track is sunk (`bg-sunk` plus an inset shadow) so the thumb reads
 *   as moving inside a groove.
 * - One thumb sits under the buttons, measured from the selected button and
 *   moved with `transform` (no reflow) in `--dur-base` with `--ease-spring`.
 *   The first placement has no transition (`ready`).
 */
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  size = 'md',
  tone = 'solid',
  collapse = false,
  className,
  ...props
}: SegmentedProps<T>) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));

  // Thumb position and width, measured from the selected button. `ready`
  // separates the first placement (no animation) from later moves.
  const [thumb, setThumb] = React.useState<{ x: number; w: number } | null>(null);
  const ready = React.useRef(false);

  // `collapse`: folded to icons, and the row width that needs no folding.
  const [compact, setCompact] = React.useState(false);
  const fullWidth = React.useRef(0);

  // Which sides have options scrolled out of view, for the edge fade.
  const [more, setMore] = React.useState({ start: false, end: false });
  const updateMore = React.useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const start = track.scrollLeft > 1;
    const end = track.scrollLeft + track.clientWidth < track.scrollWidth - 1;
    setMore((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  React.useLayoutEffect(() => {
    const track = trackRef.current;
    const el = refs.current[activeIndex];
    if (!track || !el) return;
    const measure = () => {
      const parent = track.parentElement;
      if (collapse && parent) {
        if (!compact) fullWidth.current = track.scrollWidth;
        setCompact(fullWidth.current > parent.clientWidth);
      }
      // `offsetLeft` is relative to the track (position: relative).
      setThumb({ x: el.offsetLeft, w: el.offsetWidth });
      // Too many options for the width: the track scrolls; keep the
      // selected one in view.
      if (el.offsetLeft < track.scrollLeft) track.scrollLeft = el.offsetLeft;
      else if (el.offsetLeft + el.offsetWidth > track.scrollLeft + track.clientWidth) {
        track.scrollLeft = el.offsetLeft + el.offsetWidth - track.clientWidth;
      }
      updateMore();
    };
    measure();
    // Re-measure when button widths change (language switch, badge,
    // container resize).
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    if (collapse && track.parentElement) ro.observe(track.parentElement);
    for (const b of refs.current) if (b) ro.observe(b);
    return () => ro.disconnect();
  }, [activeIndex, options.length, updateMore, collapse, compact]);

  React.useEffect(() => {
    if (thumb) {
      const id = requestAnimationFrame(() => { ready.current = true; });
      return () => cancelAnimationFrame(id);
    }
  }, [thumb]);

  /**
   * `role="tablist"` keyboard model: only the selected item is a tab stop
   * (roving tabindex); arrows, Home and End move between items.
   */
  function onKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    const last = options.length - 1;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = activeIndex === last ? 0 : activeIndex + 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = activeIndex === 0 ? last : activeIndex - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next === null) return;
    e.preventDefault();
    onValueChange(options[next].value);
    refs.current[next]?.focus();
  }

  const trackH = size === 'sm' ? 'h-ctl' : 'h-ctl';
  const textSize = size === 'sm' ? 'text-xs' : 'text-sm';

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={props['aria-label']}
      onScroll={updateMore}
      style={fadeEdges(more)}
      className={cn(
        // max-w-full + overflow-x-auto: a narrow window or split pane scrolls
        // the options instead of pushing them off-screen.
        'no-scrollbar relative inline-flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-sm border border-line bg-sunk p-0.5',
        'shadow-[inset_0_1px_2px_hsl(var(--fg-c)/0.05)]',
        trackH,
        className
      )}
    >
      {thumb && (
        <span
          aria-hidden="true"
          className={cn(
            // rounded-md: the app's shape for "selected" (design/RULES.md).
            'pointer-events-none absolute inset-y-0.5 left-0 rounded-md',
            tone === 'quiet' ? 'border border-line bg-card shadow-soft' : 'bg-acc shadow-btn',
            ready.current && 'motion-safe:transition-transform motion-safe:duration-base motion-safe:ease-spring',
          )}
          style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }}
        />
      )}
      {options.map((opt, i) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        const iconOnly = compact && !active && !!Icon;
        const name = typeof opt.label === 'string' ? opt.label : undefined;
        return (
          <button
            key={opt.value}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            title={opt.title ?? (iconOnly ? name : undefined)}
            aria-label={iconOnly ? name : undefined}
            onClick={() => onValueChange(opt.value)}
            onKeyDown={onKeyDown}
            className={cn(
              // Text above the thumb; rounded-md to match it.
              'relative z-10 inline-flex h-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md',
              iconOnly ? 'px-2.5' : 'px-3',
              'transition-colors duration-fast ease-out-soft',
              // Focus ring drawn inward so the track does not clip it.
              'focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus',
              textSize,
              active
                ? tone === 'quiet' ? 'font-semibold text-fg' : 'font-semibold text-acc-fg'
                : 'font-medium text-fg-mute hover:text-fg'
            )}
          >
            {Icon && <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />}
            {!iconOnly && opt.label}
          </button>
        );
      })}
    </div>
  );
}
