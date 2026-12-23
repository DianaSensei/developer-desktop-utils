// The work area's panes: up to four tools on screen, arranged per workspace
// (lib/paneLayout.ts has the rules). The URL always belongs to the focused
// pane, so everything that reads the route (sidebar highlight, tab strip,
// header, ⌘K "current tool") follows focus, and opening a tool from anywhere
// fills an empty pane or replaces the focused one.
//
// State only; ToolHost.tsx lays the panes out. Lives above the header so the
// tab context menu and the header's layout menu can drive it.

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { toolPath } from '@/lib/toolRegistry';
import { getRecentTools } from '@/lib/recentTools';
import { IS_MAC } from '@/lib/platform';
import {
  closePane as closePaneIn, dropTool, dropZone, loadPaneViews, putTool, reconcile, restoreLast, savePaneViews,
  setLayout as setLayoutIn, singleView,
  type DropZone, type LayoutId, type LayoutSizes, type PaneView, type PaneViews,
} from '@/lib/paneLayout';
import { useWorkspaces } from './WorkspaceContext';

/** A tab being dragged over the work area, and where it would land. */
export interface TabDrag {
  toolId: string;
  target: { slot: number; zone: DropZone } | null;
}

interface SplitViewValue {
  /** Panes of the current workspace; `panes[focus]` is the open tool. */
  view: PaneView;
  setLayout: (layout: LayoutId) => void;
  /** Back to one pane, or bring the last divided view back (⌘\). */
  toggleSplit: () => void;
  /** Shows the focused pane alone, or all of them again (⌘⇧\). */
  toggleZoom: (slot?: number) => void;
  /** Two panes trade places. */
  swap: () => void;
  /** Shows `toolId` next to (or below) the focused pane and focuses it. */
  openToSide: (toolId: string, below?: boolean) => void;
  /** Shows `toolId` in a pane; one already on screen trades places. */
  showIn: (toolId: string, slot: number) => void;
  closePane: (slot: number) => void;
  /** Focus a pane (clicking into it): its tool becomes the current route. */
  focusPane: (slot: number) => void;
  /** The next tool opened from anywhere goes into this empty pane. */
  targetPane: (slot: number) => void;
  setSizes: (layout: LayoutId, sizes: LayoutSizes | null) => void;
  drag: TabDrag | null;
  /** Follows a dragged tab over the work area. */
  dragOver: (toolId: string, x: number, y: number) => void;
  /** Ends the drag; `drop` false cancels it. */
  endDrag: (drop: boolean) => void;
  /** Where each tool was last, so focusing a pane restores its query string. */
  rememberLocation: (toolId: string, path: string) => void;
}

const SplitViewContext = createContext<SplitViewValue | null>(null);

export function SplitViewProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { activeToolId, active, tabs, workspaces } = useWorkspaces();
  const [views, setViews] = useState<PaneViews>(() => loadPaneViews(active));
  const [drag, setDrag] = useState<TabDrag | null>(null);
  const locations = useRef(new Map<string, string>());

  // Derived while rendering, so the panes never show a frame of the old tool.
  // Settings is a screen of the shell, not a tool: it covers the panes and
  // leaves them as they are.
  const tabIds = useMemo(() => new Set(tabs.map((t) => t.featureId)), [tabs]);
  const stored = views[active.id];

  // The router applies a navigation as a transition, so for a moment the URL
  // still names the tool that was open before a pane, or a workspace, changed.
  // Until it moves on, go by where it is heading: taken at its word, the old
  // tool would be put back into the new view, and saved there.
  const [heading, setHeading] = useState<{ workspace: string; from: string | null; to: string | null }>(
    { workspace: active.id, from: null, to: null },
  );
  if (heading.workspace !== active.id) setHeading({ workspace: active.id, from: activeToolId, to: active.activeToolId });
  const openId = heading.from === activeToolId && heading.to ? heading.to : activeToolId;
  useEffect(() => {
    setHeading((h) => (h.from === null || h.from === activeToolId ? h : { ...h, from: null, to: null }));
  }, [activeToolId]);
  const toolId = openId === 'settings' ? '' : openId;
  const view = useMemo(
    () => reconcile(stored ?? singleView(toolId || active.activeToolId), toolId, (id) => tabIds.has(id)),
    [stored, toolId, tabIds, active.activeToolId],
  );

  useEffect(() => {
    if (view !== stored) setViews((all) => ({ ...all, [active.id]: view }));
  }, [view, stored, active.id]);

  // Saved without the views of deleted workspaces.
  useEffect(() => {
    const ids = new Set(workspaces.map((w) => w.id));
    savePaneViews(Object.fromEntries(Object.entries(views).filter(([id]) => ids.has(id))));
  }, [views, workspaces]);

  const latest = useRef({ view, tabIds, tabs, wsId: active.id, activeToolId, openId });
  latest.current = { view, tabIds, tabs, wsId: active.id, activeToolId, openId };

  /** Open tabs, most recently used first. */
  const candidates = useCallback(() => {
    const { tabIds: open, tabs: list } = latest.current;
    return [...new Set([...getRecentTools().filter((id) => open.has(id)), ...list.map((t) => t.featureId)])];
  }, []);

  /** Applies a change; the URL follows the focused pane. */
  const apply = useCallback((next: PaneView) => {
    const { wsId, activeToolId: from, openId: current } = latest.current;
    setViews((all) => ({ ...all, [wsId]: next }));
    const tool = next.panes[next.focus];
    if (!tool || tool === current) return;
    setHeading({ workspace: wsId, from, to: tool });
    navigate(locations.current.get(tool) ?? toolPath(tool));
  }, [navigate]);

  const setLayout = useCallback((layout: LayoutId) => {
    apply(setLayoutIn(latest.current.view, layout, candidates()));
  }, [apply, candidates]);

  const toggleSplit = useCallback(() => {
    const now = latest.current.view;
    if (now.panes.length > 1) { apply(setLayoutIn(now, 'single', [])); return; }
    const next = restoreLast(now, candidates());
    // The pane that just appeared is the one the user asked for.
    const added = now.last ? -1 : next.panes.findIndex((p, i) => p !== null && i !== next.focus);
    apply(added === -1 ? next : { ...next, focus: added });
  }, [apply, candidates]);

  const toggleZoom = useCallback((slot?: number) => {
    const now = latest.current.view;
    if (now.panes.length > 1) apply({ ...now, focus: slot ?? now.focus, zoomed: !now.zoomed });
  }, [apply]);

  const swap = useCallback(() => {
    const now = latest.current.view;
    if (now.panes.length === 2) apply({ ...now, panes: [now.panes[1], now.panes[0]], focus: 1 - now.focus, target: undefined });
  }, [apply]);

  const openToSide = useCallback((id: string, below = false) => {
    const now = latest.current.view;
    if (now.panes.length === 1) {
      apply(dropTool(now, id, 0, below ? 'bottom' : 'right', candidates()));
      return;
    }
    const empty = now.panes.indexOf(null);
    apply({ ...putTool(now, id, empty !== -1 ? empty : (now.focus + 1) % now.panes.length), zoomed: false });
  }, [apply, candidates]);

  const showIn = useCallback((id: string, slot: number) => apply(putTool(latest.current.view, id, slot)), [apply]);
  const closePane = useCallback((slot: number) => apply(closePaneIn(latest.current.view, slot)), [apply]);

  const focusPane = useCallback((slot: number) => {
    const now = latest.current.view;
    if (slot !== now.focus && now.panes[slot]) apply({ ...now, focus: slot });
  }, [apply]);

  const targetPane = useCallback((slot: number) => {
    const now = latest.current.view;
    if (now.panes[slot] === null) apply({ ...now, target: slot });
  }, [apply]);

  const setSizes = useCallback((layout: LayoutId, sizes: LayoutSizes | null) => {
    const now = latest.current.view;
    const { [layout]: _, ...rest } = now.sizes;
    apply({ ...now, sizes: sizes ? { ...rest, [layout]: sizes } : rest });
  }, [apply]);

  const dragRef = useRef<TabDrag | null>(null);
  const dragOver = useCallback((id: string, x: number, y: number) => {
    let target: TabDrag['target'] = null;
    for (const el of document.querySelectorAll<HTMLElement>('[data-pane-slot]')) {
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const canSplit = latest.current.view.panes.length === 1;
      target = { slot: Number(el.dataset.paneSlot), zone: dropZone(x - r.left, y - r.top, r.width, r.height, canSplit) };
    }
    const prev = dragRef.current;
    if (prev?.toolId !== id || prev.target?.slot !== target?.slot || prev.target?.zone !== target?.zone) {
      dragRef.current = { toolId: id, target };
      setDrag(dragRef.current);
    }
  }, []);

  const endDrag = useCallback((drop: boolean) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (drop && d?.target) apply(dropTool(latest.current.view, d.toolId, d.target.slot, d.target.zone, candidates()));
  }, [apply, candidates]);

  // ⌘\ / Ctrl+\ divides the work area or goes back to one pane, ⌘⇧\ shows
  // one pane alone, F6 / ⇧F6 move between panes. From anywhere.
  useEffect(() => {
    const toPane = (e: KeyboardEvent) => {
      const slot = nextPane(latest.current.view, e.shiftKey);
      if (slot === null) return;
      e.preventDefault();
      // Moving the caret into the pane focuses it (ToolHost), so typing does
      // not stay in the old one. Behind a zoomed pane it is hidden.
      const pane = document.querySelector<HTMLElement>(`[data-pane-slot="${slot}"]`);
      if (pane) pane.focus({ preventScroll: true });
      else focusPane(slot);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'F6') {
        if (!e.metaKey && !e.ctrlKey && !e.altKey) toPane(e);
        return;
      }
      const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.code !== 'Backslash') return;
      e.preventDefault();
      if (e.shiftKey) toggleZoom();
      else toggleSplit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSplit, toggleZoom, focusPane]);

  const rememberLocation = useCallback((id: string, path: string) => {
    locations.current.set(id, path);
  }, []);

  const value = useMemo<SplitViewValue>(() => ({
    view, setLayout, toggleSplit, toggleZoom, swap, openToSide, showIn, closePane, focusPane, targetPane, setSizes,
    drag, dragOver, endDrag, rememberLocation,
  }), [view, setLayout, toggleSplit, toggleZoom, swap, openToSide, showIn, closePane, focusPane, targetPane, setSizes,
    drag, dragOver, endDrag, rememberLocation]);

  return <SplitViewContext.Provider value={value}>{children}</SplitViewContext.Provider>;
}

/** The next pane with a tool in it, or the one before; null when there is no other. */
function nextPane({ panes, focus }: PaneView, back: boolean): number | null {
  const step = back ? panes.length - 1 : 1;
  for (let i = 1; i < panes.length; i++) {
    const slot = (focus + step * i) % panes.length;
    if (panes[slot]) return slot;
  }
  return null;
}

/** Null outside a SplitViewProvider (tests rendering a piece of the shell). */
export function useSplitView(): SplitViewValue | null {
  return useContext(SplitViewContext);
}
