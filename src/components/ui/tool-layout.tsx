import * as React from 'react';
import { Eraser } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, type ButtonProps } from '@/components/ui/button';
import { CopyButton, type CopyButtonProps } from '@/components/ui/copy-button';
import { Textarea, type TextareaProps } from '@/components/ui/textarea';
import { useMessages } from '@/contexts/LocaleContext';
import UI from '@/components/ui/ui.messages';

/**
 * Shared full-height tool scaffolding so every tool (and the app chrome) speaks
 * one layout vocabulary instead of re-deriving the same flex/grid/border markup.
 *
 *   <ToolToolbar>            ← fixed glass header row for mode toggles / controls
 *   <ToolPanes>             ← vertical input/output split (each child = one pane)
 *     <ToolPane>
 *       <PaneHeader label="Input" hint={quickPasteHint} action={<PaneClearButton … />} />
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
        'shrink-0 min-h-ctl px-4 py-1 border-b border-line bg-chrome flex items-center justify-between gap-2',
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
      {action}
    </div>
  )
);
PaneHeader.displayName = 'PaneHeader';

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

/** Copy action of a `PaneHeader`: icon plus label, the same in every tool. */
function PaneCopyButton({ className, label, ...props }: CopyButtonProps) {
  const ui = useMessages(UI);
  return (
    <CopyButton
      label={label ?? ui('copy')}
      variant="ghost"
      size="sm"
      className={cn('h-6 px-2 text-xs text-fg-mute', className)}
      iconClassName="h-3.5 w-3.5"
      {...props}
    />
  );
}

/** Text action in a `PaneHeader` (Clear, Add…), sized like `PaneCopyButton`. */
function PaneButton({ className, ...props }: ButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn('h-6 gap-1.5 px-2 text-xs text-fg-mute', className)}
      {...props}
    />
  );
}

/** Empties the pane's input. Undo (⌘Z / Ctrl+Z) brings the text back. */
function PaneClearButton(props: Omit<ButtonProps, 'children'>) {
  const ui = useMessages(UI);
  return (
    <PaneButton {...props}>
      <Eraser className="h-3.5 w-3.5" />
      {ui('clear')}
    </PaneButton>
  );
}

/** Right-aligned group of pane actions. */
function PaneActions({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex shrink-0 items-center gap-0.5', className)} {...props} />;
}

export {
  ToolToolbar, ToolPanes, ToolPane, PaneHeader,
  PaneTextarea, PaneActions, PaneButton, PaneCopyButton, PaneClearButton,
};
