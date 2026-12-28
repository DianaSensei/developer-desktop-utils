import { useEffect, useRef } from 'react';

/** ⌘, / Ctrl+, opens Settings, as in other desktop apps. */
export function useSettingsShortcut(navigate: (path: string) => void) {
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey) return;
      if (!(e.metaKey || e.ctrlKey) || e.key !== ',') return;
      e.preventDefault();
      navigateRef.current('/settings');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
