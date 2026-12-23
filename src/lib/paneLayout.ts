/**
 * How the work area is divided: which tools are on screen, in which
 * arrangement and at what sizes. Each workspace keeps its own.
 *
 * Pure data and rules only (no React, router or DOM), so each rule is tested
 * directly. `SplitViewContext` wires it to navigation, `ToolHost` draws it.
 */

import { storageGet, storageSet } from '@/lib/persistentStore';
import { activeWorkspace, type WorkspaceState } from '@/lib/workspaces';

export type LayoutId = 'single' | 'cols' | 'rows' | 'main' | 'cols3' | 'rows3' | 'grid';

/** An arrangement is columns, left to right, each with this many rows. */
export const LAYOUT_SHAPE: Record<LayoutId, number[]> = {
  single: [1],
  cols: [1, 1],
  rows: [2],
  main: [1, 2],
  cols3: [1, 1, 1],
  rows3: [3],
  grid: [2, 2],
};

/** Menu order: by number of panes. */
export const LAYOUT_IDS: LayoutId[] = ['single', 'cols', 'rows', 'main', 'cols3', 'rows3', 'grid'];

/** Percent of the width per column, and of the height per row in each column. */
export interface LayoutSizes {
  cols: number[];
  rows: number[][];
}

export interface PaneView {
  layout: LayoutId;
  /** Tool in each pane, column by column; null = an empty pane. */
  panes: (string | null)[];
  /** Pane that has the keyboard. */
  focus: number;
  /** The focused pane fills the work area; the others wait behind it. */
  zoomed: boolean;
  /** Sizes the user dragged, per arrangement. */
  sizes: Partial<Record<LayoutId, LayoutSizes>>;
  /** Empty pane the user picked to fill next. */
  target?: number;
  /** The last divided view, so the split button and ⌘\ can bring it back. */
  last?: { layout: LayoutId; panes: (string | null)[] };
}

/** A pane narrower or shorter than this is not usable, so another arrangement is drawn. */
export const MIN_PANE_W = 340;
export const MIN_PANE_H = 200;

export const paneCount = (layout: LayoutId): number => LAYOUT_SHAPE[layout].reduce((a, b) => a + b, 0);

const even = (n: number): number[] => Array.from({ length: n }, () => 100 / n);

export function defaultSizes(layout: LayoutId): LayoutSizes {
  const shape = LAYOUT_SHAPE[layout];
  // The large pane is the one being worked in; the two beside it support it.
  return { cols: layout === 'main' ? [60, 40] : even(shape.length), rows: shape.map(even) };
}

export const sizesOf = (view: PaneView): LayoutSizes => view.sizes[view.layout] ?? defaultSizes(view.layout);

export function singleView(toolId: string | null): PaneView {
  return { layout: 'single', panes: [toolId], focus: 0, zoomed: false, sizes: {} };
}

/** Raises every share to `min` percent, taking the room from the larger ones. */
function atLeast(shares: number[], min: number): number[] {
  if (min * shares.length >= 100) return even(shares.length);
  const small = shares.map((s) => s < min);
  if (!small.some(Boolean)) return shares;
  const taken = min * small.filter(Boolean).length;
  const rest = shares.reduce((a, s, i) => a + (small[i] ? 0 : s), 0);
  return atLeast(shares.map((s, i) => (small[i] ? min : (s / rest) * (100 - taken))), min);
}

export interface Rect { left: number; top: number; width: number; height: number }

/** A line between two panes that can be dragged. `at` is its place, in percent. */
export interface Divider extends Rect {
  axis: 'x' | 'y';
  /** Column it belongs to, for a line between rows. */
  col: number;
  /** It separates this column (or row) from the next. */
  index: number;
  at: number;
}

/** Where every pane and divider goes, in percent of the work area. */
export function place(sizes: LayoutSizes, width = 0, height = 0): { panes: Rect[]; dividers: Divider[] } {
  const cols = atLeast(sizes.cols, width > 0 ? (MIN_PANE_W / width) * 100 : 10);
  const minRow = height > 0 ? (MIN_PANE_H / height) * 100 : 10;
  const panes: Rect[] = [];
  const dividers: Divider[] = [];
  let left = 0;
  cols.forEach((w, c) => {
    const rows = atLeast(sizes.rows[c], minRow);
    let top = 0;
    rows.forEach((h, r) => {
      panes.push({ left, top, width: w, height: h });
      top += h;
      if (r < rows.length - 1) dividers.push({ axis: 'y', col: c, index: r, at: top, left, top, width: w, height: 0 });
    });
    left += w;
    if (c < cols.length - 1) dividers.push({ axis: 'x', col: c, index: c, at: left, left, top: 0, width: 0, height: 100 });
  });
  return { panes, dividers };
}

/** Moves a divider to `at` percent; only the two panes beside it change. */
export function moveDivider(sizes: LayoutSizes, divider: Pick<Divider, 'axis' | 'col' | 'index'>, at: number, minPct = 10): LayoutSizes {
  const move = (shares: number[]): number[] => {
    const before = shares.slice(0, divider.index).reduce((a, b) => a + b, 0);
    const pair = shares[divider.index] + shares[divider.index + 1];
    const min = Math.min(minPct, pair / 2);
    const first = Math.min(pair - min, Math.max(min, at - before));
    return shares.map((s, i) => {
      if (i === divider.index) return first;
      return i === divider.index + 1 ? pair - first : s;
    });
  };
  return divider.axis === 'x'
    ? { ...sizes, cols: move(sizes.cols) }
    : { ...sizes, rows: sizes.rows.map((r, c) => (c === divider.col ? move(r) : r)) };
}

/** Same number of panes, in the order to try when the chosen one is too tight. */
const ALTERNATIVES: Partial<Record<LayoutId, LayoutId[]>> = {
  cols: ['rows'],
  rows: ['cols'],
  main: ['rows3', 'cols3'],
  cols3: ['main', 'rows3'],
  rows3: ['main', 'cols3'],
};

/**
 * The arrangement to draw in the room there is: the chosen one, one with as
 * many panes that fits better (columns become rows in a narrow window), or
 * null when only one pane at a time fits. The user's choice itself is never
 * changed, so it comes back when the window grows.
 */
export function fitLayout(layout: LayoutId, width: number, height: number): LayoutId | null {
  if (layout === 'single' || width <= 0 || height <= 0) return layout;
  const fits = (id: LayoutId) => {
    const shape = LAYOUT_SHAPE[id];
    return width / shape.length >= MIN_PANE_W && height / Math.max(...shape) >= MIN_PANE_H;
  };
  return [layout, ...(ALTERNATIVES[layout] ?? [])].find(fits) ?? null;
}

/** The arrangement left after closing panes: the same kind, with fewer. */
function shrunk(layout: LayoutId, n: number): LayoutId {
  if (n <= 1) return 'single';
  if (n === 2) return layout === 'rows' || layout === 'rows3' ? 'rows' : 'cols';
  return paneCount(layout) === 3 ? layout : 'main';
}

function withoutPanes(view: PaneView, drop: number[]): PaneView {
  const keep = view.panes.map((_, i) => i).filter((i) => !drop.includes(i));
  if (keep.length === 0) return { ...view, layout: 'single', panes: [null], focus: 0, zoomed: false, target: undefined };
  const layout = shrunk(view.layout, keep.length);
  const panes = keep.map((i) => view.panes[i]);
  const focused = keep.indexOf(view.focus);
  return {
    ...view,
    layout,
    panes,
    focus: focused !== -1 ? focused : Math.max(0, panes.findIndex((p) => p !== null)),
    zoomed: view.zoomed && layout !== 'single',
    target: undefined,
  };
}

/** Pane that takes a tool not on screen yet: a pane that is going away, the empty one the user picked, any empty one, else the focused. */
function slotFor(view: PaneView, gone: number[]): number {
  if (gone.includes(view.focus)) return view.focus;
  if (gone.length > 0) return gone[0];
  if (view.target !== undefined && view.panes[view.target] === null) return view.target;
  const empty = view.panes.indexOf(null);
  return empty === -1 ? view.focus : empty;
}

/**
 * Brings the view in line with the open tool and tabs. The URL owns the
 * focused pane: a tool already on screen gets the focus, any other tool goes
 * into an empty pane or replaces the focused one. Panes whose tab was closed
 * go away. Returns the same object when nothing changed.
 */
export function reconcile(view: PaneView, activeId: string, isOpen: (toolId: string) => boolean): PaneView {
  if (!activeId) return view;
  let next = view;
  let gone = view.panes.flatMap((p, i) => (p !== null && p !== activeId && !isOpen(p) ? [i] : []));
  const at = view.panes.indexOf(activeId);
  if (at === -1) {
    const slot = slotFor(view, gone);
    next = { ...view, panes: view.panes.map((p, i) => (i === slot ? activeId : p)), focus: slot, target: undefined };
    gone = gone.filter((i) => i !== slot);
  } else if (at !== view.focus) {
    next = { ...view, focus: at };
  }
  return gone.length > 0 ? withoutPanes(next, gone) : next;
}

/** Puts a tool in a pane. A tool already on screen trades places instead of showing twice. */
export function putTool(view: PaneView, toolId: string, slot: number): PaneView {
  const from = view.panes.indexOf(toolId);
  const panes = view.panes.map((p, i) => {
    if (i === slot) return toolId;
    return i === from ? view.panes[slot] : p;
  });
  return { ...view, panes, focus: slot, target: undefined };
}

export function closePane(view: PaneView, slot: number): PaneView {
  return withoutPanes(view, [slot]);
}

/**
 * Changes the arrangement. New panes take `candidates` (open tabs, most
 * recent first) or stay empty; with fewer panes, empty ones go first, then
 * the last ones, never the focused one.
 */
export function setLayout(view: PaneView, layout: LayoutId, candidates: string[]): PaneView {
  const n = paneCount(layout);
  let panes = view.panes;
  let focus = view.focus;
  if (n < panes.length) {
    const order = panes.map((_, i) => i)
      .sort((a, b) => Number(b === focus) - Number(a === focus) || Number(panes[a] === null) - Number(panes[b] === null) || a - b)
      .slice(0, n)
      .sort((a, b) => a - b);
    focus = order.indexOf(focus);
    panes = order.map((i) => panes[i]);
  } else {
    const free = candidates.filter((id) => !panes.includes(id));
    panes = [...panes, ...Array.from({ length: n - panes.length }, (_, i) => free[i] ?? null)];
  }
  const last = layout === 'single' && view.panes.length > 1 ? { layout: view.layout, panes: view.panes } : view.last;
  return { ...view, layout, panes, focus, zoomed: false, target: undefined, last };
}

/** Undoes `setLayout(…, 'single')`: the last divided view, with the tools that are still open. */
export function restoreLast(view: PaneView, candidates: string[]): PaneView {
  const current = view.panes[view.focus];
  if (!view.last || !current) return setLayout(view, 'cols', candidates);
  const { layout, panes } = view.last;
  if (!panes.includes(current)) return setLayout(view, layout, candidates);
  const used = new Set(panes);
  const spare = candidates.filter((id) => !used.has(id));
  const back = panes.map((p) => (p === current || (p !== null && candidates.includes(p)) ? p : spare.shift() ?? null));
  return { ...view, layout, panes: back, focus: back.indexOf(current), zoomed: false, target: undefined };
}

export type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

/** Where in a pane a dragged tab is. A single pane splits near its edges. */
export function dropZone(x: number, y: number, width: number, height: number, canSplit: boolean): DropZone {
  if (!canSplit || width <= 0 || height <= 0) return 'center';
  const edges: [DropZone, number][] = [
    ['left', x / width], ['right', 1 - x / width], ['top', y / height], ['bottom', 1 - y / height],
  ];
  // The nearest edge, when the pointer is close to one.
  let [zone, nearest]: [DropZone, number] = ['center', 0.3];
  for (const [edge, distance] of edges) {
    if (distance < nearest) [zone, nearest] = [edge, distance];
  }
  return zone;
}

/** Drops a tool on a pane: near an edge of a single pane it splits it. */
export function dropTool(view: PaneView, toolId: string, slot: number, zone: DropZone, candidates: string[]): PaneView {
  if (zone === 'center' || view.panes.length > 1) return putTool(view, toolId, slot);
  const current = view.panes[0];
  // Dragging the tool on screen to one side leaves the other for the next tab.
  const other = current === toolId ? candidates.find((id) => id !== toolId) ?? null : current;
  const first = zone === 'left' || zone === 'top';
  return {
    ...view,
    layout: zone === 'left' || zone === 'right' ? 'cols' : 'rows',
    panes: first ? [toolId, other] : [other, toolId],
    focus: first ? 0 : 1,
    zoomed: false,
    target: undefined,
  };
}

// ── Storage ────────────────────────────────────────────────────────────────

const KEY = 'devtool-pane-layouts';
/** Up to 1.10: one split for the whole app, `{ right, ratio }`. Read once, left as is. */
const LEGACY_KEY = 'devtool-split-view';

export type PaneViews = Record<string, PaneView>;

const isShares = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0)
  && Math.abs(v.reduce((a: number, b: number) => a + b, 0) - 100) < 1;

const isLayout = (v: unknown): v is LayoutId => typeof v === 'string' && Object.hasOwn(LAYOUT_SHAPE, v);

function parsePanes(layout: LayoutId, raw: unknown): (string | null)[] | null {
  if (!Array.isArray(raw) || raw.length !== paneCount(layout)) return null;
  const seen = new Set<string>();
  return raw.map((p) => {
    if (typeof p !== 'string' || !p || seen.has(p)) return null;
    seen.add(p);
    return p;
  });
}

function parseView(raw: unknown): PaneView | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Partial<PaneView>;
  if (!isLayout(v.layout)) return null;
  const panes = parsePanes(v.layout, v.panes);
  if (!panes) return null;
  const sizes: PaneView['sizes'] = {};
  for (const [id, s] of Object.entries(v.sizes ?? {})) {
    if (!isLayout(id) || !s) continue;
    const shape = LAYOUT_SHAPE[id];
    if (isShares(s.cols, shape.length) && Array.isArray(s.rows) && s.rows.length === shape.length && s.rows.every((r, i) => isShares(r, shape[i]))) {
      sizes[id] = { cols: s.cols, rows: s.rows };
    }
  }
  const focus = Number.isInteger(v.focus) && v.focus! >= 0 && v.focus! < panes.length ? v.focus! : 0;
  const lastPanes = v.last && isLayout(v.last.layout) ? parsePanes(v.last.layout, v.last.panes) : null;
  return {
    layout: v.layout,
    panes,
    focus,
    zoomed: v.zoomed === true && panes.length > 1,
    sizes,
    ...(lastPanes ? { last: { layout: v.last!.layout, panes: lastPanes } } : {}),
  };
}

function readJson(key: string): unknown {
  try {
    return JSON.parse(storageGet(key) ?? 'null');
  } catch {
    return null;
  }
}

/**
 * Saved views by workspace id, dropping anything malformed. The first time,
 * the split of an older version becomes the active workspace's view, with
 * its two tools and its width.
 */
export function loadPaneViews(workspace: { id: string; toolIds: string[]; activeToolId: string | null }): PaneViews {
  const saved = readJson(KEY);
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    return Object.fromEntries(Object.entries(saved).flatMap(([id, v]) => {
      const view = parseView(v);
      return view ? [[id, view]] : [];
    }));
  }
  const old = readJson(LEGACY_KEY) as { right?: unknown; ratio?: unknown } | null;
  if (!old || typeof old !== 'object') return {};
  const view = singleView(workspace.activeToolId);
  if (typeof old.ratio === 'number' && old.ratio >= 10 && old.ratio <= 90) {
    view.sizes = { cols: { cols: [old.ratio, 100 - old.ratio], rows: [[100], [100]] } };
  }
  const right = typeof old.right === 'string' && workspace.toolIds.includes(old.right) ? old.right : null;
  const left = workspace.activeToolId !== right ? workspace.activeToolId : workspace.toolIds.find((id) => id !== right) ?? null;
  if (right && left) {
    view.layout = 'cols';
    view.panes = [left, right];
    view.focus = workspace.activeToolId === right ? 1 : 0;
  }
  return { [workspace.id]: view };
}

/**
 * The app starts at `/`. When the active workspace was left divided, start at
 * the pane that had the focus instead, or `/`'s own tool would take its place.
 */
export function startTool(state: WorkspaceState | null): string | null {
  if (!state) return null;
  const workspace = activeWorkspace(state);
  const view = loadPaneViews(workspace)[workspace.id];
  return view && view.panes.length > 1 ? view.panes[view.focus] : null;
}

export function savePaneViews(views: PaneViews): void {
  storageSet(KEY, JSON.stringify(views));
}
