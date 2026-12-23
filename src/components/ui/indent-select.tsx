import { IndentIncrease } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useMessages } from '@/contexts/LocaleContext';
import UI from '@/components/ui/ui.messages';

export interface IndentSelectProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  /** Choices in order: a number of spaces, or `tab`. */
  options: readonly T[];
  className?: string;
}

/**
 * Indent size of formatted output. The icon stands for "Indent" and the
 * trigger shows only the size; the open list spells it out.
 */
export function IndentSelect<T extends string>({ value, onValueChange, options, className }: IndentSelectProps<T>) {
  const ui = useMessages(UI);
  const full = (v: string) => (v === 'tab' ? ui('indentTab') : ui('indentSpaces', { n: v }));
  const name = `${ui('indent')}: ${full(value)}`;
  return (
    <Select value={value} onValueChange={(v) => onValueChange(v as T)}>
      <SelectTrigger aria-label={name} title={name} data-hint="" className={cn('w-auto gap-1.5 px-2.5 text-xs', className)}>
        <span className="flex items-center gap-1.5">
          <IndentIncrease className="h-3.5 w-3.5 shrink-0 text-fg-mute" />
          <SelectValue>{value === 'tab' ? 'Tab' : value}</SelectValue>
        </span>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => <SelectItem key={o} value={o}>{full(o)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
