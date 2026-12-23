// Request builder: the Params / Authorization / Headers / Body / Scripts /
// Settings tabs, in Postman's order and with its names. The method +
// URL + Send bar lives above the split (see AddressBar). Edits are written
// straight back to the store so the request is always saved (Postman autosave).

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Check, Eye, EyeOff, File, FileQuestion, Sparkles, Tag, Trash2, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconSwap } from '@/components/ui/icon-motion';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/section-label';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Segmented } from '@/components/ui/segmented';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Tabs } from '@/components/ui/tabs';
import { Callout } from '@/components/ui/callout';
import { EmptyState } from '@/components/ui/empty-state';
import { SettingGroup, SettingRow } from '@/components/ui/setting-row';
import { InlineCodeField, JavaScriptEditor, JsonEditor, TextEditor } from '@/design-system';
import { KeyValueEditor } from './KeyValueEditor';
import { ResolvedValue, showsResolvedColumn } from './ResolvedValue';
import { MultipartEditor } from './MultipartEditor';
import { AuthEditor } from './AuthEditor';
import { scriptApiExtensions } from './scriptCompletion';
import { scriptCallsNetwork } from './collectionScripts';
import { PRE_REQUEST_SNIPPETS, POST_RESPONSE_SNIPPETS, appendSnippet } from './scriptSnippets';
import { SnippetMenu } from './SnippetMenu';
import { type AutoHeader, authQueryParam, autoHeaders, prettyBody, urlWithParams } from './request';
import {
  type ApiRequest, type Assertion, type AssertOperator, type Auth, type BodyMode, type KeyValue,
  type VarMap, ASSERT_OPERATORS, UNARY_ASSERT_OPERATORS, newAssertion, newAuth, newKeyValue,
} from './types';
import { TransportSetting } from './TransportSettings';
import { transportOf } from './nativeTransport';
import { isMac } from '@/hooks/useQuickPaste';
import { t } from './i18n';

// The three script editors share one "Scripts" tab, and each still has an id
// of its own: "Open script" on a failed test lands on the right editor, and an
// open request remembers which one it was left on.
export type ScriptTab = 'script-pre' | 'script-post' | 'tests';
export type RequestPanelTab =
  | 'params' | 'auth' | 'headers' | 'body' | ScriptTab | 'settings';
type Tab = RequestPanelTab;

const isScriptTab = (tab: Tab): tab is ScriptTab => tab === 'script-pre' || tab === 'script-post' || tab === 'tests';

/** The editor the Scripts tab opens on: the first that has something in it. */
export function firstScriptTab(request: ApiRequest): ScriptTab {
  if (request.script.req.trim()) return 'script-pre';
  if (request.script.res.trim()) return 'script-post';
  return request.tests.trim() || request.assertions.some((a) => a.expr) ? 'tests' : 'script-pre';
}

interface Props {
  request: ApiRequest;
  onChange: (patch: Partial<ApiRequest>) => void;
  vars: VarMap;
  // Controlled by the parent so each open request remembers the tab it was left
  // on — the panel is remounted (keyed by request id) when tabs are switched.
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  // What the parent folders and collection contribute, so the Authorization
  // and Headers tabs can say what is really sent.
  inherited?: { auth: Auth | null; headers: KeyValue[][] };
}

// Id of the one tab in the bar that stands for all three script editors.
const SCRIPTS = 'scripts';

// A count (muted number) and/or a "has content" dot shown after a tab
// label.
function tabBadge(count: number | undefined, hasContent: boolean | undefined): ReactNode {
  if (!count && !hasContent) return undefined;
  return (
    <>
      {!!count && <span className="text-fg-mute/70">{count}</span>}
      {hasContent && <span className="inline-block h-1.5 w-1.5 rounded-full bg-ok" />}
    </>
  );
}

export function RequestPanel({ request, onChange, vars, tab, onTabChange, inherited }: Props) {
  const enabledParams = request.params.filter((p) => p.enabled && p.key).length;
  const enabledHeaders = request.headers.filter((h) => h.enabled && h.key).length;

  const enabledAsserts = request.assertions.filter((a) => a.enabled && a.expr).length;
  const hasScript = !!(request.script.req.trim() || request.script.res.trim() || request.tests.trim() || enabledAsserts);
  // The auth that will be used: a request set to inherit sends its parent's.
  const auth = request.auth.type === 'inherit' ? inherited?.auth ?? null : request.auth;
  const added = useMemo(
    () => autoHeaders({ ...request, auth: auth ?? newAuth() }, inherited?.headers),
    [request, auth, inherited],
  );

  // The count covers Query only: path params are visible in the URL.
  const tabs: { id: Tab | typeof SCRIPTS; label: string; badge?: ReactNode }[] = [
    { id: 'params', label: t('req.tab.params'), badge: tabBadge(enabledParams, false) },
    { id: 'auth', label: t('req.tab.auth'), badge: tabBadge(undefined, !!auth && auth.type !== 'none') },
    { id: 'headers', label: t('headers'), badge: tabBadge(enabledHeaders, false) },
    { id: 'body', label: t('req.tab.body'), badge: tabBadge(undefined, request.body.mode !== 'none') },
    { id: SCRIPTS, label: t('req.tab.script'), badge: tabBadge(undefined, hasScript) },
    { id: 'settings', label: t('req.tab.settings'), badge: tabBadge(undefined, request.settings.verifyTls === false || transportOf(request.settings) !== 'standard') },
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* tab bar — collapses into » when narrow. bg-bg-2/10: the active tab
          pill is `bg-card`, same as the bright workbench surface this bar
          itself sits on (see ApiClient.tsx's own comment on that) — with no
          dim band behind the strip the pill had nothing to contrast against
          and read as plain text. Matches RequestTabs.tsx's outer strip,
          which uses the same tint for the same reason. */}
      <Tabs
        tabs={tabs}
        active={isScriptTab(tab) ? SCRIPTS : tab}
        onSelect={(id) => onTabChange(id === SCRIPTS ? firstScriptTab(request) : id as Tab)}
        className="bg-bg-2/10"
      />

      {/* tab body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* No section-level max width: the table's own column caps
            (KeyValueEditor `gridCols`) handle wide panes. */}
        {tab === 'params' && (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
            <div className="space-y-2">
              {/* Editing params rewrites the URL's query string (kept in sync). */}
              <KeyValueEditor title={t('req.query')} rows={request.params} onChange={(params) => onChange({ params, url: urlWithParams(request.url, params) })} vars={vars} duplicateKeyHint="params" />
              <AuthQueryParamRow request={auth ? { ...request, auth } : request} />
            </div>
            <PathParamsEditor request={request} onChange={onChange} vars={vars} />
          </div>
        )}
        {tab === 'headers' && (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
            <KeyValueEditor title={t('headers')} rows={request.headers} onChange={(headers) => onChange({ headers })} vars={vars} duplicateKeyHint="headers" />
            <AutoHeaderList headers={added} />
          </div>
        )}
        {tab === 'body' && (
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <BodyTypeBar body={request.body} onChange={onChange} />
            {(request.method === 'GET' || request.method === 'HEAD') && request.body.mode !== 'none' && (
              // Not sent: fetch rejects a GET/HEAD body. Say so rather than
              // let the editor suggest it goes out.
              <p role="note" className="rounded-sm border border-warn/40 bg-warn/10 px-2 py-1 text-xs text-warn">
                {t('req.body.notSentForMethod', { method: request.method })}
              </p>
            )}
            <BodyEditor request={request} onChange={onChange} vars={vars} />
          </div>
        )}
        {tab === 'auth' && <div className="min-h-0 flex-1 overflow-y-auto p-3"><AuthEditor auth={request.auth} onChange={(next) => onChange({ auth: next })} vars={vars} inheritedAuth={inherited?.auth ?? null} /></div>}
        {isScriptTab(tab) && <ScriptTabs request={request} value={tab} onValueChange={onTabChange} />}
        {(tab === 'script-pre' || tab === 'script-post') && <ScriptEditor request={request} phase={tab === 'script-pre' ? 'req' : 'res'} onChange={onChange} />}
        {tab === 'settings' && <div className="min-h-0 flex-1 overflow-y-auto p-3"><SettingsEditor request={request} onChange={onChange} /></div>}
        {tab === 'tests' && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 pt-2">
            <div className="shrink-0 space-y-1.5">
              <Label className="text-xs">{t('req.assertions')}</Label>
              <AssertEditor request={request} onChange={onChange} />
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">{t('req.testScript')}</Label>
                <SnippetMenu snippets={POST_RESPONSE_SNIPPETS} onInsert={(s) => onChange({ tests: appendSnippet(request.tests, s) })} />
              </div>
              <p className="text-[11px] text-fg-mute">
                {t('req.testHintA')} <code className="rounded bg-bg-2 px-1">pm.test()</code> {t('req.and')} <code className="rounded bg-bg-2 px-1">pm.expect()</code>, {t('req.orOwn')} <code className="rounded bg-bg-2 px-1">test()</code>, <code className="rounded bg-bg-2 px-1">res</code>, <code className="rounded bg-bg-2 px-1">dt</code>.
              </p>
              <JavaScriptEditor
                value={request.tests}
                onChange={(tests) => onChange({ tests })}
                placeholder={'pm.test("Status code is 200", function () {\n  pm.response.to.have.status(200);\n});'}
                extraExtensions={scriptApiExtensions}
              />
              {scriptCallsNetwork(request.tests) && <NetworkCallNotice />}
            </div>
          </div>
        )}
        {isScriptTab(tab) && <McpScriptingHint />}
      </div>
    </div>
  );
}

// ─── scripts ──────────────────────────────────────────────────────────────────

// Non-blocking heads-up shown under a script editor when its text calls
// fetch/XMLHttpRequest/WebSocket directly — see scriptCallsNetwork.
function NetworkCallNotice() {
  return (
    <Callout tone="warning" size="sm">
      {t('req.networkNotice')}
    </Callout>
  );
}

// A script/test-writing tip, not a warning — kept as a plain muted line
// rather than a Callout so it doesn't compete with NetworkCallNotice above
// for attention. MCP lets an external client (Claude Code, Claude Desktop)
// list/edit/send through this exact store and engine (see mcpBridge.ts), so
// "write this script" and "verify it actually works" both mean the assistant
// can run the real request, not just draft text.
function McpScriptingHint() {
  return (
    <p className="flex shrink-0 items-center gap-1.5 px-3 pb-2 text-[11px] text-fg-mute">
      <Sparkles className="h-3 w-3 shrink-0" />
      {t('req.mcpHint')}{' '}
      <strong className="font-medium text-fg">{t('req.mcpPath')}</strong>
    </p>
  );
}


// Which of the three editors is showing. A dot marks the ones with content, so
// an imported collection's test script is not missed behind Pre-request.
function ScriptTabs({ request, value, onValueChange }: {
  request: ApiRequest; value: ScriptTab; onValueChange: (tab: ScriptTab) => void;
}) {
  const option = (id: ScriptTab, label: string, filled: boolean) => ({
    value: id,
    label: <>{label}{filled && <span className={cn('h-1.5 w-1.5 rounded-full', id === value ? 'bg-current' : 'bg-ok')} title={t('req.hasContent')} />}</>,
  });
  return (
    <div className="shrink-0 px-3 pt-3">
      <Segmented
        value={value}
        onValueChange={onValueChange}
        size="sm"
        aria-label={t('req.scriptPhase')}
        options={[
          option('script-pre', t('req.preRequest'), !!request.script.req.trim()),
          option('script-post', t('req.postResponse'), !!request.script.res.trim()),
          option('tests', t('req.tab.tests'), !!request.tests.trim() || request.assertions.some((a) => a.enabled && a.expr)),
        ]}
      />
    </div>
  );
}

// The request's own pre-request or post-response script, one at a time and
// full height.
function ScriptEditor({ request, phase, onChange }: {
  request: ApiRequest; phase: 'req' | 'res'; onChange: (p: Partial<ApiRequest>) => void;
}) {
  const { script } = request;
  const isReq = phase === 'req';

  const phaseScript = isReq ? script.req : script.res;
  const setPhaseScript = (v: string) =>
    onChange({ script: isReq ? { ...script, req: v } : { ...script, res: v } });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 pt-2">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] text-fg-mute">
          {t(isReq ? 'req.preHintA' : 'req.postHintA')} <code className="rounded bg-bg-2 px-1">pm</code>, {t('req.orOwn')}{' '}
          <code className="rounded bg-bg-2 px-1">{isReq ? 'req' : 'res'}</code>, <code className="rounded bg-bg-2 px-1">dt</code>.
        </p>
        <SnippetMenu
          snippets={isReq ? PRE_REQUEST_SNIPPETS : POST_RESPONSE_SNIPPETS}
          onInsert={(s) => onChange({ script: isReq ? { ...script, req: appendSnippet(script.req, s) } : { ...script, res: appendSnippet(script.res, s) } })}
        />
      </div>
      <JavaScriptEditor
        key={phase}
        value={phaseScript}
        onChange={setPhaseScript}
        placeholder={isReq ? "pm.environment.set('timestamp', Date.now());" : "pm.environment.set('token', pm.response.json().token);"}
        extraExtensions={scriptApiExtensions}
      />
      {scriptCallsNetwork(phaseScript) && <NetworkCallNotice />}
    </div>
  );
}

// ─── assertions (declarative) ─────────────────────────────────────────────────

const assertInputCls = 'h-ctl border-0 bg-transparent px-1 font-mono text-xs shadow-none focus-visible:ring-0 focus-visible:ring-offset-0';

function AssertEditor({ request, onChange }: { request: ApiRequest; onChange: (p: Partial<ApiRequest>) => void }) {
  const { assertions } = request;
  const ghostRef = useRef(newAssertion());

  const isFilled = (a: Assertion) => a.expr !== '' || a.value !== '';
  const realRows = assertions.filter(isFilled);
  const ghost = ghostRef.current;
  const displayRows = [...realRows, ghost];

  const editRow = (id: string, patch: Partial<Assertion>) => {
    if (id === ghost.id) {
      const materialized = { ...ghost, ...patch };
      ghostRef.current = newAssertion();
      onChange({ assertions: [...realRows, materialized] });
      return;
    }
    onChange({ assertions: realRows.map((a) => (a.id === id ? { ...a, ...patch } : a)).filter(isFilled) });
  };
  const removeRow = (id: string) => onChange({ assertions: realRows.filter((a) => a.id !== id) });

  return (
    // The Operator column is a fixed 12rem Select; Expression/Value are each
    // capped at 28rem (not a bare `1fr`) so a wide/stacked request pane can't
    // stretch a short expression like `res.status` into a 600px-wide input —
    // they still shrink together in a narrow pane (floor of 0), collapsing to
    // ~30px at a ~300px pane, too small to read an expression in. Below the
    // min width the table scrolls sideways instead (the pattern
    // docs/ai/CLAUDE.md prescribes for horizontal data tables) so every cell
    // stays usable.
    <div className="overflow-x-auto overflow-y-hidden rounded-md border text-xs">
      <div className="min-w-[24rem]">
      {/* header */}
      {/* Same header treatment as KeyValueEditor's tables, so the three
          tables a request shows (Query, Headers, Assertions) read as one
          family instead of two styles. */}
      <div className="grid grid-cols-[minmax(0,28rem)_9.5rem_minmax(0,28rem)_2rem] border-b bg-bg-2/40 text-[11px] font-semibold uppercase tracking-wide text-fg-mute">
        <div className="border-r px-3 py-1.5">{t('req.expression')}</div>
        <div className="border-r px-3 py-1.5">{t('req.operator')}</div>
        <div className="border-r px-3 py-1.5">{t('value')}</div>
        <div />
      </div>

      {displayRows.map((a) => {
        const isGhost = a.id === ghost.id;
        const unary = UNARY_ASSERT_OPERATORS.includes(a.operator);
        return (
          <div key={a.id} className="group grid grid-cols-[minmax(0,28rem)_9.5rem_minmax(0,28rem)_2rem] border-b last:border-b-0 hover:bg-bg-2/20 focus-within:bg-bg-2/20 focus-within:ring-[3px] focus-within:ring-inset focus-within:ring-focus transition-colors">
            {/* expr cell with enable checkbox */}
            <div className="flex min-w-0 items-center gap-1.5 border-r px-2">
              <button
                type="button"
                onClick={() => !isGhost && editRow(a.id, { enabled: !a.enabled })}
                className={cn(
                  'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border transition-colors',
                  isGhost ? 'invisible' : a.enabled ? 'border-acc bg-acc text-acc-fg' : 'border-line',
                )}
                title={a.enabled ? t('enabled') : t('req.disabled')}
              >
                {!isGhost && a.enabled && <Check className="h-2.5 w-2.5" />}
              </button>
              <Input
                value={a.expr}
                onChange={(e) => editRow(a.id, { expr: e.target.value })}
                placeholder="res.status"
                className={cn(assertInputCls, !isGhost && !a.enabled && 'opacity-50')}
                spellCheck={false}
              />
            </div>

            {/* operator cell */}
            <div className="flex items-center border-r">
              <Select value={a.operator} onValueChange={(v) => editRow(a.id, { operator: v as AssertOperator })}>
                <SelectTrigger className="h-ctl w-full border-0 bg-transparent px-2 text-xs shadow-none focus-visible:ring-0"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {ASSERT_OPERATORS.map((op) => <SelectItem key={op} value={op}>{op}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {/* value cell (hidden for unary operators) */}
            <div className="border-r px-2">
              {!unary && (
                <Input
                  value={a.value}
                  onChange={(e) => editRow(a.id, { value: e.target.value })}
                  placeholder="200"
                  className={cn(assertInputCls, !isGhost && !a.enabled && 'opacity-50')}
                  spellCheck={false}
                />
              )}
            </div>

            {/* action cell */}
            <div className="flex items-center justify-center">
              {!isGhost && (
                <button type="button" onClick={() => removeRow(a.id)} title={t('remove')} aria-label={t('remove')} className="rounded p-1 text-fg-mute/40 opacity-0 transition-all group-hover:opacity-100 focus-visible:opacity-100 hover:text-bad">
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
}

// ─── auth-as-query-param ────────────────────────────────────────────────────────

// The API-key auth entry, when placed as a query param (Auth tab), is folded
// into the outgoing query string at send time without ever appearing in the
// params table — shown here as a derived, read-only row so it isn't invisible.
function AuthQueryParamRow({ request }: { request: ApiRequest }) {
  const derived = authQueryParam(request);
  if (!derived) return null;
  return (
    <div className="overflow-hidden rounded-md border text-xs">
      <div className="grid grid-cols-[1rem_minmax(0,1fr)_minmax(0,1fr)_2rem] border-b bg-bg-2/40 text-[11px] font-semibold uppercase tracking-wide text-fg-mute/70">
        <div />
        <div className="border-r px-3 py-1.5">{t('req.fromAuth')}</div>
        <div className="px-3 py-1.5" />
        <div />
      </div>
      <div className="grid grid-cols-[1rem_minmax(0,1fr)_minmax(0,1fr)_2rem]">
        <div className="flex items-center justify-center">
          <span className="h-2 w-2 shrink-0 rounded-full bg-acc" title={t('req.derivedFromAuth')} />
        </div>
        {/* min-w-0 + truncate: these cells hold raw text, and a grid `1fr`
            track's automatic minimum is its content's width — an API key long
            enough (a JWT, say) would otherwise stretch the Value track past the
            pane, squeeze Name to nothing, and get clipped by the wrapper's
            overflow-hidden with no way to scroll to it. */}
        <div className="flex h-ctl min-w-0 items-center border-r px-2.5 font-mono text-fg-mute">
          <span className="truncate" title={derived.key}>{derived.key}</span>
        </div>
        <div className="flex h-ctl min-w-0 items-center px-2.5 font-mono text-fg-mute">
          {derived.value
            ? <span className="truncate" title={derived.value}>{derived.value}</span>
            : <span className="opacity-50">{t('req.empty')}</span>}
        </div>
        <div />
      </div>
    </div>
  );
}

// ─── automatic headers ──────────────────────────────────────────────────────────

const autoHeaderNote = (h: AutoHeader): string => ({
  auth: t('req.auto.auth'), body: t('req.auto.body'), parent: t('req.auto.parent'), default: t('req.auto.default'),
} satisfies Record<AutoHeader['from'], string>)[h.from];

// Postman's "hidden" headers: what Send adds without a row in the table. Closed
// until asked for, and read-only; adding a row with the same key replaces one.
function AutoHeaderList({ headers }: { headers: AutoHeader[] }) {
  const [open, setOpen] = useState(false);
  if (headers.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 text-[11px] text-fg-mute transition-colors hover:text-fg"
      >
        <IconSwap on={open} off={Eye} icon={EyeOff} className="h-3.5 w-3.5" />
        {t(open ? 'req.auto.hide' : headers.length === 1 ? 'req.auto.showOne' : 'req.auto.show', { n: headers.length })}
      </button>
      {open && (
        <div className="overflow-hidden rounded-sm border border-line text-xs">
          {headers.map((h) => (
            <div key={h.key} className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] items-center gap-3 border-b px-3 py-1.5 last:border-b-0">
              <span className="truncate" title={h.key}>{h.key}</span>
              <span className="truncate font-mono text-fg-mute" title={h.value || undefined}>
                {h.value || <span className="font-sans italic">{t('req.auto.atSend')}</span>}
              </span>
              <span className="text-[11px] text-fg-mute">{autoHeaderNote(h)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── path params ──────────────────────────────────────────────────────────────

function PathParamsEditor({ request, onChange, vars }: { request: ApiRequest; onChange: (p: Partial<ApiRequest>) => void; vars: VarMap }) {
  // Path params are the :placeholders that follow a '/' in the URL.
  const names = useMemo(() => {
    const found: string[] = [];
    const re = /\/:([A-Za-z_]\w*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(request.url))) if (!found.includes(m[1])) found.push(m[1]);
    return found;
  }, [request.url]);

  // Drop pathParams rows whose :name is no longer in the URL, so renamed
  // placeholders leave no stale rows (query params are reconciled the
  // same way by paramsFromUrl).
  useEffect(() => {
    if (request.pathParams.every((p) => names.includes(p.key))) return;
    onChange({ pathParams: request.pathParams.filter((p) => names.includes(p.key)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, request.pathParams]);

  if (names.length === 0) return null;

  const rowOf = (name: string) => request.pathParams.find((p) => p.key === name);
  const valueOf = (name: string) => rowOf(name)?.value ?? '';
  const enabledOf = (name: string) => rowOf(name)?.enabled ?? true;
  const showResolved = showsResolvedColumn(names.map(valueOf), vars);
  const gridCols = showResolved
    ? 'grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_2rem]'
    : 'grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2rem]';
  const setValue = (name: string, value: string) => {
    const exists = request.pathParams.some((p) => p.key === name);
    const next = exists
      ? request.pathParams.map((p) => (p.key === name ? { ...p, value } : p))
      : [...request.pathParams, newKeyValue(name, value)];
    onChange({ pathParams: next });
  };
  const toggleEnabled = (name: string) => {
    const exists = request.pathParams.some((p) => p.key === name);
    const next = exists
      ? request.pathParams.map((p) => (p.key === name ? { ...p, enabled: !p.enabled } : p))
      : [...request.pathParams, { ...newKeyValue(name, ''), enabled: false }];
    onChange({ pathParams: next });
  };

  return (
    <div className="space-y-2">
      <SectionLabel>{t('req.path')}</SectionLabel>
      {/* Same four-track grid as KeyValueEditor (the trailing 2rem is
          empty here — path params can't be removed, only disabled) so this
          table's Value column starts at exactly the same x as the Query and
          Headers tables above and below it — including the Resolved column
          when either table has tokens to resolve. */}
      <div className="overflow-hidden rounded-md border text-xs">
        <div className={cn('grid border-b bg-bg-2/40 text-[11px] font-semibold uppercase tracking-wide text-fg-mute', gridCols)}>
          <div />
          <div className="border-r px-3 py-1.5">{t('key')}</div>
          <div className="border-r px-3 py-1.5">{t('value')}</div>
          {showResolved && <div className="border-r px-3 py-1.5">{t('req.resolved')}</div>}
          <div />
        </div>
        {names.map((name, i) => {
          const enabled = enabledOf(name);
          return (
            <div key={name} className={cn('group grid border-b last:border-b-0 hover:bg-bg-2/40 focus-within:bg-bg-2/40 focus-within:ring-[3px] focus-within:ring-inset focus-within:ring-focus transition-colors duration-fast ease-out-soft', i % 2 === 1 && 'bg-bg-2/20', gridCols)}>
              {/* Toggle target is the whole cell, not just the checkbox glyph —
                  same change as KeyValueEditor's, and the Name cell below joins
                  it: unlike the Name column there, this one is read-only text
                  (the name comes from the URL), so a click on it has nothing to
                  edit and can mean "toggle this param" instead. */}
              <div className="flex items-stretch">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={enabled}
                  aria-label={`:${name} — ${enabled ? 'enabled' : 'disabled'}`}
                  onClick={() => toggleEnabled(name)}
                  className="group/toggle flex w-full cursor-pointer items-center justify-center transition-colors hover:bg-bg-2/60 focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-focus"
                  title={enabled ? t('req.disable') : t('req.enable')}
                >
                  <span
                    className={cn(
                      'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border transition-colors',
                      enabled
                        ? 'border-acc bg-acc text-acc-fg group-hover/toggle:border-acc-hi group-hover/toggle:bg-acc-hi'
                        : 'border-line bg-bg group-hover/toggle:border-fg-mute',
                    )}
                  >
                    {enabled && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                  </span>
                </button>
              </div>
              {/* Same reason as AuthQueryParamRow above: a long placeholder name
                  (OpenAPI specs produce plenty) would otherwise claim the whole
                  row and leave the Value field unusably narrow. */}
              <div
                onClick={() => toggleEnabled(name)}
                title={enabled ? t('req.disablePathParam') : t('req.enablePathParam')}
                className={cn(
                  'flex min-w-0 cursor-pointer select-none items-center border-r px-3 py-1 font-mono text-fg-mute transition-colors hover:bg-bg-2/60',
                  !enabled && 'opacity-40 line-through',
                )}
              >
                <span className="truncate">:{name}</span>
              </div>
              <div className="flex h-ctl min-w-0 items-center border-r px-1.5">
                <InlineCodeField
                  value={valueOf(name)}
                  onChange={(v) => setValue(name, v)}
                  vars={vars}
                  placeholder={t('value')}
                />
              </div>
              {showResolved && (
                <div className={cn('flex min-w-0 items-center border-r px-2.5', !enabled && 'opacity-40')}>
                  <ResolvedValue value={valueOf(name)} vars={vars} />
                </div>
              )}
              <div />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── settings ─────────────────────────────────────────────────────────────────

function SettingsEditor({ request, onChange }: { request: ApiRequest; onChange: (p: Partial<ApiRequest>) => void }) {
  const settings = request.settings;
  const set = (patch: Partial<typeof settings>) => onChange({ settings: { ...settings, ...patch } });
  const [tagDraft, setTagDraft] = useState('');

  const addTag = (raw: string) => {
    const tag = raw.trim().replace(/,$/, '').trim();
    if (tag && !settings.tags.includes(tag)) set({ tags: [...settings.tags, tag] });
    setTagDraft('');
  };

  return (
    // SettingGroup + SettingRow: the app's standard settings panel shape,
    // as on the Settings page, scoped to this request.
    <div className="max-w-xl space-y-5">
      <div className="space-y-2">
        <Label className="flex items-center gap-1.5 text-xs"><Tag className="h-3.5 w-3.5" /> {t('req.tags')}</Label>
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border bg-bg px-2 py-1.5 focus-within:ring-[3px] focus-within:ring-focus">
          {settings.tags.map((tag) => (
            <span key={tag} className="flex items-center gap-1 rounded bg-bg-2 px-1.5 py-0.5 text-[11px]">
              {tag}
              <button onClick={() => set({ tags: settings.tags.filter((x) => x !== tag) })} className="text-fg-mute hover:text-bad" title={t('req.removeTag', { tag })} aria-label={t('req.removeTag', { tag })}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <input
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(tagDraft); }
              if (e.key === 'Backspace' && !tagDraft && settings.tags.length) set({ tags: settings.tags.slice(0, -1) });
            }}
            onBlur={() => addTag(tagDraft)}
            placeholder={settings.tags.length ? '' : 'e.g., smoke, regression'}
            className="min-w-[8rem] flex-1 bg-transparent text-xs outline-hidden placeholder:text-fg-mute"
            spellCheck={false}
          />
        </div>
      </div>

      <SettingGroup title={t('req.groupRequest')}>
        <SettingRow
          title={t('req.urlEncoding')}
          description={t('req.urlEncodingDesc')}
          control={<Switch checked={settings.encodeUrl} onCheckedChange={(encodeUrl) => set({ encodeUrl })} aria-label={t('req.urlEncoding')} />}
        />
        <SettingRow
          title={t('req.followRedirects')}
          description={t('req.followRedirectsDesc')}
          control={<Switch checked={settings.followRedirects} onCheckedChange={(followRedirects) => set({ followRedirects })} aria-label={t('req.followRedirects')} />}
        />
        <SettingRow
          title={t('req.maxRedirects')}
          description={t('req.maxRedirectsDesc')}
          disabled={!settings.followRedirects}
          control={<NumberField value={settings.maxRedirects} onChange={(maxRedirects) => set({ maxRedirects })} label={t('req.maxRedirects')} />}
        />
        <SettingRow
          title={t('req.timeout')}
          description={t('req.timeoutDesc')}
          control={<NumberField value={settings.timeout} onChange={(timeout) => set({ timeout })} label={t('req.timeoutMs')} clearable />}
        />
      </SettingGroup>

      <TransportSetting value={transportOf(settings)} onChange={(transport) => set({ transport })} />

      <SettingGroup title={t('req.security')}>
        <SettingRow
          title={t('req.sslVerify')}
          description={t('req.sslVerifyDesc')}
          control={<Switch checked={settings.verifyTls} onCheckedChange={(verifyTls) => set({ verifyTls })} aria-label={t('req.sslVerify')} />}
        />
      </SettingGroup>
      {!settings.verifyTls && (
        <Callout tone="warning" size="sm">
          {t('req.sslOffWarning')}
        </Callout>
      )}
    </div>
  );
}

// The number control inside a SettingRow — `clearable` adds the reset-to-0
// affordance the Timeout row needs (0 meaning "no limit" is not something you
// can type your way back to once a value is in the field on every platform's
// number input).
function NumberField({ value, onChange, label, clearable }: {
  value: number; onChange: (v: number) => void; label: string; clearable?: boolean;
}) {
  return (
    <div className="relative w-28">
      <Input
        type="number"
        min={0}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
        className="h-ctl text-xs"
      />
      {clearable && value > 0 && (
        <button onClick={() => onChange(0)} title={t('req.clear')} aria-label={t('req.clear')} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-mute hover:text-fg">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

// ─── body ───────────────────────────────────────────────────────────────────

const RAW_PLACEHOLDER: Partial<Record<BodyMode, string>> = {
  json: '{\n  "key": "value"\n}',
  xml: '<root>\n  <key>value</key>\n</root>',
  sparql: 'SELECT * WHERE { ?s ?p ?o } LIMIT 10',
};

type RawMode = Extract<BodyMode, 'json' | 'xml' | 'text' | 'sparql'>;
const RAW_LANGUAGES: { id: RawMode; label: string }[] = [
  { id: 'text', label: 'Text' }, { id: 'json', label: 'JSON' }, { id: 'xml', label: 'XML' }, { id: 'sparql', label: 'SPARQL' },
];
const isRaw = (mode: BodyMode): mode is RawMode => RAW_LANGUAGES.some((l) => l.id === mode);

// Postman's names for the body types, in its order. They are what these
// formats are called everywhere, so they are not translated.
type BodyType = Exclude<BodyMode, RawMode> | 'raw';
const BODY_TYPES: { id: BodyType; label: string }[] = [
  { id: 'none', label: 'none' },
  { id: 'multipart', label: 'form-data' },
  { id: 'urlencoded', label: 'x-www-form-urlencoded' },
  { id: 'raw', label: 'raw' },
  { id: 'file', label: 'binary' },
  { id: 'graphql', label: 'GraphQL' },
];

// The body-type row on top of the Body tab, with the raw language and Beautify
// beside it. Content of the other types is kept when switching, so trying one
// and coming back loses nothing.
function BodyTypeBar({ body, onChange }: { body: ApiRequest['body']; onChange: (p: Partial<ApiRequest>) => void }) {
  // The language to return to when `raw` is picked again.
  const lastRaw = useRef<RawMode>('json');
  if (isRaw(body.mode)) lastRaw.current = body.mode;
  const active: BodyType = isRaw(body.mode) ? 'raw' : body.mode;
  const setMode = (mode: BodyMode) => onChange({ body: { ...body, mode } });
  const refs = useRef<Partial<Record<BodyType, HTMLButtonElement | null>>>({});
  const pick = (type: BodyType) => setMode(type === 'raw' ? lastRaw.current : type);

  // The radio-group keyboard model: one tab stop, arrows move the choice.
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = BODY_TYPES.findIndex((o) => o.id === active);
    const next = BODY_TYPES[(i + step + BODY_TYPES.length) % BODY_TYPES.length].id;
    pick(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="flex min-h-ctl shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5">
      <div role="radiogroup" aria-label={t('req.bodyType')} className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {BODY_TYPES.map(({ id, label }) => {
          const on = id === active;
          return (
            <button
              key={id}
              ref={(el) => { refs.current[id] = el; }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => pick(id)}
              onKeyDown={onKeyDown}
              className={cn(
                'flex items-center gap-1.5 rounded-sm text-xs transition-colors focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus',
                on ? 'font-medium text-fg' : 'text-fg-mute hover:text-fg',
              )}
            >
              <span className={cn('grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border', on ? 'border-acc' : 'border-line-strong')}>
                {on && <span className="h-1.5 w-1.5 rounded-full bg-acc" />}
              </span>
              {label}
            </button>
          );
        })}
      </div>
      {isRaw(body.mode) && (
        <Select value={body.mode} onValueChange={(v) => setMode(v as RawMode)}>
          <SelectTrigger aria-label={t('req.rawLanguage')} className="h-ctl w-auto gap-1.5 border-0 bg-transparent px-1.5 text-xs font-medium text-acc-ink shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RAW_LANGUAGES.map((l) => <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {body.mode === 'json' && (
        <button
          type="button"
          onClick={() => onChange({ body: { ...body, raw: prettyBody(body.raw, 'application/json') } })}
          disabled={!body.raw.trim()}
          className="ml-auto text-xs font-medium text-fg-mute transition-colors hover:text-fg disabled:pointer-events-none disabled:opacity-40"
          title={`${t('req.formatJson')} (${isMac ? '⌘⌥B' : 'Ctrl+Alt+B'})`}
        >
          {t('req.beautify')}
        </button>
      )}
    </div>
  );
}

function BodyEditor({ request, onChange, vars }: { request: ApiRequest; onChange: (p: Partial<ApiRequest>) => void; vars: VarMap }) {
  const { body } = request;
  const setBody = (patch: Partial<typeof body>) => onChange({ body: { ...body, ...patch } });

  if (body.mode === 'none') {
    // A GET with no body is a perfectly finished state, so this is a neutral
    // empty state, not a warning. The two types that cover almost every case
    // also get a button here.
    return (
      <EmptyState
        icon={FileQuestion}
        title={t('req.noRequestBody')}
        description={t('req.noRequestBodyDesc')}
        action={{ label: 'JSON', onClick: () => setBody({ mode: 'json' }) }}
        secondaryAction={{ label: t('req.formData'), onClick: () => setBody({ mode: 'multipart' }) }}
        className="px-4 py-10"
      />
    );
  }
  if (body.mode === 'multipart') {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <MultipartEditor rows={body.form} onChange={(form) => setBody({ form })} vars={vars} />
      </div>
    );
  }
  if (body.mode === 'urlencoded') {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <KeyValueEditor rows={body.form} onChange={(form) => setBody({ form })} vars={vars} />
      </div>
    );
  }
  if (body.mode === 'file') {
    return <FileBody body={body} setBody={setBody} />;
  }
  if (body.mode === 'graphql') {
    const g = body.graphql ?? { query: '', variables: '' };
    const setG = (patch: Partial<typeof g>) => setBody({ graphql: { ...g, ...patch } });
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex min-h-0 flex-[2] flex-col gap-1.5">
          <SectionLabel>{t('req.gqlQuery')}</SectionLabel>
          <TextEditor value={g.query} onChange={(query) => setG({ query })} placeholder={'query {\n  field\n}'} vars={vars} />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <SectionLabel>{t('req.gqlVariables')}</SectionLabel>
          <JsonEditor value={g.variables} onChange={(variables) => setG({ variables })} placeholder={'{\n  "id": 1\n}'} vars={vars} />
        </div>
      </div>
    );
  }
  // raw text modes (json / xml / text / sparql) — only JSON gets its own
  // editor (grammar + inline lint); the others have no CodeMirror language
  // package, so they're plain text.
  const RawEditor = body.mode === 'json' ? JsonEditor : TextEditor;
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <RawEditor
        value={body.raw}
        onChange={(raw) => setBody({ raw })}
        placeholder={body.mode === 'text' ? t('req.rawBody') : RAW_PLACEHOLDER[body.mode]}
        vars={vars}
      />
    </div>
  );
}

function FileBody({ body, setBody }: { body: ApiRequest['body']; setBody: (p: Partial<ApiRequest['body']>) => void }) {
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = String(reader.result).split(',')[1] ?? '';
        setBody({ fileName: file.name, fileType: file.type, fileContent: base64 });
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  return (
    <div className="space-y-3 text-xs">
      {body.fileName ? (
        <div className="flex items-center gap-2 rounded-md border px-3 py-2">
          <File className="h-4 w-4 shrink-0 text-fg-mute" />
          <span className="truncate font-medium">{body.fileName}</span>
          {body.fileType && <span className="text-fg-mute">{body.fileType}</span>}
          {!body.fileContent && <span className="text-warn">{t('kv.chooseFileAgain')}</span>}
          <div className="ml-auto flex items-center gap-1">
            <Button variant="outline" size="sm" className="h-ctl" onClick={pick}>{t('req.change')}</Button>
            <button
              onClick={() => setBody({ fileName: undefined, fileType: undefined, fileContent: undefined })}
              className="rounded p-1 text-fg-mute/60 hover:text-bad"
              title={t('remove')}
              aria-label={t('remove')}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <Button variant="outline" size="sm" onClick={pick}>{t('req.chooseFile')}</Button>
      )}
    </div>
  );
}

