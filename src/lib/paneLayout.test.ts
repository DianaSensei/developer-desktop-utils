import { beforeEach, describe, expect, it } from 'vitest';
import { storageRemove, storageSet } from '@/lib/persistentStore';
import {
  LAYOUT_IDS, LAYOUT_SHAPE, MIN_PANE_H, MIN_PANE_W, closePane, defaultSizes, dropTool, dropZone, fitLayout, loadPaneViews,
  moveDivider, paneCount, place, putTool, reconcile, restoreLast, savePaneViews, setLayout, singleView, startTool, type PaneView,
} from './paneLayout';

const view = (layout: PaneView['layout'], panes: PaneView['panes'], focus = 0): PaneView => ({ ...singleView(null), layout, panes, focus });
const open = (...ids: string[]) => (id: string) => ids.includes(id);
const ws = { id: 'w1', toolIds: ['a', 'b', 'c'], activeToolId: 'a' as string | null };

beforeEach(() => { storageRemove('devtool-pane-layouts'); storageRemove('devtool-split-view'); });

describe('place', () => {
  it('fills the work area exactly, for every layout', () => {
    for (const id of LAYOUT_IDS) {
      const { panes, dividers } = place(defaultSizes(id), 1600, 1000);
      expect(panes).toHaveLength(paneCount(id));
      expect(panes.reduce((a, p) => a + p.width * p.height, 0)).toBeCloseTo(10000);
      expect(dividers).toHaveLength(paneCount(id) - 1);
    }
  });

  it('keeps a pane usable when the window shrinks, without changing the saved size', () => {
    const sizes = { cols: [20, 80], rows: [[100], [100]] };
    expect(place(sizes, 1000, 800).panes[0].width).toBeCloseTo((MIN_PANE_W / 1000) * 100);
    expect(sizes.cols).toEqual([20, 80]);
    expect(place(sizes, 2000, 800).panes[0].width).toBe(20);
  });

  it('moving a divider only changes the two panes beside it', () => {
    const next = moveDivider(defaultSizes('cols3'), { axis: 'x', col: 0, index: 0 }, 50);
    expect(next.cols[0]).toBeCloseTo(50);
    expect(next.cols[2]).toBeCloseTo(100 / 3);
    expect(next.cols.reduce((a, b) => a + b)).toBeCloseTo(100);
    const rows = moveDivider(defaultSizes('grid'), { axis: 'y', col: 1, index: 0 }, 5, 25);
    expect(rows.rows).toEqual([[50, 50], [25, 75]]);
  });
});

describe('fitLayout', () => {
  it('draws the chosen layout when there is room, and before anything is measured', () => {
    for (const id of LAYOUT_IDS) {
      expect(fitLayout(id, 1600, 1000)).toBe(id);
      expect(fitLayout(id, 0, 0)).toBe(id);
    }
  });

  it('turns columns into rows in a narrow window, and rows into columns in a short one', () => {
    expect(fitLayout('cols', 600, 800)).toBe('rows');
    expect(fitLayout('rows', 900, 380)).toBe('cols');
    expect(fitLayout('main', 600, 1000)).toBe('rows3');
    expect(fitLayout('rows3', 900, 500)).toBe('main');
  });

  it('shows one pane at a time when nothing fits', () => {
    expect(fitLayout('cols', 600, 380)).toBeNull();
    expect(fitLayout('grid', 600, 900)).toBeNull();
  });

  it('never picks a layout with panes below the minimum', () => {
    for (const id of LAYOUT_IDS) for (const w of [500, 700, 1100]) for (const h of [300, 500, 700]) {
      const fit = fitLayout(id, w, h);
      if (!fit || fit === 'single') continue;
      expect(w / LAYOUT_SHAPE[fit].length).toBeGreaterThanOrEqual(MIN_PANE_W);
      expect(h / Math.max(...LAYOUT_SHAPE[fit])).toBeGreaterThanOrEqual(MIN_PANE_H);
    }
  });
});

describe('reconcile', () => {
  it('returns the same object when nothing changed', () => {
    const v = view('cols', ['a', 'b']);
    expect(reconcile(v, 'a', open('a', 'b'))).toBe(v);
    expect(reconcile(v, '', open())).toBe(v);
  });

  it('a tool on screen gets the focus, a new one replaces the focused pane', () => {
    const v = view('cols', ['a', 'b']);
    expect(reconcile(v, 'b', open('a', 'b'))).toMatchObject({ panes: ['a', 'b'], focus: 1 });
    // `c` is not in the tabs yet: the tab is added right after.
    expect(reconcile({ ...v, focus: 1 }, 'c', open('a', 'b'))).toMatchObject({ panes: ['a', 'c'], focus: 1 });
  });

  it('a new tool fills an empty pane first, the picked one before others', () => {
    const v = view('main', ['a', null, null]);
    expect(reconcile(v, 'b', open('a'))).toMatchObject({ panes: ['a', 'b', null], focus: 1 });
    expect(reconcile({ ...v, target: 2 }, 'b', open('a'))).toMatchObject({ panes: ['a', null, 'b'], focus: 2 });
  });

  it('closing the tab of a pane removes it, or gives it to the next tab', () => {
    expect(reconcile(view('main', ['a', 'b', 'c']), 'a', open('a', 'c'))).toMatchObject({ layout: 'cols', panes: ['a', 'c'] });
    expect(reconcile(view('rows', ['a', 'b']), 'c', open('b', 'c'))).toMatchObject({ layout: 'rows', panes: ['c', 'b'], focus: 0 });
    expect(reconcile(view('cols', ['a', 'b']), 'b', open('b'))).toMatchObject({ layout: 'single', panes: ['b'], focus: 0 });
  });
});

describe('changing the layout', () => {
  it('grows with the open tabs, then with empty panes', () => {
    expect(setLayout(singleView('a'), 'main', ['b', 'a'])).toMatchObject({ panes: ['a', 'b', null], focus: 0 });
  });

  it('shrinks from the end and never drops the focused pane', () => {
    expect(setLayout(view('grid', ['a', null, 'c', 'd'], 3), 'cols', [])).toMatchObject({ panes: ['a', 'd'], focus: 1 });
    expect(setLayout(view('cols', ['a', 'b'], 1), 'single', [])).toMatchObject({ panes: ['b'], focus: 0 });
  });

  it('comes back to the last divided view with what is still open', () => {
    const single = setLayout(view('main', ['a', 'b', 'c'], 1), 'single', []);
    expect(restoreLast(single, ['a', 'b', 'c'])).toMatchObject({ layout: 'main', panes: ['a', 'b', 'c'], focus: 1 });
    expect(restoreLast(single, ['b', 'c', 'd'])).toMatchObject({ layout: 'main', panes: ['d', 'b', 'c'], focus: 1 });
    expect(restoreLast(singleView('a'), ['b'])).toMatchObject({ layout: 'cols', panes: ['a', 'b'] });
  });

  it('closing the focused pane moves the focus to a tool, not to an empty pane', () => {
    expect(closePane(view('main', ['a', null, 'c']), 0)).toMatchObject({ layout: 'cols', panes: [null, 'c'], focus: 1 });
  });

  it('a tool is never in two panes', () => {
    expect(putTool(view('cols', ['a', 'b']), 'b', 0)).toMatchObject({ panes: ['b', 'a'], focus: 0 });
  });
});

describe('dropping a tab', () => {
  it('splits a single pane near its edges only', () => {
    expect(dropZone(50, 400, 1000, 800, true)).toBe('left');
    expect(dropZone(500, 780, 1000, 800, true)).toBe('bottom');
    expect(dropZone(500, 400, 1000, 800, true)).toBe('center');
    expect(dropZone(50, 400, 1000, 800, false)).toBe('center');
  });

  it('puts the tool on that side', () => {
    expect(dropTool(singleView('a'), 'b', 0, 'top', [])).toMatchObject({ layout: 'rows', panes: ['b', 'a'], focus: 0 });
    // The tool already on screen: the other side takes the next tab, or waits.
    expect(dropTool(singleView('a'), 'a', 0, 'right', ['a', 'b'])).toMatchObject({ layout: 'cols', panes: ['b', 'a'], focus: 1 });
    expect(dropTool(singleView('a'), 'a', 0, 'left', ['a'])).toMatchObject({ panes: ['a', null], focus: 0 });
  });
});

describe('storage', () => {
  it('round-trips', () => {
    const v: PaneView = { ...view('main', ['a', 'b', null], 1), sizes: { main: { cols: [70, 30], rows: [[100], [40, 60]] } } };
    savePaneViews({ w1: v });
    expect(loadPaneViews(ws)).toEqual({ w1: v });
  });

  it('drops malformed views and sizes instead of failing', () => {
    storageSet('devtool-pane-layouts', JSON.stringify({
      a: { layout: 'nope', panes: ['x'] },
      b: { layout: 'cols', panes: ['x'] },
      c: { layout: 'cols', panes: ['x', 'x'], focus: 9, sizes: { cols: { cols: [90, 90], rows: [[100], [100]] }, toString: 1 } },
      d: null,
    }));
    expect(loadPaneViews(ws)).toEqual({ c: { layout: 'cols', panes: ['x', null], focus: 0, zoomed: false, sizes: {} } });
    storageSet('devtool-pane-layouts', '{broken');
    expect(loadPaneViews(ws)).toEqual({});
  });

  it('takes over the split of an older version, with its width', () => {
    storageSet('devtool-split-view', JSON.stringify({ right: 'b', ratio: 65 }));
    expect(loadPaneViews(ws).w1).toMatchObject({ layout: 'cols', panes: ['a', 'b'], focus: 0, sizes: { cols: { cols: [65, 35] } } });
    // The right pane had the focus: the left one was not saved, so another tab takes it.
    expect(loadPaneViews({ ...ws, activeToolId: 'b' }).w1).toMatchObject({ panes: ['a', 'b'], focus: 1 });
    storageSet('devtool-split-view', JSON.stringify({ right: null, ratio: 50 }));
    expect(loadPaneViews(ws).w1).toMatchObject({ layout: 'single', panes: ['a'] });
  });

  it('starts at the focused pane of a divided workspace, else where it always did', () => {
    const state = { workspaces: [{ ...ws, name: '' }], activeId: 'w1' };
    expect(startTool(state)).toBeNull();
    expect(startTool(null)).toBeNull();
    savePaneViews({ w1: view('cols', ['a', 'b'], 1) });
    expect(startTool(state)).toBe('b');
    savePaneViews({ w1: singleView('b') });
    expect(startTool(state)).toBeNull();
  });
});
