// Collection/folder Runner (Postman-style), organised as a Setup → Results flow:
//
//  • Setup: choose requests (reorder/select), set iterations / delay / parallel /
//    tag filters, advanced options, and optionally bind a CSV or JSON data file
//    ({{var}} per row).
//  • Results: a summary dashboard and status/timing breakdown, a progress bar,
//    an iteration rail (for data/iterated runs), the executed sequence with
//    pass/fail, and a drill-in showing the exact request and response for any
//    run. Everything measured is exportable as a JSON report.
//
// Results are an ordered list of executions rather than a map keyed by request:
// `setNextRequest` lets a request run more than once — or not at all — in a
// single iteration, so the sequence is what actually happened, not the plan.
//
// Record shape and aggregation live in runnerStats.ts; sequencing rules in
// runnerFlow.ts — both so they can be tested without a React tree.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, ChevronLeft, ChevronRight, Clock, CornerDownRight, Download, FileSpreadsheet,
  GripVertical, ListChecks, Play, RotateCcw, Settings2, Square, X,
} from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Segmented } from '@/components/ui/segmented';
import { Stat, type StatProps } from '@/components/ui/stat';
import { Badge } from '@/components/ui/badge';
import { Field } from '@/components/ui/tool-section';
import { SectionLabel } from '@/components/ui/section-label';
import { Callout } from '@/components/ui/callout';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { DataTable, Thead, Tbody, Tr, Th, Td } from '@/components/ui/data-table';
import { methodColor } from './method-color';
import { formatBytes, statusColor, substituteVars } from './request';
import { ResponsePanel } from './ResponsePanel';
import { pickDataFile, saveStreamedTextFile } from '@/lib/fileio';
import { usePluginSdkFor } from '@/platform';
import { DELIMITER_LABEL, type DataRow, type ParsedDataFile, parseDataFileAsync } from './datafile';
import { type ColumnMapping, collectVarTokens, mapColumns, missingColumns } from './varUsage';
import type { ExecResult } from './engine';
import { MAX_STEPS_PER_ITERATION, describeJump, findDuplicateNames, nextStepIndex } from './runnerFlow';
import {
  type RequestStats, type RunDetail, type RunRecord, type RunStats, type RunStatsAcc,
  STATUS_SAMPLE_CAP, fold, httpOkTest, isOk, newAcc, toStats,
} from './runnerStats';
import { type RunReportHead, csvChunks, failureEntries, jsonReportChunks } from './runnerExport';
import type { ApiRequest, Environment, HttpMethod, VarMap } from './types';
import { formatDuration, formatDurationRange, formatRate, runPace } from './duration';
import { buildTimeline, recordAt, waitAt, type TimelineSeg } from './runTimeline';
import { t } from './i18n';

interface Props {
  title: string;
  requests: ApiRequest[];
  runRequest: (req: ApiRequest, dataVars?: VarMap, signal?: AbortSignal, envId?: string | null) => Promise<ExecResult>;
  // Variable names resolvable from the environment / session, so the data-file
  // mapping only warns about tokens nothing can supply.
  knownVars?: string[];
  // Candidates for the run's own environment picker — already scoped to
  // Global + this run's own collection by the caller (ApiClient.tsx), so a
  // scoped environment belonging to some unrelated collection never shows up
  // as an option here.
  environments: Environment[];
  // Preselected on open — the environment currently active app-wide, if it's
  // a valid candidate for this run.
  defaultEnvId: string | null;
  open: boolean;
  onClose: () => void;
}

// Resolves early when the signal aborts, so Stop doesn't wait out a long delay.
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const onAbort = () => { clearTimeout(id); resolve(); };
  const id = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});
const parseTags = (s: string): string[] =>
  s.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

type ResultFilter = 'all' | 'passed' | 'failed';
/** Which executions an export covers. */
type ExportScope = 'all' | 'failed';

// Above this row count, "Save responses" defaults off (see loadData) and the
// iteration rail switches from a plain list to a virtualized one (see
// VirtualIterRail) — a 100k-row data file is the case this dialog is built
// to handle without the UI or memory footprint degrading.
const LARGE_DATA_ROWS = 2000;
// Row heights the virtualized iteration rail renders at (px). Virtualization
// needs a height it can multiply, so these must match what the row markup
// actually occupies: `py-2` (16) plus one `leading-tight` line (15) for a
// plain iteration, plus a second 11px line (14) when a data row labels it.
const ITER_ROW_H = 36;
const ITER_ROW_H_DATA = 48;
const EMPTY_RECORDS: RunRecord[] = [];

export function RunnerDialog({ title, requests, runRequest, knownVars = [], environments, defaultEnvId, open, onClose }: Props) {
  const sdk = usePluginSdkFor('api-client');
  const [phase, setPhase] = useState<'setup' | 'results'>('setup');

  // Run order (reorderable) and selection.
  const [order, setOrder] = useState<ApiRequest[]>(requests);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(requests.map((r) => r.id)));

  // The environment this run will use — pinned independently of whatever is
  // globally active, so switching tabs elsewhere while the Runner is open (or
  // simply having a different collection focused before opening it) can
  // never change what a run already configured actually sends. `null` is a
  // deliberate, explicit "No Environment" choice, distinct from the "auto"
  // behavior a plain Send uses (see runRequest's envId param in ApiClient.tsx).
  const [envId, setEnvId] = useState<string | null>(
    defaultEnvId && environments.some((e) => e.id === defaultEnvId) ? defaultEnvId : null,
  );

  // Config.
  const [delay, setDelay] = useState('');
  const [iterations, setIterations] = useState('1');
  const [parallel, setParallel] = useState(false);
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [saveResponses, setSaveResponses] = useState(true);
  // On by default: most collections only ever want "2xx and I'm happy", and
  // writing that assertion into every request by hand is busywork. See
  // httpOkTest — it behaves like any scripted assertion once injected.
  const [requireHttpOk, setRequireHttpOk] = useState(true);
  const [includeTags, setIncludeTags] = useState('');
  const [excludeTags, setExcludeTags] = useState('');

  // Data-driven runs: each row of the file binds variables for one iteration.
  const [dataFile, setDataFile] = useState<{ name: string; parsed: ParsedDataFile } | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [parsingData, setParsingData] = useState(false);
  // Cap iterations to the file's first N rows — lets a huge CSV (this dialog
  // is built to take ~100k rows) be validated against a handful of rows
  // before committing to a run that could take a long time to fully unwind.
  const [rowLimit, setRowLimit] = useState<number | null>(null);

  // Run state. Records are kept in refs, not React state: a data-driven run
  // over a 100k-row file produces one record per request per row, and
  // re-rendering the whole history array on every single completion (or
  // rescanning it for stats) turns an O(n) run into an O(n²) one long before
  // it finishes. `recordsRef` is the full ordered history (read once, at
  // export); `byIterRef` indexes it per iteration so the results view only
  // ever touches the handful of records belonging to the iteration on
  // screen; `accRef`/`iterStatsRef` are running totals folded in O(1) per
  // record. `tick` is bumped on a throttle to trigger the re-renders that
  // read these refs — see scheduleFlush.
  const recordsRef = useRef<RunRecord[]>([]);
  const byIterRef = useRef<Map<number, RunRecord[]>>(new Map());
  const iterStatsRef = useRef<Map<number, { ok: number; total: number }>>(new Map());
  const accRef = useRef<RunStatsAcc>(newAcc());
  const ranItersRef = useRef(0);
  // Whole iteration cycles done when the current iteration started, and the
  // run time at that moment. Feeds Rate / ETA (see runPace).
  const paceRef = useRef<{ cycles: number; ms: number } | null>(null);
  // Status code → which of its sampled iterations the next click lands on.
  const statusCursorRef = useRef<Map<string, number>>(new Map());
  const [stats, setStats] = useState<RunStats>(() => toStats(newAcc()));
  const [tick, setTick] = useState(0);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [detailKey, setDetailKey] = useState<string | null>(null);
  // A request picked on the timeline: the lists narrow to exactly it (like a filter) until cleared.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [current, setCurrent] = useState<{ iter: number; name: string; method: HttpMethod; since: number } | null>(null);
  // 'sequence' walks one iteration at a time; 'requests' rolls every iteration
  // up per request — the only view that answers "which request returns the
  // 500s" once a run spans more iterations than anyone can page through.
  const [resultView, setResultView] = useState<'sequence' | 'requests' | 'all'>('sequence');
  const [viewIter, setViewIter] = useState(0);
  const [ranIters, setRanIters] = useState(0);
  // Time spent in the Delay pause, kept apart from request work: the pause is
  // neither a request in flight nor part of any request's timing.
  const [waiting, setWaiting] = useState<{ iter: number; start: number; ms: number; between: 'requests' | 'iterations' } | null>(null);
  const [waited, setWaited] = useState(0);
  const waitedRef = useRef(0);
  // Finished Delay pauses (wall-clock), drawn as hatched gaps on the timeline.
  const waitsRef = useRef<{ start: number; end: number }[]>([]);
  const [pace, setPace] = useState<{ cycles: number; ms: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [elapsed, setElapsed] = useState(0);
  // Label of the export in flight, or null. A large run takes real time to
  // serialise, and a menu that just closed with nothing happening reads as a
  // broken button.
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  // Iterations stopped by the step ceiling (a setNextRequest cycle).
  const [cappedIters, setCappedIters] = useState<Set<number>>(() => new Set());
  const startedAtRef = useRef<number | null>(null);
  // While true the results view tracks whichever iteration is running; clicking
  // an iteration in the rail pins it there instead.
  const followIterRef = useRef(true);
  const dragId = useRef<string | null>(null);

  // Applies immediately (run start/stop) — bypasses the throttle so the UI
  // never shows a stale trailing record after the run actually finished.
  const flushNow = () => {
    if (flushTimerRef.current) { clearTimeout(flushTimerRef.current); flushTimerRef.current = null; }
    setStats(toStats(accRef.current));
    setRanIters(ranItersRef.current);
    setPace(paceRef.current);
    setTick((t) => t + 1);
  };
  const scheduleFlush = () => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = setTimeout(() => { flushTimerRef.current = null; flushNow(); }, 120);
  };
  useEffect(() => () => { if (flushTimerRef.current) clearTimeout(flushTimerRef.current); }, []);

  const resetRun = () => {
    // A flush scheduled by the previous run must not land on the new one —
    // it would publish the fresh (empty) accumulator under the old run's
    // tick and, worse, keep the timer alive past the reset.
    if (flushTimerRef.current) { clearTimeout(flushTimerRef.current); flushTimerRef.current = null; }
    recordsRef.current = []; byIterRef.current = new Map(); iterStatsRef.current = new Map();
    accRef.current = newAcc(); ranItersRef.current = 0; paceRef.current = null;
    statusCursorRef.current = new Map();
    setStats(toStats(accRef.current)); setTick(0);
    setDetailKey(null); setFocusKey(null); setCurrent(null); setResultView('sequence');
    setViewIter(0); setRanIters(0); setPace(null); setWaiting(null); setWaited(0); waitedRef.current = 0; waitsRef.current = []; setElapsed(0); setFilter('all'); setCappedIters(new Set());
  };

  // Clicking a status code jumps to an iteration that produced it, cycling
  // through the sampled iterations on repeat clicks. With 100k iterations,
  // "where did the 500s happen" is otherwise unanswerable — the sequence
  // view only ever shows one iteration.
  const jumpToStatus = (code: string, samples: number[] | undefined) => {
    if (!samples?.length) return;
    const next = ((statusCursorRef.current.get(code) ?? -1) + 1) % samples.length;
    statusCursorRef.current.set(code, next);
    followIterRef.current = false;
    setResultView('sequence');
    setFilter('all');
    setDetailKey(null);
    setViewIter(samples[next]);
  };

  // Reset everything when the requests prop changes (a different node was run).
  const sig = requests.map((r) => r.id).join(',');
  const lastSig = useRef(sig);
  if (lastSig.current !== sig) {
    lastSig.current = sig;
    setOrder(requests);
    setSelected(new Set(requests.map((r) => r.id)));
    setEnvId(defaultEnvId && environments.some((e) => e.id === defaultEnvId) ? defaultEnvId : null);
    resetRun();
    setPhase('setup');
  }

  // Requests that will actually run: selected and passing the tag filters.
  const effective = useMemo(() => {
    const inc = parseTags(includeTags);
    const exc = parseTags(excludeTags);
    return order.filter((r) => {
      if (!selected.has(r.id)) return false;
      const tags = (r.settings?.tags ?? []).map((t) => t.toLowerCase());
      if (inc.length && !inc.some((t) => tags.includes(t))) return false;
      if (exc.length && exc.some((t) => tags.includes(t))) return false;
      return true;
    });
  }, [order, selected, includeTags, excludeTags]);

  const allDataRows = dataFile?.parsed.rows;
  // rowLimit trims which rows actually feed the run (a "test with the first N
  // rows" dry run) without discarding the loaded file — clearing the limit
  // brings every row back. Memoized: re-slicing a large file on every render
  // (this dialog re-renders on every throttled flush while a run is live)
  // would itself become a recurring O(n) cost.
  const dataRows = useMemo(
    () => (allDataRows && rowLimit != null ? allDataRows.slice(0, rowLimit) : allDataRows),
    [allDataRows, rowLimit],
  );
  const iters = dataRows ? dataRows.length : Math.max(1, Number(iterations) || 1);

  // Which {{tokens}} the selected requests actually reference, so the data file
  // can be shown as a mapping rather than a bare list of column names.
  const usedVars = useMemo(() => collectVarTokens(effective), [effective]);
  const columnMappings = useMemo(
    () => (dataFile ? mapColumns(dataFile.parsed.columns, dataFile.parsed.rows, usedVars) : []),
    [dataFile, usedVars],
  );
  const missingVars = useMemo(
    () => missingColumns(usedVars, dataFile?.parsed.columns ?? [], new Set(knownVars)),
    [usedVars, dataFile, knownVars],
  );
  // Ambiguous setNextRequest('name') targets within this run — see
  // findDuplicateNames. Checked against `effective` (the actual planned run,
  // after selection/tag filters), not the full request list, since a filtered-
  // out duplicate can never be ambiguous.
  const duplicateNames = useMemo(() => findDuplicateNames(effective.map((r) => r.name)), [effective]);
  const delayMs = Math.max(0, Number(delay) || 0);

  const cancelledRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { cancelledRef.current = true; abortRef.current?.abort(); }, []);

  // Wall-clock timer while a run is in progress.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      if (startedAtRef.current) setElapsed(Date.now() - startedAtRef.current);
    }, 100);
    return () => clearInterval(id);
  }, [running]);

  // Execute one request and record what happened. Returns the record so the
  // driver can read the flow-control request out of it.
  const runOne = async (
    req: ApiRequest, iter: number, step: number, dataVars: VarMap | undefined,
    names: string[],
  ): Promise<RunRecord | null> => {
    // The block on the timeline spans from here to when the record lands, so
    // the scripts around the HTTP call count as part of the request and the
    // only gaps left between blocks are the Delay pauses.
    const since = Date.now();
    setCurrent({ iter, name: req.name, method: req.method, since });
    let record: RunRecord;
    try {
      const raw = await runRequest(req, dataVars, abortRef.current?.signal, envId);
      if (cancelledRef.current) return null;
      // The built-in check goes in front of the request's own assertions and
      // is then indistinguishable from them: same counts, same Tests tab,
      // same exports. Injected into a copy of the result too, so the detail
      // view (which reads result.tests) shows it as well.
      const r: ExecResult = requireHttpOk
        ? {
            ...raw,
            tests: [
              httpOkTest(raw.response?.status ?? 0, raw.response?.statusText ?? '', raw.error),
              ...raw.tests,
            ],
          }
        : raw;
      const passed = r.tests.filter((t) => t.passed).length;
      record = {
        key: `${iter}:${step}`,
        iter, step,
        requestId: req.id,
        name: req.name,
        method: req.method,
        url: r.response?.url ?? req.url,
        status: r.response?.status ?? 0,
        statusText: r.response?.statusText ?? '',
        ms: r.response?.timeMs ?? 0,
        sizeBytes: r.response?.sizeBytes ?? 0,
        ttfbMs: r.response?.timings?.ttfbMs,
        downloadMs: r.response?.timings?.downloadMs,
        at: Date.now(),
        startedAt: since,
        passed,
        total: r.tests.length,
        error: r.error,
        tests: r.tests,
        logs: r.logs,
        dataVars,
        detail: saveResponses ? { request: req, result: r, dataVars } : undefined,
      };
      record.jump = describeJump(r.nextRequest, names);
    } catch (e) {
      if (cancelledRef.current) return null;
      const error = (e as Error).message;
      // A request that threw before any response still ran, so it still gets
      // the built-in check; otherwise totals would exclude the worst failures.
      const tests = requireHttpOk ? [httpOkTest(0, '', error)] : [];
      record = {
        key: `${iter}:${step}`,
        iter, step,
        requestId: req.id,
        name: req.name,
        method: req.method,
        url: req.url,
        status: 0, statusText: '', ms: 0, sizeBytes: 0, at: Date.now(), startedAt: since,
        passed: 0, total: tests.length,
        error,
        tests,
        logs: [],
        dataVars,
      };
    }
    recordsRef.current.push(record);
    fold(accRef.current, record);
    const s = iterStatsRef.current.get(iter) ?? { ok: 0, total: 0 };
    s.total += 1;
    if (isOk(record)) s.ok += 1;
    iterStatsRef.current.set(iter, s);
    const arr = byIterRef.current.get(iter);
    if (arr) arr.push(record); else byIterRef.current.set(iter, [record]);
    scheduleFlush();
    return record;
  };

  // The Delay pause. Records its real length (Stop cuts it short) and exposes
  // it as `waiting` so the UI can say "waiting" instead of showing a request.
  const pause = async (iter: number, between: 'requests' | 'iterations') => {
    const start = Date.now();
    setCurrent(null);
    setWaiting({ iter, start, ms: delayMs, between });
    try {
      await sleep(delayMs, abortRef.current?.signal);
    } finally {
      waitedRef.current += Date.now() - start;
      waitsRef.current.push({ start, end: Date.now() });
      setWaited(waitedRef.current);
      setWaiting(null);
    }
  };

  const run = async () => {
    cancelledRef.current = false;
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    startedAtRef.current = Date.now();
    setRunning(true); resetRun(); setPhase('results');

    const plan = effective;
    const names = plan.map((r) => r.name);
    const capped = new Set<number>();
    let startedIters = 0;
    followIterRef.current = true;

    try {
      for (let i = 0; i < iters; i++) {
        if (cancelledRef.current) break;
        startedIters = i + 1;
        if (i > 0 && startedAtRef.current) paceRef.current = { cycles: i, ms: Date.now() - startedAtRef.current };
        // Follow the running iteration in the rail until the user picks one.
        if (followIterRef.current) setViewIter(i);
        const dataVars = dataRows ? dataRows[i] : undefined;

        if (parallel) {
          // Flow control has no meaning when everything starts at once.
          await Promise.all(plan.map((req, step) => runOne(req, i, step, dataVars, names)));
          setCurrent(null);
        } else {
          let index: number | null = 0;
          let step = 0;
          while (index !== null && step < MAX_STEPS_PER_ITERATION) {
            if (cancelledRef.current) break;
            const record = await runOne(plan[index], i, step, dataVars, names);
            setCurrent(null);
            if (!record) break;
            step += 1;

            if (stopOnFailure && !isOk(record)) { cancelledRef.current = true; break; }

            index = nextStepIndex(index, record.jump, names);
            if (index !== null && delayMs > 0) await pause(i, 'requests');
          }
          if (step >= MAX_STEPS_PER_ITERATION) capped.add(i);
        }

        // ranIters drives the iteration rail's rendered range — updating it
        // through React state on every iteration would re-render on every
        // row of a 100k-row run. Folded into the same throttle as records.
        ranItersRef.current = startedIters;
        scheduleFlush();

        // The delay also separates iterations (and applies to parallel runs),
        // otherwise a 1-request collection looped N times is never throttled.
        if (delayMs > 0 && i < iters - 1 && !cancelledRef.current) {
          await pause(i, 'iterations');
        }
      }
    } finally {
      setCurrent(null);
      setWaiting(null);
      setRunning(false);
      setCappedIters(capped);
      ranItersRef.current = startedIters;
      flushNow();
      if (startedAtRef.current) setElapsed(Date.now() - startedAtRef.current);
    }
  };

  const stop = () => { cancelledRef.current = true; abortRef.current?.abort(); };

  const loadData = async () => {
    setDataError(null);
    setParsingData(true);
    try {
      const picked = await pickDataFile();
      if (!picked) return;
      // Off the main thread above WORKER_THRESHOLD_CHARS — a 100k-row CSV
      // takes real time to walk and would otherwise freeze the dialog on pick.
      const parsed = await parseDataFileAsync(picked.name, picked.text);
      setDataFile({ name: picked.name, parsed });
      setRowLimit(null);
      // Keeping every response in memory for a huge run risks running the
      // app out of memory before the run finishes — default it off and let
      // the user opt back in once they know the file is small enough.
      if (parsed.rows.length > LARGE_DATA_ROWS) setSaveResponses(false);
      resetRun();
    } catch (e) {
      setDataFile(null);
      setDataError((e as Error)?.message || t('runner.dataLoadFailed'));
    } finally {
      setParsingData(false);
    }
  };

  const resetAll = () => {
    setOrder(requests);
    setSelected(new Set(requests.map((r) => r.id)));
    setEnvId(defaultEnvId && environments.some((e) => e.id === defaultEnvId) ? defaultEnvId : null);
    setDelay(''); setIterations('1'); setParallel(false); setIncludeTags(''); setExcludeTags('');
    setStopOnFailure(false); setSaveResponses(true); setRequireHttpOk(true);
    setDataFile(null); setDataError(null); setRowLimit(null);
    resetRun(); setPhase('setup');
  };

  const toggle = (id: string) =>
    setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allSelected = selected.size === order.length && order.length > 0;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(order.map((r) => r.id)));

  const onDrop = (targetId: string) => {
    const from = dragId.current;
    dragId.current = null;
    if (!from || from === targetId) return;
    setOrder((prev) => {
      const arr = [...prev];
      const fi = arr.findIndex((r) => r.id === from);
      const ti = arr.findIndex((r) => r.id === targetId);
      if (fi === -1 || ti === -1) return prev;
      const [moved] = arr.splice(fi, 1);
      arr.splice(ti, 0, moved);
      return arr;
    });
  };

  // Per-iteration pass/total — read straight from iterStatsRef (folded in O(1)
  // per record as the run executes; see runOne) rather than rescanning
  // history, which is what let a data-driven run's iteration rail cost
  // O(iterations × records) per render.
  const iterStats = (iter: number) => iterStatsRef.current.get(iter) ?? { ok: 0, total: 0 };

  const { total: totalRun, passed: passedRun, assertPassed: assertPass, assertTotal } = stats;
  // Executions that did not come back 2xx — a redirect, a 4xx/5xx, or no
  // response at all. Independent of whether the built-in check is on.
  const httpFailed = totalRun - stats.http2xx;

  const plannedCount = effective.length * iters;
  const dataRow = dataRows ? dataRows[viewIter] : undefined;
  const multiIter = ranIters > 1 || (running && iters > 1);

  // byIterRef gives O(1) access to just this iteration's records instead of
  // filtering the whole run's history on every render — the difference
  // between a responsive results view and one that re-scans up to 100k
  // records on every keystroke-level state change while a run is live.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const iterRecords = useMemo(() => byIterRef.current.get(viewIter) ?? EMPTY_RECORDS, [viewIter, tick]);
  // `iterRecords` is the live, append-only array (same identity as records are
  // pushed), so `tick` is what tells this to filter again. Without it the list
  // froze at whatever the iteration held when it was first viewed — a second
  // request of the same iteration never appeared.
  // The record behind `focusKey` (key is `${iter}:${step}`, so one bucket lookup).
  const focusRecord = useMemo(() => {
    if (!focusKey) return null;
    const iter = Number(focusKey.slice(0, focusKey.indexOf(':')));
    return (byIterRef.current.get(iter) ?? []).find((r) => r.key === focusKey) ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, tick]);
  const focusLabel = focusRecord ? `${focusRecord.name} · #${focusRecord.iter + 1}` : null;
  const clearFocus = () => setFocusKey(null);
  const shown = useMemo(
    () => (focusRecord ? [focusRecord] : iterRecords.filter((r) => (filter === 'all' ? true : filter === 'passed' ? isOk(r) : !isOk(r)))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [iterRecords, filter, tick, focusRecord],
  );
  const failedCount = stats.failed;
  // Timeline segments: rebuilt on each flush and each 100 ms clock tick, which
  // is when `elapsed` (the bar's length) moves. Bounded by TIMELINE_MAX_SEGMENTS.
  const timeline = useMemo(() => {
    const t0 = startedAtRef.current;
    if (!t0) return { segments: [] as TimelineSeg[], domain: 0, t0: 0, now: 0 };
    // While running the bar's length is the *estimated* total (elapsed scaled
    // by planned / done requests), so it fills from the left as the run goes
    // and requests that have not run yet leave their part empty. Done = the
    // finished requests plus half of the one in flight. Once finished, the
    // length is the real run time.
    const done = totalRun + (running && current ? 0.5 : 0);
    const domain = running && done > 0 && plannedCount > 0
      ? Math.max(elapsed, (elapsed * plannedCount) / done)
      : elapsed;
    const now = t0 + elapsed;
    const segments = buildTimeline(recordsRef.current, t0, domain, {
      liveSince: running ? current?.since ?? null : null,
      waitSince: running ? waiting?.start ?? null : null,
      waits: waitsRef.current,
      now,
    });
    return { segments, domain, t0, now };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, elapsed, running, current, waiting]);
  const overallPct = plannedCount > 0 ? Math.min(100, Math.round((totalRun / plannedCount) * 100)) : 0;
  // Requests one iteration is expected to make (flow control can change it,
  // so per-iteration bars are capped at 100%).
  const perIter = effective.length;
  // The "in flight" / "waiting on the Delay" row at the end of a results list.
  // `iter` limits it to the iteration being viewed; undefined = show for any.
  const liveRows = (iter?: number) => (
    <>
      {running && current && (iter === undefined || current.iter === iter) && (
        <div className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-xs">
          <span className="w-5 shrink-0"><Spinner size="sm" className="text-fg-mute" /></span>
          <span className={cn('w-12 shrink-0 font-bold uppercase', methodColor(current.method))}>{current.method}</span>
          <span className="min-w-0 flex-1 truncate font-medium text-fg-mute">{current.name}</span>
        </div>
      )}
      {running && waiting && (iter === undefined || waiting.iter === iter) && (
        <div className="flex w-full items-center gap-2.5 px-3 py-2.5 text-xs text-fg-mute" role="status">
          <span className="w-5 shrink-0"><Clock className="h-3.5 w-3.5" /></span>
          <span className="min-w-0 flex-1 truncate italic">
            {t(waiting.between === 'iterations' ? 'runner.waitingIteration' : 'runner.waitingRequest', {
              t: formatDuration(Math.max(0, waiting.start + waiting.ms - Date.now())),
            })}
          </span>
        </div>
      )}
    </>
  );

  // "All" view: every execution of the run in the order it happened. Only
  // built while that view is open — filtering 100k records on every flush is
  // wasted work for the other views. `all` reuses the live array (no copy).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allShown = useMemo(() => {
    if (resultView !== 'all') return EMPTY_RECORDS;
    if (focusRecord) return [focusRecord];
    const recs = recordsRef.current;
    return filter === 'all' ? recs : recs.filter((r) => (filter === 'passed' ? isOk(r) : !isOk(r)));
  }, [resultView, filter, tick, focusRecord]);
  // detailKey is `${iter}:${step}` (see runOne) — look inside just that
  // iteration's bucket instead of scanning the full run.
  const detailRecord = useMemo(() => {
    if (!detailKey) return null;
    const iter = Number(detailKey.slice(0, detailKey.indexOf(':')));
    return (byIterRef.current.get(iter) ?? []).find((r) => r.key === detailKey) ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailKey, tick]);

  // Both exports stream: a run over a large data file produces far more
  // report than fits comfortably in one string (see runnerExport.ts), and the
  // writer flushes in bounded batches (see saveStreamedTextFile). `scope`
  // trims the records to failures only — usually the only part anyone reads
  // after a 100k-row run.
  const exportRecords = (scope: ExportScope) =>
    scope === 'failed' ? recordsRef.current.filter((r) => !isOk(r)) : recordsRef.current;

  const fileBase = () => (title || 'run').replace(/[^\w.-]+/g, '-');

  const runExport = async (label: string, write: () => Promise<boolean>) => {
    setExporting(label);
    setExportError(null);
    try {
      await write();
    } catch (e) {
      // Surfaced in the results view, not the setup pane's dataError — an
      // export is started from here and its failure has to be visible here.
      setExportError(`${label} export failed: ${(e as Error)?.message || String(e)}`);
    } finally {
      setExporting(null);
    }
  };

  const exportResults = async (scope: ExportScope) => {
    const records = exportRecords(scope);
    const { failures, failuresTruncated, failuresTotal } = failureEntries(recordsRef.current);
    const head: RunReportHead = {
      collection: title,
      startedAt: startedAtRef.current ? new Date(startedAtRef.current).toISOString() : null,
      finishedAt: new Date().toISOString(),
      durationMs: elapsed,
      options: {
        scope: scope === 'failed' ? 'failures only' : 'all requests',
        environment: envId ? (environments.find((e) => e.id === envId)?.name ?? envId) : null,
        iterations: iters,
        delayMs,
        parallel,
        stopOnFailure,
        saveResponses,
        requireHttp2xx: requireHttpOk,
        includeTags: parseTags(includeTags),
        excludeTags: parseTags(excludeTags),
        dataFile: dataFile
          ? {
              name: dataFile.name,
              format: dataFile.parsed.format,
              delimiter: dataFile.parsed.delimiter,
              rows: dataFile.parsed.rows.length,
              columns: columnMappings.map((m) => ({ column: m.column, variable: m.token, used: m.used })),
              unresolvedVariables: missingVars,
            }
          : null,
      },
      summary: {
        iterations: { planned: iters, executed: ranIters },
        requests: { executed: stats.total, passed: stats.passed, failed: stats.failed },
        http: { ok2xx: stats.http2xx, notOk: stats.total - stats.http2xx },
        assertions: { total: stats.assertTotal, passed: stats.assertPassed, failed: stats.assertTotal - stats.assertPassed },
        responseTimeMs: { average: stats.avgMs, min: stats.minMs, max: stats.maxMs, total: stats.sumMs },
        totalDataBytes: stats.totalBytes,
        statusCodes: stats.byStatus,
        // Which iterations produced each code (capped — see STATUS_SAMPLE_CAP),
        // 1-based to match every other iteration number in this report.
        statusCodeSamples: Object.fromEntries(
          Object.entries(stats.statusSamples).map(([code, iterIdx]) => [code, iterIdx.map((i) => i + 1)]),
        ),
        byRequest: stats.byRequest.map((r) => ({
          name: r.name,
          method: r.method,
          executed: r.total,
          passed: r.passed,
          failed: r.failed,
          http: { ok2xx: r.http2xx, notOk: r.total - r.http2xx },
          statusCodes: r.byStatus,
          responseTimeMs: { average: r.avgMs, min: r.minMs, max: r.maxMs },
        })),
        // A convenience index into `runs`, capped so a run where most rows
        // failed doesn't repeat itself inside its own summary.
        failures,
        failuresTruncated,
        failuresTotal,
      },
    };
    const suffix = scope === 'failed' ? '.failures' : '';
    await saveStreamedTextFile(
      sdk,
      `${fileBase()}.run-results${suffix}.json`,
      jsonReportChunks(head, records),
      { extensions: ['json'], filterName: 'JSON' },
    );
    return true;
  };

  // A CSV export alongside the JSON one: one row per executed request, with
  // its bound data-file columns spliced in. For a data-driven run over a
  // 100k-row CSV this is the format someone actually wants to open — a
  // spreadsheet loads a flat table instantly, where the equivalent JSON
  // report (deeply nested, one object per run) would be sluggish just to
  // scroll through, and most of that structure doesn't matter for a "which
  // rows failed, with what status code" pass. Row shape lives in
  // runnerExport.ts so the escaping and column layout are testable.
  const exportResultsCsv = async (scope: ExportScope) => {
    const suffix = scope === 'failed' ? '.failures' : '';
    return saveStreamedTextFile(
      sdk,
      `${fileBase()}.run-results${suffix}.csv`,
      csvChunks(exportRecords(scope), dataFile?.parsed.columns ?? []),
      { extensions: ['csv'], filterName: 'CSV' },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {/* h-[80vh], not just DialogContent's own `max-h-[85vh]`: the results
          view drills into a per-request ResponsePanel, whose body is
          `flex-1 min-h-0` and so resolves to zero against a parent with no
          definite height — the detail pane rendered its tabs and toolbar with
          nothing under them. A fixed height also stops the dialog resizing
          between setup, a run in progress, and a detail view, which made the
          Run button jump under the pointer. */}
      <DialogContent size="full" scrollable className="h-[80vh]">
        <DialogHeader className="flex h-14 shrink-0 flex-row items-center border-b px-4">
          <DialogTitle className="flex w-full items-center gap-2 pr-10">
            <Play className="h-4 w-4 shrink-0 text-acc-ink" />
            <span className="shrink-0 text-sm font-semibold">{t('runner.title')}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-mute/50" />
            <span className="min-w-0 truncate text-sm font-normal text-fg-mute">{title}</span>
            <Badge tone="neutral" className="shrink-0" title={t('runner.envForRun')}>
              {envId ? (environments.find((e) => e.id === envId)?.name ?? envId) : t('noEnvironment')}
            </Badge>
            {phase === 'results' && (
              <Button
                variant="ghost" size="sm"
                onClick={() => setPhase('setup')}
                className="ml-auto h-ctl shrink-0 gap-1.5 text-xs"
              >
                <Settings2 className="h-3.5 w-3.5" /> {t('runner.configure')}
              </Button>
            )}
          </DialogTitle>
        </DialogHeader>

        {phase === 'setup' ? (
          /* ─────────────────────────── SETUP ─────────────────────────── */
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1">
              {/* config */}
              <div className="w-80 shrink-0 space-y-4 overflow-y-auto border-r p-4">
                <Field label={t('environment')} hint={t('runner.envHint')}>
                  <Select value={envId ?? 'none'} onValueChange={(v) => setEnvId(v === 'none' ? null : v)}>
                    <SelectTrigger className="h-ctl text-xs"><SelectValue placeholder={t('noEnvironment')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('noEnvironment')}</SelectItem>
                      {environments.some((e) => e.collectionId) && (
                        <SelectGroup>
                          <SelectLabel className="text-[11px] uppercase tracking-wide text-fg-mute">{t('runner.thisCollection')}</SelectLabel>
                          {environments.filter((e) => e.collectionId).map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                        </SelectGroup>
                      )}
                      {environments.some((e) => !e.collectionId) && (
                        <SelectGroup>
                          <SelectLabel className="text-[11px] uppercase tracking-wide text-fg-mute">{t('runner.global')}</SelectLabel>
                          {environments.filter((e) => !e.collectionId).map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                        </SelectGroup>
                      )}
                    </SelectContent>
                  </Select>
                </Field>

                <div className="grid grid-cols-2 gap-3">
                  <Field label={t('runner.iterations')} htmlFor="runner-iterations">
                    <Input
                      id="runner-iterations"
                      value={dataRows ? String(dataRows.length) : iterations}
                      onChange={(e) => setIterations(e.target.value)}
                      disabled={!!dataFile}
                      inputMode="numeric"
                      className="h-ctl text-xs disabled:opacity-60"
                    />
                  </Field>
                  <Field label={t('runner.delayMs')} htmlFor="runner-delay">
                    <Input id="runner-delay" value={delay} onChange={(e) => setDelay(e.target.value)} placeholder="0" inputMode="numeric" className="h-ctl text-xs" />
                  </Field>
                </div>

                <div className="space-y-2">
                  <SectionLabel>{t('runner.advanced')}</SectionLabel>
                  {/* One bordered surface with hairline dividers, not three
                      separate bordered cards stacked with gaps — three boxes
                      inside a panel that is itself inside a dialog is two
                      frames too many, and it read as three unrelated settings
                      rather than one group. See SettingGroup in the kit for
                      the same shape at Settings-page density. */}
                  <div className="overflow-hidden rounded-md border divide-y divide-line-soft">
                    <OptionRow
                      label={t('runner.require2xx')}
                      hint={t('runner.require2xxHint')}
                      checked={requireHttpOk}
                      onChange={setRequireHttpOk}
                    />
                    <OptionRow
                      label={t('runner.stopOnError')}
                      checked={stopOnFailure}
                      onChange={setStopOnFailure}
                    />
                    <OptionRow
                      label={t('runner.saveResponses')}
                      hint={
                        (dataRows?.length ?? 0) > LARGE_DATA_ROWS
                          ? t('runner.saveOffLarge', { n: dataRows!.length.toLocaleString() })
                          : t('runner.saveKeep')
                      }
                      checked={saveResponses}
                      onChange={setSaveResponses}
                    />
                    <OptionRow
                      label={t('runner.parallel')}
                      hint={parallel ? t('runner.parallelHint') : undefined}
                      checked={parallel}
                      onChange={setParallel}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <SectionLabel>{t('runner.dataFile')}</SectionLabel>
                  {dataFile ? (
                    <div className="space-y-2 rounded-md border p-2">
                      <div className="flex items-center gap-2">
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-ok" />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={dataFile.name}>{dataFile.name}</span>
                        <button onClick={() => { setDataFile(null); resetRun(); }} title={t('remove')} aria-label={t('remove')} className="rounded p-0.5 text-fg-mute/60 hover:text-bad">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] text-fg-mute">
                        {t(dataFile.parsed.rows.length === 1 ? 'runner.rowsOne' : 'runner.rows', { n: dataFile.parsed.rows.length.toLocaleString() })}
                        {' · '}{t(dataFile.parsed.columns.length === 1 ? 'runner.columnsOne' : 'runner.columns', { n: dataFile.parsed.columns.length })}
                        {dataFile.parsed.format === 'csv' && dataFile.parsed.delimiter
                          ? ` · ${t('runner.separated', { sep: DELIMITER_LABEL[dataFile.parsed.delimiter] })}`
                          : ' · JSON'}
                      </p>
                      <ColumnMappingTable mappings={columnMappings} />
                      {missingVars.length > 0 && (
                        <p className="text-[11px] text-warn">
                          {t('runner.missingVars')}{' '}
                          <span className="font-mono">{missingVars.map((v) => `{{${v}}}`).join(', ')}</span>
                        </p>
                      )}
                      <DataPreview rows={dataFile.parsed.rows} columns={dataFile.parsed.columns} />
                      {dataFile.parsed.rows.length > 1 && (
                        <div className="flex items-center gap-1.5 border-t pt-2">
                          <label className="flex items-center gap-1.5 text-[11px] text-fg-mute">
                            <Checkbox
                              checked={rowLimit != null}
                              onCheckedChange={(v) => setRowLimit(v ? Math.min(10, dataFile.parsed.rows.length) : null)}
                            />
                            {t('runner.testFirst')}
                          </label>
                          <Input
                            value={rowLimit ?? ''}
                            onChange={(e) => {
                              const n = Math.max(1, Math.min(dataFile.parsed.rows.length, Number(e.target.value) || 1));
                              setRowLimit(n);
                            }}
                            disabled={rowLimit == null}
                            inputMode="numeric"
                            // The visible label wraps the checkbox, not this
                            // box, so it needs a name of its own.
                            aria-label={t('runner.rowsToRun')}
                            className="h-6 w-14 text-[11px] disabled:opacity-50"
                          />
                          <span className="text-[11px] text-fg-mute">
                            {t(rowLimit === 1 ? 'runner.verifyMappingOne' : 'runner.verifyMapping', { n: dataFile.parsed.rows.length.toLocaleString() })}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={loadData}
                      disabled={parsingData}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed py-2.5 text-xs text-fg-mute transition-colors hover:border-fg/30 hover:text-fg disabled:opacity-60"
                    >
                      {parsingData ? (
                        <><Spinner size="sm" /> {t('runner.parsing')}</>
                      ) : (
                        <><FileSpreadsheet className="h-3.5 w-3.5" /> {t('runner.selectFile')}</>
                      )}
                    </button>
                  )}
                  {dataError && <p className="text-[11px] text-bad">{dataError}</p>}
                  {!dataFile && <p className="text-[11px] text-fg-mute">{t('runner.bindsA')} <code className="rounded bg-bg-2 px-1">{'{{var}}'}</code>{t('runner.bindsB')}</p>}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field label={t('runner.includeTags')} htmlFor="runner-include-tags">
                    <Input id="runner-include-tags" value={includeTags} onChange={(e) => setIncludeTags(e.target.value)} placeholder="smoke" className="h-ctl text-xs" />
                  </Field>
                  <Field label={t('runner.excludeTags')} htmlFor="runner-exclude-tags">
                    <Input id="runner-exclude-tags" value={excludeTags} onChange={(e) => setExcludeTags(e.target.value)} placeholder="slow" className="h-ctl text-xs" />
                  </Field>
                </div>
              </div>

              {/* request selection */}
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b px-4 py-2.5 text-xs">
                  <span className="flex items-center gap-1.5 font-medium"><ListChecks className="h-3.5 w-3.5" /> {t('runner.requests')} <span className="text-fg-mute">· {selected.size}/{order.length}</span></span>
                  <button type="button" onClick={toggleAll} className="font-medium text-acc-ink hover:underline">
                    {allSelected ? t('runner.deselectAll') : t('runner.selectAll')}
                  </button>
                </div>
                <div className="min-h-0 flex-1 divide-y overflow-y-auto">
                  {order.map((req) => {
                    const checked = selected.has(req.id);
                    const filteredOut = checked && !effective.includes(req);
                    return (
                      <div
                        key={req.id}
                        draggable
                        onDragStart={() => { dragId.current = req.id; }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => onDrop(req.id)}
                        onClick={() => toggle(req.id)}
                        className={cn('group flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-acc/50', !checked && 'opacity-50')}
                      >
                        <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-fg-mute/30 group-hover:text-fg-mute/60" />
                        {/* The row handles the click; the checkbox only shows state and is
                            not a second tab stop. */}
                        <Checkbox checked={checked} tabIndex={-1} aria-hidden="true" />
                        <span className={cn('w-12 shrink-0 font-bold uppercase', methodColor(req.method))}>{req.method}</span>
                        <span className="min-w-0 flex-1 truncate" title={req.url}>{req.name}</span>
                        {filteredOut && <span className="shrink-0 rounded bg-bg-2 px-1.5 py-0.5 text-[11px] text-fg-mute">{t('runner.filtered')}</span>}
                      </div>
                    );
                  })}
                  {order.length === 0 && <p className="px-4 py-6 text-center text-xs text-fg-mute">{t('runner.noRequests')}</p>}
                </div>
              </div>
            </div>

            {duplicateNames.length > 0 && (
              <div className="shrink-0 border-t px-4 py-2">
                <Callout tone="warning" size="sm">
                  {t('runner.duplicateNames')}{' '}
                  <span className="font-mono">{duplicateNames.join(', ')}</span>{t('runner.duplicateNamesB')}{' '}
                  <code className="rounded bg-bg-2 px-1">setNextRequest(name)</code> {t('runner.duplicateNamesC')}
                </Callout>
              </div>
            )}

            {/* action bar */}
            <div className="flex shrink-0 items-center gap-3 border-t px-4 py-3">
              <Button onClick={run} disabled={plannedCount === 0} className="h-ctl-lg gap-1.5 px-4">
                <Play className="h-4 w-4" /> {t(plannedCount === 1 ? 'runner.runOne' : 'runner.run', { n: plannedCount.toLocaleString() })}
              </Button>
              <span className="text-xs text-fg-mute">
                {t(iters === 1 ? 'runner.selectedTimesOne' : 'runner.selectedTimes', { n: effective.length, iters: iters.toLocaleString() })}
                {rowLimit != null && t('runner.ofRows', { n: dataFile?.parsed.rows.length.toLocaleString() ?? '' })}
              </span>
              <button onClick={resetAll} className="ml-auto flex items-center gap-1 text-xs font-medium text-fg-mute hover:text-fg">
                <RotateCcw className="h-3.5 w-3.5" /> {t('runner.reset')}
              </button>
            </div>
          </div>
        ) : (
          /* ────────────────────────── RESULTS ────────────────────────── */
          <div className="flex min-h-0 flex-1 flex-col">
            {/* summary dashboard */}
            <div className="flex shrink-0 items-start gap-3 border-b p-3">
              <div className="flex min-w-0 flex-1 flex-wrap items-stretch gap-2">
              <RunStat label={t('runner.requests')} value={`${totalRun}${running ? ` / ${plannedCount}` : ''}`} />
              {/* One tile for the verdict: green passed / red failed (grey at 0). */}
              <RunStat
                label={`${t('runner.passed')} / ${t('runner.failed')}`}
                value={(
                  <>
                    <span className="text-ok">{passedRun}</span>
                    <span className="text-fg-mute/50"> / </span>
                    <span className={failedCount ? 'text-bad' : 'text-fg-mute'}>{failedCount}</span>
                  </>
                )}
              />
              {/* HTTP success on its own terms: a run can be 2xx everywhere
                  and still fail assertions, so this answers "is the endpoint
                  up" where Passed/Failed answers "is the response right". */}
              <RunStat
                label="HTTP 2xx"
                value={totalRun ? `${stats.http2xx}/${totalRun}` : '—'}
                sub={httpFailed ? t('runner.not2xx', { n: httpFailed.toLocaleString() }) : undefined}
                tone={countTone(httpFailed, totalRun)}
              />
              <RunStat label={t('runner.assertions')} value={`${assertPass}/${assertTotal}`} tone={assertTotal && assertPass < assertTotal ? 'danger' : assertTotal ? 'success' : 'muted'} />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {running ? (
                  <Button onClick={stop} variant="destructive" size="sm" className="h-ctl gap-1.5">
                    <Square className="h-3.5 w-3.5" /> {t('runner.stop')}
                  </Button>
                ) : (
                  <>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        disabled={totalRun === 0 || exporting !== null}
                        className="flex h-ctl items-center gap-1.5 rounded-sm border px-2.5 text-xs font-medium transition-colors hover:bg-acc/50 disabled:pointer-events-none disabled:opacity-50"
                      >
                        {exporting
                          ? <><Spinner size="sm" /> {t('runner.exporting', { format: exporting })}</>
                          : <><Download className="h-3.5 w-3.5" /> {t('export')}</>}
                      </DropdownMenuTrigger>
                      {/* Each item names its own format: two rows reading
                          "All 3 requests" would be indistinguishable to a
                          screen reader, whatever heading sits above them. */}
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => runExport('CSV', () => exportResultsCsv('all'))}>
                          {t('runner.allRequests', { format: 'CSV', n: totalRun.toLocaleString() })}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={failedCount === 0}
                          onClick={() => runExport('CSV', () => exportResultsCsv('failed'))}
                        >
                          {t('runner.failuresOnly', { format: 'CSV', n: failedCount.toLocaleString() })}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => runExport('JSON', () => exportResults('all'))}>
                          {t('runner.allRequests', { format: 'JSON', n: totalRun.toLocaleString() })}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={failedCount === 0}
                          onClick={() => runExport('JSON', () => exportResults('failed'))}
                        >
                          {t('runner.failuresOnly', { format: 'JSON', n: failedCount.toLocaleString() })}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Button onClick={run} size="sm" className="h-ctl gap-1.5">
                      <RotateCcw className="h-3.5 w-3.5" /> {t('runner.runAgain')}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {exportError && (
              <div className="shrink-0 border-b px-3 py-2">
                <Callout tone="error" size="sm" actions={
                  <button onClick={() => setExportError(null)} className="text-[11px] font-medium hover:underline">{t('dismiss')}</button>
                }>
                  {exportError}
                </Callout>
              </div>
            )}

            {/* full breakdown of what the run measured */}
            {totalRun > 0 && (
              <div className="flex shrink-0 items-center gap-3 border-b px-3 py-1.5 text-[11px] text-fg-mute">
               <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-start gap-x-4 gap-y-1 text-left">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium text-fg/70">{t('status')}</span>
                  <StatusChips byStatus={stats.byStatus} samples={stats.statusSamples} onJump={jumpToStatus} />
                </span>
                {/* Average up front, spread beside it; the full Min / Avg / Max sits in the tooltip. */}
                <span
                  className="tabular-nums"
                  title={t('runner.timeStats', { min: formatDuration(stats.minMs), avg: formatDuration(stats.avgMs), max: formatDuration(stats.maxMs) })}
                >
                  <span className="font-medium text-fg/70">{t('runner.respShort')}</span>{' '}
                  {stats.total ? formatDuration(stats.avgMs) : '—'}
                  {stats.total > 0 && <span className="text-fg-mute"> ({formatDurationRange(stats.minMs, stats.maxMs)})</span>}
                </span>
                <span className="tabular-nums">
                  <span className="font-medium text-fg/70">{t('runner.iterations')}</span>{' '}
                  {ranIters.toLocaleString()}/{iters.toLocaleString()}
                  {running && <span className="text-fg-mute"> · {overallPct}%</span>}
                </span>
                <span className="tabular-nums">
                  <span className="font-medium text-fg/70">{t('runner.duration')}</span>{' '}
                  {formatDuration(elapsed)}
                </span>
                {(waited > 0 || waiting) && (
                  <span className="tabular-nums" title={t('runner.waitedHint')}>
                    <span className="font-medium text-fg/70">{t('runner.waited')}</span>{' '}
                    {formatDuration(waited + (waiting ? Date.now() - waiting.start : 0))}
                  </span>
                )}
                <span className="tabular-nums">
                  <span className="font-medium text-fg/70">{t('runner.data')}</span>{' '}
                  {formatBytes(stats.totalBytes)}
                </span>
                {/* Not before a second has passed: one early iteration says nothing about the pace. */}
                {running && pace && elapsed >= 1000 && (() => {
                  const p = runPace(pace.cycles, pace.ms, elapsed, iters);
                  if (!p) return null;
                  return (
                    <span className="tabular-nums">
                      <span className="font-medium text-fg/70">{t('runner.rate')}</span>{' '}
                      {formatRate(1, p.perIterMs, (n) => t('runner.perIter', { n }), (n) => t('runner.perSec', { n }))}
                      {t('runner.left', { t: formatDuration(p.etaMs) })}
                    </span>
                  );
                })()}
               </div>
                <Segmented
                  value={resultView}
                  onValueChange={setResultView}
                  size="sm"
                  aria-label={t('runner.grouping')}
                  className="shrink-0"
                  options={[
                    { value: 'sequence', label: t('runner.iterations') },
                    { value: 'requests', label: t('runner.byRequest') },
                    { value: 'all', label: t('runner.allResults') },
                  ]}
                />
              </div>
            )}

            {/* Progress + timeline: one inset block, so neither bar touches the dialog edges. */}
            <div className="shrink-0 space-y-1.5 border-b px-3 py-2 text-[11px] text-fg-mute">
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 font-medium uppercase tracking-wide">{t('runner.progress')}</span>
                <div
                  className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-bg-2"
                  role="progressbar"
                  aria-label={t('runner.progress')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={overallPct}
                >
                  <div
                    className={cn('h-full rounded-full transition-[width] duration-200', failedCount ? 'bg-bad' : running ? 'bg-acc' : 'bg-ok')}
                    style={{ width: `${overallPct}%` }}
                  />
                </div>
                <span className="w-14 shrink-0 text-right tabular-nums">{overallPct}%</span>
              </div>
              {(totalRun > 0 || running) && (
                <RunTimeline
                  {...timeline}
                  totalMs={elapsed}
                  records={recordsRef.current}
                  waits={waitsRef.current}
                  current={running ? current : null}
                  waiting={running ? waiting : null}
                  onPick={(r) => {
                    followIterRef.current = false;
                    setDetailKey(null);
                    setFocusKey(r.key);
                    setViewIter(r.iter);
                    if (resultView === 'requests') setResultView('sequence');
                  }}
                />
              )}
            </div>

            <div className="flex min-h-0 flex-1">
              {resultView === 'requests' && <ByRequestView stats={stats} onJumpToStatus={jumpToStatus} />}

              {/* iteration rail (data / multi-iteration runs) */}
              {resultView === 'sequence' && multiIter && !detailKey && (
                <VirtualIterRail
                  count={Math.max(ranIters, running ? iters : 0)}
                  viewIter={viewIter}
                  onSelect={(i) => { followIterRef.current = false; setFocusKey(null); setViewIter(i); }}
                  iterStats={iterStats}
                  dataRows={dataRows}
                  perIter={perIter}
                  doneIters={running ? ranIters : Infinity}
                />
              )}

              {/* request results / detail */}
              <div className={cn('flex min-w-0 flex-1 flex-col', resultView === 'requests' && 'hidden')}>
                {detailRecord?.detail ? (
                  <RunDetailView entry={detailRecord.detail} onBack={() => setDetailKey(null)} />
                ) : resultView === 'all' ? (
                  <AllResultsView
                    records={allShown}
                    total={totalRun}
                    filter={filter}
                    onFilter={(f) => { setFilter(f); setFocusKey(null); }}
                    focusLabel={focusLabel}
                    onClearFocus={clearFocus}
                    running={running}
                    onOpen={(r) => r.detail && setDetailKey(r.key)}
                    live={liveRows()}
                  />
                ) : (
                  <>
                    {dataRow && Object.keys(dataRow).length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 border-b bg-bg-2/20 px-3 py-2">
                        <SectionLabel>{t('runner.data')}</SectionLabel>
                        {Object.entries(dataRow).map(([k, v]) => (
                          <span key={k} className="rounded bg-bg-2 px-1.5 py-0.5 font-mono text-[11px]"><span className="text-fg-mute">{k}=</span>{v}</span>
                        ))}
                      </div>
                    )}

                    {iterRecords.length > 0 && (
                      <div className="flex shrink-0 items-center gap-1 border-b px-3 py-1.5">
                        {(['all', 'passed', 'failed'] as ResultFilter[]).map((f) => (
                          <button
                            key={f}
                            onClick={() => { setFilter(f); setFocusKey(null); }}
                            className={cn('rounded px-2 py-0.5 text-[11px] font-medium transition-colors first-letter:uppercase',
                              filter === f ? 'bg-acc text-fg' : 'text-fg-mute hover:text-fg')}
                          >
                            {t(`runner.filter.${f}`)}
                          </button>
                        ))}
                        {focusLabel && <FocusChip label={focusLabel} onClear={clearFocus} />}
                        <span className="ml-auto text-[11px] text-fg-mute">
                          {t('runner.shownOf', { shown: shown.length, total: iterRecords.length })}
                        </span>
                      </div>
                    )}

                    {running && multiIter && perIter > 0 && viewIter >= ranIters && (
                      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1 text-[11px] text-fg-mute">
                        <span className="shrink-0 tabular-nums">{t('runner.iterationN', { n: viewIter + 1 })} · {Math.min(iterRecords.length, perIter)}/{perIter}</span>
                        <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-bg-2" role="progressbar" aria-label={t('runner.iterationProgress')}
                          aria-valuemin={0} aria-valuemax={perIter} aria-valuenow={Math.min(iterRecords.length, perIter)}>
                          <div className="h-full rounded-full bg-acc transition-[width] duration-200" style={{ width: `${Math.min(100, (iterRecords.length / perIter) * 100)}%` }} />
                        </div>
                      </div>
                    )}
                    {iterRecords.length > 0 && shown.length > 0 && <ResultsColumns />}
                    <div className="min-h-0 flex-1 divide-y overflow-y-auto">
                      {shown.map((r) => (
                        <RecordRow key={r.key} record={r} onOpen={() => r.detail && setDetailKey(r.key)} />
                      ))}
                      {liveRows(viewIter)}
                      {iterRecords.length === 0 && !running && (
                        <p className="px-4 py-6 text-center text-xs text-fg-mute">{t('runner.noneRan')}</p>
                      )}
                      {iterRecords.length > 0 && shown.length === 0 && (
                        <p className="px-4 py-6 text-center text-xs text-fg-mute">{t('runner.nothingMatches')}</p>
                      )}
                      {cappedIters.has(viewIter) && (
                        <p className="px-3 py-2 text-[11px] text-bad">
                          Stopped after {MAX_STEPS_PER_ITERATION} requests — setNextRequest appears to loop.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── response-code tracking ───────────────────────────────────────────────────

// The status codes a set of executions produced, with their counts. Each chip
// is a jump target when sampled iterations are available: over a long run the
// counts alone say *that* 500s happened, not *where*.
function StatusChips({ byStatus, samples, onJump }: Readonly<{
  byStatus: Record<string, number>;
  samples?: Record<string, number[]>;
  onJump?: (code: string, samples: number[] | undefined) => void;
}>) {
  // 'error' (no response at all) sorts after the numeric codes.
  const entries = Object.entries(byStatus).sort((a, b) => a[0].localeCompare(b[0]));
  if (entries.length === 0) return <span className="text-fg-mute">—</span>;
  return (
    <>
      {entries.map(([code, count]) => {
        const list = samples?.[code];
        const jumpable = !!onJump && !!list?.length;
        return (
          <button
            key={code}
            type="button"
            disabled={!jumpable}
            onClick={() => onJump?.(code, list)}
            title={jumpTitle(code, list)}
            className={cn('-mx-0.5 inline-flex items-baseline gap-1 rounded px-0.5 font-mono transition-colors',
              jumpable ? 'hover:bg-acc' : 'cursor-default')}
          >
            <span className={code === 'error' ? 'text-bad' : statusColor(Number(code))}>{code}</span>
            <span className="text-fg-mute">×{count.toLocaleString()}</span>
          </button>
        );
      })}
    </>
  );
}

// Every iteration rolled up per request. The sequence view answers "what
// happened in iteration N"; this answers "how did request X do across all N"
// — which is the only tractable question once a data file pushes the run into
// tens of thousands of iterations.
function ByRequestView({ stats, onJumpToStatus }: Readonly<{
  stats: RunStats;
  onJumpToStatus: (code: string, samples: number[] | undefined) => void;
}>) {
  if (stats.byRequest.length === 0) {
    return <div className="flex min-w-0 flex-1 items-center justify-center p-6 text-xs text-fg-mute">{t('runner.noneRan')}</div>;
  }
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto p-3">
      <DataTable density="compact">
        <Thead sticky>
          <Tr>
            <Th sub="method · name" subTone="string">{t('request')}</Th>
            <Th align="right" sub="count" subTone="number">{t('runner.runs')}</Th>
            <Th align="right" sub="ok/total" subTone="number">HTTP 2xx</Th>
            <Th align="right" sub="assertions" subTone="number">{t('runner.passed')}</Th>
            <Th align="right" sub="assertions" subTone="number">{t('runner.failed')}</Th>
            <Th sub="status" subTone="number">{t('runner.responseCodes')}</Th>
            <Th align="right" sub="time" subTone="number">{t('runner.avg')}</Th>
            <Th align="right" sub="time" subTone="number">Min</Th>
            <Th align="right" sub="time" subTone="number">Max</Th>
          </Tr>
        </Thead>
        <Tbody>
          {stats.byRequest.map((r: RequestStats) => (
            <Tr key={r.requestId}>
              <Td>
                <span className={cn('mr-2 font-bold uppercase', methodColor(r.method))}>{r.method}</span>
                <span className="font-medium">{r.name}</span>
              </Td>
              <Td numeric>{r.total.toLocaleString()}</Td>
              <Td numeric className={r.http2xx === r.total ? 'text-ok' : 'text-bad'}>
                {r.http2xx.toLocaleString()}/{r.total.toLocaleString()}
              </Td>
              <Td numeric className={r.passed ? 'text-ok' : undefined}>{r.passed.toLocaleString()}</Td>
              <Td numeric className={r.failed ? 'text-bad' : undefined}>{r.failed.toLocaleString()}</Td>
              <Td>
                <span className="flex flex-wrap items-center gap-x-2 text-[11px]">
                  <StatusChips byStatus={r.byStatus} samples={r.statusSamples} onJump={onJumpToStatus} />
                </span>
              </Td>
              <Td numeric>{formatDuration(r.avgMs)}</Td>
              <Td numeric>{formatDuration(r.minMs)}</Td>
              <Td numeric>{formatDuration(r.maxMs)}</Td>
            </Tr>
          ))}
        </Tbody>
      </DataTable>
      <p className="mt-2 text-[11px] text-fg-mute">
        {t('runner.clickCode')}
      </p>
    </div>
  );
}


// ─── "All" results (virtualized, chronological across iterations) ────────────

const ALL_ROW_H = 32;

// One line per execution, newest at the bottom. Fixed row height so it can be
// windowed like the iteration rail: a 100k-iteration run is a 100k-row list.
function AllResultsView({ records, total, filter, onFilter, running, onOpen, live, focusLabel, onClearFocus }: Readonly<{
  records: RunRecord[];
  total: number;
  filter: ResultFilter;
  onFilter: (f: ResultFilter) => void;
  running: boolean;
  onOpen: (r: RunRecord) => void;
  live: React.ReactNode;
  focusLabel: string | null;
  onClearFocus: () => void;
}>) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  // Follow the newest row while the run is live, until the user scrolls up.
  const stickRef = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (el && running && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [records.length, running]);

  const overscan = 8;
  const start = Math.max(0, Math.floor(scrollTop / ALL_ROW_H) - overscan);
  const end = Math.min(records.length, start + Math.ceil((viewportH || 1) / ALL_ROW_H) + overscan * 2);
  const rows = [];
  for (let i = start; i < end; i++) rows.push(i);

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 border-b px-3 py-1.5">
        {(['all', 'passed', 'failed'] as ResultFilter[]).map((f) => (
          <button
            key={f}
            onClick={() => onFilter(f)}
            className={cn('rounded px-2 py-0.5 text-[11px] font-medium transition-colors first-letter:uppercase',
              filter === f ? 'bg-acc text-fg' : 'text-fg-mute hover:text-fg')}
          >
            {t(`runner.filter.${f}`)}
          </button>
        ))}
        {focusLabel && <FocusChip label={focusLabel} onClear={onClearFocus} />}
        <span className="ml-auto text-[11px] text-fg-mute">
          {t('runner.shownOf', { shown: records.length, total })}
        </span>
      </div>
      {records.length > 0 && <ResultsColumns withIteration />}
      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScrollTop(el.scrollTop);
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < ALL_ROW_H;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div style={{ height: records.length * ALL_ROW_H, position: 'relative' }}>
          {rows.map((i) => {
            const r = records[i];
            const ok = isOk(r);
            return (
              <button
                key={r.key}
                disabled={!r.detail}
                onClick={() => onOpen(r)}
                style={{ position: 'absolute', top: i * ALL_ROW_H, height: ALL_ROW_H, left: 0, right: 0 }}
                className={cn('group flex items-center gap-2.5 border-b px-3 text-left text-xs transition-colors',
                  r.detail ? 'cursor-pointer hover:bg-acc/50' : 'cursor-default')}
              >
                <span className="w-5 shrink-0">
                  {ok ? <Check className="h-3.5 w-3.5 text-ok" /> : <X className="h-3.5 w-3.5 text-bad" />}
                </span>
                <span className="w-14 shrink-0 tabular-nums text-fg-mute" title={t('runner.iterationN', { n: r.iter + 1 })}>#{(r.iter + 1).toLocaleString()}</span>
                <span className={cn('w-12 shrink-0 font-bold uppercase', methodColor(r.method))}>{r.method}</span>
                <span className="min-w-0 flex-1 truncate font-medium" title={r.url}>{r.name}</span>
                <span className={cn('w-12 shrink-0 text-right tabular-nums', r.total === 0 ? 'text-fg-mute/40' : r.passed === r.total ? 'text-ok' : 'text-bad')} title={r.total ? t('runner.testsPassed', { passed: r.passed, total: r.total }) : undefined}>
                  {r.total > 0 ? `${r.passed}/${r.total}` : '—'}
                </span>
                <span className={cn('w-10 shrink-0 text-right font-semibold tabular-nums', r.error ? 'text-bad' : statusColor(r.status))} title={r.error || undefined}>
                  {r.error ? 'ERR' : r.status}
                </span>
                <span className="w-16 shrink-0 text-right tabular-nums text-fg-mute">{formatDuration(r.ms)}</span>
                <span className="w-3.5 shrink-0">
                  {r.detail && <ChevronRight className="h-3.5 w-3.5 text-fg-mute/30 group-hover:text-fg-mute" />}
                </span>
              </button>
            );
          })}
        </div>
        {records.length === 0 && !running && (
          <p className="px-4 py-6 text-center text-xs text-fg-mute">{t('runner.noneRan')}</p>
        )}
        {live}
      </div>
    </>
  );
}

// ─── timeline bar ─────────────────────────────────────────────────────────────

const TIMELINE_STATE_CLASS: Record<TimelineSeg['state'], string> = {
  ok: 'bg-ok',
  bad: 'bg-bad',
  live: 'animate-pulse bg-acc',
  // Hatched, faint grey: a pause, not work.
  wait: 'text-fg opacity-20 [background-image:repeating-linear-gradient(135deg,currentColor_0_1px,transparent_1px_9px)]',
};

/** The "showing only this request" chip beside the list filters. */
function FocusChip({ label, onClear }: Readonly<{ label: string; onClear: () => void }>) {
  return (
    <button
      onClick={onClear}
      title={t('runner.clearFocus')}
      className="ml-1 flex items-center gap-1 rounded bg-acc/60 px-2 py-0.5 text-[11px] font-medium text-fg transition-colors hover:bg-acc"
    >
      <span className="max-w-56 truncate">{label}</span>
      <X className="h-3 w-3 shrink-0" />
    </button>
  );
}

// The run laid out along its own clock: every request is a block at the moment
// (and for the length) it actually took, so the gaps between blocks are the
// Delay pauses. Hatched grey is a pause, pulsing blue the request in flight.
// Hover anywhere to read what was running at that moment; click a request to
// narrow the lists below to exactly it.
function RunTimeline({ segments, domain, t0, now, totalMs, records, waits, current, waiting, onPick }: Readonly<{
  segments: TimelineSeg[];
  /** Length of the bar in ms (an estimate while the run is live). */
  domain: number;
  t0: number;
  now: number;
  totalMs: number;
  records: readonly RunRecord[];
  waits: readonly { start: number; end: number }[];
  current: { name: string; method: HttpMethod; since: number } | null;
  waiting: { start: number } | null;
  onPick: (r: RunRecord) => void;
}>) {
  const [hover, setHover] = useState<{ x: number; frac: number; text: string; rec: RunRecord | null } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const requests = segments.filter((g) => g.state === 'ok' || g.state === 'bad').length;

  const probe = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || domain <= 0) { setHover(null); return; }
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const at = t0 + frac * domain;
    const tol = domain * 0.004; // about a hairline block
    // The part of an estimated run that has not happened yet has nothing to show.
    if (at > now + tol) { setHover(null); return; }
    const offset = `+${formatDuration(frac * domain)}`;
    const rec = recordAt(records, at, tol);
    let text: string | null = null;
    if (rec) text = `${offset} · ${rec.method} ${rec.name} · #${rec.iter + 1} · ${rec.error ? 'ERR' : rec.status} · ${formatDuration(rec.ms)}`;
    else if (waiting && at >= waiting.start) text = `${offset} · ${t('runner.tlWait')}`;
    else if (waitAt(waits, at)) text = `${offset} · ${t('runner.tlWait')}`;
    else if (current && at >= current.since) text = `${offset} · ${t('runner.tlRunning')}: ${current.method} ${current.name}`;
    if (text === null) { setHover(null); return; }
    setHover({ x: clientX - rect.left, frac, text, rec });
  };

  return (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 font-medium uppercase tracking-wide">{t('runner.timeline')}</span>
      <div className="relative min-w-0 flex-1">
        {/* Pointer shortcut only: the results list below picks requests by keyboard. */}
        <div
          role="presentation"
          onPointerMove={(e) => { if (barRef.current) probe(e.clientX, barRef.current); }}
          onPointerLeave={() => setHover(null)}
          onClick={() => hover?.rec && onPick(hover.rec)}
        >
          <div
            ref={barRef}
            role="img"
            aria-label={t('runner.timelineLabel', { n: requests, t: formatDuration(totalMs) })}
            // Taller than the visible track so the hover target is easy to hit.
            className={cn('flex h-4 items-center', hover?.rec && 'cursor-pointer')}
          >
            {/* Same height and radius as the progress bar above. Blocks are square so
                neighbours join up cleanly; the track's overflow clip rounds the two ends. */}
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-bg-2">
              {segments.map((g, i) => (
                <span
                  key={`${i}-${g.left.toFixed(2)}`}
                  data-seg={g.state}
                  className={cn('pointer-events-none absolute inset-y-0', TIMELINE_STATE_CLASS[g.state])}
                  style={{ left: `${g.left}%`, width: `${g.width}%` }}
                />
              ))}
              {hover && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-fg/60" style={{ left: `${hover.frac * 100}%` }} />}
            </div>
          </div>
        </div>
        {hover && (
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-full z-20 mb-1 -translate-x-1/2 whitespace-nowrap rounded border border-line px-2 py-1 text-[11px] text-fg shadow-md glass-strong"
            style={{ left: `clamp(8rem, ${hover.x}px, calc(100% - 8rem))` }}
          >
            {hover.text}
            {hover.rec && <span className="ml-2 text-fg-mute">{t('runner.tlClick')}</span>}
          </div>
        )}
      </div>
      <span className="w-14 shrink-0 text-right tabular-nums">{formatDuration(totalMs)}</span>
    </div>
  );
}

// ─── iteration rail (virtualized) ─────────────────────────────────────────────

// A data-driven run over a 100k-row file has up to 100k iterations. Rendering
// one button per iteration (the original implementation) means 100k live DOM
// nodes sitting in the dialog at once — the browser stalls just laying that
// out, long before the run itself is the bottleneck. This renders only the
// rows actually scrolled into view (plus a small overscan), backed by a
// spacer div so the scrollbar still reflects the true list length.
function VirtualIterRail({ count, viewIter, onSelect, iterStats, dataRows, perIter, doneIters }: Readonly<{
  count: number;
  viewIter: number;
  onSelect: (i: number) => void;
  iterStats: (i: number) => { ok: number; total: number };
  dataRows?: DataRow[];
  /** Requests an iteration is expected to run (the bar's 100%). */
  perIter: number;
  /** Iterations fully finished; everything below this index shows full. */
  doneIters: number;
}>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  // Large data-driven runs push a jump box (input + Go) above the rail —
  // scrolling to iteration #87,412 one screenful at a time isn't navigation.
  const [jumpTo, setJumpTo] = useState('');
  // Data-bound rows carry a second line (the row's first values), so they need
  // the taller slot; a plain iterated run would just look sparse at that height.
  const rowH = dataRows ? ITER_ROW_H_DATA : ITER_ROW_H;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the active row in view when navigation moved it here from outside
  // this list (the run auto-following its current iteration, or a jump).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const top = viewIter * rowH;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
  }, [viewIter, rowH]);

  const overscan = 8;
  const start = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const visible = Math.ceil((viewportH || 1) / rowH) + overscan * 2;
  const end = Math.min(count, start + visible);
  const rows: number[] = [];
  for (let i = start; i < end; i++) rows.push(i);

  const jump = () => {
    const n = Math.round(Number(jumpTo));
    if (!Number.isFinite(n) || n < 1 || n > count) return;
    onSelect(n - 1);
    setJumpTo('');
  };

  return (
    <div className="flex w-40 shrink-0 flex-col border-r">
      {count > 100 && (
        <div className="flex shrink-0 items-center gap-1 border-b p-1.5">
          <Input
            value={jumpTo}
            onChange={(e) => setJumpTo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && jump()}
            placeholder={`# 1–${count.toLocaleString()}`}
            inputMode="numeric"
            className="h-6 flex-1 text-[11px]"
          />
          <button onClick={jump} className="shrink-0 rounded px-1.5 py-1 text-[11px] font-medium text-fg-mute hover:bg-acc hover:text-fg">
            {t('runner.go')}
          </button>
        </div>
      )}
      <div ref={containerRef} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} className="min-h-0 flex-1 overflow-y-auto">
        <div style={{ height: count * rowH, position: 'relative' }}>
          {rows.map((i) => {
            const s = iterStats(i);
            const ok = s.total > 0 && s.ok === s.total;
            const row = dataRows?.[i];
            const labelVals = row ? Object.values(row).slice(0, 2).join(', ') : '';
            return (
              <button
                key={i}
                onClick={() => onSelect(i)}
                style={{ position: 'absolute', top: i * rowH, left: 0, right: 0, height: rowH }}
                className={cn('flex items-center gap-2 overflow-hidden border-b px-3 py-2 text-left text-xs leading-tight transition-colors hover:bg-acc/50',
                  i === viewIter && 'bg-acc')}
              >
                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full',
                  s.total === 0 ? 'bg-fg-mute/30' : ok ? 'bg-ok' : 'bg-bad')} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Iteration {i + 1}</span>
                  {labelVals && <span className="mt-0.5 block truncate text-[11px] text-fg-mute" title={labelVals}>{labelVals}</span>}
                </span>
                {s.total > 0 && <span className={cn('shrink-0 text-[11px]', i === viewIter ? 'font-semibold text-fg' : ok ? 'text-ok' : 'text-bad')}>{s.ok}/{s.total}</span>}
                {/* Progress of the iteration still running (finished ones already show their ok/total). */}
                {i >= doneIters && s.total > 0 && perIter > 0 && (
                  <span
                    aria-hidden="true"
                    className={cn('absolute bottom-0 left-0 h-0.5 transition-[width] duration-200', s.ok === s.total ? 'bg-ok/70' : 'bg-bad/70')}
                    style={{ width: `${Math.min(100, (s.total / perIter) * 100)}%` }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── one executed request ─────────────────────────────────────────────────────

// Column header shared by both result lists. The rows use the same fixed
// widths, so Tests / Status / Time line up down the page instead of floating
// wherever the name happens to end.
function ResultsColumns({ withIteration }: Readonly<{ withIteration?: boolean }>) {
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b bg-bg-2/30 px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-fg-mute" aria-hidden="true">
      <span className="w-5 shrink-0" />
      {withIteration && <span className="w-14 shrink-0">{t('runner.col.iter')}</span>}
      <span className="w-12 shrink-0">{t('runner.col.method')}</span>
      <span className="min-w-0 flex-1">{t('runner.col.request')}</span>
      <span className="w-12 shrink-0 text-right">{t('runner.col.tests')}</span>
      <span className="w-10 shrink-0 text-right">{t('runner.col.status')}</span>
      <span className="w-16 shrink-0 text-right">{t('runner.col.time')}</span>
      <span className="w-3.5 shrink-0" />
    </div>
  );
}

function RecordRow({ record: r, onOpen }: { record: RunRecord; onOpen: () => void }) {
  const ok = isOk(r);
  return (
    <div>
      <button
        disabled={!r.detail}
        onClick={onOpen}
        className={cn('group flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-xs transition-colors',
          r.detail ? 'cursor-pointer hover:bg-acc/50' : 'cursor-default')}
      >
        <span className="w-5 shrink-0">
          {ok ? <Check className="h-3.5 w-3.5 text-ok" /> : <X className="h-3.5 w-3.5 text-bad" />}
        </span>
        <span className={cn('w-12 shrink-0 font-bold uppercase', methodColor(r.method))}>{r.method}</span>
        <span className="min-w-0 flex-1 truncate font-medium" title={r.url}>{r.name}</span>
        <span className={cn('w-12 shrink-0 text-right tabular-nums', r.total === 0 ? 'text-fg-mute/40' : r.passed === r.total ? 'text-ok' : 'text-bad')} title={r.total ? t('runner.testsPassed', { passed: r.passed, total: r.total }) : undefined}>
          {r.total > 0 ? `${r.passed}/${r.total}` : '—'}
        </span>
        <span
          className={cn('w-10 shrink-0 text-right font-semibold tabular-nums', r.error ? 'text-bad' : statusColor(r.status))}
          // The reason phrase (or the transport error) behind the bare code.
          title={r.error || (r.statusText ? `${r.status} ${r.statusText}` : undefined)}
        >
          {r.error ? 'ERR' : r.status}
        </span>
        <span
          className="w-16 shrink-0 text-right tabular-nums text-fg-mute"
          // Where the time went, when the engine measured it.
          title={r.ttfbMs !== undefined && r.downloadMs !== undefined
            ? t('runner.timeSplit', { wait: formatDuration(r.ttfbMs), download: formatDuration(r.downloadMs) })
            : undefined}
        >{formatDuration(r.ms)}</span>
        <span className="w-3.5 shrink-0">
          {r.detail && <ChevronRight className="h-3.5 w-3.5 text-fg-mute/30 group-hover:text-fg-mute" />}
        </span>
      </button>
      {r.jump && (
        <p className={cn('flex items-center gap-1.5 px-3 pb-1.5 pl-10 text-[11px]',
          r.jump.missing ? 'text-bad' : 'text-fg-mute')}>
          <CornerDownRight className="h-3 w-3 shrink-0" />
          {r.jump.to === null
            ? t('runner.scriptEnded')
            : r.jump.missing
              ? t('runner.scriptMissing', { name: r.jump.to })
              : t('runner.scriptJumped', { name: r.jump.to })}
        </p>
      )}
    </div>
  );
}

// ─── data preview ─────────────────────────────────────────────────────────────

function DataPreview({ rows, columns }: { rows: DataRow[]; columns: string[] }) {
  const cols = columns;
  const shown = rows.slice(0, 20);
  return (
    <div className="max-h-40 overflow-auto rounded border">
      <table className="w-full border-collapse text-[11px]">
        <thead className="sticky top-0 bg-bg-2/60">
          <tr>
            <th className="border-b px-1.5 py-1 text-left font-semibold text-fg-mute">#</th>
            {cols.map((c) => <th key={c} className="border-b px-1.5 py-1 text-left font-mono font-semibold">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, i) => (
            <tr key={i} className="odd:bg-bg-2/20">
              <td className="px-1.5 py-0.5 text-fg-mute">{i + 1}</td>
              {cols.map((c) => <td key={c} className="max-w-[8rem] truncate px-1.5 py-0.5 font-mono" title={row[c]}>{row[c]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown.length && <p className="px-1.5 py-1 text-[11px] text-fg-mute">{t('runner.moreRows', { n: rows.length - shown.length })}</p>}
    </div>
  );
}

// ─── single run detail ────────────────────────────────────────────────────────

function RunDetailView({ entry, onBack }: { entry: RunDetail; onBack: () => void }) {
  const { request, result, dataVars } = entry;
  const [tab, setTab] = useState<'response' | 'request'>('response');
  const status = result.response?.status ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* A Segmented sharing the header line, not a second tab strip of its
          own — ResponsePanel below brings its own row (Response / Headers /
          Timeline / Tests / Console), and two stacked tab rows leave it
          ambiguous which one a click acts on. HistoryView's detail pane, the
          same request-vs-response switch over the same ResponsePanel, already
          settled on exactly this; the Runner kept the stacked version. */}
      <div className="flex items-center gap-2 border-b px-3 py-2 text-xs">
        <button onClick={onBack} className="flex items-center gap-1 rounded px-1.5 py-1 text-fg-mute transition-colors hover:bg-acc hover:text-fg">
          <ChevronLeft className="h-3.5 w-3.5" /> Back
        </button>
        <span className={cn('font-bold uppercase', methodColor(request.method))}>{request.method}</span>
        <span className="min-w-0 truncate font-medium" title={request.name}>{request.name}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          {result.response && <span className={cn('font-semibold', statusColor(status))}>{status}</span>}
          {result.error && <span className="font-semibold text-bad">ERR</span>}
          {result.response && <span className="font-mono tabular-nums text-fg-mute">{formatDuration(result.response.timeMs)}</span>}
          <Segmented
            value={tab}
            onValueChange={setTab}
            size="sm"
            aria-label={t('runner.requestOrResponse')}
            options={[{ value: 'request', label: t('request') }, { value: 'response', label: t('response') }]}
          />
        </div>
      </div>
      {tab === 'response' ? (
        <ResponsePanel
          response={result.response}
          sending={false}
          error={result.error}
          tests={result.tests}
          logs={result.logs}
          request={request}
        />
      ) : (
        <RequestDetail request={request} sentUrl={result.response?.url} dataVars={dataVars} />
      )}
    </div>
  );
}

function RequestDetail({ request, sentUrl, dataVars }: { request: ApiRequest; sentUrl?: string; dataVars?: VarMap }) {
  const sub = (s: string) => (dataVars ? substituteVars(s, dataVars) : s);
  const headers = request.headers.filter((h) => h.enabled && h.key);
  const body = request.body;
  let bodyText = '';
  if (body.mode === 'graphql') bodyText = `# query\n${body.graphql?.query ?? ''}\n\n# variables\n${body.graphql?.variables ?? ''}`;
  else if (body.mode === 'urlencoded' || body.mode === 'multipart') bodyText = body.form.filter((f) => f.enabled && f.key).map((f) => `${f.key}: ${f.kind === 'file' ? `(file) ${f.fileName ?? ''}` : f.value}`).join('\n');
  else if (body.mode === 'file') bodyText = body.fileName ? `(file) ${body.fileName}` : '';
  else bodyText = body.raw;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto p-3 text-xs">
      {dataVars && Object.keys(dataVars).length > 0 && (
        <div>
          <p className="mb-1 font-semibold text-fg-mute">{t('runner.iterationData')}</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(dataVars).map(([k, v]) => (
              <span key={k} className="rounded bg-bg-2 px-1.5 py-0.5 font-mono text-[11px]"><span className="text-fg-mute">{k}=</span>{v}</span>
            ))}
          </div>
        </div>
      )}
      <div>
        <p className="mb-1 font-semibold text-fg-mute">URL</p>
        <p className="break-all font-mono">{sentUrl || sub(request.url) || '—'}</p>
      </div>
      <div>
        <p className="mb-1 font-semibold text-fg-mute">{t('headers')}</p>
        {headers.length === 0 ? <p className="text-fg-mute">{t('runner.noHeaders')}</p> : (
          <div className="space-y-0.5 font-mono">
            {headers.map((h) => (
              <p key={h.id} className="break-all"><span className="text-fg-mute">{sub(h.key)}:</span> {sub(h.value)}</p>
            ))}
          </div>
        )}
      </div>
      <div>
        <p className="mb-1 font-semibold text-fg-mute">{t('body')} <span className="font-normal">({body.mode})</span></p>
        {bodyText ? <pre className="whitespace-pre-wrap break-all rounded bg-bg-2/40 p-2 font-mono">{sub(bodyText)}</pre> : <p className="text-fg-mute">{t('runner.noBody')}</p>}
      </div>
    </div>
  );
}

/** Tile tone for a "some of N went wrong" count: red when any did, green
 *  when none did and something ran, muted before anything has run. */
function countTone(bad: number, total: number): StatProps['tone'] {
  if (bad > 0) return 'danger';
  return total > 0 ? 'success' : 'muted';
}

/** Tooltip for a status chip, or undefined when the chip isn't a jump target. */
function jumpTitle(code: string, samples: number[] | undefined): string | undefined {
  if (!samples?.length) return undefined;
  const base = t('runner.jumpTo', { code });
  return samples.length >= STATUS_SAMPLE_CAP ? `${base}${t('runner.firstTracked', { n: STATUS_SAMPLE_CAP })}` : base;
}

/** Runner summary tile — the shared compact Stat, used for the whole strip. */
const RunStat = (props: Omit<StatProps, 'variant'>) => <Stat variant="compact" {...props} />;

function OptionRow({ label, hint, checked, onChange }: {
  label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 px-3 py-2 transition-colors hover:bg-bg-2/40">
      <span className="min-w-0">
        <span className="block text-xs font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] text-fg-mute">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} className="shrink-0" />
    </label>
  );
}

// ─── data-file column → variable mapping ──────────────────────────────────────

// Shows what each column of the file binds to, with a sample of the value that
// will be substituted and whether anything in the run actually uses it.
function ColumnMappingTable({ mappings }: { mappings: ColumnMapping[] }) {
  if (mappings.length === 0) {
    return <p className="text-[11px] text-bad">{t('runner.noColumns')}</p>;
  }
  return (
    <div className="overflow-hidden rounded border">
      <div className="grid grid-cols-[1fr_1fr_auto] gap-x-2 border-b bg-bg-2/40 px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-mute">
        <span>{t('runner.column')}</span>
        <span>{t('runner.variable')}</span>
        <span />
      </div>
      <div className="max-h-44 overflow-y-auto">
        {mappings.map((m) => (
          <div key={m.column} className="grid grid-cols-[1fr_1fr_auto] items-center gap-x-2 border-b px-1.5 py-1 text-[11px] last:border-b-0">
            <span className="truncate font-mono" title={m.column}>{m.column}</span>
            <span className="min-w-0">
              <span className="block truncate font-mono text-ok" title={m.token}>{m.token}</span>
              {m.sample && (
                <span className="block truncate text-fg-mute" title={m.sample}>{t('runner.example', { v: m.sample })}</span>
              )}
            </span>
            {m.used ? (
              <Check className="h-3 w-3 shrink-0 text-ok" aria-label={t('runner.usedByRun')} />
            ) : (
              <span className="shrink-0 rounded bg-bg-2 px-1 text-[11px] text-fg-mute" title={t('runner.notReferenced')}>
                {t('runner.unused')}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
