import { useDeferredValue, useMemo } from 'react';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { PaneHeader, PaneTextarea, PaneInputButton, ToolPane } from '@/components/ui/tool-layout';
import { SplitPane } from '@/components/ui/split-pane';
import { useSplitLayout } from '@/hooks/useSplitLayout';
import { Stat, StatGrid } from '@/components/ui/stat';
import { Check, X } from 'lucide-react';
import { useQuickPaste, useQuickPasteHint } from '@/hooks/useQuickPaste';
import { useInputHistory } from '@/hooks/useInputHistory';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/TextCounter.messages';
import { computeTextStats } from '@/lib/textStats';

// 200 words per minute. Anything under a minute is reported as such rather
// than rounded up to "1 min".
function formatReadingTime(minutes: number, m: (k: 'minutes' | 'underMinute', p?: { n: number }) => string) {
  if (minutes === 0) return m('minutes', { n: 0 });
  if (minutes < 1) return m('underMinute');
  return m('minutes', { n: Math.round(minutes) });
}

export function TextCounter() {
  const sdk = usePluginSdkFor('text-counter');
  const m = useMessages(MESSAGES);
  const quickPasteHint = useQuickPasteHint();
  const [text, setText] = usePluginState(sdk, 'textCounter:text', '', { legacyKey: 'devtool:textCounter:text' });

  const layout = useSplitLayout(sdk, 40);

  // One pass over the text (lib/textStats.ts); deferred so typing in a large
  // document stays responsive.
  const deferredText = useDeferredValue(text);

  const stats = useMemo(() => computeTextStats(deferredText), [deferredText]);

  const smallestEncoding = !text
    ? '—'
    : stats.fitsAscii
      ? 'ASCII (7-bit)'
      : stats.fitsLatin1
        ? 'Latin-1 (ISO-8859-1)'
        : stats.astralChars > 0
          ? m('unicodeSupplementary')
          : 'Unicode (BMP)';

  const encodingSupport = [
    { name: 'ASCII', detail: m('bytesPerChar7'), fits: stats.fitsAscii },
    { name: 'Latin-1 (ISO-8859-1)', detail: m('bytesPerChar8'), fits: stats.fitsLatin1 },
    { name: 'UTF-8', detail: m('bytes', { n: stats.utf8Bytes }), fits: true },
    { name: 'UTF-16', detail: m('bytes', { n: stats.utf16Bytes }), fits: true },
    { name: 'UTF-32', detail: m('bytes', { n: stats.utf32Bytes }), fits: true },
  ];

  useQuickPaste((pasted) => setText(pasted));
  useInputHistory(text, setText);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <SplitPane
        direction="horizontal"
        {...layout}
        stackBelow={672}
        minPanePx={260}
        first={(
          <ToolPane>
            <PaneHeader
              label={m('textInput')}
              hint={quickPasteHint}
              action={<PaneInputButton value={text} onChange={setText} />}
            />
            <PaneTextarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={m('placeholder')}
              aria-label={m('textInput')}
            />
          </ToolPane>
        )}
        second={(
          <div className="flex min-h-0 flex-1 flex-col">
            <PaneHeader label={m('statsLabel')} />
            <div role="region" aria-label={m('statsLabel')} className="@container flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {/* All stats use the default tone: colour is reserved for status (design/RULES.md). */}
              <StatGrid columns={4}>
                <Stat variant="compact" label={m('characters')} value={stats.characters} />
                <Stat variant="compact" label={m('noSpaces')} value={stats.charactersNoSpaces} />
                <Stat variant="compact" label={m('words')} value={stats.words} />
                <Stat variant="compact" label={m('lines')} value={stats.lines} />
                <Stat variant="compact" label={m('paragraphs')} value={stats.paragraphs} />
                <Stat variant="compact" label={m('sentences')} value={stats.sentences} />
                <Stat variant="compact" label={m('readingTime')} value={formatReadingTime(stats.readingTime, m)} />
                <Stat
                  variant="compact"
                  label={m('avgWordLength')}
                  value={stats.words > 0 ? (stats.charactersNoSpaces / stats.words).toFixed(1) : '0'}
                />
              </StatGrid>

              <div className="border-t border-line pt-4">
                <p className="text-xs font-semibold text-fg-mute uppercase tracking-wider mb-3">{m('byteSize')}</p>
                <StatGrid columns={4} className="mb-4">
                  <Stat variant="compact" label={m('utf8Bytes')} value={stats.utf8Bytes} />
                  <Stat variant="compact" label={m('utf16Bytes')} value={stats.utf16Bytes} />
                  <Stat variant="compact" label={m('utf32Bytes')} value={stats.utf32Bytes} />
                  <Stat variant="compact" label={m('codePoints')} value={stats.codePoints} />
                </StatGrid>
                <p className="text-xs text-fg-mute mb-2">
                  {m('smallestEncoding')} <span className="font-mono text-fg">{smallestEncoding}</span>
                </p>
                <ul className="space-y-1.5 text-sm">
                  {encodingSupport.map((enc) => (
                    <li key={enc.name} className="flex items-center gap-2">
                      {enc.fits ? (
                        <Check className="h-3.5 w-3.5 text-ok shrink-0" />
                      ) : (
                        <X className="h-3.5 w-3.5 text-bad shrink-0" />
                      )}
                      <span className={enc.fits ? 'text-fg text-xs' : 'text-fg-mute line-through text-xs'}>{enc.name}</span>
                      <span className="ml-auto font-mono text-[11px] text-fg-mute">{enc.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border-t pt-4 grid grid-cols-1 @2xl:grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="font-semibold text-sm mb-2">{m('textDetails')}</p>
                  <ul className="space-y-1 text-fg-mute">
                    <li>{m('spaces')} <span className="font-mono text-fg">{stats.characters - stats.charactersNoSpaces}</span></li>
                  </ul>
                </div>
                <div>
                  <p className="font-semibold text-sm mb-2">{m('composition')}</p>
                  <ul className="space-y-1 text-fg-mute">
                    <li>ASCII (U+0000–U+007F): <span className="font-mono text-fg">{stats.asciiChars}</span></li>
                    <li>Latin-1 (U+0080–U+00FF): <span className="font-mono text-fg">{stats.latin1Chars}</span></li>
                    <li>BMP (U+0100–U+FFFF): <span className="font-mono text-fg">{stats.bmpChars}</span></li>
                    <li>{m('supplementary')} <span className="font-mono text-fg">{stats.astralChars}</span></li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}
      />
    </div>
  );
}
