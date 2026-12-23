import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Check, Download, EyeOff, FolderOpen, FolderSearch, Pencil, Plus, RefreshCw, Terminal, Trash2, X } from 'lucide-react';
import {
  Badge, Button, ButtonGroup, Callout, ConfirmDialog, CopyButton, DataTable, EmptyState, IconButton, Input, LoadingRow, Spinner,
  SearchInput, SectionLabel, Segmented, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Stat,
  StatGrid, StatusDot, Switch, Tabs, Tbody, Td, Th, Thead, Tr, type BadgeTone, type StatusDotTone,
} from '@/design-system';
import { ToolToolbar } from '@/components/ui/tool-layout';
import { v4 as newId } from 'uuid';
import { useMessages } from '@/contexts/LocaleContext';
import { usePluginSdkFor, usePluginState, useToolActiveRef } from '@/platform';
import { saveTextFile } from '@/lib/fileio';
import MESSAGES from './ClaudeManager.messages';
import { QuotaPanel, useApiQuota } from './QuotaPanel';
import { ConfigView } from './ConfigView';
import { TranscriptViewer, type TranscriptTarget } from './TranscriptViewer';
import { BudgetBars, UsageChart } from './UsageChart';
import {
  DEFAULT_PROFILE, formatCost, formatTokens, isRunning, lastFiveHoursStart, launchCommand,
  projectName, rangeStartHour, resumeCommand, sessionModels, sessionStatus, sessionTotals, shortModel,
  NO_BUDGETS, SHARED_ACCOUNT, applyScan, attributeRows, budgetStates, updateOwnerLedger, chartSeries, dueBudgetAlerts, exportRows, toCsv,
  totalUsage, uniqueLabel, usageByDay, usageByModel, usageByProfile, usageByProject, localDayKey, MS_PER_HOUR,
  type BudgetAlertLog, type OwnerLedger, type BudgetState, type Budgets, type Detected, type Profile, type ProfileSnapshot, type RangeId, type SessionRow, type SessionStatus, type UsageGroup,
  type ScanResult, type UsageTotals,
} from './usage';

const PLUGIN_ID = 'claude-manager';
const POLL_MS = 5000;
/** A kept-alive tool that is not in front still rescans, for budget alerts. */
const BACKGROUND_POLL_MS = 30_000;
/** Pause between the pages of a big scan, so input is handled in between. */
const PAGE_GAP_MS = 50;
const SEARCH_DEBOUNCE_MS = 350;
const PAGE_SIZE = 100;
const RECENT_COUNT = 8;

type TabId = 'overview' | 'sessions' | 'usage' | 'config' | 'accounts';
type SearchMode = 'title' | 'content';
type StatusFilter = 'all' | 'running' | 'ended';
type M = ReturnType<typeof useMessages<typeof MESSAGES>>;

const STATUS_DOT: Record<SessionStatus, StatusDotTone> = {
  // Idle is still a live process: same dot as working, without the pulse.
  working: 'live', waiting: 'starting', idle: 'live', ended: 'idle',
};
const STATUS_BADGE: Record<SessionStatus, BadgeTone> = {
  working: 'success', waiting: 'warning', idle: 'neutral', ended: 'neutral',
};
const STATUS_LABEL = {
  working: 'statusWorking', waiting: 'statusWaiting', idle: 'statusIdle', ended: 'statusEnded',
} as const;

// ── Data ─────────────────────────────────────────────────────────────────

function useClaudeScan(profiles: Profile[], auto: boolean) {
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const activeRef = useToolActiveRef();
  const [snapshots, setSnapshots] = useState<ProfileSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scannedAt, setScannedAt] = useState(() => Date.now());
  const inFlight = useRef(false);
  // Token of the scan whose result `snapshots` holds; later scans send only changes.
  const token = useRef<number | null>(null);
  const dirs = useMemo(() => profiles.map((p) => p.configDir), [profiles]);

  const refreshRef = useRef<() => Promise<void>>(async () => {});

  const refresh = useCallback(async () => {
    if (!sdk.env.isTauri || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    let more = false;
    try {
      const result = await sdk.native.invoke<ScanResult>('claude_monitor_scan', { dirs, since: token.current });
      token.current = result.token;
      more = result.more;
      setSnapshots((prev) => applyScan(prev, result));
      setError(null);
    } catch (e) {
      token.current = null;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      if (!more) setBusy(false);
      setScannedAt(Date.now());
    }
    // A big scan arrives a page at a time; fetch the next one after the
    // window has had a frame to paint and handle input.
    if (more) setTimeout(() => void refreshRef.current(), PAGE_GAP_MS);
  }, [sdk, dirs]);
  refreshRef.current = refresh;

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!auto) return;
    // Kept tools stay mounted in the background: the one in front rescans
    // every tick, the others only every BACKGROUND_POLL_MS.
    let lastScan = Date.now();
    const timer = setInterval(() => {
      const inFront = activeRef.current && document.visibilityState === 'visible';
      if (!inFront && Date.now() - lastScan < BACKGROUND_POLL_MS) return;
      lastScan = Date.now();
      void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [auto, refresh, activeRef]);

  return { snapshots, error, busy, scannedAt, refresh };
}

// ── Small pieces ─────────────────────────────────────────────────────────

function timeAgo(m: M, at: number | null, now: number): string {
  if (at === null) return '—';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return m('justNow');
  if (minutes < 60) return m('minutesAgo', { n: minutes });
  if (minutes < 60 * 24) return m('hoursAgo', { n: Math.floor(minutes / 60) });
  return m('daysAgo', { n: Math.floor(minutes / (60 * 24)) });
}

function StatusBadge({ status, m }: { status: SessionStatus; m: M }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <StatusDot tone={STATUS_DOT[status]} pulse={status === 'working'} />
      <Badge tone={STATUS_BADGE[status]} uppercase>{m(STATUS_LABEL[status])}</Badge>
    </span>
  );
}

function CostCell({ totals }: { totals: UsageTotals }) {
  return <>{totals.cost === 0 && totals.unpriced > 0 ? '—' : formatCost(totals.cost)}</>;
}

interface SessionTableProps {
  rows: SessionRow[];
  profiles: Profile[];
  fromHour: number;
  now: number;
  onOpen: (target: TranscriptTarget) => void;
  m: M;
}

function SessionTable({ rows, profiles, fromHour, now, onOpen, m }: SessionTableProps) {
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const showAccount = profiles.length > 1;
  return (
    <DataTable>
      <Thead>
        <Tr>
          <Th>{m('colSession')}</Th>
          <Th>{m('colProject')}</Th>
          {showAccount && <Th>{m('colAccount')}</Th>}
          <Th>{m('colModel')}</Th>
          <Th>{m('colActivity')}</Th>
          <Th align="right">{m('colTokens')}</Th>
          <Th align="right">{m('colCost')}</Th>
          <Th />
        </Tr>
      </Thead>
      <Tbody>
        {rows.map((s) => {
          const status = sessionStatus(s, now);
          const totals = sessionTotals(s, fromHour);
          // Resume under the account that ran it; the folder's own account otherwise.
          const profile = profileById.get(s.profileId) ?? profileById.get(s.dirProfileId) ?? DEFAULT_PROFILE;
          const models = sessionModels(s);
          const details = [
            s.gitBranch,
            m('prompts', { count: s.prompts }),
            s.subagents > 0 ? m('subagents', { count: s.subagents }) : null,
            s.live ? m('pid', { pid: s.live.pid }) : null,
          ].filter(Boolean).join(' · ');
          return (
            <Tr key={`${s.profileId}:${s.id}`}>
              <Td className="max-w-0 w-[40%]">
                <div className="flex items-center gap-2 min-w-0">
                  <StatusBadge status={status} m={m} />
                  <button
                    type="button"
                    className="truncate text-left font-medium hover:underline focus-visible:underline focus-visible:outline-hidden"
                    title={m('openTranscript')}
                    onClick={() => onOpen({ session: s })}
                  >
                    {s.title ?? s.live?.name ?? m('untitled')}
                  </button>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-fg-mute">{details}</div>
              </Td>
              <Td className="max-w-[14rem] truncate" title={s.cwd ?? undefined}>{projectName(s)}</Td>
              {showAccount && (
                <Td className="whitespace-nowrap">{s.profileId === SHARED_ACCOUNT ? m('sharedAccount') : profile.label}</Td>
              )}
              <Td mono className="whitespace-nowrap">
                {models.length === 0 ? '—' : shortModel(models[0])}
                {models.length > 1 && <span className="text-fg-mute"> +{models.length - 1}</span>}
              </Td>
              <Td className="whitespace-nowrap text-fg-mute">{timeAgo(m, s.lastActivityAt, now)}</Td>
              <Td numeric>{formatTokens(totals.tokens)}</Td>
              <Td numeric><CostCell totals={totals} /></Td>
              <Td align="right">
                <CopyButton
                  value={() => resumeCommand(s, profile)}
                  icon={Terminal}
                  title={m('copyResume')}
                  aria-label={m('copyResume')}
                  iconClassName="h-3.5 w-3.5"
                />
              </Td>
            </Tr>
          );
        })}
      </Tbody>
    </DataTable>
  );
}

function UsageTable({ title, keyLabel, groups, total, formatKey, mono = true, m }: {
  title: string;
  keyLabel: string;
  groups: UsageGroup[];
  total: number;
  formatKey?: (key: string) => string;
  /** Identifiers (model ids, dates, folders) read better in mono; names do not. */
  mono?: boolean;
  m: M;
}) {
  if (groups.length === 0) return null;
  return (
    <section className="space-y-2">
      <SectionLabel>{title}</SectionLabel>
      <DataTable density="compact">
        <Thead>
          <Tr>
            <Th>{keyLabel}</Th>
            <Th className="w-[28%]">{m('colShare')}</Th>
            <Th align="right">{m('statInput')}</Th>
            <Th align="right">{m('statOutput')}</Th>
            <Th align="right">{m('statCacheWrite')}</Th>
            <Th align="right">{m('statCacheRead')}</Th>
            <Th align="right">{m('colRequests')}</Th>
            <Th align="right">{m('colTokens')}</Th>
            <Th align="right">{m('colCost')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {groups.map(({ key, totals }) => {
            const share = total > 0 ? (totals.tokens / total) * 100 : 0;
            return (
              <Tr key={key}>
                <Td mono={mono} className="whitespace-nowrap">{formatKey ? formatKey(key) : key}</Td>
                <Td>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg-2">
                      <div className="h-full rounded-full bg-acc transition-[width]" style={{ width: `${share}%` }} />
                    </div>
                    <span className="w-9 text-right text-[11px] tabular-nums text-fg-mute">{share.toFixed(0)}%</span>
                  </div>
                </Td>
                <Td numeric>{formatTokens(totals.input)}</Td>
                <Td numeric>{formatTokens(totals.output)}</Td>
                <Td numeric>{formatTokens(totals.cacheWrite)}</Td>
                <Td numeric>{formatTokens(totals.cacheRead)}</Td>
                <Td numeric>{totals.requests.toLocaleString()}</Td>
                <Td numeric>{formatTokens(totals.tokens)}</Td>
                <Td numeric><CostCell totals={totals} /></Td>
              </Tr>
            );
          })}
        </Tbody>
      </DataTable>
    </section>
  );
}

// ── Views ────────────────────────────────────────────────────────────────

interface ViewProps {
  rows: SessionRow[];
  profiles: Profile[];
  /** The accounts the toolbar filter currently lets through. */
  scope: Profile[];
  onOpen: (target: TranscriptTarget) => void;
  budgets: BudgetState[];
  fromHour: number;
  now: number;
  m: M;
}

function OverviewView({ rows, profiles, fromHour, now, onOpen, budgets, m }: ViewProps) {
  const statuses = useMemo(() => rows.map((s) => sessionStatus(s, now)), [rows, now]);
  const running = rows.filter((_, i) => isRunning(statuses[i]));
  const recent = rows.filter((_, i) => !isRunning(statuses[i])).slice(0, RECENT_COUNT);
  const totals = useMemo(() => totalUsage(rows, fromHour), [rows, fromHour]);
  const window = useMemo(() => totalUsage(rows, lastFiveHoursStart(now)), [rows, now]);
  const count = (status: SessionStatus) => statuses.filter((s) => s === status).length;

  return (
    <>
      <StatGrid columns={4}>
        <Stat
          label={m('statRunning')}
          value={running.length}
          tone={running.length > 0 ? 'success' : 'muted'}
          sub={m('statRunningSub', { working: count('working'), waiting: count('waiting') })}
        />
        <Stat
          label={m('statTokens')}
          value={formatTokens(totals.tokens)}
          sub={m('statTokensSub', { requests: totals.requests.toLocaleString() })}
        />
        <Stat label={m('statCost')} value={formatCost(totals.cost)} sub={m('statCostSub')} />
        <Stat
          label={m('statWindow')}
          value={formatTokens(window.tokens)}
          sub={m('statWindowSub', { cost: formatCost(window.cost), requests: window.requests.toLocaleString() })}
        />
      </StatGrid>
      <BudgetBars states={budgets} />

      <section className="space-y-2">
        <SectionLabel count={running.length}>{m('runningNow')}</SectionLabel>
        {running.length === 0
          ? <p className="text-sm text-fg-mute">{m('nothingRunning')}</p>
          : <SessionTable rows={running} profiles={profiles} fromHour={0} now={now} onOpen={onOpen} m={m} />}
      </section>

      {recent.length > 0 && (
        <section className="space-y-2">
          <SectionLabel>{m('recentSessions')}</SectionLabel>
          <SessionTable rows={recent} profiles={profiles} fromHour={0} now={now} onOpen={onOpen} m={m} />
        </section>
      )}
    </>
  );
}

/** Mirrors `SearchHit` in src-tauri/src/claude_transcript.rs. */
interface SearchHit {
  dirIndex: number;
  project: string;
  session: string;
  index: number;
  kind: 'user' | 'assistant';
  ts: number | null;
  before: string;
  matched: string;
  after: string;
}

/** Searches what was said in every session of `scope`, as the user types. */
function ContentSearch({ query, rows, scope, now, onOpen, m }: {
  query: string;
  rows: SessionRow[];
  scope: Profile[];
  now: number;
  onOpen: (target: TranscriptTarget) => void;
  m: M;
}) {
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const [result, setResult] = useState<{ query: string; hits: SearchHit[]; capped: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const trimmed = query.trim();
  const dirs = useMemo(() => scope.map((p) => p.configDir), [scope]);

  useEffect(() => {
    if (trimmed.length < 2) {
      setResult(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      sdk.native.invoke<{ hits: SearchHit[]; capped: boolean }>('claude_monitor_search', { dirs, query: trimmed })
        .then((found) => { if (!stale) { setResult({ query: trimmed, ...found }); setError(null); } })
        .catch((e) => { if (!stale) setError(e instanceof Error ? e.message : String(e)); });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [sdk, dirs, trimmed]);

  if (trimmed.length < 2) return <p className="text-sm text-fg-mute">{m('searchContentHint')}</p>;
  if (error) return <Callout tone="error" size="sm">{error}</Callout>;
  if (result?.query !== trimmed) return <LoadingRow label={m('searching')} />;
  if (result.hits.length === 0) return <p className="text-sm text-fg-mute">{m('noHits', { query: trimmed })}</p>;

  return (
    <>
      <p className="text-[11px] text-fg-mute">
        {m(result.capped ? 'hitsCapped' : 'hitsCount', { count: result.hits.length })}
      </p>
      <ul className="divide-y divide-line overflow-hidden rounded-md border border-line">
        {result.hits.map((hit) => {
          const profile = scope[hit.dirIndex];
          const session = rows.find((s) => s.id === hit.session && s.dirProfileId === profile?.id);
          if (!session) return null;
          return (
            <li key={`${hit.dirIndex}:${hit.session}:${hit.index}`}>
              <button
                type="button"
                className="block w-full px-3 py-2 text-left transition-colors hover:bg-bg-2/60 focus-visible:bg-bg-2/60 focus-visible:outline-hidden"
                onClick={() => onOpen({ session, around: hit.index })}
              >
                <div className="flex items-center gap-2 text-[11px] text-fg-mute">
                  <span className="truncate font-medium text-fg">{session.title ?? m('untitled')}</span>
                  <span className="shrink-0">{projectName(session)}</span>
                  {scope.length > 1 && <span className="shrink-0">{profile.label}</span>}
                  <span className="ml-auto shrink-0">{timeAgo(m, hit.ts, now)}</span>
                </div>
                <div className="mt-0.5 break-words text-sm">
                  <span className="text-fg-mute">{hit.kind === 'user' ? m('roleYou') : m('roleClaude')}: </span>
                  {hit.before}
                  <mark className="rounded-xs bg-warn-tint px-0.5 text-fg">{hit.matched}</mark>
                  {hit.after}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function SessionsView({ rows, profiles, scope, fromHour, now, onOpen, m }: ViewProps) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('title');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);

  const matched = useMemo(() => {
    const q = mode === 'title' ? query.trim().toLowerCase() : '';
    return rows.filter((s) => {
      if (filter !== 'all' && isRunning(sessionStatus(s, now)) !== (filter === 'running')) return false;
      if (!q) return true;
      return [s.title, s.cwd, s.gitBranch, s.id, s.live?.name]
        .some((field) => field?.toLowerCase().includes(q));
    });
  }, [rows, query, mode, filter, now]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          tone="quiet"
          value={mode}
          onValueChange={setMode}
          aria-label={m('searchMode')}
          options={[
            { value: 'title', label: m('searchModeTitle') },
            { value: 'content', label: m('searchModeContent') },
          ]}
        />
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={m(mode === 'title' ? 'searchSessions' : 'searchContent')}
          containerClassName="min-w-[14rem] flex-1"
        />
        {mode === 'title' && (
          <>
            <Segmented
              tone="quiet"
              value={filter}
              onValueChange={setFilter}
              aria-label={m('statusFilter')}
              options={[
                { value: 'all', label: m('filterAll') },
                { value: 'running', label: m('filterRunning') },
                { value: 'ended', label: m('filterEnded') },
              ]}
            />
            <Badge pill>{matched.length}</Badge>
          </>
        )}
      </div>
      {mode === 'content' && <ContentSearch query={query} rows={rows} scope={scope} now={now} onOpen={onOpen} m={m} />}
      {mode === 'title' && (matched.length === 0
        ? <p className="text-sm text-fg-mute">{m('noMatch')}</p>
        : <SessionTable rows={matched.slice(0, limit)} profiles={profiles} fromHour={fromHour} now={now} onOpen={onOpen} m={m} />)}
      {mode === 'title' && matched.length > limit && (
        <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
          {m('showMore', { count: Math.min(PAGE_SIZE, matched.length - limit) })}
        </Button>
      )}
    </>
  );
}

interface UsageViewProps extends ViewProps {
  limits: Budgets;
  setLimits: (next: Budgets) => void;
}

/** A dollar amount typed by the user; anything unusable switches the budget off. */
function parseLimit(raw: string): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function UsageView({ rows, profiles, fromHour, now, budgets, limits, setLimits, m }: UsageViewProps) {
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const totals = useMemo(() => totalUsage(rows, fromHour), [rows, fromHour]);
  const series = useMemo(() => chartSeries(rows, fromHour, now), [rows, fromHour, now]);
  const [exportError, setExportError] = useState<string | null>(null);

  const exportAs = async (format: 'csv' | 'json') => {
    const data = exportRows(rows, profiles, fromHour);
    const name = `claude-usage-${localDayKey(Math.floor(now / MS_PER_HOUR))}.${format}`;
    try {
      await saveTextFile(sdk, name, format === 'csv' ? toCsv(data) : `${JSON.stringify(data, null, 2)}\n`);
      setExportError(null);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e));
    }
  };

  const shared = { total: totals.tokens, m };
  return (
    <>
      <section className="space-y-2">
        <SectionLabel>{m('budgets')}</SectionLabel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {(['dailyUsd', 'monthlyUsd'] as const).map((field) => (
            <label key={field} className="flex items-center gap-1.5 text-fg-mute">
              {m(field === 'dailyUsd' ? 'budgetDaily' : 'budgetMonthly')}
              <Input
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                value={limits[field] || ''}
                onChange={(e) => setLimits({ ...limits, [field]: parseLimit(e.target.value) })}
                placeholder={m('budgetOff')}
                className="w-24"
              />
              USD
            </label>
          ))}
        </div>
        <p className="text-[11px] text-fg-mute">{m('budgetHint')}</p>
        <BudgetBars states={budgets} />
      </section>

      {totals.requests === 0 ? <p className="text-sm text-fg-mute">{m('noUsage')}</p> : (
        <>
          <StatGrid columns={4}>
            <Stat label={m('statInput')} value={formatTokens(totals.input)} variant="compact" />
            <Stat label={m('statOutput')} value={formatTokens(totals.output)} variant="compact" />
            <Stat label={m('statCacheWrite')} value={formatTokens(totals.cacheWrite)} variant="compact" />
            <Stat label={m('statCacheRead')} value={formatTokens(totals.cacheRead)} variant="compact" />
          </StatGrid>
          <UsageChart series={series} dailyBudget={budgets.find((b) => b.period === 'daily')} />
          <Callout tone="info" size="sm">
            {m('costNote')}
            {totals.unpriced > 0 && ` ${m('unpricedNote', { count: totals.unpriced })}`}
          </Callout>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fg-mute">{m('exportLabel')}</span>
            <ButtonGroup aria-label={m('exportLabel')}>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void exportAs('csv')}>
                <Download className="h-3.5 w-3.5" />CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => void exportAs('json')}>JSON</Button>
            </ButtonGroup>
          </div>
          {exportError && <Callout tone="error" size="sm">{exportError}</Callout>}
          <UsageTable title={m('byModel')} keyLabel={m('colModel')} groups={usageByModel(rows, fromHour)} formatKey={shortModel} {...shared} />
          <UsageTable title={m('byProject')} keyLabel={m('colProject')} groups={usageByProject(rows, fromHour)} {...shared} />
          <UsageTable title={m('byDay')} keyLabel={m('colDay')} groups={usageByDay(rows, fromHour)} {...shared} />
        </>
      )}
    </>
  );
}

/**
 * Sends a system notification the first time a budget reaches 80% and the
 * first time it is exceeded, per day / month. Budgets cover every account,
 * whatever the toolbar filter shows.
 */
function useBudgetAlerts(states: BudgetState[], m: M) {
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const [log, setLog] = usePluginState<BudgetAlertLog>(sdk, 'budgetAlerts', {});
  const logRef = useRef(log);
  logRef.current = log;
  useEffect(() => {
    const { due, log: next } = dueBudgetAlerts(states, logRef.current);
    if (due.length === 0) return;
    logRef.current = next;
    setLog(next);
    for (const s of due) {
      void sdk.notify({
        title: m(s.level === 'over' ? 'alertOverTitle' : 'alertNearTitle'),
        body: m(s.period === 'daily' ? 'alertBodyDaily' : 'alertBodyMonthly', {
          spent: formatCost(s.spent), limit: formatCost(s.limit), percent: Math.round(s.ratio * 100),
        }),
      });
    }
  }, [states, sdk, setLog, m]);
}

// ── Accounts ─────────────────────────────────────────────────────────────

const SOURCE_LABEL = {
  default: 'sourceDefault', env: 'sourceEnv', process: 'sourceProcess', scan: 'sourceScan', custom: 'sourceCustom',
} as const;

/**
 * Finds config directories on this machine. The first time the tool opens,
 * everything found is tracked straight away; after that, new finds are only
 * offered, so a directory the user removed does not come back by itself.
 */
function useAccountDetection(profiles: Profile[], setProfiles: (next: Profile[]) => void) {
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const [autoDone, setAutoDone] = usePluginState(sdk, 'autoDetected', false);
  const [ignored, setIgnored] = usePluginState<string[]>(sdk, 'ignoredDirs', []);
  const [found, setFound] = useState<Detected[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const autoDoneRef = useRef(autoDone);
  autoDoneRef.current = autoDone;

  /** Tracks every valid, not-yet-tracked directory; returns how many. */
  const track = useCallback((items: Detected[], label?: string) => {
    const current = profilesRef.current;
    const fresh = items.filter((d) => d.valid && !current.some((p) => p.configDir === d.configDir));
    if (fresh.length === 0) return 0;
    const next = [...current];
    for (const d of fresh) {
      const wanted = fresh.length === 1 ? label?.trim() : '';
      next.push({ id: newId(), label: wanted || uniqueLabel(d.configDir, next.map((p) => p.label)), configDir: d.configDir });
    }
    profilesRef.current = next;
    setProfiles(next);
    setIgnored((dirs) => dirs.filter((dir) => !fresh.some((d) => d.configDir === dir)));
    return fresh.length;
  }, [setProfiles, setIgnored]);

  const detect = useCallback(async (roots?: string[]): Promise<Detected[]> => {
    setDetecting(true);
    try {
      const list = await sdk.native.invoke<Detected[]>('claude_monitor_detect', { roots: roots ?? null });
      setError(null);
      if (!roots) setFound(list);
      return list;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return [];
    } finally {
      setDetecting(false);
    }
  }, [sdk]);

  const started = useRef(false);
  useEffect(() => {
    if (!sdk.env.isTauri || started.current) return;
    started.current = true;
    void detect().then((list) => {
      if (autoDoneRef.current) return;
      setAutoDone(true);
      const valid = list.filter((d) => d.valid);
      if (valid.length === 0) return;
      // Claude Code is set up somewhere else on this machine: do not keep
      // an empty placeholder for the usual directory.
      if (!valid.some((d) => d.configDir === DEFAULT_PROFILE.configDir)) {
        profilesRef.current = profilesRef.current.filter((p) => p.configDir !== DEFAULT_PROFILE.configDir);
      }
      track(valid);
    });
  }, [sdk, detect, track, setAutoDone]);

  const untrack = useCallback((profile: Profile) => {
    const next = profilesRef.current.filter((p) => p.id !== profile.id);
    profilesRef.current = next;
    setProfiles(next);
    setIgnored((dirs) => [...new Set([...dirs, profile.configDir])]);
  }, [setProfiles, setIgnored]);

  /** Drops a profile whose directory is gone; nothing to ignore later. */
  const forget = useCallback((profile: Profile) => {
    const next = profilesRef.current.filter((p) => p.id !== profile.id);
    profilesRef.current = next;
    setProfiles(next);
    setFound((list) => list.filter((d) => d.configDir !== profile.configDir));
  }, [setProfiles]);

  /** Changes the name shown for an account; the directory stays the same. */
  const rename = useCallback((profile: Profile, label: string) => {
    const name = label.trim();
    if (!name || name === profile.label) return;
    const next = profilesRef.current.map((p) => (p.id === profile.id ? { ...p, label: name } : p));
    profilesRef.current = next;
    setProfiles(next);
  }, [setProfiles]);

  /** Turns the usage API on or off for one account. */
  const setQuotaApi = useCallback((profile: Profile, on: boolean) => {
    const next = profilesRef.current.map((p) => (p.id === profile.id ? { ...p, quotaApi: on } : p));
    profilesRef.current = next;
    setProfiles(next);
  }, [setProfiles]);

  const suggestions = useMemo(
    () => found.filter((d) =>
      d.valid && !ignored.includes(d.configDir) && !profiles.some((p) => p.configDir === d.configDir)),
    [found, ignored, profiles],
  );
  const hiddenCount = found.filter((d) => d.valid && ignored.includes(d.configDir)).length;

  return {
    suggestions, hiddenCount, detecting, error, detect, track, untrack, forget, rename, setQuotaApi,
    ignore: (d: Detected) => setIgnored((dirs) => [...new Set([...dirs, d.configDir])]),
    restoreIgnored: () => setIgnored([]),
  };
}

interface AccountsViewProps {
  profiles: Profile[];
  detection: ReturnType<typeof useAccountDetection>;
  /** `null` until the first scan returns. */
  snapshots: ProfileSnapshot[] | null;
  allRows: SessionRow[];
  fromHour: number;
  m: M;
}

/** An account's name, renamed in place: Enter or blur saves, Escape cancels. */
function AccountLabel({ profile, onRename, m }: { profile: Profile; onRename: (label: string) => void; m: M }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);

  if (draft === null) {
    return (
      <span className="group inline-flex max-w-full items-center gap-1">
        <span className="truncate" title={profile.label}>{profile.label}</span>
        <IconButton
          size="xs"
          title={m('renameAccount')}
          aria-label={m('renameAccount')}
          className="shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          onClick={() => { cancelled.current = false; setDraft(profile.label); }}
        >
          <Pencil className="h-3 w-3" />
        </IconButton>
      </span>
    );
  }

  const save = () => {
    if (!cancelled.current) onRename(draft);
    setDraft(null);
  };
  return (
    <span className="inline-flex items-center gap-1">
      <Input
        autoFocus
        value={draft}
        maxLength={60}
        aria-label={m('renameAccount')}
        className="w-44"
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur(); }
        }}
      />
      {/* onMouseDown keeps the input's blur from firing first. */}
      <IconButton size="xs" title={m('save')} aria-label={m('save')} onMouseDown={(e) => e.preventDefault()} onClick={save}>
        <Check className="h-3 w-3" />
      </IconButton>
      <IconButton
        size="xs"
        title={m('cancelRename')}
        aria-label={m('cancelRename')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { cancelled.current = true; setDraft(null); }}
      >
        <X className="h-3 w-3" />
      </IconButton>
    </span>
  );
}

function AccountsView({ profiles, detection, snapshots, allRows, fromHour, m }: AccountsViewProps) {
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const [label, setLabel] = useState('');
  const [dir, setDir] = useState('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [removing, setRemoving] = useState<Profile | null>(null);
  const [deleting, setDeleting] = useState<Profile | null>(null);
  const usage = useMemo(() => usageByProfile(allRows, fromHour), [allRows, fromHour]);
  const { suggestions, hiddenCount, detecting, detect, track, untrack } = detection;

  const labelOf = (configDir: string) => profiles.find((p) => p.configDir === configDir)?.label ?? configDir;
  const anyShared = (snapshots ?? []).some((snap) => snap.sharedSessions > 0);

  /** Moves the account's directory to the OS trash, then stops listing it. */
  const deleteAccount = async (profile: Profile) => {
    try {
      const moved = await sdk.native.invoke<string[]>('claude_monitor_remove_account', { dir: profile.configDir });
      detection.forget(profile);
      setNotice({ tone: 'info', text: m('deletedAccount', { label: profile.label, paths: moved.join(', ') }) });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const text = raw === 'in-use'
        ? m('deleteInUse', { label: profile.label })
        : raw === 'not-config-dir' ? m('saveNotConfigDir') : raw;
      setNotice({ tone: 'error', text });
    }
  };

  /** Adds `path` if it is a config directory, or every one found below it. */
  const addPath = async (path: string) => {
    const root = path.trim();
    if (!root) return;
    const valid = (await detect([root])).filter((d) => d.valid);
    if (valid.length === 0) {
      setNotice({ tone: 'error', text: m('notConfigDir', { path: root }) });
      return;
    }
    const added = track(valid, label);
    setNotice(added === 0
      ? { tone: 'error', text: m('duplicateDir') }
      : { tone: 'info', text: m('addedSome', { count: added }) });
    if (added > 0) {
      setLabel('');
      setDir('');
    }
  };

  const browse = async () => {
    const picked = await sdk.files.pickOpen({ directory: true, title: m('browseTitle') });
    if (picked?.[0]) await addPath(picked[0]);
  };

  const rescan = async () => {
    const list = await detect();
    const fresh = list.filter((d) => d.valid && !profiles.some((p) => p.configDir === d.configDir));
    setNotice({ tone: 'info', text: fresh.length > 0 ? m('detectedSome', { count: fresh.length }) : m('detectedNone') });
  };

  return (
    <>
      <Callout tone="info" size="sm">{m('accountsIntro')}</Callout>
      <section className="space-y-2">
        <SectionLabel>{m('addAccount')}</SectionLabel>
        <p className="text-[11px] text-fg-mute">{m('addHint')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={m('labelPlaceholder')}
            aria-label={m('labelField')}
            className="w-40"
          />
          <Input
            value={dir}
            onChange={(e) => setDir(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void addPath(dir); }}
            placeholder={m('dirPlaceholder')}
            aria-label={m('dirField')}
            className="min-w-[14rem] flex-1 font-mono"
          />
          <Button size="sm" onClick={() => void addPath(dir)} disabled={!dir.trim() || detecting}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />{m('add')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void browse()} disabled={detecting}>
            <FolderOpen className="mr-1.5 h-3.5 w-3.5" />{m('browse')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void rescan()} disabled={detecting} title={m('detectHint')}>
            <FolderSearch className="mr-1.5 h-3.5 w-3.5" />{m('detect')}
          </Button>
        </div>
        {detection.error && <Callout tone="error" size="sm">{detection.error}</Callout>}
        {notice && <Callout tone={notice.tone} size="sm">{notice.text}</Callout>}
        {hiddenCount > 0 && (
          <p className="text-[11px] text-fg-mute">
            {m('ignoredCount', { count: hiddenCount })}{' '}
            <button type="button" className="underline hover:text-fg" onClick={detection.restoreIgnored}>
              {m('restoreIgnored')}
            </button>
          </p>
        )}
      </section>
      <DataTable>
        <Thead>
          <Tr>
            <Th>{m('colAccount')}</Th>
            <Th>{m('colSignedIn')}</Th>
            <Th>{m('colDirectory')}</Th>
            <Th align="right">{m('colSessions')}</Th>
            <Th align="right">{m('colTokens')}</Th>
            <Th align="right">{m('colCost')}</Th>
            <Th />
          </Tr>
        </Thead>
        <Tbody>
          {profiles.map((p, i) => {
            const snap = snapshots?.[i];
            const totals = usage.get(p.id);
            return (
              <Tr key={p.id}>
                <Td className="font-medium">
                  <AccountLabel profile={p} onRename={(label) => detection.rename(p, label)} m={m} />
                </Td>
                <Td>
                  {!snap
                    ? <Spinner size="sm" />
                    : !snap.exists
                    ? <Badge tone="danger">{m('dirMissing')}</Badge>
                    : snap.account?.email
                      ? (
                        <>
                          <div className="truncate">{snap.account.email}</div>
                          {snap.account.organization && (
                            <div className="truncate text-[11px] text-fg-mute">{snap.account.organization}</div>
                          )}
                        </>
                      )
                      : <span className="text-fg-mute">{m('notSignedIn')}</span>}
                </Td>
                <Td mono className="break-all">
                  {p.configDir}
                  {snap && snap.sharedSessions > 0 && snap.sharesDataWith && (
                    <div className="mt-1 font-sans">
                      <Badge tone="info">
                        {m('sharesSessions', { count: snap.sharedSessions, label: labelOf(snap.sharesDataWith) })}
                      </Badge>
                    </div>
                  )}
                </Td>
                <Td numeric>{snap ? snap.sessions.length : '—'}</Td>
                <Td numeric>{formatTokens(totals?.tokens ?? 0)}</Td>
                <Td numeric>{totals ? <CostCell totals={totals} /> : '$0'}</Td>
                <Td align="right" className="whitespace-nowrap">
                  <CopyButton
                    value={() => launchCommand(p)}
                    icon={Terminal}
                    title={m('copyLaunch')}
                    aria-label={m('copyLaunch')}
                    iconClassName="h-3.5 w-3.5"
                  />
                  <IconButton
                    title={m('remove')}
                    aria-label={m('remove')}
                    disabled={profiles.length === 1}
                    onClick={() => setRemoving(p)}
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                  </IconButton>
                  <IconButton
                    title={m('deleteAccount')}
                    aria-label={m('deleteAccount')}
                    className="text-bad"
                    onClick={() => setDeleting(p)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </IconButton>
                </Td>
              </Tr>
            );
          })}
        </Tbody>
      </DataTable>

      {anyShared && <Callout tone="info" size="sm">{m('sharedNote')}</Callout>}
      {suggestions.length > 0 && (
        <section className="space-y-2">
          <SectionLabel
            count={suggestions.length}
            actions={(
              <Button size="sm" variant="outline" onClick={() => track(suggestions)}>{m('addAll')}</Button>
            )}
          >
            {m('foundOnMachine')}
          </SectionLabel>
          <DataTable density="compact">
            <Tbody>
              {suggestions.map((d) => (
                <Tr key={d.configDir}>
                  <Td mono className="break-all">{d.configDir}</Td>
                  <Td>{d.email ?? <span className="text-fg-mute">{m('notSignedIn')}</span>}</Td>
                  <Td className="whitespace-nowrap text-fg-mute">{m('sessionCount', { count: d.sessions })}</Td>
                  <Td><Badge>{m(SOURCE_LABEL[d.source])}</Badge></Td>
                  <Td align="right" className="whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => detection.ignore(d)}>{m('ignore')}</Button>
                    <Button size="sm" onClick={() => track([d])}>{m('add')}</Button>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </DataTable>
        </section>
      )}


      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title={m('removeTitle', { label: removing?.label ?? '' })}
        description={m('removeBody')}
        confirmLabel={m('remove')}
        onConfirm={() => {
          if (removing) untrack(removing);
          setRemoving(null);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null); }}
        title={m('deleteTitle', { label: deleting?.label ?? '' })}
        description={m('deleteBody', { dir: deleting?.configDir ?? '' })}
        confirmLabel={m('deleteConfirm')}
        onConfirm={async () => {
          const target = deleting;
          setDeleting(null);
          if (target) await deleteAccount(target);
        }}
      />
    </>
  );
}

// ── Tool ─────────────────────────────────────────────────────────────────

export function ClaudeManager() {
  const m = useMessages(MESSAGES);
  const sdk = usePluginSdkFor(PLUGIN_ID);
  const [profiles, setProfiles] = usePluginState<Profile[]>(sdk, 'profiles', [DEFAULT_PROFILE]);
  const [storedTab, setTab] = usePluginState<TabId | 'compare'>(sdk, 'tab', 'overview');
  // Compare was folded into Usage.
  const tab: TabId = storedTab === 'compare' ? 'usage' : storedTab;
  const [range, setRange] = usePluginState<RangeId>(sdk, 'range', '7d');
  const [auto, setAuto] = usePluginState(sdk, 'autoRefresh', true);
  const [accountFilter, setAccountFilter] = useState('all');
  const { snapshots, error, busy, scannedAt, refresh } = useClaudeScan(profiles, auto);
  const detection = useAccountDetection(profiles, setProfiles);
  const apiQuota = useApiQuota(profiles, tab === 'usage');
  const [limits, setLimits] = usePluginState<Budgets>(sdk, 'budgets', NO_BUDGETS);
  const [viewing, setViewing] = useState<TranscriptTarget | null>(null);

  // Which account ran each shared session, learned across scans.
  const [owners, setOwners] = usePluginState<OwnerLedger>(sdk, 'sessionOwners', {});
  useEffect(() => {
    if (!snapshots) return;
    const next = updateOwnerLedger(owners, snapshots, profiles);
    if (next !== owners) setOwners(next);
  }, [snapshots, profiles, owners, setOwners]);
  // Snapshots come back in the order the directories were sent.
  const allRows = useMemo(() => attributeRows(snapshots ?? [], profiles, owners), [snapshots, profiles, owners]);

  const activeFilter = profiles.some((p) => p.id === accountFilter) ? accountFilter : 'all';
  const rows = useMemo(
    () => (activeFilter === 'all' ? allRows : allRows.filter((s) => s.profileId === activeFilter)),
    [allRows, activeFilter],
  );
  const fromHour = useMemo(() => rangeStartHour(range, scannedAt), [range, scannedAt]);
  const budgets = useMemo(() => budgetStates(allRows, limits, scannedAt), [allRows, limits, scannedAt]);
  useBudgetAlerts(budgets, m);
  const scope = useMemo(
    () => (activeFilter === 'all' ? profiles : profiles.filter((p) => p.id === activeFilter)),
    [profiles, activeFilter],
  );
  const runningCount = useMemo(
    () => rows.filter((s) => isRunning(sessionStatus(s, scannedAt))).length,
    [rows, scannedAt],
  );

  if (!sdk.env.isTauri) {
    return (
      <div className="tool-full-height">
        <div className="tool-padding"><Callout tone="info">{m('desktopOnly')}</Callout></div>
      </div>
    );
  }

  const setupTab = tab === 'accounts' || tab === 'config';
  const usageByAccount = usageByProfile(rows, fromHour);
  const view: ViewProps = { rows, profiles, scope, fromHour, now: scannedAt, onOpen: setViewing, budgets, m };
  const viewingProfile = viewing && profiles.find((p) => p.id === viewing.session.dirProfileId);
  const tabs = [
    { id: 'overview', label: m('tabOverview') },
    { id: 'sessions', label: m('tabSessions'), badge: runningCount > 0 ? <Badge tone="success" pill>{runningCount}</Badge> : undefined },
    { id: 'usage', label: m('tabUsage') },
    { id: 'config', label: m('tabConfig') },
    { id: 'accounts', label: m('tabAccounts'), badge: detection.suggestions.length > 0
        ? <Badge tone="accent" pill>+{detection.suggestions.length}</Badge>
        : profiles.length > 1 ? <Badge pill>{profiles.length}</Badge> : undefined,
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <ToolToolbar className="flex flex-wrap items-center gap-2">
        {profiles.length > 1 && (
          <Select value={activeFilter} onValueChange={setAccountFilter}>
            <SelectTrigger className="w-44" aria-label={m('accountFilter')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{m('allAccounts')}</SelectItem>
              {profiles.map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Segmented
          value={range}
          onValueChange={setRange}
          aria-label={m('rangeLabel')}
          options={[
            { value: 'today', label: m('rangeToday') },
            { value: '7d', label: m('range7d') },
            { value: '30d', label: m('range30d') },
            { value: 'all', label: m('rangeAll') },
          ]}
        />
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-[11px] text-fg-mute @2xl:inline">
            {m('updatedAt', { time: new Date(scannedAt).toLocaleTimeString() })}
          </span>
          <label className="flex items-center gap-1.5 text-xs text-fg-mute" title={m('autoRefreshHint', { seconds: POLL_MS / 1000 })}>
            <Switch checked={auto} onCheckedChange={setAuto} aria-label={m('autoRefresh')} />
            {m('autoRefresh')}
          </label>
          <IconButton title={m('refresh')} aria-label={m('refresh')} busy={busy} onClick={() => void refresh()}>
            <RefreshCw className="h-4 w-4" />
          </IconButton>
        </div>
      </ToolToolbar>
      <Tabs tabs={tabs} active={tab} onSelect={(id) => setTab(id as TabId)} className="bg-bg-2/10" />

      <div className="tool-scrollable tool-padding tool-spacer min-h-0 flex-1">
        {error && <Callout tone="error" title={m('scanFailed')}>{error}</Callout>}
        {/* Accounts and Config do not wait for the scan: a slow or failed
            scan is exactly when the tracked directories need changing. */}
        {snapshots === null && !error && !setupTab && <LoadingRow label={m('scanning')} />}
        {tab === 'accounts' && (
          <AccountsView
            profiles={profiles}
            detection={detection}
            snapshots={snapshots}
            allRows={allRows}
            fromHour={fromHour}
            m={m}
          />
        )}
        {tab === 'config' && <ConfigView profiles={profiles} />}
        {snapshots !== null && tab === 'usage' && (
          <QuotaPanel
            profiles={profiles}
            snapshots={snapshots}
            now={scannedAt}
            usage={usageByAccount}
            api={apiQuota}
            onSetApi={detection.setQuotaApi}
            onHookChanged={() => void refresh()}
          />
        )}
        {snapshots !== null && !setupTab && allRows.length === 0 && (
          <EmptyState
            icon={Bot}
            title={m('noDataTitle')}
            description={m('noDataBody')}
            action={{ label: m('manageAccounts'), onClick: () => setTab('accounts') }}
          />
        )}
        {snapshots !== null && allRows.length > 0 && tab === 'overview' && <OverviewView {...view} />}
        {snapshots !== null && allRows.length > 0 && tab === 'sessions' && <SessionsView {...view} />}
        {snapshots !== null && allRows.length > 0 && tab === 'usage' && (
          <UsageView {...view} limits={limits} setLimits={setLimits} />
        )}
      </div>
      {viewing && viewingProfile && (
        <TranscriptViewer target={viewing} profile={viewingProfile} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}
