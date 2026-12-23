import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Play, Trophy, ArrowDown, Eraser, Check, Repeat, Timer } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';
import { randomBelow } from '@/lib/secureRandom';
import { useQuickPaste, useQuickPasteHint } from '@/hooks/useQuickPaste';
import { useInputHistory } from '@/hooks/useInputHistory';
import { useMessages } from '@/contexts/LocaleContext';
import COMMON from '@/components/tools/common.messages';
import MESSAGES from '@/components/tools/LuckyWheel.messages';
import { ToggleChip } from '@/components/ui/toggle-chip';

const SIZE = 460; // internal canvas size (device px handled via DPR)
const PULSE_MS = 1600;
const MAX_HISTORY = 200;
const SPIN_DURATIONS = [2, 3, 4, 6, 8] as const; // selectable spin lengths (seconds)
const AUTO_GAP_MS = 750; // pause between auto-spins so each winner is visible

interface SpinResult {
  choice: string;
  time: number; // epoch ms
}

// All non-empty, trimmed lines — duplicates are kept by default (more copies of
// a value = higher odds). The "unique only" toggle collapses them.
function parseLines(value: string): string[] {
  return value.split('\n').map((l) => l.trim()).filter(Boolean);
}

// Collapse duplicates, preserving first-seen order.
function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((x) => (seen.has(x) ? false : (seen.add(x), true)));
}

// Evenly-spaced hues so any number of segments stays readable.
function segmentColor(i: number, n: number): string {
  const hue = Math.round((i * 360) / Math.max(n, 1));
  return `hsl(${hue} 65% 52%)`;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

function drawWheel(
  ctx: CanvasRenderingContext2D,
  size: number,
  choices: string[],
  rotation: number,
  highlight: { index: number; intensity: number } | null,
) {
  const n = choices.length;
  const cx = size / 2;
  const cy = size / 2;
  const radius = size / 2 - 6;

  ctx.clearRect(0, 0, size, size);

  if (n === 0) {
    ctx.fillStyle = 'rgba(120,120,120,0.12)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const seg = (Math.PI * 2) / n;

  for (let i = 0; i < n; i++) {
    const start = rotation + i * seg;
    const end = start + seg;

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, start, end);
    ctx.closePath();
    ctx.fillStyle = segmentColor(i, n);
    ctx.fill();

    // Winning-segment glow (pulses after the wheel lands).
    if (highlight && highlight.index === i) {
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${0.12 + highlight.intensity * 0.28})`;
      ctx.fill();
      ctx.restore();
    }

    // Label
    // On the left half the text would read upside down, so turn it a half
    // turn and anchor it from the other side.
    const mid = start + seg / 2;
    const norm = ((mid % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const flip = norm > Math.PI / 2 && norm < (Math.PI * 3) / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(flip ? mid + Math.PI : mid);
    ctx.textAlign = flip ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    const fontSize = Math.max(11, Math.min(18, 220 / Math.max(n, 6)));
    ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
    const label = choices[i];
    const maxChars = Math.max(6, Math.floor((radius - 28) / (fontSize * 0.55)));
    const text = label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;
    ctx.fillText(text, flip ? -(radius - 16) : radius - 16, 0);
    ctx.restore();
  }

  // Hub — proportional so it stays balanced at any rendered size
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.057, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.stroke();

  // Outer ring — stroke sits just inside the radius so it never gets clipped
  // at the bitmap edge (a clipped stroke is what made the rim look jagged).
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 2, 0, Math.PI * 2);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.stroke();
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function LuckyWheel() {
  const m = useMessages(MESSAGES);
  const c = useMessages(COMMON);
  const quickPasteHint = useQuickPasteHint();
  const sdk = usePluginSdkFor('lucky-wheel');
  const [raw, setRaw] = usePluginState(sdk, 'luckywheel:choices', 'Pizza\nSushi\nBurger\nSalad\nTacos\nNoodles', { legacyKey: 'devtool:luckywheel:choices' });
  const [uniqueOnly, setUniqueOnly] = usePluginState(sdk, 'luckywheel:uniqueOnly', false, { legacyKey: 'devtool:luckywheel:uniqueOnly' });
  const [removeOnWin, setRemoveOnWin] = usePluginState(sdk, 'luckywheel:removeOnWin', false, { legacyKey: 'devtool:luckywheel:removeOnWin' });
  const [history, setHistory] = usePluginState<SpinResult[]>(sdk, 'luckywheel:history', [], { legacyKey: 'devtool:luckywheel:history' });
  const [spinSec, setSpinSec] = usePluginState(sdk, 'luckywheel:spinSec', 4, { legacyKey: 'devtool:luckywheel:spinSec' });
  const [autoCount, setAutoCount] = usePluginState(sdk, 'luckywheel:autoCount', 3, { legacyKey: 'devtool:luckywheel:autoCount' });
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [spinning, setSpinning] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0); // remaining spins in an auto run (0 = not auto)
  const [winner, setWinner] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef(SIZE); // logical (CSS) size the canvas is currently rendered at
  const rotationRef = useRef(0);
  const highlightRef = useRef<{ index: number; intensity: number } | null>(null);
  const spinRaf = useRef<number | null>(null);
  const pulseRaf = useRef<number | null>(null);
  const aliveRef = useRef(true); // false after unmount — stops an in-flight auto run

  useQuickPaste(setRaw);
  useInputHistory(raw, setRaw);

  const choices = useMemo(() => {
    const lines = parseLines(raw);
    return uniqueOnly ? dedupe(lines) : lines;
  }, [raw, uniqueOnly]);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    drawWheel(ctx, sizeRef.current, choices, rotationRef.current, highlightRef.current);
  }, [choices]);

  // Match the backing store to the canvas's actual on-screen size × DPR so the
  // circle is rasterized at native device resolution. Without this the fixed
  // bitmap got bitmap-scaled to fit, which re-aliased the rim (jagged edge).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sync = () => {
      const cssSize = Math.round(canvas.getBoundingClientRect().width);
      if (cssSize <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      const next = Math.round(cssSize * dpr);
      if (canvas.width !== next || canvas.height !== next) {
        canvas.width = next;
        canvas.height = next;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.current = cssSize;
      render();
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [render]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (spinRaf.current) cancelAnimationFrame(spinRaf.current);
      if (pulseRaf.current) cancelAnimationFrame(pulseRaf.current);
    };
  }, []);

  const startPulse = useCallback((index: number) => {
    const t0 = performance.now();
    const tick = (now: number) => {
      const e = now - t0;
      if (e >= PULSE_MS) {
        highlightRef.current = null;
        render();
        return;
      }
      highlightRef.current = { index, intensity: Math.sin(e / 110) * 0.5 + 0.5 };
      render();
      pulseRaf.current = requestAnimationFrame(tick);
    };
    pulseRaf.current = requestAnimationFrame(tick);
  }, [render]);

  // Animate the wheel so a specific slice lands centered under the top pointer.
  // Resolves once the wheel stops and the winner is recorded.
  const spinTo = useCallback((index: number) => new Promise<void>((resolve) => {
    if (pulseRaf.current) cancelAnimationFrame(pulseRaf.current);
    highlightRef.current = null;

    const n = choices.length;
    const seg = (Math.PI * 2) / n;
    const pointer = -Math.PI / 2;
    const start = rotationRef.current;
    // Rotation that puts slice `index` centered under the pointer …
    const base = pointer - index * seg - seg / 2;
    // … then add 5–7 extra full turns beyond the current angle.
    const turns = 5 + randomBelow(3);
    const k = Math.ceil((start + turns * Math.PI * 2 - base) / (Math.PI * 2));
    const target = base + k * Math.PI * 2;
    const dur = Math.max(600, spinSec * 1000);
    const t0 = performance.now();

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      rotationRef.current = start + (target - start) * easeOutCubic(p);
      render();
      if (p < 1) {
        spinRaf.current = requestAnimationFrame(tick);
        return;
      }
      rotationRef.current = target;
      render();
      startPulse(index);
      const win = choices[index];
      setWinner(win);
      setHistory((h) => [...h, { choice: win, time: Date.now() }].slice(-MAX_HISTORY));
      resolve();
    };
    spinRaf.current = requestAnimationFrame(tick);
  }), [choices, spinSec, render, startPulse, setHistory]);

  const removeFromRaw = useCallback((win: string) => {
    // Unique mode: drop every copy. Otherwise drop just one winning slice so
    // remaining duplicates keep their odds.
    let dropped = false;
    const kept = raw.split('\n').filter((l) => {
      if (l.trim() !== win) return true;
      if (uniqueOnly) return false;
      if (dropped) return true;
      dropped = true;
      return false;
    });
    setRaw(kept.join('\n'));
  }, [raw, uniqueOnly, setRaw]);

  const spin = useCallback(async () => {
    if (spinning || choices.length < 2) return;
    setSpinning(true);
    setWinner(null);
    const idx = randomBelow(choices.length);
    await spinTo(idx);
    setSpinning(false);
    if (removeOnWin) removeFromRaw(choices[idx]);
  }, [spinning, choices, removeOnWin, spinTo, removeFromRaw]);

  // Auto-spin X times, drawing X distinct slices (X must be < candidate count).
  // Non-destructive: the choices list is left untouched.
  const autoSpin = useCallback(async () => {
    const n = choices.length;
    const count = Math.min(Math.floor(autoCount), n - 1);
    if (spinning || n < 2 || count < 1) return;

    aliveRef.current = true;
    setSpinning(true);
    setWinner(null);
    const drawn = new Set<number>();
    for (let s = 0; s < count; s++) {
      if (!aliveRef.current) break;
      setAutoLeft(count - s);
      let idx = randomBelow(n);
      while (drawn.has(idx)) idx = randomBelow(n);
      drawn.add(idx);
      await spinTo(idx);
      if (s < count - 1) await new Promise((r) => setTimeout(r, AUTO_GAP_MS));
    }
    setAutoLeft(0);
    setSpinning(false);
  }, [spinning, choices, autoCount, spinTo]);

  const clearHistory = useCallback(() => {
    setHistory([]);
    setWinner(null);
    if (pulseRaf.current) cancelAnimationFrame(pulseRaf.current);
    highlightRef.current = null;
    render();
  }, [setHistory, render]);

  const maxAuto = Math.max(1, choices.length - 1);

  const sortedHistory = useMemo(() => {
    const rows = history.map((h, i) => ({ ...h, seq: i + 1 }));
    rows.sort((a, b) => (sortDir === 'desc' ? b.time - a.time : a.time - b.time));
    return rows;
  }, [history, sortDir]);

  return (
    // Laid out by the tool pane's own width (container query), not the
    // window's: the sidebar takes 224px, so `lg:` fired with only ~800px of
    // room. Narrow: one scrolling column, wheel first so Spin stays in reach.
    // Wide: two columns that each fill the height.
    <div className="@container h-full">
    <div className="flex h-full flex-col divide-y overflow-y-auto @3xl:grid @3xl:grid-cols-2 @3xl:auto-rows-[minmax(420px,1fr)] @3xl:divide-x @3xl:divide-y-0">
      {/* Options + history */}
      <div className="flex min-h-[420px] shrink-0 flex-col gap-3 p-4 @3xl:min-h-0 @3xl:shrink">
        <div className="flex min-h-0 flex-[3] flex-col">
          <div className="mb-1.5 flex items-center justify-between">
            <Label className="text-xs">{m('choices')} <span className="text-fg-mute">{m('onePerLine', { hint: quickPasteHint })}</span></Label>
            <span className="text-[11px] text-fg-mute">{m(uniqueOnly ? 'uniqueCount' : 'sliceCount', { n: choices.length })}</span>
          </div>
          <Textarea
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder={m('placeholder')}
            className="min-h-0 flex-1 resize-none font-mono text-sm"
            spellCheck={false}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ToggleChip pressed={uniqueOnly} onPressedChange={setUniqueOnly} title={m('uniqueOnlyHint')} className="gap-1.5">
              {uniqueOnly && <Check className="h-3 w-3" />}
              {m('uniqueOnly')}
            </ToggleChip>
            <ToggleChip pressed={removeOnWin} onPressedChange={setRemoveOnWin} title={m('removeWinnerHint')} className="gap-1.5">
              {removeOnWin && <Check className="h-3 w-3" />}
              {m('removeWinner')}
            </ToggleChip>
          </div>

          <div className="mt-2 flex items-center gap-2 text-xs text-fg-mute">
            <Timer className="h-3.5 w-3.5" />
            <span>{m('spinTime')}</span>
            <Select value={String(spinSec)} onValueChange={(v) => setSpinSec(Number(v))}>
              <SelectTrigger className="h-ctl w-[4.5rem] text-xs rounded-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SPIN_DURATIONS.map((s) => <SelectItem key={s} value={String(s)}>{s}s</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Winner history — fills the remaining space, kept shorter than the input above */}
        <div className="flex min-h-0 flex-[2] flex-col">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium">
              {m('spinHistory')} <span className="text-fg-mute/60">{history.length}</span>
            </span>
            {history.length > 0 && (
              <button
                type="button"
                onClick={clearHistory}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-fg-mute transition-colors hover:bg-bg-2 hover:text-fg"
              >
                <Eraser className="h-3 w-3" /> {c('clear')}
              </button>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
            <div className="grid grid-cols-[2.5rem_1fr_6rem] gap-2 border-b border-line bg-bg-2/30 px-3 py-1.5 text-[11px] font-medium text-fg-mute">
              <span>#</span>
              <span>{m('winner')}</span>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                className="flex items-center gap-1 transition-colors hover:text-fg"
                title={m('sortByTime')}
              >
                {m('time')} <ArrowDown className={cn('h-3 w-3 motion-safe:transition-transform motion-safe:duration-base motion-safe:ease-out-soft', sortDir === 'asc' && 'rotate-180')} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {sortedHistory.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-fg-mute">{m('noSpins')}</p>
              ) : (
                sortedHistory.map((row) => (
                  <div key={`${row.seq}-${row.time}`} className="grid grid-cols-[2.5rem_1fr_6rem] gap-2 border-b px-3 py-1.5 text-xs last:border-0">
                    <span className="tabular-nums text-fg-mute">{row.seq}</span>
                    <span className="truncate font-medium" title={row.choice}>{row.choice}</span>
                    <span className="tabular-nums text-fg-mute">{formatTime(row.time)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Wheel */}
      {/* Stacked, this is a flex item that keeps its height (shrink-0): as a
          grid row it was sized without the canvas (its width is a %), and
          the wheel spilled over the choices below it. */}
      <div className="order-first flex shrink-0 flex-col gap-4 p-4 @3xl:order-none @3xl:min-h-0 @3xl:shrink">
        {/* Fixed-height slot so the wheel below never shifts when the banner toggles */}
        <div className="mx-auto h-[60px] w-full max-w-[420px] shrink-0">
          {winner && (
            <div
              key={`${winner}-${history.length}`}
              className="flex h-full items-center gap-2.5 rounded-md border border-ok-edge bg-ok-tint px-3 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-base motion-safe:ease-spring"
            >
              <Trophy className="h-5 w-5 shrink-0 text-ok" />
              <div className="min-w-0">
                <p className="text-[11px] text-fg-mute">{m('latestWinner')}</p>
                <p className="truncate text-base font-semibold">{winner}</p>
              </div>
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        <div className="relative" style={{ width: 'min(100%, 420px, 55vh)' }}>
          {/* Pointer */}
          <div className="absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-1">
            <div
              className="h-0 w-0"
              style={{
                borderLeft: '12px solid transparent',
                borderRight: '12px solid transparent',
                borderTop: '20px solid hsl(var(--fg-c))',
              }}
            />
          </div>
          <canvas
            ref={canvasRef}
            style={{ width: '100%', height: 'auto', aspectRatio: '1 / 1' }}
            className="drop-shadow-xs"
          />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={spin} disabled={spinning || choices.length < 2} size="lg" className="gap-2">
            {spinning && !autoLeft ? <Spinner /> : <Play className="h-4 w-4" />}
            {spinning && !autoLeft ? m('spinning') : m('spin')}
          </Button>

          {/* How many, then draw them: the count belongs to the button. */}
          <ButtonGroup>
            <Input
              type="number"
              min={1}
              max={maxAuto}
              value={autoCount}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) setAutoCount(Math.min(Math.max(1, v), Math.max(1, maxAuto)));
              }}
              disabled={spinning}
              className="h-ctl-lg w-14 text-center text-sm"
              title={m('winnersToDraw')}
              aria-label={m('winnersToDraw')}
            />
            <Button
              onClick={autoSpin}
              disabled={spinning || choices.length < 2 || autoCount < 1}
              variant="outline"
              className="h-ctl-lg gap-1.5"
            >
              {spinning && autoLeft ? <Spinner /> : <Repeat className="h-4 w-4" />}
              {spinning && autoLeft ? m('autoLeft', { n: autoLeft }) : m('autoSpin')}
            </Button>
          </ButtonGroup>
        </div>
        {choices.length < 2 ? (
          <p className="text-xs text-fg-mute">{m('needTwo')}</p>
        ) : (
          <p className="text-xs text-fg-mute">{m('autoLimit', { n: maxAuto })}</p>
        )}
        </div>
      </div>
    </div>
    </div>
  );
}
