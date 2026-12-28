import { useEffect, useRef } from 'react';
import { subscribeHandoff, takeHandedText, type Handoff } from '@/lib/toolHandoff';

/**
 * Receives text handed to this tool by ⌘K, both when the tool opens for it and
 * when it was already open. `enabled` delays it, e.g. until a value stored in
 * the vault has loaded and can no longer overwrite it.
 */
export function useHandedText(target: string, onText: (text: string, kind: Handoff['kind']) => void, enabled = true) {
  const handler = useRef(onText);
  handler.current = onText;

  useEffect(() => {
    if (!enabled) return;
    const take = () => {
      const handed = takeHandedText(target);
      if (handed) handler.current(handed.text, handed.kind);
    };
    take();
    return subscribeHandoff(take);
  }, [target, enabled]);
}
