import { useState, useCallback, useEffect, type ReactNode } from 'react';
import { usePluginConfig, usePluginSdkFor, usePluginState } from '@/platform';
import { Input } from '@/components/ui/input';
import { CopyButton } from '@/components/ui/copy-button';
import { Segmented } from '@/components/ui/segmented';
import { RefreshCw } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { randomInt, randomString, randomUnitFloat } from '@/lib/secureRandom';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/Generator.messages';
import COMMON from '@/components/tools/common.messages';
import { IconTurn } from '@/components/ui/icon-motion';
import { ToggleChip } from '@/components/ui/toggle-chip';
import { Button } from '@/components/ui/button';
import { ToolForm } from '@/components/ui/tool-section';
import { PaneCopyButton, ToolToolbar } from '@/components/ui/tool-layout';

type Mode = 'uuid' | 'number' | 'text';

const CHARSETS = {
  lower:   'abcdefghijklmnopqrstuvwxyz',
  upper:   'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits:  '0123456789',
  symbols: '!@#$%^&*()-_=+[]{}|;:,.<>?',
} as const;

type CharsetKey = keyof typeof CHARSETS;

function randomNumber(min: number, max: number, decimals: number): string {
  // Integers are drawn inclusively across [min, max] — a "Min 1 / Max 6" die
  // has to be able to roll a 6. Decimal draws stay half-open at the top, which
  // is what a continuous range means.
  if (decimals === 0) return randomInt(min, max).toString();
  return (min + randomUnitFloat() * (max - min)).toFixed(decimals);
}

function ResultList({ items }: { items: string[] }) {
  const m = useMessages(MESSAGES);
  const c = useMessages(COMMON);
  if (!items.length) return null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs text-fg-mute">{m(items.length === 1 ? 'result' : 'results', { n: items.length })}</span>
        {items.length > 1 && (
          <PaneCopyButton
            value={() => items.join('\n')}
            label={c('copyAll')}
          />
        )}
      </div>
      <div className="divide-y divide-line rounded-lg border border-line bg-card">
        {items.map((v, i) => (
          <div key={i} className="flex items-center gap-2 px-3 py-1.5 transition-colors hover:bg-bg-2/40">
            <span className="flex-1 font-mono text-xs break-all">{v}</span>
            <CopyButton
              value={v}
              variant="ghost"
              className="h-6 w-6 shrink-0 p-0 text-fg-mute"
              iconClassName="h-3 w-3"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function RandomGenerator({ leading }: { leading?: ReactNode }) {
  const m = useMessages(MESSAGES);
  const c = useMessages(COMMON);
  const sdk = usePluginSdkFor('generator');
  const config = usePluginConfig();
  const { maxNumberCount, maxTextCount, maxTextLength } = config.generator;
  const [mode, setMode] = usePluginState<Mode>(sdk, 'gen:mode', 'uuid', { legacyKey: 'devtool:gen:mode' });
  const [count, setCount] = usePluginState(sdk, 'gen:count', 1, { legacyKey: 'devtool:gen:count' });
  const [results, setResults] = useState<string[]>([]);

  // UUID
  const generateUuids = useCallback(() => {
    setResults(Array.from({ length: clamp(count, 1, 100) }, () => uuidv4()));
  }, [count]);

  // Number
  const [numMin, setNumMin] = usePluginState(sdk, 'gen:numMin', 0, { legacyKey: 'devtool:gen:numMin' });
  const [numMax, setNumMax] = usePluginState(sdk, 'gen:numMax', 100, { legacyKey: 'devtool:gen:numMax' });
  const [decimals, setDecimals] = usePluginState(sdk, 'gen:decimals', 0, { legacyKey: 'devtool:gen:decimals' });

  const [numError, setNumError] = useState('');
  const generateNumbers = useCallback(() => {
    const min = Math.min(numMin, numMax);
    const max = Math.max(numMin, numMax);
    const dec = clamp(decimals, 0, 10);
    // Whole numbers between 0.5 and 0.7 do not exist; say so rather than
    // returning one outside the range.
    if (dec === 0 && Math.ceil(min) > Math.floor(max)) {
      setResults([]);
      setNumError(m('noWholeNumber'));
      return;
    }
    setNumError('');
    setResults(Array.from({ length: clamp(count, 1, maxNumberCount) }, () => randomNumber(min, max, dec)));
  }, [count, numMin, numMax, decimals, maxNumberCount, m]);

  // Text
  const [textLen, setTextLen] = usePluginState(sdk, 'gen:textLen', 16, { legacyKey: 'devtool:gen:textLen' });
  const [charsets, setCharsets] = usePluginState<Record<CharsetKey, boolean>>(sdk, 'gen:charsets', {
    lower: true, upper: true, digits: true, symbols: false,
  }, { legacyKey: 'devtool:gen:charsets' });
  const [customChars, setCustomChars] = usePluginState(sdk, 'gen:customChars', '', { legacyKey: 'devtool:gen:customChars' });

  const toggleCharset = (key: CharsetKey) => setCharsets((prev) => ({ ...prev, [key]: !prev[key] }));

  const generateText = useCallback(() => {
    let charset = (Object.keys(CHARSETS) as CharsetKey[]).filter((k) => charsets[k]).map((k) => CHARSETS[k]).join('');
    if (customChars) charset += customChars;
    if (!charset) return;
    setResults(Array.from({ length: clamp(count, 1, maxTextCount) }, () => randomString(clamp(textLen, 1, maxTextLength), charset)));
  }, [count, charsets, customChars, textLen, maxTextCount, maxTextLength]);

  // Presses of Generate: turns the icon and fades the new batch in, since two
  // batches of random values look alike.
  const [runs, setRuns] = useState(0);
  const handleGenerate = () => {
    if (mode === 'uuid') generateUuids();
    else if (mode === 'number') generateNumbers();
    else generateText();
  };

  // A first batch on open and on each mode switch, instead of an empty pane
  // that waits for Generate. Option changes still need Generate, so a value
  // the user is copying does not change under them.
  useEffect(() => {
    handleGenerate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <ToolToolbar className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {leading}
        <Segmented
          tone="quiet"
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'uuid', label: 'UUID' },
            { value: 'number', label: m('number') },
            { value: 'text', label: m('text') },
          ]}
          aria-label={m('modeLabel')}
        />

        {mode === 'uuid' && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-fg-mute">{m('count')}</span>
            <Input type="number" aria-label={m('count')} min={1} max={100} value={count}
              onChange={(e) => setCount(clamp(Number.parseInt(e.target.value, 10) || 1, 1, 100))}
              className="h-ctl text-xs w-20 rounded-sm" />
          </div>
        )}

        {mode === 'number' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <span className="text-xs text-fg-mute">{m('range')}</span>
              <Input type="number" aria-label={m('min')} title={m('min')} value={numMin} onChange={(e) => setNumMin(parseFloat(e.target.value) || 0)} className="h-ctl text-xs w-20 rounded-sm" />
              <span className="text-xs text-fg-mute">–</span>
              <Input type="number" aria-label={m('max')} title={m('max')} value={numMax} onChange={(e) => setNumMax(parseFloat(e.target.value) || 0)} className="h-ctl text-xs w-20 rounded-sm" />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-xs text-fg-mute">{m('decimals')}</span>
              <Input type="number" min={0} max={10} value={decimals} onChange={(e) => setDecimals(clamp(parseInt(e.target.value) || 0, 0, 10))} className="h-ctl text-xs w-16 rounded-sm" />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-xs text-fg-mute">{m('count')}</span>
              <Input type="number" aria-label={m('count')} min={1} max={maxNumberCount} value={count} onChange={(e) => setCount(clamp(Number.parseInt(e.target.value, 10) || 1, 1, maxNumberCount))} className="h-ctl text-xs w-20 rounded-sm" />
            </div>
          </div>
        )}

        {mode === 'text' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <span className="text-xs text-fg-mute">{m('length')}</span>
              <Input type="number" min={1} max={maxTextLength} value={textLen} onChange={(e) => setTextLen(clamp(Number.parseInt(e.target.value, 10) || 1, 1, maxTextLength))} className="h-ctl text-xs w-20 rounded-sm" />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-xs text-fg-mute">{m('count')}</span>
              <Input type="number" aria-label={m('count')} min={1} max={maxTextCount} value={count} onChange={(e) => setCount(clamp(Number.parseInt(e.target.value, 10) || 1, 1, maxTextCount))} className="h-ctl text-xs w-20 rounded-sm" />
            </div>
            <div className="flex gap-1.5">
              {(Object.keys(CHARSETS) as CharsetKey[]).map((k) => (
                <ToggleChip key={k} pressed={charsets[k]} onPressedChange={() => toggleCharset(k)} className="px-2 font-mono">
                  {k === 'lower' ? 'a–z' : k === 'upper' ? 'A–Z' : k === 'digits' ? '0–9' : '!@#'}
                </ToggleChip>
              ))}
            </div>
            <Input value={customChars} onChange={(e) => setCustomChars(e.target.value)} placeholder={m('customChars')} className="h-ctl text-xs w-28 font-mono rounded-sm" />
          </div>
        )}

        <Button size="sm" onClick={() => { setRuns((n) => n + 1); handleGenerate(); }} className="ml-auto h-ctl shrink-0 gap-1.5 rounded-sm text-xs">
          <IconTurn icon={RefreshCw} turns={runs} className="h-3.5 w-3.5" />{c('generate')}
        </Button>
      </ToolToolbar>

      {/* Results */}
      <ToolForm>
        <div key={runs} className="motion-safe:animate-view-in"><ResultList items={results} /></div>
        {mode === 'number' && numError && <p role="alert" className="text-xs text-bad">{numError}</p>}
        {!results.length && !(mode === 'number' && numError) && (
          <p className="py-16 text-center text-sm text-fg-mute">{m('configureHint')}</p>
        )}
      </ToolForm>
    </div>
  );
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
