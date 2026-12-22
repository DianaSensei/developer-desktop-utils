// Data Format Converter — converts structured data between JSON, YAML, TOML,
// CSV, and XML. Everything goes source → plain JS value → target, so one parser
// and one serializer per format gives the full N×N matrix. All parsing is
// pure-JS and runs in the browser (libraries are lazy-loaded per format), so the
// tool works fully offline.

import { useEffect, useState } from 'react';
import { ToggleChip } from '@/components/ui/toggle-chip';
import { ArrowLeftRight, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ExplainBand } from '@/components/ui/explain-band';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CodeViewer, JsonEditor, SplitPane, TextEditor } from '@/design-system';
import { saveTextFile } from '@/lib/fileio';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { useQuickPaste, useQuickPasteHint } from '@/hooks/useQuickPaste';
import { useInputHistory } from '@/hooks/useInputHistory';
import { inferScalar, parseProperties, stringifyProperties } from '@/lib/properties';
import { useMessages } from '@/contexts/LocaleContext';
import COMMON from '@/components/tools/common.messages';
import MESSAGES from '@/components/tools/DataConverter.messages';
import {
  ToolToolbar, ToolPane, PaneHeader, PaneActions, PaneButton, PaneClearButton, PaneCopyButton,
} from '@/components/ui/tool-layout';

type Format = 'json' | 'yaml' | 'toml' | 'xml' | 'properties';

const FORMATS: { value: Format; label: string; ext: string }[] = [
  { value: 'json',       label: 'JSON',       ext: 'json' },
  { value: 'yaml',       label: 'YAML',       ext: 'yaml' },
  { value: 'toml',       label: 'TOML',       ext: 'toml' },
  { value: 'xml',        label: 'XML',        ext: 'xml'  },
  { value: 'properties', label: 'Properties', ext: 'properties' },
];

const PLACEHOLDERS: Record<Format, string> = {
  json: '[\n  { "id": 1, "name": "Ada" }\n]',
  yaml: '- id: 1\n  name: Ada',
  toml: 'title = "demo"\n\n[owner]\nname = "Ada"',
  xml:  '<users>\n  <user id="1">Ada</user>\n</users>',
  properties: 'database.host=localhost\ndatabase.port=5432',
};

interface Options {
  indent: number;     // JSON / YAML / XML indent
  xmlPretty: boolean; // pretty-print XML output
}

// ─── Parsers: format → plain JS value ────────────────────────────────────────

export async function parseInput(fmt: Format, text: string): Promise<unknown> {
  switch (fmt) {
    case 'json':
      return JSON.parse(text);
    case 'yaml': {
      // js-yaml 5's default schema leaves `<<: *anchor` as a literal key.
      const { load, CORE_SCHEMA, mergeTag } = await import('js-yaml');
      return load(text, { schema: CORE_SCHEMA.withTags(mergeTag) });
    }
    case 'toml': {
      const { parse } = await import('smol-toml');
      return parse(text);
    }
    case 'xml': {
      const { XMLParser } = await import('fast-xml-parser');
      // The parser's own number parsing rewrites values (`01234` → 1234,
      // `1.10` → 1.1, `0x1F` → 31, `version="1.0"` → 1). Read everything as
      // text and infer only values that print back exactly as written.
      const parsed: unknown = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        parseTagValue: false,
        parseAttributeValue: false,
      }).parse(text);
      return inferXmlScalars(parsed);
    }
    case 'properties':
      return parseProperties(text);
  }
}

function inferXmlScalars(value: unknown): unknown {
  if (typeof value === 'string') return inferScalar(value);
  if (Array.isArray(value)) return value.map(inferXmlScalars);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // The XML declaration describes the document, not its data.
      Object.defineProperty(out, k, { value: k === '?xml' ? v : inferXmlScalars(v), writable: true, enumerable: true, configurable: true });
    }
    return out;
  }
  return value;
}

// ─── Serializers: plain JS value → format ────────────────────────────────────

async function serializeOutput(fmt: Format, value: unknown, opts: Options): Promise<string> {
  switch (fmt) {
    case 'json':
      return JSON.stringify(value, null, opts.indent);
    case 'yaml': {
      const { dump } = await import('js-yaml');
      return dump(value, { indent: opts.indent });
    }
    case 'toml': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(TOML_NEEDS_TABLE);
      }
      const { stringify } = await import('smol-toml');
      return stringify(value as Record<string, unknown>);
    }
    case 'xml': {
      const { XMLBuilder } = await import('fast-xml-parser');
      // XML needs a single root element; wrap arrays/scalars so the output is valid.
      let toBuild: unknown = value;
      if (Array.isArray(value)) toBuild = { root: { item: value } };
      else if (value === null || typeof value !== 'object') toBuild = { root: value };
      return new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        format: opts.xmlPretty,
        indentBy: ' '.repeat(opts.indent),
      }).build(toBuild);
    }
    case 'properties':
      return stringifyProperties(value);
  }
}

/** The tool's own error (not the parser's); translated at render time. */
const TOML_NEEDS_TABLE = '\u0000tomlNeedsTable';

function errMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/^Error:\s*/, '');
}

export function DataConverter() {
  const sdk = usePluginSdkFor('data-converter');
  const m = useMessages(MESSAGES);
  const c = useMessages(COMMON);
  const quickPasteHint = useQuickPasteHint();
  const [splitPercent, setSplitPercent] = usePluginState(sdk, 'layout:split', 50);
  const [from, setFrom] = usePluginState<Format>(sdk, 'dataConverter:from', 'json', { legacyKey: 'devtool:dataConverter:from' });
  const [to, setTo] = usePluginState<Format>(sdk, 'dataConverter:to', 'yaml', { legacyKey: 'devtool:dataConverter:to' });
  const [input, setInput] = usePluginState(sdk, 'dataConverter:input', '', { legacyKey: 'devtool:dataConverter:input' });
  const [indent, setIndent] = usePluginState<'2' | '4'>(sdk, 'dataConverter:indent', '2', { legacyKey: 'devtool:dataConverter:indent' });
  const [xmlPretty, setXmlPretty] = usePluginState(sdk, 'dataConverter:xmlPretty', true, { legacyKey: 'devtool:dataConverter:xmlPretty' });

  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useQuickPaste(setInput);
  useInputHistory(input, setInput);

  // Reset a stale persisted format (e.g. a removed one) to a valid default.
  useEffect(() => {
    if (!FORMATS.some((f) => f.value === from)) setFrom('json');
    if (!FORMATS.some((f) => f.value === to)) setTo('yaml');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-convert (debounced) whenever the input, formats, or options change.
  useEffect(() => {
    const text = input.trim();
    if (!text) { setOutput(''); setError(null); return; }

    let cancelled = false;
    const handle = setTimeout(() => {
      (async () => {
        try {
          const value = await parseInput(from, input);
          const out = await serializeOutput(to, value, {
            indent: Number(indent),
            xmlPretty,
          });
          if (!cancelled) { setOutput(out); setError(null); }
        } catch (e) {
          if (!cancelled) { setError(errMessage(e)); setOutput(''); }
        }
      })();
    }, 180);

    return () => { cancelled = true; clearTimeout(handle); };
  }, [input, from, to, indent, xmlPretty]);

  // Swap directions: the current result becomes the new input.
  const handleSwap = () => {
    setFrom(to);
    setTo(from);
    if (output) setInput(output);
  };

  const handleDownload = () => {
    if (!output) return;
    const ext = FORMATS.find((f) => f.value === to)?.ext ?? 'txt';
    void saveTextFile(sdk, `converted.${ext}`, output);
  };

  const showXmlOpts = to === 'xml';
  const labelOf = (fmt: Format) => FORMATS.find((f) => f.value === fmt)?.label ?? '';
  const sourceLabel = m('source', { format: labelOf(from) });
  const SourceEditor = from === 'json' ? JsonEditor : TextEditor;

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <ToolToolbar>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* From → To */}
          <div className="flex items-center gap-2">
            <Select value={from} onValueChange={(v) => setFrom(v as Format)}>
              <SelectTrigger className="h-ctl w-[104px] text-xs rounded-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FORMATS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleSwap}
              title={m('swapDirections')}
              aria-label={m('swapDirections')}
              className="h-ctl w-ctl shrink-0 rounded-sm text-fg-mute hover:text-fg"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>
            <Select value={to} onValueChange={(v) => setTo(v as Format)}>
              <SelectTrigger className="h-ctl w-[104px] text-xs rounded-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FORMATS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="h-4 w-px bg-line shrink-0" />

          {/* Indent */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-fg-mute">{c('indent')}</span>
            <Select value={indent} onValueChange={(v) => setIndent(v as '2' | '4')}>
              <SelectTrigger className="h-ctl w-[88px] text-xs rounded-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="2">{c('spaces', { n: 2 })}</SelectItem>
                <SelectItem value="4">{c('spaces', { n: 4 })}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {showXmlOpts && (
            <ToggleChip pressed={xmlPretty} onPressedChange={setXmlPretty}>
              {m('prettyXml')}
            </ToggleChip>
          )}
        </div>
      </ToolToolbar>

      {/* Side by side with a draggable divider; SplitPane stacks them when the
          pane is narrow (split view or a small window). */}
      <SplitPane
        direction="horizontal"
        percent={splitPercent}
        onPercentChange={setSplitPercent}
        minPanePx={260}
        first={(
          <ToolPane>
            <PaneHeader
              label={sourceLabel}
              hint={quickPasteHint}
              action={<PaneClearButton onClick={() => setInput('')} disabled={!input} />}
            />
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden p-2">
              <SourceEditor
                value={input}
                onChange={setInput}
                placeholder={PLACEHOLDERS[from]}
                ariaLabel={sourceLabel}
              />
            </div>
          </ToolPane>
        )}
        second={(
          <ToolPane>
            <PaneHeader
              label={m('result', { format: labelOf(to) })}
              action={(
                <PaneActions>
                  <PaneButton onClick={handleDownload} disabled={!output} title={m('downloadResult')}>
                    <Download className="h-3.5 w-3.5" />
                    {c('download')}
                  </PaneButton>
                  <PaneCopyButton value={() => output} disabled={!output} />
                </PaneActions>
              )}
            />
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden p-2">
              {error ? (
                <div className="flex-1 overflow-auto">
                  <ExplainBand tone="bad" title={m('conversionError')} className="font-mono">
                    {error === TOML_NEEDS_TABLE ? m('tomlNeedsTable') : error}
                  </ExplainBand>
                </div>
              ) : (
                <CodeViewer
                  value={output}
                  language={to === 'json' ? 'json' : 'text'}
                  placeholder={m('outputPlaceholder')}
                />
              )}
            </div>
          </ToolPane>
        )}
      />
    </div>
  );
}
