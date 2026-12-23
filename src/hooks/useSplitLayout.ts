import { useMemo } from 'react';
import { usePluginState, type PluginSdk } from '@/platform';
import type { SplitArrange, SplitLayout, SplitSide } from '@/components/ui/split-pane';

/**
 * Everything a tool's two-pane split remembers: the size for side by side and
 * for stacked, which of the two the user prefers (`auto` until they say so),
 * and a pane shown alone. Spread it into `SplitPane`; the panes' `PaneHeader`s
 * then show the buttons.
 *
 * `initialPercent` is the first pane's share before the user drags, and what
 * a double-click on the divider goes back to.
 */
export function useSplitLayout(sdk: PluginSdk, initialPercent = 50, name = 'layout'): SplitLayout {
  // `<name>:split` predates the rest and holds the side-by-side size.
  const [percent, onPercentChange] = usePluginState(sdk, `${name}:split`, initialPercent);
  const [stackedPercent, onStackedPercentChange] = usePluginState(sdk, `${name}:splitStacked`, 50);
  const [arrange, onArrangeChange] = usePluginState<SplitArrange>(sdk, `${name}:arrange`, 'auto');
  const [solo, onSoloChange] = usePluginState<SplitSide | null>(sdk, `${name}:solo`, null);
  return useMemo(() => ({
    percent, onPercentChange, stackedPercent, onStackedPercentChange, initialPercent, arrange, onArrangeChange, solo, onSoloChange,
  }), [percent, onPercentChange, stackedPercent, onStackedPercentChange, initialPercent, arrange, onArrangeChange, solo, onSoloChange]);
}
