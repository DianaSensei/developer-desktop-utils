// Test-data generator: define a field schema, pick a row count, and export
// realistic fake records as JSON, NDJSON, CSV, TSV, or SQL inserts — for seeding
// databases or feeding the Mock Server / API Client. Deterministic per seed.

import { useEffect, useState, type ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ButtonGroup, CodeViewer, IconButton, IconTurn } from '@/design-system';
import { saveTextFile } from '@/lib/fileio';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { Plus, X, Download, Dices } from 'lucide-react';
import { generateRows, serializeRows, ROW_FORMATS, DATE_FORMATS, FAKER_TYPE_GROUPS, type FieldDef, type FakerType, type RowFormat, type DateFormat } from '@/lib/faker';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/Generator.messages';
import COMMON from '@/components/tools/common.messages';
import { SplitPane } from '@/components/ui/split-pane';
import { useSplitLayout } from '@/hooks/useSplitLayout';
import { PaneActions, PaneButton, PaneCopyButton, PaneHeader, ToolToolbar } from '@/components/ui/tool-layout';

const DEFAULT_FIELDS: FieldDef[] = [
  { id: 'f1', name: 'id', type: 'uuid' },
  { id: 'f2', name: 'name', type: 'fullName' },
  { id: 'f3', name: 'email', type: 'email' },
  { id: 'f4', name: 'age', type: 'int', min: 18, max: 80 },
];

const newId = () => `f${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

export function FakeDataGenerator({ leading }: { leading?: ReactNode }) {
  const m = useMessages(MESSAGES);
  const c = useMessages(COMMON);
  const sdk = usePluginSdkFor('generator');
  const [fields, setFields] = usePluginState<FieldDef[]>(sdk, 'fakeData:fields', DEFAULT_FIELDS, { legacyKey: 'devtool:fakeData:fields' });
  const [count, setCount] = usePluginState(sdk, 'fakeData:count', 10, { legacyKey: 'devtool:fakeData:count' });
  const [seed, setSeed] = usePluginState(sdk, 'fakeData:seed', 1, { legacyKey: 'devtool:fakeData:seed' });
  const [format, setFormat] = usePluginState<RowFormat>(sdk, 'fakeData:format', 'json', { legacyKey: 'devtool:fakeData:format' });
  const [table, setTable] = usePluginState(sdk, 'fakeData:table', 'users', { legacyKey: 'devtool:fakeData:table' });
  const [prefix, setPrefix] = usePluginState(sdk, 'fakeData:prefix', 'data', { legacyKey: 'devtool:fakeData:prefix' });

  const layout = useSplitLayout(sdk, 30);

  const safeCount = Math.max(1, Math.min(count || 1, 10000));

  const [output, setOutput] = useState('');

  // generateRows lazy-loads faker (async). Debounce so editing field names /
  // count doesn't regenerate on every keystroke, and ignore stale results.
  useEffect(() => {
    let cancelled = false;
    const handle = setTimeout(() => {
      void (async () => {
        const rows = await generateRows(fields, safeCount, seed >>> 0);
        const text = await serializeRows(rows, fields, format, { table, prefix });
        if (!cancelled) setOutput(text);
      })();
    }, 150);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [fields, safeCount, seed, format, table, prefix]);

  const updateField = (id: string, patch: Partial<FieldDef>) =>
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const addField = () =>
    setFields((prev) => [...prev, { id: newId(), name: `field${prev.length + 1}`, type: 'word' }]);
  const [rolls, setRolls] = useState(0);
  const removeField = (id: string) => setFields((prev) => prev.filter((f) => f.id !== id));

  const handleDownload = () => {
    const ext = ROW_FORMATS.find((f) => f.value === format)?.ext ?? 'txt';
    if (output) void saveTextFile(sdk, `data.${ext}`, output);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <ToolToolbar className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {leading}
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-fg-mute">{m('rows')}</span>
          <Input
            type="number"
            min={1}
            max={10000}
            value={count}
            onChange={(e) => setCount(parseInt(e.target.value) || 1)}
            className="h-ctl w-24 text-xs rounded-sm"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-fg-mute">{m('seed')}</span>
          <ButtonGroup>
            <Input
              type="number"
              value={seed}
              onChange={(e) => setSeed(parseInt(e.target.value) || 0)}
              className="h-ctl w-24 text-xs rounded-sm"
            />
            <Button
              variant="outline"
              size="icon"
              onClick={() => { setRolls((n) => n + 1); setSeed(Math.floor(Math.random() * 1e9)); }}
              title={m('newSeed')}
              aria-label={m('newSeed')}
              className="text-fg-mute hover:text-fg"
            >
              <IconTurn icon={Dices} turns={rolls} />
            </Button>
          </ButtonGroup>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-fg-mute">{m('format')}</span>
          <Select value={format} onValueChange={(v) => setFormat(v as RowFormat)}>
            <SelectTrigger className="h-ctl w-28 text-xs rounded-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ROW_FORMATS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {format === 'sql' && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-fg-mute">{m('table')}</span>
            <Input
              value={table}
              onChange={(e) => setTable(e.target.value)}
              placeholder="users"
              className="h-ctl w-32 text-xs font-mono rounded-sm"
            />
          </div>
        )}
        {format === 'properties' && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-fg-mute">{m('prefix')}</span>
            <Input
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="data"
              className="h-ctl w-32 text-xs font-mono rounded-sm"
            />
          </div>
        )}
      </ToolToolbar>

      {/* Body: schema | output */}
      <SplitPane
        direction="horizontal"
        {...layout}
        stackBelow={672}
        minPanePx={260}
        first={(
          <div className="flex min-h-0 flex-1 flex-col">
            <PaneHeader
              label={m('fields')}
              action={
                <PaneButton icon={<Plus className="h-3.5 w-3.5" />} label={m('add')} onClick={addField} />
              }
            />
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
              {fields.map((f) => (
                <div key={f.id} className="rounded-lg border border-line bg-bg-2/20 p-2 space-y-2 motion-safe:animate-fade-in-up">
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={f.name}
                      onChange={(e) => updateField(f.id, { name: e.target.value })}
                      placeholder={m('fieldName')}
                      className="h-ctl flex-1 text-xs font-mono rounded-sm"
                    />
                    <IconButton
                      title={m('removeField')}
                      aria-label={m('removeField')}
                      onClick={() => removeField(f.id)}
                      className="hover:bg-bad-tint hover:text-bad"
                    >
                      <X className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Select value={f.type} onValueChange={(v) => updateField(f.id, { type: v as FakerType })}>
                      <SelectTrigger className="h-ctl flex-1 text-xs rounded-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {FAKER_TYPE_GROUPS.map((g) => (
                          <SelectGroup key={g.group}>
                            <SelectLabel className="text-[11px] uppercase tracking-wide text-fg-mute/70">{m(`group.${g.group}` as 'group.Misc')}</SelectLabel>
                            {g.types.map((t) => <SelectItem key={t.value} value={t.value}>{m(`type.${t.value}` as 'type.uuid')}</SelectItem>)}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {(f.type === 'int' || f.type === 'float') && (
                    <div className="flex items-center gap-1.5">
                      <Input type="number" value={f.min ?? 0} onChange={(e) => updateField(f.id, { min: parseFloat(e.target.value) || 0 })} placeholder="min" className="h-ctl text-xs rounded-sm" />
                      <Input type="number" value={f.max ?? 1000} onChange={(e) => updateField(f.id, { max: parseFloat(e.target.value) || 0 })} placeholder="max" className="h-ctl text-xs rounded-sm" />
                      {f.type === 'float' && (
                        <Input type="number" min={0} max={10} value={f.decimals ?? 2} onChange={(e) => updateField(f.id, { decimals: parseInt(e.target.value) || 0 })} title="decimals" className="h-ctl w-16 text-xs rounded-sm" />
                      )}
                    </div>
                  )}
                  {(f.type === 'date' || f.type === 'birthdate') && (
                    <Select value={f.dateFormat ?? (f.type === 'birthdate' ? 'isoDate' : 'iso')} onValueChange={(v) => updateField(f.id, { dateFormat: v as DateFormat })}>
                      <SelectTrigger className="h-ctl text-xs rounded-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {DATE_FORMATS.map((d) => (
                          <SelectItem key={d.value} value={d.value}>
                            <span className="flex items-baseline gap-2">
                              {m(`date.${d.value}` as 'date.iso')}
                              <span className="font-mono text-[11px] text-fg-mute">{d.example}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {f.type === 'enum' && (
                    <Input
                      value={f.values ?? ''}
                      onChange={(e) => updateField(f.id, { values: e.target.value })}
                      placeholder={m('enumPlaceholder')}
                      className="h-ctl text-xs font-mono rounded-sm"
                    />
                  )}
                </div>
              ))}
              {fields.length === 0 && (
                <p className="px-1 py-6 text-center text-xs text-fg-mute">{m('noFields')}</p>
              )}
            </div>
          </div>

        )}
        second={(
          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            <PaneHeader
              label={m(safeCount === 1 ? 'rowCountOne' : 'rowCount', { n: safeCount.toLocaleString() })}
              action={
                <PaneActions>
                  <PaneButton icon={<Download className="h-3.5 w-3.5" />} label={c('download')} onClick={handleDownload} disabled={!output} />
                  <PaneCopyButton value={() => output} disabled={!output} />
                </PaneActions>
              }
            />
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden p-2">
              <CodeViewer
                value={output}
                language={format === 'json' ? 'json' : format === 'sql' ? 'sql' : 'text'}
              />
            </div>
          </div>
        )}
      />
    </div>
  );
}
