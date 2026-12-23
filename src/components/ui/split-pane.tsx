// Two-pane resizable split with a draggable divider. `direction` is the axis the
// panes are laid out along: 'horizontal' = side by side, 'vertical' = stacked.
// The first pane's size is a percentage, clamped to a sane range.
//
// The size can either be left to the component (`initialPercent`) or owned by
// the caller (`percent` + `onPercentChange`) so it can be persisted — remounting
// the split (switching views, reopening the tool) otherwise snaps the panes
// back to 50/50 and loses the layout the user set up. Tools spread
// `useSplitLayout(sdk)` instead, which also remembers the arrangement and a
// pane shown alone; `PaneHeader` then offers both.
//
// Shared foundation: API Client, Kafka Explorer, RabbitMQ, and Mock Server each
// used to hand-roll their own pointer-drag resize logic. Use this instead of
// reimplementing clamp/ResizeObserver-reclamp/cursor-lock again.

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useMessages } from '@/contexts/LocaleContext';
import UI from '@/components/ui/ui.messages';

export type SplitPaneDirection = 'horizontal' | 'vertical';
/** The user's choice; `auto` follows the room there is. */
export type SplitArrange = 'auto' | SplitPaneDirection;
export type SplitSide = 'first' | 'second';

/** Layout choices a tool remembers for its split (see `useSplitLayout`). */
export interface SplitLayout {
  percent: number;
  onPercentChange: (percent: number) => void;
  /** First pane's share while stacked; the other axis has its own. */
  stackedPercent: number;
  onStackedPercentChange: (percent: number) => void;
  initialPercent?: number;
  arrange: SplitArrange;
  onArrangeChange: (arrange: SplitArrange) => void;
  /** The pane shown alone, if any. */
  solo: SplitSide | null;
  onSoloChange: (solo: SplitSide | null) => void;
}

export interface SplitPaneProps extends Partial<SplitLayout> {
  direction: SplitPaneDirection;
  first: React.ReactNode;
  second: React.ReactNode;
  minPercent?: number;
  maxPercent?: number;
  // Hard minimum size (px) each pane keeps, so content never gets squeezed
  // out of view.
  minPanePx?: number;
  /** A side-by-side split narrower than this (px) stacks vertically instead,
   *  so neither pane is squeezed to a sliver in a small window or a split-view
   *  pane. 0 turns it off. */
  stackBelow?: number;
  className?: string;
}

/** What a pane of a `SplitPane` can ask of it; null outside one. */
export interface SplitPaneControls {
  side: SplitSide;
  /** This pane is shown alone. */
  solo: boolean;
  toggleSolo: () => void;
  direction: SplitPaneDirection;
  /** Undefined when the arrangement is not this split's to change. */
  toggleDirection?: () => void;
}

const SplitPaneContext = createContext<SplitPaneControls | null>(null);

/** Controls of the split around this pane, when the tool remembers its layout. */
export function useSplitPane(): SplitPaneControls | null {
  return useContext(SplitPaneContext);
}

const DEFAULT_PERCENT = 50;
/** Least height of a pane in a side-by-side split that stacked itself. */
const MIN_STACKED_PX = 96;
/** Two stacked panes need this height; below it a narrow split stays side by side. */
const MIN_STACK_HEIGHT = 260;
/** Side by side by choice still stacks below this. */
const MIN_CHOSEN_WIDTH = 400;
const KEY_STEP = 5;

/** Live size of an element; the last one while it is hidden. */
function useVisibleSize(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const { width, height } = el.getBoundingClientRect();
      // Zero while the tool is in the background: keep the last shape.
      if (width > 0 && height > 0) setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** The direction a split takes by itself: too narrow for side by side stacks, unless it is too short for that. */
function autoDirection(direction: SplitPaneDirection, width: number, height: number, stackBelow: number): SplitPaneDirection {
  if (direction === 'vertical' || width === 0 || width >= stackBelow) return direction;
  return height >= MIN_STACK_HEIGHT || width < MIN_CHOSEN_WIDTH ? 'vertical' : direction;
}

/** The direction drawn: what the user chose where it fits, else the automatic one. */
function drawnDirection(arrange: SplitArrange, auto: SplitPaneDirection, width: number): SplitPaneDirection {
  if (arrange === 'auto') return auto;
  return width > 0 && width < MIN_CHOSEN_WIDTH ? 'vertical' : arrange;
}

/** How far an arrow key moves the divider; 0 for any other key. */
function keyStep(key: string, horizontal: boolean): number {
  if (key === (horizontal ? 'ArrowLeft' : 'ArrowUp')) return -KEY_STEP;
  return key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? KEY_STEP : 0;
}

export function SplitPane({
  direction, first, second, percent: percentProp, onPercentChange, stackedPercent, onStackedPercentChange,
  initialPercent = DEFAULT_PERCENT, minPercent = 20, maxPercent = 80, minPanePx = 360,
  stackBelow = 560, arrange = 'auto', onArrangeChange, solo = null, onSoloChange, className,
}: SplitPaneProps) {
  const ui = useMessages(UI);
  const [dragging, setDragging] = useState(false);
  const [uncontrolled, setUncontrolled] = useState(initialPercent);
  const containerRef = useRef<HTMLDivElement>(null);
  // The split's own size, not the window's: it may sit in a split view.
  const { width, height } = useVisibleSize(containerRef);
  const auto = autoDirection(direction, width, height, stackBelow);
  const shape = drawnDirection(arrange, auto, width);
  const horizontal = shape === 'horizontal';

  // While stacked, a tool that remembers its layout has a share of its own.
  const own = horizontal || direction === 'vertical' || stackedPercent === undefined;
  const percent = own ? percentProp ?? uncontrolled : stackedPercent;
  const reset = own ? initialPercent : DEFAULT_PERCENT;
  const setPercent = (p: number) => {
    if (!own) onStackedPercentChange?.(p);
    else if (onPercentChange) onPercentChange(p);
    else setUncontrolled(p);
  };

  const clamp = (raw: number) => {
    const px = horizontal || direction === 'vertical' ? minPanePx : Math.min(minPanePx, MIN_STACKED_PX);
    const room = horizontal ? width : height;
    const pxFloor = room > 0 ? (px / room) * 100 : minPercent;
    const lo = Math.max(minPercent, pxFloor);
    const hi = Math.min(maxPercent, 100 - pxFloor);
    return lo > hi ? DEFAULT_PERCENT : Math.min(hi, Math.max(lo, raw));
  };
  // Clamped for drawing only: a window that is small for a moment must not
  // overwrite the size the user chose.
  const shown = width > 0 ? clamp(percent) : percent;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    setDragging(true);
    // Captured, so an iframe under the pointer (a response preview) cannot
    // swallow the drag.
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Without these the drag selects text across both panes and the cursor
    // flickers between col-resize and the text I-beam as it crosses content.
    document.body.style.setProperty('user-select', 'none');
    document.body.style.setProperty('cursor', horizontal ? 'col-resize' : 'row-resize');
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = dragging ? containerRef.current?.getBoundingClientRect() : undefined;
    if (!rect) return;
    setPercent(clamp((horizontal ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height) * 100));
  };
  const stop = useCallback(() => {
    setDragging(false);
    document.body.style.removeProperty('user-select');
    document.body.style.removeProperty('cursor');
  }, []);
  // Unmounted in the middle of a drag: give the page its cursor back.
  const draggingRef = useRef(dragging);
  draggingRef.current = dragging;
  useLayoutEffect(() => () => { if (draggingRef.current) stop(); }, [stop]);

  // Turning the split over keeps `auto` when that is what auto would show, so
  // it goes on adapting.
  const controls = useMemo(() => {
    if (!onSoloChange && !onArrangeChange) return null;
    const other: SplitPaneDirection = shape === 'horizontal' ? 'vertical' : 'horizontal';
    return (side: SplitSide): SplitPaneControls => ({
      side,
      solo: solo === side,
      toggleSolo: () => onSoloChange?.(solo === side ? null : side),
      direction: shape,
      toggleDirection: onArrangeChange && (() => onArrangeChange(other === auto ? 'auto' : other)),
    });
  }, [onSoloChange, onArrangeChange, shape, auto, solo]);
  const firstControls = useMemo(() => controls?.('first') ?? null, [controls]);
  const secondControls = useMemo(() => controls?.('second') ?? null, [controls]);

  return (
    <div ref={containerRef} className={cn('flex min-h-0 min-w-0 flex-1', horizontal ? 'flex-row' : 'flex-col', className)}>
      {/* Both panes stay mounted while one is shown alone, so nothing typed,
          scrolled or folded in the other is lost. */}
      <div
        className={cn('min-h-0 min-w-0 flex-col overflow-hidden', solo === 'second' ? 'hidden' : 'flex')}
        style={{ flexBasis: solo === 'first' ? '100%' : `${shown}%`, flexShrink: 0 }}
      >
        <SplitPaneContext.Provider value={firstControls}>{first}</SplitPaneContext.Provider>
      </div>
      {!solo && (
        // The keys and the double-click bubble up from the separator, which is
        // the part that takes focus.
        <div
          role="presentation"
          className="flex shrink-0"
          onDoubleClick={() => setPercent(reset)}
          onKeyDown={(e) => {
            const step = keyStep(e.key, horizontal);
            if (step) setPercent(clamp(shown + step));
            else if (e.key === 'Enter') setPercent(reset);
            else return;
            e.preventDefault();
          }}
        >
          <div
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stop}
            onPointerCancel={stop}
            role="separator"
            tabIndex={0}
            aria-orientation={horizontal ? 'vertical' : 'horizontal'}
            aria-valuenow={Math.round(shown)}
            aria-label={ui('resize')}
            title={ui('resize')}
            className={cn(
              'group relative touch-none bg-line transition-colors hover:bg-acc/40 focus-visible:bg-acc focus-visible:outline-hidden',
              horizontal ? 'w-px cursor-col-resize' : 'h-px w-full cursor-row-resize',
              dragging && 'bg-acc/60',
            )}
          >
            {/* invisible wider hit area for easier grabbing */}
            <span className={cn('absolute z-10', horizontal ? '-inset-x-1 inset-y-0' : '-inset-y-1 inset-x-0')} />
          </div>
        </div>
      )}
      <div className={cn('min-h-0 min-w-0 flex-1 flex-col overflow-hidden', solo === 'first' ? 'hidden' : 'flex')}>
        <SplitPaneContext.Provider value={secondControls}>{second}</SplitPaneContext.Provider>
      </div>
    </div>
  );
}
