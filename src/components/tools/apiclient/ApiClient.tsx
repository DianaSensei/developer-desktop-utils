// API Client — a Postman/Bruno-style HTTP request workbench.
//
// Layout: collections sidebar | open-request tabs + a resizable split of the
// request builder and response viewer (side-by-side or stacked, toggleable).
// Requests run through the Tauri HTTP plugin on desktop (no CORS) and plain
// fetch on web. Workspace state persists in localStorage; collections import and
// export as Postman v2.1. Requests only fire when the user clicks Send.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePluginConfig, usePluginMcpBridgeActive, usePluginSdkFor, usePluginState } from '@/platform';
import { PanelLeft, Plus, Search, Send } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useElementWidth } from '@/hooks/useElementWidth';
import { Button } from '@/components/ui/button';
import type { InlineCodeFieldHandle } from '@/design-system';
import { RequestQuickOpen } from './RequestQuickOpen';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';
import { AddressBar } from './AddressBar';
import { RequestPanel, type RequestPanelTab } from './RequestPanel';
import { ResponsePanel } from './ResponsePanel';
import { RequestTabs } from './RequestTabs';
import { HistoryView } from './HistoryView';
import { SplitPane, type SplitSide } from '@/components/ui/split-pane';
import { EnvironmentEditor } from './EnvironmentEditor';
import { VaultManager } from './VaultManager';
import { GenerateCodeDialog, type CodeSecrets } from './GenerateCodeDialog';
import { RunnerDialog } from './RunnerDialog';
import { CookieManager } from './CookieManager';
import { executeRequest, errToString, prepareRequest } from './engine';
import { sensitiveValuesFor } from './useApiRunner';
import { useMcpBridge } from './mcpBridge';
import { useApiClientRuntime } from './mcpRuntimeContext';
import { isScriptSandboxDegraded, stopScriptSandbox, subscribeSandboxStatus } from './scriptHost';
import type { ApiRequest, ApiResponse, LogEntry, TestResult, VarMap } from './types';
import { buildResolvedVars } from './vars';
import { DYNAMIC_VAR_HINTS } from './dynamicVars';
import { requestPath } from './quickOpen';
import { parentFolderId } from './treeSearch';
import { prettyBody } from './request';
import { t } from './i18n';
import { useToolActiveRef } from '@/contexts/ToolActivityContext';

export type SplitDirection = 'horizontal' | 'vertical';

// Per-tab run state, keyed by request id, so each open request keeps its own
// response/tests/console/loading independent of the others.
interface RunState {
  response: ApiResponse | null;
  error: string | null;
  sending: boolean;
  tests: TestResult[];
  logs: LogEntry[];
}
/** Narrower than this, the collections sidebar becomes a drawer. */
const NARROW_PX = 720;

const EMPTY_RUN: RunState = { response: null, error: null, sending: false, tests: [], logs: [] };

export function ApiClient() {
  const { store, runRequest, persistResult } = useApiClientRuntime();
  const { activeRequest } = store;
  const config = usePluginConfig();
  const sdk = usePluginSdkFor('api-client');
  const mcpBridgeActive = usePluginMcpBridgeActive(sdk);
  // Read through a ref so the send/run callbacks don't churn when unrelated
  // config values change.
  const scriptTimeoutRef = useRef(config.apiClient.scriptTimeoutMs);
  scriptTimeoutRef.current = config.apiClient.scriptTimeoutMs;

  const [runs, setRuns] = useState<Record<string, RunState>>({});
  // Which builder tab (Params / Body / Script / …) each open request was left on,
  // so switching between request tabs returns you to where you were working.
  const [panelTabs, setPanelTabs] = useState<Record<string, RequestPanelTab>>({});
  const abortRefs = useRef<Map<string, AbortController>>(new Map());
  // Monotonic per-request send counter. A response is only applied when its
  // token is still the newest for that request, so a slow earlier send can never
  // overwrite the result of the one the user is actually waiting on.
  const runTokens = useRef<Map<string, number>>(new Map());
  const [envOpen, setEnvOpen] = useState(false);
  const [newEnvId, setNewEnvId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [runTarget, setRunTarget] = useState<{ title: string; requests: ApiRequest[]; collectionId: string } | null>(null);
  // Stacked, the response under the request, unless the user has switched it: the
  // Postman default, and it leaves the header and body tables their full width.
  const [direction, setDirection] = usePluginState<SplitDirection>(sdk, 'apiclient:layout:v2', 'vertical', { legacyKey: 'devtool:apiclient:layout:v2' });
  // Split sizes are persisted per axis, so toggling the layout (or reopening the
  // tool) restores the proportions the user set rather than resetting to 50/50.
  const [splitH, setSplitH] = usePluginState(sdk, 'apiclient:split:horizontal', 50, { legacyKey: 'devtool:apiclient:split:horizontal' });
  const [splitV, setSplitV] = usePluginState(sdk, 'apiclient:split:vertical', 50, { legacyKey: 'devtool:apiclient:split:vertical' });
  // The response alone, for reading a long one.
  const [solo, setSolo] = usePluginState<SplitSide | null>(sdk, 'apiclient:split:solo', null);
  const [sidebarWidth, setSidebarWidth] = usePluginState(sdk, 'apiclient:sidebarWidth', 288, { legacyKey: 'devtool:apiclient:sidebarWidth' });
  const [sidebarHidden, setSidebarHidden] = usePluginState(sdk, 'apiclient:sidebarHidden', false);
  // Below this the collections sidebar turns into a drawer (see the layout).
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = useElementWidth(bodyRef);
  const narrow = bodyWidth > 0 && bodyWidth < NARROW_PX;
  const [navOpen, setNavOpen] = useState(false);
  const activeIdForDrawer = store.activeRequestId;
  useEffect(() => { setNavOpen(false); }, [activeIdForDrawer]);
  const [resizing, setResizing] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Bumped by RequestTabs' "reveal in sidebar" button. The sidebar already
  // auto-scrolls the active row into view the moment a tab becomes active
  // (see Sidebar.tsx/Row's own effect) — this exists for the case where the
  // user then scrolled the sidebar away on their own and wants to jump back
  // without switching tabs (which wouldn't re-trigger that effect, since
  // `activeRequestId` wouldn't actually change).
  const [revealTick, setRevealTick] = useState(0);
  const urlFieldRef = useRef<InlineCodeFieldHandle>(null);

  // Drag the divider between the collections sidebar and the workbench.
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => { resizeCleanupRef.current?.(); }, []);

  const startSidebarResize = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    setResizing(true);
    // Suppress text selection and cursor flicker for the duration of the drag.
    document.body.style.setProperty('user-select', 'none');
    document.body.style.setProperty('cursor', 'col-resize');
    const onMove = (ev: PointerEvent) =>
      setSidebarWidth(Math.min(500, Math.max(200, startW + (ev.clientX - startX))));
    const cleanup = () => {
      document.body.style.removeProperty('user-select');
      document.body.style.removeProperty('cursor');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    function onUp() {
      setResizing(false);
      cleanup();
      resizeCleanupRef.current = null;
    }
    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [sidebarWidth, setSidebarWidth]);

  // Abort all in-flight requests when the component unmounts, and tear down the
  // script sandbox so a stuck script can't keep a core busy after the user has
  // navigated to another tool.
  useEffect(() => () => {
    abortRefs.current.forEach((ctrl) => ctrl.abort());
    abortRefs.current.clear();
    stopScriptSandbox();
  }, []);

  // Reflects whether the script sandbox worker is currently unavailable (scripts
  // then run unsandboxed on the main thread, with no timeout/interrupt).
  const [sandboxDegraded, setSandboxDegraded] = useState(isScriptSandboxDegraded);
  useEffect(() => subscribeSandboxStatus(setSandboxDegraded), []);

  // Migrate the previously-persisted active request into a tab on first load.
  // Guarded by a ref rather than effect deps: `store` is a fresh object on every
  // render, so a dependency on it re-ran this on every keystroke.
  const migratedTab = useRef(false);
  useEffect(() => {
    if (migratedTab.current) return;
    migratedTab.current = true;
    const id = store.activeRequestId;
    if (id && !store.openRequests.some((r) => r.id === id)) store.selectRequest(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Drop per-tab run state (and remembered editor tab) for requests that are no
  // longer open, so a long session doesn't accumulate every response it ever saw.
  // The ids that just left the strip also go onto `closedTabs`, the stack
  // ⌘⇧T reopens from (most recent first, capped so it never grows unbounded).
  const openIdsKey = store.openRequests.map((r) => r.id).join(',');
  const prevOpenIds = useRef<string[]>([]);
  const closedTabs = useRef<string[]>([]);
  useEffect(() => {
    const open = new Set(openIdsKey ? openIdsKey.split(',') : []);
    for (const id of prevOpenIds.current) {
      if (!open.has(id)) closedTabs.current = [id, ...closedTabs.current.filter((t) => t !== id)].slice(0, 20);
    }
    prevOpenIds.current = [...open];
    const prune = <T,>(prev: Record<string, T>): Record<string, T> => {
      const keys = Object.keys(prev);
      if (keys.every((k) => open.has(k))) return prev;
      const next: Record<string, T> = {};
      for (const k of keys) if (open.has(k)) next[k] = prev[k];
      return next;
    };
    setRuns(prune);
    setPanelTabs(prune);
  }, [openIdsKey]);

  const patchRun = useCallback((id: string, patch: Partial<RunState>) => {
    setRuns((prev) => ({ ...prev, [id]: { ...(prev[id] ?? EMPTY_RUN), ...patch } }));
  }, []);

  // `runRequest`/`persistResult` (used by the Runner, `send()` below, and the
  // MCP bridge) now live in useApiRunner.ts, shared via ApiClientRuntimeProvider
  // — see mcpRuntimeContext.tsx for why this must be a single shared instance rather
  // than one per mount.

  // Lets an external MCP client (see src-tauri/src/mcp_bridge.rs) inspect and
  // drive this exact store/engine — a Run request from MCP goes through
  // `runRequest` just like the Runner does, landing in History like any
  // other send. Skipped while the background bridge (Settings → MCP) is on:
  // that one instance, mounted once at the app root, already answers for
  // this store regardless of which tool is on screen — listening here too
  // would double-answer the same `mcp:call` event. Also skipped outright
  // when the per-tool MCP toggle (Settings → MCP) is off for API Client.
  useMcpBridge(store, runRequest, mcpBridgeActive);

  // The inputs the active request is prepared from (engine.ts's
  // prepareRequest: inherited auth, pre-request scripts, merged variables).
  // Send hands them to executeRequest, which prepares and then transmits;
  // Generate Code prepares from the very same ones and then builds a snippet —
  // so both see one request.
  const activeInputs = useCallback(() => ({
    collectionEnv: store.activeCollectionEnv,
    globalEnv: store.activeGlobalEnv,
    inherited: store.inheritedScripts,
    vault: store.vaultVars,
    collectionVars: store.activeCollectionVars,
  }), [store.activeCollectionEnv, store.activeGlobalEnv, store.inheritedScripts, store.vaultVars, store.activeCollectionVars]);

  // The jar both attach at the transport step. Kept out of `activeInputs`:
  // preparing doesn't read it, so a cookie captured mid-dialog must not
  // re-run the pre-request scripts.
  const cookieJar = useMemo(
    () => (store.cookiesEnabled ? store.cookies : []),
    [store.cookiesEnabled, store.cookies],
  );

  const prepareActive = useMemo(() => {
    if (!activeRequest) return null;
    return (signal: AbortSignal) => {
      const i = activeInputs();
      return prepareRequest(activeRequest, i.collectionEnv, i.globalEnv, signal, i.inherited, {}, scriptTimeoutRef.current, i.vault, i.collectionVars);
    };
  }, [activeRequest, activeInputs]);

  const send = useCallback(async () => {
    if (!activeRequest) return;
    const id = activeRequest.id;
    // Replace any send still running for this request rather than orphaning it.
    abortRefs.current.get(id)?.abort();
    const controller = new AbortController();
    abortRefs.current.set(id, controller);
    const token = (runTokens.current.get(id) ?? 0) + 1;
    runTokens.current.set(id, token);
    const isCurrent = () => runTokens.current.get(id) === token;

    patchRun(id, { sending: true, error: null });
    try {
      const i = activeInputs();
      const result = await executeRequest(activeRequest, i.collectionEnv, i.globalEnv, controller.signal, i.inherited, cookieJar, {}, scriptTimeoutRef.current, i.vault, i.collectionVars);
      persistResult(activeRequest, i.collectionEnv, i.globalEnv, result);
      if (!isCurrent()) return;
      patchRun(id, {
        response: result.response,
        error: result.error,
        tests: result.tests,
        logs: result.logs,
      });
    } catch (e) {
      if (!isCurrent()) return;
      if ((e as Error).name === 'AbortError') {
        // Keep the previous response on screen; only note that this run stopped.
        patchRun(id, { error: t('shell.cancelled') });
      } else {
        patchRun(id, { error: errToString(e), response: null, tests: [], logs: [] });
      }
    } finally {
      if (isCurrent()) patchRun(id, { sending: false });
      if (abortRefs.current.get(id) === controller) abortRefs.current.delete(id);
    }
  }, [activeRequest, activeInputs, cookieJar, patchRun, persistResult]);

  const cancel = useCallback(() => {
    if (activeRequest) abortRefs.current.get(activeRequest.id)?.abort();
  }, [activeRequest]);

  // Stable refs so the keyboard listener can read current values without being
  // re-registered on every response update (runs changes on every API call, store
  // reference changes on every collection edit — both would cause constant churn).
  const activeRequestRef = useRef(activeRequest);
  activeRequestRef.current = activeRequest;
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const sendRef = useRef(send);
  sendRef.current = send;
  const storeRef = useRef(store);
  storeRef.current = store;
  const showHistoryRef = useRef(showHistory);
  showHistoryRef.current = showHistory;
  const quickOpenRef = useRef(quickOpen);
  quickOpenRef.current = quickOpen;

  // Set by a new request; focuses the URL field once its tab is on screen.
  const focusUrlOf = useRef<string | null>(null);
  useEffect(() => {
    if (!focusUrlOf.current || focusUrlOf.current !== store.activeRequestId) return;
    focusUrlOf.current = null;
    urlFieldRef.current?.focus();
  }, [store.activeRequestId]);

  // New request beside the open one: same collection, same folder. With no
  // collection yet, one is created first, so ⌘T / + / the empty state always
  // do something.
  const newRequest = useCallback(() => {
    const s = storeRef.current;
    const collectionId = s.activeCollectionId ?? s.addCollection();
    setShowHistory(false);
    focusUrlOf.current = s.addItem(
      collectionId, 'request', s.activeRequestId ? parentFolderId(s.collections, s.activeRequestId) : undefined,
    );
  }, []);

  const duplicateRequest = useCallback((id: string) => {
    const s = storeRef.current;
    const collectionId = s.getOwningCollectionId(id);
    const copy = collectionId ? s.cloneItem(collectionId, id) : null;
    if (!copy) return;
    setShowHistory(false);
    s.selectRequest(copy);
  }, []);

  const newEnvironment = useCallback(() => {
    setNewEnvId(storeRef.current.addEnvironment(null));
    setEnvOpen(true);
  }, []);

  // ⌘S has nothing to do here, since every edit is saved as it is made. Say so,
  // because the habit is strong and silence reads as "it didn't work".
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (noteTimer.current) clearTimeout(noteTimer.current); }, []);
  const confirmSaved = useCallback(() => {
    setNote(t('shell.autosaved'));
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 2500);
  }, []);

  // Open a request in a tab from anywhere (⌘P, the empty state) and leave the
  // History view if it was covering the workbench.
  const openRequest = useCallback((id: string) => {
    setShowHistory(false);
    storeRef.current.selectRequest(id);
  }, []);

  // Global keyboard shortcuts (Postman's, plus the browser-tab set):
  //   ⌘/Ctrl+Enter  send          ⌘/Ctrl+L      focus the URL field
  //   ⌘/Ctrl+T/N/B  new request   ⌘/Ctrl+P      go to request (quick open)
  //   ⌘/Ctrl+E      environments  ⌘/Ctrl+W      close tab (or History)
  //   ⌘/Ctrl+⇧T     reopen tab    ⌘/Ctrl+1…9    jump to the Nth tab (9 = last)
  //   Ctrl+Tab / Ctrl+⇧Tab        next / previous tab
  //   ⌘/Ctrl+F      focus the collection search (outside a code editor)
  //   ⌘/Ctrl+⌥B     beautify the JSON body
  //   ⌘/Ctrl+D      duplicate     ⌘/Ctrl+O      import
  //   ⌘/Ctrl+S      says that edits are already saved
  // ⌘K is the app-wide tool palette (CommandPalette.tsx) and stays untouched.
  // Every one is a no-op while a dialog is open — sending the request behind
  // the Environments dialog because ⌘Enter fell through was a real footgun.
  const activeRef = useToolActiveRef();
  useEffect(() => {
    const dialogOpen = () => !!document.querySelector('[role="dialog"]');
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      const s = storeRef.current;
      const req = activeRequestRef.current;
      const key = e.key.toLowerCase();

      // Ctrl+Tab cycles tabs on every platform (no ⌘ variant — ⌘Tab is the
      // OS app switcher on macOS).
      if (e.ctrlKey && !e.metaKey && e.key === 'Tab') {
        if (dialogOpen()) return;
        const ids = s.openRequests.map((r) => r.id);
        if (ids.length === 0) return;
        e.preventDefault();
        const cur = showHistoryRef.current ? -1 : ids.indexOf(s.activeRequestId ?? '');
        const next = e.shiftKey
          ? (cur <= 0 ? ids.length - 1 : cur - 1)
          : (cur < 0 || cur === ids.length - 1 ? 0 : cur + 1);
        openRequest(ids[next]);
        return;
      }

      if (!(e.metaKey || e.ctrlKey)) return;

      // ⌘P toggles the quick-open even when it's the dialog that's open;
      // every other shortcut yields to whatever dialog has focus.
      if (key === 'p' && !e.shiftKey) {
        if (dialogOpen() && !quickOpenRef.current) return;
        e.preventDefault();
        setQuickOpen((o) => !o);
        return;
      }
      if (dialogOpen()) return;

      // By code, not key: ⌥B types "∫" on a Mac.
      if (e.altKey && e.code === 'KeyB') {
        if (req?.body.mode === 'json' && !showHistoryRef.current) {
          e.preventDefault();
          s.updateRequest(req.id, { body: { ...req.body, raw: prettyBody(req.body.raw, 'application/json') } });
        }
        return;
      }

      if (e.key === 'Enter') {
        // Only with something to send, and only when the request is actually
        // on screen — History overlays it, so a send from there would be blind.
        if (req && !showHistoryRef.current && req.url.trim() && !runsRef.current[req.id]?.sending) {
          e.preventDefault();
          sendRef.current();
        }
      } else if (key === 'l') {
        if (req && !showHistoryRef.current) { e.preventDefault(); urlFieldRef.current?.focus(); }
      } else if ((key === 'b' || key === 't' || key === 'n') && !e.shiftKey) {
        e.preventDefault();
        newRequest();
      } else if (key === 'd' && !e.shiftKey) {
        // A code editor uses ⌘D itself (select the next match).
        if (req && !showHistoryRef.current && !e.defaultPrevented) { e.preventDefault(); duplicateRequest(req.id); }
      } else if (key === 'o' && !e.shiftKey) {
        e.preventDefault(); setNavOpen(true); setSidebarHidden(false); setImportOpen(true);
      } else if (key === 's' && !e.shiftKey) {
        e.preventDefault(); confirmSaved();
      } else if (key === 'e') {
        e.preventDefault(); setEnvOpen(true);
      } else if (key === 'f') {
        // A CodeMirror surface (the response viewer, a body editor) has its
        // own ⌘F search; leave that alone and only claim the key elsewhere.
        if ((e.target as HTMLElement | null)?.closest?.('.cm-editor')) return;
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (key === 't' && e.shiftKey) {
        // Reopen the most recently closed tab that still exists (it may have
        // been deleted since — skip those rather than opening a blank tab).
        e.preventDefault();
        while (closedTabs.current.length) {
          const id = closedTabs.current.shift()!;
          if (s.getOwningCollectionId(id)) { openRequest(id); break; }
        }
      } else if (key === 'w') {
        // Always prevent the OS window-close shortcut (⌘W on macOS closes the window
        // when not intercepted). History is "a tab" here too: close it first.
        e.preventDefault();
        if (showHistoryRef.current) setShowHistory(false);
        else if (req) s.closeTab(req.id);
      } else if (/^[1-9]$/.test(e.key) && !e.shiftKey && !e.altKey) {
        const ids = s.openRequests.map((r) => r.id);
        if (ids.length === 0) return;
        const target = e.key === '9' ? ids[ids.length - 1] : ids[Number(e.key) - 1];
        if (target) { e.preventDefault(); openRequest(target); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newRequest, openRequest, duplicateRequest, confirmSaved, setSidebarHidden]);

  // Stable so the Sidebar's memoized tree nodes aren't invalidated each render.
  const handleRun = useCallback((title: string, requests: ApiRequest[], collectionId: string) => {
    setRunTarget({ title, requests, collectionId });
  }, []);

  // Fold Collection Variables, then the Global env, then the Collection env
  // (each overriding the one before it) into `map` — the same precedence
  // engine.ts's real substitution uses, minus the data-file row (not
  // applicable to these UI previews).
  const foldEnvs = (map: VarMap) => {
    if (store.activeGlobalEnv) for (const v of store.activeGlobalEnv.variables) if (v.enabled && v.key) map[v.key] = v.secret ? '••••••••' : v.value;
    if (store.activeCollectionEnv) for (const v of store.activeCollectionEnv.variables) if (v.enabled && v.key) map[v.key] = v.secret ? '••••••••' : v.value;
  };

  // Secrets Generate Code masks unless the user asks for a runnable command —
  // a generated snippet is exactly the kind of thing that gets pasted into a
  // chat or a doc, so it must not carry a Vault or secret-flagged value by
  // default.
  const codeSecrets = useMemo((): CodeSecrets => {
    const secretEnvKeys = [...(store.activeGlobalEnv?.variables ?? []), ...(store.activeCollectionEnv?.variables ?? [])]
      .filter((v) => v.enabled && v.key && v.secret).map((v) => v.key);
    return {
      keys: [...Object.keys(store.vaultVars), ...secretEnvKeys],
      values: sensitiveValuesFor(store.vaultVars, store.activeCollectionEnv, store.activeGlobalEnv),
    };
  }, [store.activeCollectionEnv, store.activeGlobalEnv, store.vaultVars]);

  // Known variables (name → current value) for {{ }} highlighting, autocomplete,
  // and hover-value tooltips in inputs.
  const varMap = useMemo(() => {
    const map: VarMap = { ...DYNAMIC_VAR_HINTS, ...store.activeCollectionVars };
    foldEnvs(map);
    // Vault secrets and secret-flagged environment variables are recognized
    // (for highlight/autocomplete) but their values stay masked in the UI —
    // the real value only reaches the request that's actually sent (see
    // engine.ts's own vault merge, and the env folds above).
    for (const v of store.vault) if (v.enabled && v.key) map[`vault.${v.key}`] = '••••••••';
    return map;
  }, [store.activeCollectionEnv, store.activeGlobalEnv, store.activeCollectionVars, store.vault]);

  // The merged, *source-tagged* variable set — unlike `varMap` (a flat
  // name→value map for {{}} highlighting) this keeps which of the four
  // scattered editors each winning value actually came from, for
  // EnvQuickView's glance-and-deep-link popover. Request-level Vars aren't
  // included — those are edited right there in the open request, not a
  // separate surface. See vars.ts's buildResolvedVars for the merge itself.
  const resolvedVars = useMemo(
    () => buildResolvedVars(store.activeCollectionVars, store.activeCollectionEnv, store.activeGlobalEnv, store.vault),
    [store.activeCollectionVars, store.activeCollectionEnv, store.activeGlobalEnv, store.vault],
  );

  // Find the open request in the sidebar, bringing the sidebar back if it is hidden.
  const revealActive = () => {
    if (narrow) setNavOpen(true);
    else setSidebarHidden(false);
    setRevealTick((n) => n + 1);
  };

  const requestCrumbs = useMemo(
    () => (activeRequest ? requestPath(store.collections, activeRequest.id) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.collections, activeRequest?.id],
  );

  const run = activeRequest ? (runs[activeRequest.id] ?? EMPTY_RUN) : EMPTY_RUN;

  return (
    // While request tabs are open, ⌘/Ctrl+1…9 belong to them: the attribute
    // tells the app's workspace shortcuts (WorkspaceContext) to stand aside.
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      data-claims-shortcuts={activeRef.current && store.openRequests.length > 0 ? 'mod-digit' : undefined}
    >
      <div ref={bodyRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Narrow (small window or split pane): the collections become a
            drawer over the work surface, opened from the toolbar button. */}
        {narrow && navOpen && (
          <div className="absolute inset-0 z-20 bg-black/20" onClick={() => setNavOpen(false)} aria-hidden />
        )}
        <div
          className={cn(
            'shrink-0 overflow-hidden',
            narrow && 'absolute inset-y-0 left-0 z-30 bg-chrome shadow-lift',
            (narrow ? !navOpen : sidebarHidden) && 'hidden',
          )}
          style={{ width: narrow ? Math.min(sidebarWidth, Math.round(bodyWidth * 0.85)) : sidebarWidth }}
        >
          <Sidebar store={store} searchInputRef={searchInputRef} onRun={handleRun} onNewRequest={newRequest} onNewEnvironment={newEnvironment} importOpen={importOpen} onImportOpenChange={setImportOpen} revealTick={revealTick} />
        </div>
        {!narrow && !sidebarHidden && (
          <div
            onPointerDown={startSidebarResize}
            className={cn(
              'group relative w-px shrink-0 cursor-col-resize bg-line transition-colors hover:bg-acc/40',
              resizing && 'bg-acc/60',
            )}
          >
            {/* wider invisible hit area for easier grabbing */}
            <span className="absolute -inset-x-1 inset-y-0" />
          </div>
        )}

        {/* The work surface, brighter than the `--chrome` nav column. */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-card">
          {narrow && (
            <div className="flex shrink-0 items-center border-b border-line bg-chrome px-1.5 py-1">
              <Button variant="ghost" size="sm" className="gap-1.5 text-xs" onClick={() => setNavOpen(true)} aria-expanded={navOpen}>
                <PanelLeft className="h-3.5 w-3.5" />
                {t('side.collections')}
              </Button>
            </div>
          )}
          <RequestTabs
            store={store}
            runs={runs}
            direction={direction}
            onToggleDirection={() => setDirection((d) => (d === 'horizontal' ? 'vertical' : 'horizontal'))}
            onNewRequest={newRequest}
            onManageEnvironments={() => setEnvOpen(true)}
            onManageVault={() => setVaultOpen(true)}
            resolvedVars={resolvedVars}
            historyActive={showHistory}
            onSelectRequest={openRequest}
            onOpenHistory={() => setShowHistory(true)}
            onCloseHistory={() => setShowHistory(false)}
            onRevealActive={revealActive}
            onDuplicate={duplicateRequest}
          />
          {showHistory ? (
            <HistoryView store={store} onExit={() => setShowHistory(false)} />
          ) : activeRequest ? (
            <>
              <AddressBar
                request={activeRequest}
                onChange={(patch) => store.updateRequest(activeRequest.id, patch)}
                onSend={send}
                onCancel={cancel}
                onRename={(name) => store.renameItem(activeRequest.id, name)}
                sending={run.sending}
                onGenerateCode={() => setCodeOpen(true)}
                vars={varMap}
                path={requestCrumbs}
                onRevealInSidebar={revealActive}
                urlFieldRef={urlFieldRef}
              />
              <SplitPane
                direction={direction}
                minPanePx={direction === 'horizontal' ? 380 : 220}
                percent={direction === 'horizontal' ? splitH : splitV}
                onPercentChange={direction === 'horizontal' ? setSplitH : setSplitV}
                // Only while there is a response: a request not sent yet
                // must show its editor.
                solo={run.response ? solo : null}
                onSoloChange={setSolo}
                first={
                  <RequestPanel
                    key={activeRequest.id}
                    request={activeRequest}
                    onChange={(patch) => store.updateRequest(activeRequest.id, patch)}
                    vars={varMap}
                    inherited={store.inheritedScripts}
                    tab={panelTabs[activeRequest.id] ?? 'params'}
                    onTabChange={(t) => setPanelTabs((prev) => ({ ...prev, [activeRequest.id]: t }))}
                  />
                }
                second={
                  <ResponsePanel
                    response={run.response}
                    sending={run.sending}
                    error={run.error}
                    tests={run.tests}
                    logs={run.logs}
                    onClear={() => setRuns((prev) => ({ ...prev, [activeRequest.id]: EMPTY_RUN }))}
                    onJumpToTab={(t) => setPanelTabs((prev) => ({ ...prev, [activeRequest.id]: t }))}
                    onJumpToSettings={() => setPanelTabs((prev) => ({ ...prev, [activeRequest.id]: 'settings' }))}
                    request={activeRequest}
                    onManageCookies={() => setCookiesOpen(true)}
                  />
                }
              />
            </>
          ) : (
            // Keycap, not a hard-coded ⌘: this is the first thing a Windows/
            // Linux user sees, and "⌘B" there is a key they don't have. The
            // two buttons are the same actions as the shortcuts beside them,
            // for the mouse-first user who hasn't learned either yet.
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-fg-mute motion-safe:animate-fade-in-up">
              <Send className="h-10 w-10 opacity-20" />
              <div className="text-center">
                <p className="text-sm font-medium text-fg/70">{t('shell.noRequestOpen')}</p>
                <p className="mt-1 text-xs">{t('shell.selectOrCreate')}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={newRequest} sc="T" scMod className="h-ctl gap-1.5">
                  <Plus className="h-3.5 w-3.5" /> {t('shell.newRequest')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setQuickOpen(true)} sc="P" scMod className="h-ctl gap-1.5">
                  <Search className="h-3.5 w-3.5" /> {t('shell.goToRequest')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <StatusBar
        onSearch={() => searchInputRef.current?.focus()}
        onCookies={() => setCookiesOpen(true)}
        cookieCount={store.cookies.length}
        sandboxDegraded={sandboxDegraded}
        sidebarOpen={narrow ? navOpen : !sidebarHidden}
        onToggleSidebar={() => (narrow ? setNavOpen((o) => !o) : setSidebarHidden((h) => !h))}
        note={note}
      />

      <RequestQuickOpen
        open={quickOpen}
        onOpenChange={setQuickOpen}
        collections={store.collections}
        openIds={store.openRequests.map((r) => r.id)}
        onPick={openRequest}
      />
      <EnvironmentEditor store={store} open={envOpen} initialEnvId={newEnvId} onClose={() => { setEnvOpen(false); setNewEnvId(null); }} />
      <VaultManager store={store} open={vaultOpen} onClose={() => setVaultOpen(false)} />
      <CookieManager store={store} open={cookiesOpen} onClose={() => setCookiesOpen(false)} />
      <GenerateCodeDialog
        open={codeOpen}
        onClose={() => setCodeOpen(false)}
        prepare={prepareActive}
        secrets={codeSecrets}
        cookieJar={cookieJar}
      />
      {runTarget && (
        <RunnerDialog
          open
          title={runTarget.title}
          requests={runTarget.requests}
          runRequest={runRequest}
          knownVars={Object.keys(varMap)}
          onClose={() => setRunTarget(null)}
          environments={store.environments.filter((e) => !e.collectionId || e.collectionId === runTarget.collectionId)}
          defaultEnvId={store.activeCollectionEnv?.id ?? store.activeGlobalEnv?.id ?? null}
        />
      )}
    </div>
  );
}
