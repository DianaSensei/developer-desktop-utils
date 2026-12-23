import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Joins controls that act on the same thing into one frame (copy + download
 * the same image, expand + collapse the same tree, from ⇄ to). The shared
 * frame carries the relation, so each part can drop its own label or gap.
 *
 * Children are bordered controls: `<Button variant="outline">`,
 * `<SelectTrigger>`, a solid `<Button>`. Do not join unrelated actions, and
 * keep a destructive action out of the group.
 */
export const ButtonGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      role="group"
      className={cn(
        'inline-flex shrink-0 items-center',
        // One hairline between neighbours; the hovered or focused part comes
        // to the front so its own border and ring are complete.
        '[&>*]:rounded-none [&>*:first-child]:rounded-l-sm [&>*:last-child]:rounded-r-sm [&>*+*]:-ml-px',
        '[&>*]:relative [&>*:hover]:z-10 [&>*:focus-visible]:z-20',
        className,
      )}
      {...props}
    />
  ),
);
ButtonGroup.displayName = 'ButtonGroup';
