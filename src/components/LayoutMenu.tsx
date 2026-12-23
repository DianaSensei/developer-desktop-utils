// Header control of the work area: one button divides it (or goes back to one
// pane), the arrow beside it opens every arrangement.

import { useMemo, useState } from 'react';
import { ChevronDown, Maximize2, Minimize2, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IS_MAC } from '@/lib/platform';
import type { TranslationKey } from '@/lib/i18n';
import { LAYOUT_IDS, LAYOUT_SHAPE, defaultSizes, fitLayout, type LayoutId } from '@/lib/paneLayout';
import { useSplitView } from '@/contexts/SplitViewContext';
import { useLocale } from '@/contexts/LocaleContext';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export const LAYOUT_LABEL: Record<LayoutId, TranslationKey> = {
  single: 'shell.layout.single',
  cols: 'shell.layout.cols',
  rows: 'shell.layout.rows',
  main: 'shell.layout.main',
  cols3: 'shell.layout.cols3',
  rows3: 'shell.layout.rows3',
  grid: 'shell.layout.grid',
};

/** React keys for the columns of a glyph; they never move. */
const COLUMN_KEYS = ['first', 'second', 'third'];

/** The arrangement as a small picture. */
export function LayoutGlyph({ layout, className }: Readonly<{ layout: LayoutId; className?: string }>) {
  const { cols } = defaultSizes(layout);
  return (
    <span aria-hidden className={cn('flex h-4 w-[18px] shrink-0 gap-px', className)}>
      {LAYOUT_SHAPE[layout].map((rows, c) => (
        <span key={COLUMN_KEYS[c]} className="flex min-w-0 flex-col gap-px" style={{ flexGrow: cols[c], flexBasis: 0 }}>
          {Array.from({ length: rows }, (_, r) => (
            <span key={r} className="min-h-0 flex-1 border border-current" />
          ))}
        </span>
      ))}
    </span>
  );
}

const mod = IS_MAC ? '⌘' : 'Ctrl+';
const shift = IS_MAC ? '⇧' : 'Shift+';

export function SplitToggle({ compact = false }: Readonly<{ compact?: boolean }>) {
  const split = useSplitView();
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const chosen = split?.view.layout ?? 'single';
  // What the window has room for, when that is not what was chosen.
  const drawn = useMemo(() => {
    const host = open ? document.querySelector('[data-pane-host]')?.getBoundingClientRect() : undefined;
    const fit = host ? fitLayout(chosen, host.width, host.height) ?? 'single' : chosen;
    return fit === chosen ? null : fit;
  }, [open, chosen]);
  if (!split) return null;
  const { layout, zoomed, last, sizes } = split.view;
  const on = layout !== 'single';
  const label = on ? t('shell.split.close') : t('shell.split.toggle');
  const button = cn(
    'inline-flex h-full items-center justify-center transition-colors focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus',
    on ? 'hover:bg-acc/10' : 'hover:bg-sunk hover:text-fg',
  );
  return (
    <div className={cn('flex shrink-0 items-center rounded-sm', compact ? 'h-6' : 'h-ctl', on ? 'bg-acc-tint text-acc-ink' : 'text-fg-mute/70')}>
      <button
        type="button"
        onClick={() => split.toggleSplit()}
        title={String.raw`${label} (${mod}\)`}
        aria-label={label}
        aria-pressed={on}
        className={cn(button, 'rounded-l-sm', compact ? 'w-7' : 'w-8')}
      >
        <LayoutGlyph layout={on ? layout : last?.layout ?? 'cols'} className={compact ? 'h-3 w-3.5' : undefined} />
      </button>
      <DropdownMenu open={open} onOpenChange={setOpen} className="h-full">
        <DropdownMenuTrigger
          title={t('shell.layout.menu')}
          aria-label={t('shell.layout.menu')}
          className={cn(button, 'rounded-r-sm', compact ? 'w-4' : 'w-5')}
        >
          <ChevronDown className="h-3 w-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>{t('shell.layout.title')}</DropdownMenuLabel>
          <div className="grid grid-cols-4 gap-1 p-1">
            {LAYOUT_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={id === layout}
                onClick={() => { split.setLayout(id); setOpen(false); }}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-md px-1 py-2 text-center text-[11px] leading-tight transition-colors',
                  'focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus',
                  id === layout ? 'bg-acc-tint text-acc-ink' : 'text-fg-mute hover:bg-fg/[0.05] hover:text-fg',
                )}
              >
                <LayoutGlyph layout={id} className="h-6 w-8" />
                {t(LAYOUT_LABEL[id])}
              </button>
            ))}
          </div>
          {on && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                icon={zoomed ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                onClick={() => split.toggleZoom()}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">{t(zoomed ? 'shell.layout.unzoom' : 'shell.layout.zoom')}</span>
                  <span className="shrink-0 font-mono text-[11px] text-fg-mute">{`${mod}${shift}\\`}</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Scale className="h-3.5 w-3.5" />}
                disabled={!sizes[layout]}
                className="disabled:pointer-events-none disabled:opacity-50"
                onClick={() => split.setSizes(layout, null)}
              >
                {t('shell.layout.reset')}
              </DropdownMenuItem>
            </>
          )}
          <p className="px-2 pb-1 pt-1.5 text-[11px] leading-snug text-fg-mute">
            {drawn
              ? t('shell.layout.tight', { chosen: t(LAYOUT_LABEL[chosen]), drawn: t(LAYOUT_LABEL[drawn]) })
              : t('shell.layout.dragHint')}
          </p>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
