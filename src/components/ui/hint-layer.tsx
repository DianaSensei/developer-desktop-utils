import * as React from 'react';
import { createPortal } from 'react-dom';

/** Wait before the first hint; none when moving on from a visible one. */
const DELAY = 350;
const WARM = 300;
const GAP = 8;
const MARGIN = 8;

/** The nearest element whose `title` should show as a hint. */
function hintTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest<HTMLElement>('button, a, [role="button"], [role="tab"], [data-hint]');
  if (!el) return null;
  if (!el.title && el.dataset.hintText === undefined) return null;
  if (el.hasAttribute('data-hint')) return el;
  // A visible label already says what the button does; its `title` stays a
  // plain native tooltip. `innerText` skips labels hidden by CSS.
  const text = (el.innerText ?? el.textContent ?? '').trim();
  return text === '' ? el : null;
}

/**
 * Shows the `title` of icon-only buttons as an app-styled hint, on hover and
 * on keyboard focus. Mounted once at the app root, so every icon button gets
 * the same hint without a wrapper at the call site (plugins included).
 *
 * While a hint is up the element's `title` is set aside, so the system
 * tooltip does not appear on top of it; it is put back on leave.
 */
export function HintLayer() {
  const [hint, setHint] = React.useState<{ text: string; rect: DOMRect } | null>(null);
  const [pos, setPos] = React.useState<{ left: number; top: number } | null>(null);
  const box = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    let current: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = false;
    let hiddenAt = -Infinity;

    const restore = () => {
      clearTimeout(timer);
      if (current) {
        const text = current.dataset.hintText;
        // React may have written a new title meanwhile; keep that one.
        if (text && !current.title) current.title = text;
        delete current.dataset.hintText;
        current = null;
      }
      if (shown) { shown = false; hiddenAt = performance.now(); setHint(null); }
    };

    const start = (el: HTMLElement, delay: number) => {
      if (el === current) return;
      restore();
      const text = el.title;
      if (!text) return;
      current = el;
      // An icon button must keep a name while its title is set aside.
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) el.setAttribute('aria-label', text);
      el.dataset.hintText = text;
      el.removeAttribute('title');
      timer = setTimeout(() => {
        if (!el.isConnected) { restore(); return; }
        shown = true;
        setPos(null);
        setHint({ text, rect: el.getBoundingClientRect() });
      }, delay);
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = hintTarget(e.target);
      if (el) start(el, performance.now() - hiddenAt < WARM || shown ? 0 : DELAY);
      else restore();
    };
    const onFocus = (e: FocusEvent) => {
      const el = hintTarget(e.target);
      if (el?.matches(':focus-visible')) start(el, 0);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') restore(); };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerdown', restore, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', restore);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', restore, true);
    document.documentElement.addEventListener('pointerleave', restore);
    return () => {
      restore();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerdown', restore, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', restore);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', restore, true);
      document.documentElement.removeEventListener('pointerleave', restore);
    };
  }, []);

  // Below the button; above it when there is no room, and never past the
  // window's sides.
  React.useLayoutEffect(() => {
    if (!hint || !box.current) return;
    const { offsetWidth: w, offsetHeight: h } = box.current;
    const { rect } = hint;
    const below = rect.bottom + GAP;
    setPos({
      left: Math.max(MARGIN, Math.min(rect.left + rect.width / 2 - w / 2, window.innerWidth - w - MARGIN)),
      top: below + h + MARGIN <= window.innerHeight ? below : rect.top - GAP - h,
    });
  }, [hint]);

  if (!hint) return null;
  return createPortal(
    <div
      ref={box}
      role="tooltip"
      className="pointer-events-none fixed z-[9999] max-w-[16rem] rounded-md border border-line glass-strong px-2 py-1.5 text-xs font-medium leading-snug text-fg shadow motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-fast"
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      {hint.text}
    </div>,
    document.body,
  );
}
