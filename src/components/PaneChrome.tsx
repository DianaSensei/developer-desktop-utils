// The frame around each pane of a divided work area: its title bar, the
// draggable lines between panes, and what an empty pane offers.

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { ChevronDown, Maximize2, Minimize2, Repeat, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { allTools } from '@/lib/toolRegistry';
import { getRecentTools } from '@/lib/recentTools';
import { GROUP_OF_TOOL } from '@/lib/toolGroups';
import { DEFAULT_TOOL_ORDER } from '@/lib/toolDefs';
import { MIN_PANE_H, MIN_PANE_W, defaultSizes, moveDivider, type Divider, type LayoutId } from '@/lib/paneLayout';
import { useFeatures } from '@/contexts/FeatureContext';
import { useSplitView } from '@/contexts/SplitViewContext';
import { useWorkspaces } from '@/contexts/WorkspaceContext';
import { useLocale } from '@/contexts/LocaleContext';
import { requestCommandPalette } from '@/components/CommandPalette';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type Tool = (typeof allTools)[number];
const TOOLS = new Map(allTools.map((tool) => [tool.featureId, tool]));
const known = (id: string): Tool[] => { const tool = TOOLS.get(id); return tool ? [tool] : []; };

/** Tools offered for an empty pane. */
const SUGGESTED = 6;

export interface PaneBarProps {
  slot: number;
  /** This pane is shown by itself; the bar lists the others. */
  alone: boolean;
  /** Whether the panes fit side by side at all in this window. */
  fits: boolean;
}

/** Title bar of a pane: its tool (click to show another), full view and close. */
export function PaneBar({ slot, alone, fits }: Readonly<PaneBarProps>) {
  const split = useSplitView();
  const { tabs } = useWorkspaces();
  const { isFeatureEnabled } = useFeatures();
  const { t } = useLocale();
  if (!split) return null;
  const { panes, focus, zoomed } = split.view;
  const id = panes[slot];
  const tool = id ? TOOLS.get(id) : undefined;
  const label = tool?.label ?? t('shell.split.emptyTitle');
  const active = slot === focus;
  const Icon = tool?.icon;
  const siblings = (id ? GROUP_OF_TOOL.get(id)?.toolIds ?? [] : []).filter((x) => x !== id && isFeatureEnabled(x)).flatMap(known);
  const others = tabs.filter((tab) => tab.featureId !== id && !siblings.some((s) => s.featureId === tab.featureId));

  return (
    <div
      className={cn(
        '@container/bar flex h-6 shrink-0 items-center gap-1 border-b border-line pl-1.5 pr-1 text-[11px]',
        active && !alone ? 'bg-acc-tint text-acc-ink' : 'bg-chrome text-fg-mute',
      )}
    >
      {alone ? (
        <div role="tablist" aria-label={t('shell.split.panes')} className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {panes.map((p, i) => {
            const pane = p ? TOOLS.get(p) : undefined;
            if (!pane) return null;
            const PaneIcon = pane.icon;
            return (
              <button
                key={pane.featureId}
                type="button"
                role="tab"
                aria-selected={i === focus}
                onClick={() => split.focusPane(i)}
                className={cn(
                  'inline-flex h-5 shrink-0 items-center gap-1.5 rounded-md px-2 font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-focus',
                  i === focus ? 'bg-acc-tint text-acc-ink' : 'hover:bg-fg/[0.05] hover:text-fg',
                )}
              >
                <PaneIcon className="h-3 w-3" />
                {pane.label}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <DropdownMenu className="min-w-0">
            <DropdownMenuTrigger
              title={t('shell.split.pick', { label })}
              aria-label={t('shell.split.pick', { label })}
              className="inline-flex h-5 max-w-full items-center gap-1.5 rounded-md px-1.5 font-semibold transition-colors hover:bg-fg/[0.06] focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-focus"
            >
              {Icon && <Icon className="h-3 w-3 shrink-0" />}
              <span className="truncate">{label}</span>
              <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56">
              {siblings.length > 0 && (
                <>
                  <DropdownMenuLabel>{t('shell.split.related')}</DropdownMenuLabel>
                  {siblings.map((x) => <ToolItem key={x.featureId} tool={x} onPick={() => split.showIn(x.featureId, slot)} />)}
                </>
              )}
              {others.length > 0 && (
                <>
                  <DropdownMenuLabel>{t('shell.split.openTabs')}</DropdownMenuLabel>
                  {others.map((x) => <ToolItem key={x.featureId} tool={x} onPick={() => split.showIn(x.featureId, slot)} />)}
                </>
              )}
              {(siblings.length > 0 || others.length > 0) && <DropdownMenuSeparator />}
              <DropdownMenuItem
                icon={<Search className="h-3.5 w-3.5" />}
                onClick={() => { split.focusPane(slot); split.targetPane(slot); requestCommandPalette(); }}
              >
                {t('shell.split.findTool')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {/* The group's other tools stay one click away where there is room. */}
      {siblings.map((x) => (
        <button
          key={x.featureId}
          type="button"
          onClick={() => split.showIn(x.featureId, slot)}
          className="hidden h-5 shrink-0 items-center rounded-md px-1.5 text-fg-mute transition-colors hover:bg-fg/[0.06] hover:text-fg focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-focus @lg/bar:inline-flex"
        >
          {x.label}
        </button>
      ))}
      {!alone && panes.length === 2 && slot === 0 && (
        <BarButton label={t('shell.split.swap')} onClick={() => split.swap()}>
          <Repeat className="h-3 w-3" />
        </BarButton>
      )}
      {id && fits && (
        <BarButton
          label={t(zoomed ? 'shell.layout.unzoom' : 'shell.layout.zoom')}
          onClick={() => split.toggleZoom(slot)}
        >
          {zoomed ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
        </BarButton>
      )}
      <BarButton label={id ? t('shell.split.closePane', { label }) : t('shell.split.closeEmpty')} onClick={() => split.closePane(slot)}>
        <X className="h-3 w-3" />
      </BarButton>
    </div>
  );
}

function BarButton({ label, onClick, children }: Readonly<{ label: string; onClick: () => void; children: ReactNode }>) {
  return (
    <IconButton size="xs" title={label} aria-label={label} onClick={onClick} className="h-5 w-6 text-current">
      {children}
    </IconButton>
  );
}

function ToolItem({ tool, onPick }: Readonly<{ tool: Tool; onPick: () => void }>) {
  const Icon = tool.icon;
  return (
    <DropdownMenuItem icon={<Icon className="h-3.5 w-3.5 shrink-0" />} onClick={onPick}>
      <span className="truncate">{tool.label}</span>
    </DropdownMenuItem>
  );
}

/** Open tabs and recent tools to put in an empty pane, or a search for any other. */
export function EmptyPane({ slot }: Readonly<{ slot: number }>) {
  const split = useSplitView();
  const { tabs } = useWorkspaces();
  const { isFeatureEnabled } = useFeatures();
  const { t } = useLocale();
  if (!split) return null;
  const shown = new Set(split.view.panes);
  const offers = [...new Set([...tabs.map((tab) => tab.featureId), ...getRecentTools(), ...DEFAULT_TOOL_ORDER])]
    .filter((id) => id !== 'settings' && !shown.has(id) && isFeatureEnabled(id))
    .flatMap(known)
    .slice(0, SUGGESTED);
  return (
    <div className="@container flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto bg-card p-4">
      <p className="mt-auto max-w-xs text-center text-xs text-fg-mute">{t('shell.split.emptyHint')}</p>
      <div className="grid w-full max-w-sm grid-cols-1 gap-1.5 @xs:grid-cols-2">
        {offers.map((tool) => {
          const Icon = tool.icon;
          return (
            <Button
              key={tool.featureId}
              variant="outline"
              size="sm"
              className="justify-start gap-2 text-xs"
              onClick={() => split.showIn(tool.featureId, slot)}
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-fg-mute" />
              <span className="truncate">{tool.label}</span>
            </Button>
          );
        })}
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="mb-auto gap-1.5 text-xs text-fg-mute"
        onClick={() => { split.targetPane(slot); requestCommandPalette(); }}
      >
        <Search className="h-3.5 w-3.5" />
        {t('shell.split.findTool')}
      </Button>
    </div>
  );
}

/** How far an arrow key moves a divider, in percent; 0 for any other key. */
function keyStep(key: string, sideways: boolean): number {
  if (key === (sideways ? 'ArrowLeft' : 'ArrowUp')) return -5;
  return key === (sideways ? 'ArrowRight' : 'ArrowDown') ? 5 : 0;
}

/** Line between two panes: drag it, nudge it with the arrow keys, double-click to reset. */
export function PaneDivider({ divider, layout, host }: Readonly<{ divider: Divider; layout: LayoutId; host: HTMLElement | null }>) {
  const split = useSplitView();
  const { t } = useLocale();
  if (!split) return null;
  const x = divider.axis === 'x';
  const base = split.view.sizes[layout] ?? defaultSizes(layout);
  const move = (at: number) => {
    const rect = host?.getBoundingClientRect();
    const [least, room] = x ? [MIN_PANE_W, rect?.width] : [MIN_PANE_H, rect?.height];
    split.setSizes(layout, moveDivider(base, divider, at, room ? (least / room) * 100 : 10));
  };

  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !host) return;
    e.preventDefault();
    const el = e.currentTarget;
    // Captured, so a preview iframe under the pointer cannot swallow the drag.
    el.setPointerCapture?.(e.pointerId);
    const rect = host.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const at = x ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
      move(at * 100);
    };
    const stop = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };

  return (
    // The keys and the double-click bubble up from the separator, which is
    // the part that takes focus.
    <div
      role="presentation"
      onDoubleClick={() => split.setSizes(layout, null)}
      onKeyDown={(e) => {
        const step = keyStep(e.key, x);
        if (!step) return;
        e.preventDefault();
        move(divider.at + step);
      }}
      className={cn('absolute z-10', x ? 'w-2 -translate-x-1/2' : 'h-2 -translate-y-1/2')}
      style={x
        ? { left: `${divider.left}%`, top: `${divider.top}%`, height: `${divider.height}%` }
        : { left: `${divider.left}%`, top: `${divider.top}%`, width: `${divider.width}%` }}
    >
      <div
        role="separator"
        aria-orientation={x ? 'vertical' : 'horizontal'}
        aria-label={t('shell.split.resize')}
        title={t('shell.split.resize')}
        aria-valuenow={Math.round(divider.at)}
        tabIndex={0}
        onPointerDown={start}
        className={cn('group absolute inset-0 touch-none focus-visible:outline-hidden', x ? 'cursor-col-resize' : 'cursor-row-resize')}
      >
        <span
          className={cn(
            'absolute bg-line-strong transition-colors group-hover:bg-acc group-focus-visible:bg-acc group-active:bg-acc',
            x ? 'inset-y-0 left-1/2 w-px -translate-x-1/2' : 'inset-x-0 top-1/2 h-px -translate-y-1/2',
          )}
        />
      </div>
    </div>
  );
}
