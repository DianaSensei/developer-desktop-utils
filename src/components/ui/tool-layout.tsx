import * as React from 'react';
import {
  ClipboardPaste, Columns2, Eraser, PanelBottomClose, PanelBottomOpen, PanelLeftClose, PanelLeftOpen, PanelRightClose,
  PanelRightOpen, PanelTopClose, PanelTopOpen, Rows2, Undo2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, type ButtonProps } from '@/components/ui/button';
import { CopyButton, type CopyButtonProps } from '@/components/ui/copy-button';
import { IconButton } from '@/components/ui/icon-button';
import { IconSwap } from '@/components/ui/icon-motion';
import { useSplitPane } from '@/components/ui/split-pane';
import { Textarea, type TextareaProps } from '@/components/ui/textarea';
import { useMessages } from '@/contexts/LocaleContext';
import { readTextFromClipboard } from '@/lib/clipboard';
import UI from '@/components/ui/ui.messages';

/**
 * Shared full-height tool scaffolding so every tool (and the app chrome) speaks
 * one layout vocabulary instead of re-deriving the same flex/grid/border markup.
 *
 *   <ToolToolbar>            ← fixed glass header row for mode toggles / controls
 *   <ToolPanes>             ← vertical input/output split (each child = one pane)
 *     <ToolPane>
 *       <PaneHeader label="Input" hint={quickPasteHint} action={<PaneInputButton … />} />
 *       <PaneTextarea … />
 *     </ToolPane>
 *     <ToolPane>
 *       <PaneHeader label="Output" action={<PaneCopyButton … />} />
 *       <PaneTextarea readOnly … />
 *     </ToolPane>
 *   </ToolPanes>
 *
 * Text tools with one input and one output use `SplitPane` instead of
 * `ToolPanes`: side by side with a draggable divider, stacked when narrow.
 * With `useSplitLayout` the headers also offer the other arrangement and one
 * pane alone.
 */

// Fixed top control row — opaque chrome, matches the app header.
const ToolToolbar = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('shrink-0 header-chrome px-4 py-2.5', className)} {...props} />
  )
);
ToolToolbar.displayName = 'ToolToolbar';

// Vertical split filling the remaining height. `rows` controls the split count.
const ToolPanes = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { rows?: 2 | 3 }
>(({ className, rows = 2, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'flex-1 min-h-0 grid divide-y divide-line overflow-hidden',
      rows === 3 ? 'grid-rows-3' : 'grid-rows-2',
      className
    )}
    {...props}
  />
));
ToolPanes.displayName = 'ToolPanes';

// A single pane within ToolPanes: a column with its own header and scroll
// body. Uses `--card`, the brightest surface, with the surrounding chrome a
// step darker, as in IDEs.
const ToolPane = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-1 flex-col min-h-0 min-w-0 bg-card', className)} {...props} />
  )
);
ToolPane.displayName = 'ToolPane';

// The thin labelled bar atop a pane: label on the left, optional action on the
// right (e.g. a CopyButton), with an optional muted hint beside the label.
export interface PaneHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode;
  hint?: React.ReactNode;
  action?: React.ReactNode;
}
const PaneHeader = React.forwardRef<HTMLDivElement, PaneHeaderProps>(
  ({ className, label, hint, action, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        // Solid `--chrome` bar separated by a `--line` border. `min-h-ctl`: the
        // same height with or without actions, so headers of side-by-side
        // panes line up.
        // `@container/pane`: action labels fold away when this bar is narrow
        // (see `PaneActionLabel`).
        '@container/pane shrink-0 min-h-ctl px-4 py-1 border-b border-line bg-chrome flex items-center justify-between gap-2',
        className
      )}
      {...props}
    >
      <div className="flex min-w-0 items-center gap-2">
        {/* Eyebrow label (small caps, wide tracking) so it reads as a label,
            not data. */}
        <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-mute">{label}</span>
        {hint && <span className="truncate text-[11px] text-fg-mute">{hint}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {action}
        <PaneLayoutButtons />
      </div>
    </div>
  )
);
PaneHeader.displayName = 'PaneHeader';

/** Which side the other pane is on, and the icons that hide it and bring it back. */
const OTHER_PANE = {
  first: { horizontal: [PanelRightClose, PanelRightOpen], vertical: [PanelBottomClose, PanelBottomOpen] },
  second: { horizontal: [PanelLeftClose, PanelLeftOpen], vertical: [PanelTopClose, PanelTopOpen] },
} as const;

/**
 * Layout of the `SplitPane` around this pane: show it alone, and (in the
 * second pane) put the two side by side or on top of each other. `PaneHeader`
 * includes it; a pane with a bar of its own renders it there. Nothing outside
 * a split that remembers its layout.
 */
function PaneLayoutButtons({ className }: Readonly<{ className?: string }>) {
  const ui = useMessages(UI);
  const split = useSplitPane();
  if (!split) return null;
  const [Hide, Show] = OTHER_PANE[split.side][split.direction];
  const Turn = split.direction === 'horizontal' ? Rows2 : Columns2;
  const turnLabel = ui(split.direction === 'horizontal' ? 'stackPanes' : 'sidePanes');
  const soloLabel = ui(split.solo ? 'bothPanes' : 'onlyThisPane');
  return (
    <span className={cn('inline-flex shrink-0 items-center', className)}>
      {split.side === 'second' && !split.solo && split.toggleDirection && (
        <IconButton size="xs" title={turnLabel} aria-label={turnLabel} onClick={split.toggleDirection}>
          <Turn className="h-3.5 w-3.5" />
        </IconButton>
      )}
      <IconButton size="xs" title={soloLabel} aria-label={soloLabel} aria-pressed={split.solo} active={split.solo} onClick={split.toggleSolo}>
        <IconSwap on={split.solo} icon={Show} off={Hide} className="h-3.5 w-3.5" />
      </IconButton>
    </span>
  );
}

/** Text area that fills a pane: no border, radius or ring of its own. */
const PaneTextarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <Textarea
      ref={ref}
      className={cn(
        'flex-1 min-h-0 resize-none rounded-none border-0 p-4 font-mono text-sm focus-visible:ring-0 focus-visible:ring-offset-0',
        className
      )}
      {...props}
    />
  )
);
PaneTextarea.displayName = 'PaneTextarea';

/**
 * Label of a pane action. In a narrow `PaneHeader` it is hidden and the icon
 * stands alone (the button's `title` shows as a hint), so the bar keeps one
 * line. Outside a `PaneHeader` it always shows.
 */
function PaneActionLabel({ children }: { children: React.ReactNode }) {
  return <span className="@max-xs/pane:hidden">{children}</span>;
}

/** Copy action of a `PaneHeader`: icon plus label, the same in every tool. */
function PaneCopyButton({ className, label, ...props }: CopyButtonProps) {
  const ui = useMessages(UI);
  return (
    <CopyButton
      label={label ?? ui('copy')}
      labelClassName="@max-xs/pane:hidden"
      variant="ghost"
      size="sm"
      className={cn('h-6 px-2 text-xs text-fg-mute', className)}
      iconClassName="h-3.5 w-3.5"
      {...props}
    />
  );
}

export interface PaneButtonProps extends ButtonProps {
  /**
   * Icon plus label, the label folding away in a narrow header. Prefer this
   * to passing both as children, which never folds.
   */
  icon?: React.ReactNode;
  label?: string;
}

/** Text action in a `PaneHeader` (Clear, Add…), sized like `PaneCopyButton`. */
function PaneButton({ className, icon, label, title, children, ...props }: PaneButtonProps) {
  return (
    <Button
      title={title ?? label}
      aria-label={label}
      type="button"
      variant="ghost"
      size="sm"
      className={cn('h-6 gap-1.5 px-2 text-xs text-fg-mute', className)}
      {...props}
    >
      {icon}
      {label && <PaneActionLabel>{label}</PaneActionLabel>}
      {children}
    </Button>
  );
}

/** Empties the pane's input. For a text input prefer `PaneInputButton`. */
function PaneClearButton(props: Omit<ButtonProps, 'children'>) {
  const ui = useMessages(UI);
  return <PaneButton icon={<Eraser className="h-3.5 w-3.5" />} label={ui('clear')} {...props} />;
}

/** How long "Undo" is offered after a clear. */
const UNDO_MS = 8000;

export interface PaneInputButtonProps {
  value: string;
  onChange: (value: string) => void;
}

/**
 * The one action an input pane needs right now, in one place: Paste while it
 * is empty, Clear once it has text, Undo for a moment after a clear. Keyboard
 * undo (⌘Z / Ctrl+Z) and paste keep working as before.
 */
function PaneInputButton({ value, onChange }: PaneInputButtonProps) {
  const ui = useMessages(UI);
  const [cleared, setCleared] = React.useState('');
  const [nothingToPaste, setNothingToPaste] = React.useState(false);

  // The offer ends when new text arrives or the time is up.
  React.useEffect(() => { if (value) { setCleared(''); setNothingToPaste(false); } }, [value]);
  React.useEffect(() => {
    if (!cleared) return;
    const t = setTimeout(() => setCleared(''), UNDO_MS);
    return () => clearTimeout(t);
  }, [cleared]);
  React.useEffect(() => {
    if (!nothingToPaste) return;
    const t = setTimeout(() => setNothingToPaste(false), 1600);
    return () => clearTimeout(t);
  }, [nothingToPaste]);

  const paste = async () => {
    const text = await readTextFromClipboard();
    if (text) onChange(text);
    else setNothingToPaste(true);
  };

  const state = value ? 'clear' : cleared ? 'undo' : 'paste';
  const icon = 'h-3.5 w-3.5 motion-safe:animate-pop-in';
  // `key` on the icon: each state pops in, so the change of meaning is seen.
  // The button itself stays, and keeps keyboard focus.
  if (state === 'clear') {
    return (
      <PaneButton
        icon={<Eraser key="clear" className={icon} />}
        label={ui('clear')}
        onClick={() => { setCleared(value); onChange(''); }}
      />
    );
  }
  if (state === 'undo') {
    return (
      <PaneButton
        icon={<Undo2 key="undo" className={icon} />}
        label={ui('undo')}
        title={ui('undoClear')}
        onClick={() => onChange(cleared)}
        className="text-acc-ink"
      />
    );
  }
  return (
    <PaneButton
      icon={<ClipboardPaste key="paste" className={icon} />}
      label={nothingToPaste ? ui('clipboardEmpty') : ui('paste')}
      title={nothingToPaste ? undefined : ui('pasteTitle')}
      onClick={() => { void paste(); }}
    />
  );
}

/** Right-aligned group of pane actions. */
function PaneActions({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex shrink-0 items-center gap-0.5', className)} {...props} />;
}

export {
  ToolToolbar, ToolPanes, ToolPane, PaneHeader,
  PaneTextarea, PaneActions, PaneButton, PaneCopyButton, PaneClearButton, PaneInputButton,
  PaneLayoutButtons,
};
