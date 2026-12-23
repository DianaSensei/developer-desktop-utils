import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input, type InputProps } from '@/components/ui/input';
import { IconSwap } from '@/components/ui/icon-motion';
import { useMessages } from '@/contexts/LocaleContext';
import UI from '@/components/ui/ui.messages';

export interface RevealInputProps extends Omit<InputProps, 'type'> {
  /** Controlled visibility; omit to let the field manage its own. */
  revealed?: boolean;
  onRevealedChange?: (revealed: boolean) => void;
  /** Names of the eye button in each state; default "Show" / "Hide". */
  showLabel?: string;
  hideLabel?: string;
}

/** Secret field with its show/hide eye inside the frame. Hidden by default. */
export const RevealInput = React.forwardRef<HTMLInputElement, RevealInputProps>(
  ({ revealed: revealedProp, onRevealedChange, showLabel, hideLabel, className, ...props }, ref) => {
    const ui = useMessages(UI);
    const [own, setOwn] = React.useState(false);
    const revealed = revealedProp ?? own;
    const label = revealed ? (hideLabel ?? ui('hide')) : (showLabel ?? ui('show'));
    return (
      <div className="relative">
        <Input ref={ref} type={revealed ? 'text' : 'password'} className={cn('pr-9', className)} {...props} />
        <button
          type="button"
          onClick={() => { if (revealedProp === undefined) setOwn(!revealed); onRevealedChange?.(!revealed); }}
          aria-label={label}
          title={label}
          aria-pressed={revealed}
          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-sm text-fg-mute transition-colors duration-fast ease-out-soft hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus"
        >
          <IconSwap on={revealed} off={Eye} icon={EyeOff} />
        </button>
      </div>
    );
  },
);
RevealInput.displayName = 'RevealInput';
