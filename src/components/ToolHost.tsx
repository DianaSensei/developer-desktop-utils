// Renders the tools. Open tabs stay mounted while in the background (up to
// MAX_ALIVE, least recently used first out), so switching tabs keeps a
// half-typed request, a running consumer, scroll position and undo history —
// nothing reloads. Up to four of them are on screen at once
// (SplitViewContext, lib/paneLayout.ts).
//
// Every kept tool renders through its own <Routes location>, frozen at the
// last URL it had, so `useLocation`/`useSearchParams` inside a background
// tool keep answering for that tool instead of for whatever is in front.
// All tool containers are siblings placed by percent: moving a tool between
// panes, or out of sight, only changes its box, never remounts it.
//
// Only the tool that owns the keyboard is `active` (ToolActivityContext);
// window shortcuts, ⌘V quick-paste, OS file drops and header actions check it.

import {
  Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode,
} from 'react';
import { Route, Routes, useLocation, useNavigate, type Location } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fitLayout, defaultSizes, place, singleView, type DropZone, type Rect } from '@/lib/paneLayout';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ExperimentalGate } from '@/components/ExperimentalGate';
import { EmptyPane, PaneBar, PaneDivider } from '@/components/PaneChrome';
import { ToolActivityProvider } from '@/contexts/ToolActivityContext';
import { useWorkspaces } from '@/contexts/WorkspaceContext';
import { useSplitView } from '@/contexts/SplitViewContext';

/** Tools kept mounted at once (the visible ones count). */
export const MAX_ALIVE = 6;

export interface HostedTool {
  featureId: string;
  label: string;
  path: string;
  component: ComponentType;
  experimental?: boolean;
  fullHeight?: boolean;
}

function ToolLoading() {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <Loader2 className="h-5 w-5 animate-spin text-fg-mute/60" />
    </div>
  );
}

export function ToolHost({ tools, fallback }: { tools: HostedTool[]; fallback: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { tabs } = useWorkspaces();
  const split = useSplitView();
  const byPath = useMemo(() => new Map(tools.map((tool) => [tool.path, tool])), [tools]);
  const current = byPath.get(location.pathname) ?? null;

  // Last location of every tool, so a background tool keeps its own URL.
  const locations = useRef(new Map<string, Location>());
  if (current) {
    const prev = locations.current.get(current.featureId);
    // Back to a tool by its bare path (sidebar, tab): restore the query it
    // had, e.g. Encode·Hash·Encrypt's `?tab=jwt` — handled in the effect.
    if (!(prev && prev.search && !location.search && !location.hash)) locations.current.set(current.featureId, location);
  }
  useEffect(() => {
    if (!current) return;
    const prev = locations.current.get(current.featureId);
    if (prev && prev !== location && prev.search && !location.search && !location.hash) {
      navigate({ pathname: prev.pathname, search: prev.search, hash: prev.hash }, { replace: true });
    } else {
      split?.rememberLocation(current.featureId, `${location.pathname}${location.search}${location.hash}`);
    }
  }, [current, location, navigate, split]);

  // Which tools stay mounted: the visible ones, then recently used open tabs.
  const [lru, setLru] = useState<string[]>(() => (current ? [current.featureId] : []));
  useEffect(() => {
    if (!current) return;
    setLru((prev) => (prev[0] === current.featureId ? prev : [current.featureId, ...prev.filter((id) => id !== current.featureId)]));
  }, [current]);
  // Settings is not a pane: it covers them, and they are back when it closes.
  const covered = !split || current?.featureId === 'settings';
  const view = covered ? singleView(current?.featureId ?? null) : split.view;
  const { ref: hostRef, el: host, width, height } = useSize();
  // The arrangement drawn: the chosen one, or what fits in the room there is.
  const fitted = fitLayout(view.layout, width, height);
  const divided = view.panes.length > 1;
  const alone = divided && (view.zoomed || !fitted);
  const layout = alone || !fitted ? 'single' : fitted;
  const { panes: rects, dividers } = place(view.sizes[layout] ?? defaultSizes(layout), width, height);
  const shownSlots = alone ? [view.focus] : view.panes.map((_, i) => i);
  const rectOf = (slot: number): Rect => rects[alone ? 0 : slot];

  const tabIds = useMemo(() => new Set(tabs.map((tab) => tab.featureId)), [tabs]);
  const visible = shownSlots.map((i) => view.panes[i]).filter((id): id is string => !!id && tools.some((tool) => tool.featureId === id));
  const alive = useMemo(() => {
    const keep = [...visible];
    for (const id of lru) {
      if (keep.length >= MAX_ALIVE) break;
      if (!keep.includes(id) && tabIds.has(id)) keep.push(id);
    }
    return keep;
  }, [visible.join(','), lru, tabIds]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stable DOM order (by first mount) so switching never reorders siblings.
  const order = useRef<string[]>([]);
  for (const id of alive) if (!order.current.includes(id)) order.current.push(id);
  order.current = order.current.filter((id) => alive.includes(id));

  // A URL that is no tool (redirects, unknown paths): let the router handle it.
  if (!current) return <>{fallback}</>;

  const dragging = split?.drag ?? null;

  return (
    <div ref={hostRef} data-pane-host="" className="relative h-full min-h-0 w-full overflow-hidden">
      {order.current.map((id) => {
        const tool = tools.find((x) => x.featureId === id);
        if (!tool) return null;
        const slot = shownSlots.find((i) => view.panes[i] === id);
        const shown = slot !== undefined;
        const isActive = slot === view.focus;
        const focusThis = divided && shown && !isActive ? () => split?.focusPane(slot) : undefined;
        // A pane restored at launch, or filled by a layout, was not visited
        // yet: it starts at its own path.
        let loc = locations.current.get(id);
        if (!loc) {
          loc = { ...location, pathname: tool.path, search: '', hash: '' };
          locations.current.set(id, loc);
        }
        const element = tool.experimental
          ? <ExperimentalGate label={tool.label}><tool.component /></ExperimentalGate>
          : <tool.component />;
        return (
          <section
            key={id}
            aria-label={tool.label}
            data-pane-slot={shown && !covered ? slot : undefined}
            tabIndex={divided && shown ? -1 : undefined}
            onPointerDownCapture={focusThis}
            onFocusCapture={focusThis}
            className={cn(
              'absolute min-h-0 min-w-0 flex-col outline-hidden',
              shown ? 'flex' : 'hidden',
              divided && !alone && isActive && 'ring-1 ring-inset ring-acc-edge',
            )}
            style={shown ? boxOf(rectOf(slot)) : undefined}
          >
            {divided && shown && <PaneBar slot={slot} alone={alone} fits={fitted !== null} />}
            {/* `@container`: tools size themselves to their pane, not to the
                viewport. */}
            <div className={cn('@container min-h-0 flex-1', tool.fullHeight ? 'overflow-hidden' : 'overflow-y-auto')}>
              <div
                className={cn(
                  // Fades in when the tab comes back (display: none → flex restarts it).
                  tool.fullHeight
                    ? 'h-full motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-base motion-safe:ease-out-soft'
                    : 'mx-auto w-full max-w-6xl p-3 sm:p-4 lg:p-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-base motion-safe:ease-out-soft',
                )}
              >
                <ToolActivityProvider value={{ active: isActive, visible: shown }}>
                  <ErrorBoundary resetKey={tool.path} toolId={tool.featureId} toolLabel={tool.label}>
                    <Suspense fallback={<ToolLoading />}>
                      <Routes location={loc}>
                        <Route path={tool.path} element={element} />
                      </Routes>
                    </Suspense>
                  </ErrorBoundary>
                </ToolActivityProvider>
              </div>
            </div>
          </section>
        );
      })}
      {shownSlots.filter((slot) => view.panes[slot] === null).map((slot) => (
        <section key={`empty-${slot}`} data-pane-slot={slot} className="absolute flex flex-col" style={boxOf(rectOf(slot))}>
          <PaneBar slot={slot} alone={false} fits />
          <EmptyPane slot={slot} />
        </section>
      ))}
      {dividers.map((d) => (
        <PaneDivider key={`${d.axis}-${d.col}-${d.index}`} divider={d} layout={layout} host={host} />
      ))}
      {/* A tab dragged over the panes: catches the pointer (a preview iframe
          would swallow it) and shows where the tool would land. */}
      {dragging && !covered && (
        <div className="absolute inset-0 z-20">
          {dragging.target && (
            <div
              className="absolute border-2 border-acc-edge bg-acc/15 motion-safe:transition-all motion-safe:duration-fast motion-safe:ease-out-soft"
              style={boxOf(zoneRect(rectOf(dragging.target.slot), dragging.target.zone))}
            />
          )}
        </div>
      )}
    </div>
  );
}

const boxOf = ({ left, top, width, height }: Rect): CSSProperties => ({
  left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`,
});

function zoneRect(r: Rect, zone: DropZone): Rect {
  switch (zone) {
    case 'left': return { ...r, width: r.width / 2 };
    case 'right': return { ...r, left: r.left + r.width / 2, width: r.width / 2 };
    case 'top': return { ...r, height: r.height / 2 };
    case 'bottom': return { ...r, top: r.top + r.height / 2, height: r.height / 2 };
    default: return r;
  }
}

/** Live size of an element that may mount later than its component; 0 until measured. */
function useSize() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return { ref: setEl, el, ...size };
}
