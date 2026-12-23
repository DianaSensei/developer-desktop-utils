import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveConnection, usePluginMcpBridgeActive, usePluginSdkFor, usePluginState } from '@/platform';
import {
  Play, Square, Plus, Copy as CopyIcon, Trash2, AlertTriangle, PanelRightClose, PanelRightOpen,
  ChevronUp, ChevronDown, MoreHorizontal, Upload, FileJson, Ban, Plug,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { IconSwap } from '@/components/ui/icon-motion';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CopyButton } from '@/components/ui/copy-button';
import { PaneActions, PaneButton, PaneHeader, ToolToolbar } from '@/components/ui/tool-layout';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { SplitPane } from '@/components/ui/split-pane';
import { useSplitLayout } from '@/hooks/useSplitLayout';
import { StatusDot } from '@/components/ui/status-dot';
import { methodBadgeStyle } from '../apiclient/method-color';
import type { HttpMethod } from '../apiclient/types';
import { StubEditor } from './StubEditor';
import { FallbackEditor } from './FallbackEditor';
import { RequestLog } from './RequestLog';
import { isTauri } from './useMockServer';
import { newStub, type MockConfig, type Stub } from './types';
import { useMcpBridge } from './mcpBridge';
import { useMockServerRuntime } from './mcpRuntimeContext';
import { McpSetupDialog } from '@/components/McpSetupDialog';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/mockserver/MockServer.messages';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useElementWidth } from '@/hooks/useElementWidth';

// Sentinel selection id for the editable "no-match" fallback response.
const FALLBACK_ID = '__fallback__';

// "ANY" matches every method, so give it a distinct (dashed, neutral) badge
// instead of looking like a specific verb.
const badgeClass = (method: string) =>
  method === 'ANY'
    ? 'border border-dashed border-fg-mute/50 text-fg-mute'
    : methodBadgeStyle(method as HttpMethod);

export function MockServer() {
  const m = useMessages(MESSAGES);
  // Deleting a stub loses its matcher, response and script, so confirm first.
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const mockServer = useMockServerRuntime();
  const {
    config, setConfig, updateConfig, updateStub,
    addStub: hookAddStub, duplicateStub: hookDuplicateStub, deleteStub, moveStub,
    status, log, error, busy, start, stop, testScript, clearLog,
  } = mockServer;
  const sdk = usePluginSdkFor('mock-server');
  const mcpBridgeActive = usePluginMcpBridgeActive(sdk);
  // Skipped while the background bridge (Settings → MCP) is on — that one
  // instance, mounted once at the app root, already answers for this exact
  // state regardless of which tool is on screen (see mcpRuntimeContext.tsx).
  // Also skipped outright when the per-tool MCP toggle is off for Mock Server.
  useMcpBridge(mockServer, mcpBridgeActive);

  // Shows the "live" dot in the sidebar/header while the server runs (same
  // mechanism as Kafka/RabbitMQ connections).
  useLiveConnection(sdk, status.running);

  const [selectedId, setSelectedId] = useState<string | null>(config.stubs[0]?.id ?? null);
  const [logVisible, setLogVisible] = usePluginState(sdk, 'mockServer:logVisible', true, { legacyKey: 'devtool:mockServer:logVisible' });
  const logLayout = useSplitLayout(sdk, 68, 'log');
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [mcpSetupOpen, setMcpSetupOpen] = useState(false);

  // Stub list is a fixed-width sidebar (px, persisted) so it stays narrow and
  // stable regardless of whether the request log is shown — the editor and log
  // share all the remaining space.
  const [sidebarW, setSidebarW] = usePluginState(sdk, 'mockServer:sidebarW', 230, { legacyKey: 'devtool:mockServer:sidebarW' });
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = useElementWidth(bodyRef);
  const [dragging, setDragging] = useState(false);
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);

  const startSidebarDrag = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sidebarW;
      setDragging(true);
      const move = (ev: PointerEvent) => setSidebarW(Math.min(420, Math.max(170, startW + ev.clientX - startX)));
      const up = () => {
        setDragging(false);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        dragCleanup.current = null;
      };
      dragCleanup.current = up;
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [sidebarW, setSidebarW],
  );

  // Keep the selection valid as stubs are added / removed (the fallback sentinel
  // is always valid).
  useEffect(() => {
    if (selectedId === FALLBACK_ID) return;
    if (!config.stubs.some((s) => s.id === selectedId)) {
      setSelectedId(config.stubs[0]?.id ?? null);
    }
  }, [config.stubs, selectedId]);

  const selected = config.stubs.find((s) => s.id === selectedId) ?? null;

  const addStub = () => setSelectedId(hookAddStub().id);
  const duplicateStub = (stub: Stub) => {
    const copy = hookDuplicateStub(stub.id);
    if (copy) setSelectedId(copy.id);
  };

  const exportJson = () => JSON.stringify(config, null, 2);
  const doImport = () => {
    try {
      const parsed = JSON.parse(importText) as Partial<MockConfig>;
      if (!parsed || !Array.isArray(parsed.stubs)) throw new Error('JSON must contain a "stubs" array.');
      // Normalize each stub against defaults so older/partial exports still load.
      const stubs: Stub[] = parsed.stubs.map((s) => ({ ...newStub(), ...(s as Stub), id: (s as Stub).id || crypto.randomUUID() }));
      setConfig((prev) => ({ ...prev, ...parsed, stubs }));
      setSelectedId(stubs[0]?.id ?? null);
      setImportOpen(false);
      setImportText('');
      setImportError(null);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    }
  };

  const displayHost = status.running ? status.host : config.host;
  const displayPort = status.running ? status.port : config.port;
  // Local + LAN binds are reachable as localhost (the local option binds both
  // IPv4 and IPv6), so present the friendly hostname clients will actually use.
  const shownHost = displayHost === '0.0.0.0' || displayHost === '127.0.0.1' ? 'localhost' : displayHost;
  const baseUrl = `http://${shownHost}:${displayPort}`;

  // ── Panels ───────────────────────────────────────────────────────────────
  const narrow = bodyWidth > 0 && bodyWidth < 640;
  const stubListPane = (
    <div className="flex h-full min-h-0 flex-col">
      <PaneHeader
        label={m('stubs')}
        className="pl-3 pr-2"
        action={
          <PaneActions>
            <CopyButton
              value={exportJson}
              icon={FileJson}
              iconClassName="h-3.5 w-3.5"
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-fg-mute"
              label=""
              title={m('copyAllStubs')}
            />
            <PaneButton
              className="w-6 px-0"
              onClick={() => { setImportText(''); setImportError(null); setImportOpen(true); }}
              aria-label={m('importStubs')}
              title={m('importStubsJson')}
            >
              <Upload className="h-3.5 w-3.5" />
            </PaneButton>
            <PaneButton icon={<Plus className="h-3.5 w-3.5" />} label={m('add')} onClick={addStub} title={m('addStub')} />
          </PaneActions>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {config.stubs.map((s, i) => (
          // The row is a plain container; selection is its own button, so
          // the row's action buttons are not nested inside another control.
          <div
            key={s.id}
            className={cn(
              'group flex items-center gap-2 border-l-2 px-3 py-2 transition-colors hover:bg-bg-2/40',
              s.id === selectedId ? 'border-l-acc bg-bg-2/60' : 'border-l-transparent',
              !s.enabled && 'opacity-50',
            )}
          >
            <button
              type="button"
              aria-current={s.id === selectedId ? 'true' : undefined}
              onClick={() => setSelectedId(s.id)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch rounded-xs text-left focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus"
            >
              <span className={cn('w-11 shrink-0 rounded px-1 py-0.5 text-center text-[11px] font-semibold', badgeClass(s.method))}>
                {s.method}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{s.name || m('unnamedStub')}</span>
                <span className="block truncate font-mono text-[11px] text-fg-mute">{s.path}</span>
              </span>
            </button>
            <div className={cn(
              'shrink-0 items-center',
              // Out of the layout until needed, so names get the full width.
              s.id === selectedId ? 'flex' : 'hidden group-hover:flex group-focus-within:flex',
            )}>
              <IconBtn label={m('moveUp')} title={m('moveUp')} disabled={i === 0} onClick={(e) => { e.stopPropagation(); moveStub(s.id, -1); }}>
                <ChevronUp className="h-3.5 w-3.5" />
              </IconBtn>
              <IconBtn label={m('moveDown')} title={m('moveDown')} disabled={i === config.stubs.length - 1} onClick={(e) => { e.stopPropagation(); moveStub(s.id, 1); }}>
                <ChevronDown className="h-3.5 w-3.5" />
              </IconBtn>
              {/* Moving is repeated, so it stays one press; the rest is
                  spelled out in a menu, away from the arrows. */}
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={m('stubMore')}
                  title={m('stubMore')}
                  className="rounded p-1 text-fg-mute transition-colors hover:bg-bg-2 hover:text-fg"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem icon={<CopyIcon className="h-3.5 w-3.5" />} onClick={() => duplicateStub(s)}>{m('duplicate')}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem danger icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setPendingDelete(s)}>{m('delete')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        ))}
        {config.stubs.length === 0 && (
          <button
            type="button"
            onClick={addStub}
            className="m-3 flex w-[calc(100%-1.5rem)] items-center justify-center gap-1.5 rounded-md border border-dashed py-6 text-xs text-fg-mute hover:bg-bg-2/40"
          >
            <Plus className="h-4 w-4" /> {m('addFirstStub')}
          </button>
        )}
      </div>

      {/* Pinned editable fallback (no-match) response */}
      <button
        type="button"
        onClick={() => setSelectedId(FALLBACK_ID)}
        className={cn(
          'flex shrink-0 items-center gap-2 border-l-2 border-t border-line px-3 py-2 text-left transition-colors hover:bg-bg-2/40',
          selectedId === FALLBACK_ID ? 'border-l-acc bg-bg-2/60' : 'border-l-transparent',
        )}
      >
        <span className="flex w-11 shrink-0 items-center justify-center rounded bg-bg-2/60 py-0.5 text-fg-mute">
          <Ban className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium">{m('noMatchResponse')}</div>
          <div className="truncate font-mono text-[11px] text-fg-mute">default · {config.notFoundStatus}</div>
        </div>
      </button>
    </div>
  );

  const editorPane =
    selectedId === FALLBACK_ID ? (
      <FallbackEditor config={config} onChange={updateConfig} />
    ) : selected ? (
      <StubEditor key={selected.id} stub={selected} onChange={(patch) => updateStub(selected.id, patch)} testScript={testScript} />
    ) : (
      <div className="flex h-full w-full flex-1 items-center justify-center text-sm text-fg-mute">{m('selectOrAdd')}</div>
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* ── Server controls ─────────────────────────────────────────────── */}
      <ToolToolbar className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <StatusDot tone={status.running ? 'live' : 'idle'} size="md" glow={status.running} />
          <span className="text-xs font-medium">{status.running ? m('running') : m('stopped')}</span>
        </div>

        <Select value={config.host} onValueChange={(v) => setConfig((p) => ({ ...p, host: v }))} disabled={status.running}>
          <SelectTrigger className="h-ctl w-[150px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="127.0.0.1" className="text-xs">{m('hostLocal')}</SelectItem>
            <SelectItem value="0.0.0.0" className="text-xs">{m('hostLan')}</SelectItem>
          </SelectContent>
        </Select>

        <Input
          type="number"
          value={config.port}
          onChange={(e) => setConfig((p) => ({ ...p, port: Math.max(0, Number(e.target.value) || 0) }))}
          disabled={status.running}
          className="h-ctl w-24 text-xs"
          aria-label={m('port')}
        />

        {/* One button for both: it keeps its place, and focus, when the
            server starts or stops. */}
        <Button
          type="button"
          variant={status.running ? 'destructive' : 'default'}
          size="sm"
          className="gap-1.5 text-xs"
          onClick={() => { void (status.running ? stop() : start()).catch(() => {}); }}
          disabled={busy || (!status.running && !isTauri)}
        >
          <IconSwap on={status.running} off={Play} icon={Square} className="h-3.5 w-3.5" />
          {status.running ? m('stop') : m('start')}
        </Button>

        <div className="flex items-center gap-1 rounded-md border bg-bg-2/30 px-2 py-1 font-mono text-xs">
          <span className="text-fg-mute">{baseUrl}</span>
          <CopyButton value={baseUrl} icon={CopyIcon} iconClassName="h-3 w-3" />
        </div>

        {config.host === '0.0.0.0' && (
          <span className="flex items-center gap-1 text-[11px] text-warn">
            <AlertTriangle className="h-3.5 w-3.5" />
            {m('exposed')}
          </span>
        )}

        {error && <span className="text-[11px] text-bad">{error}</span>}
        {!isTauri && <span className="text-[11px] text-fg-mute">{m('desktopOnly')}</span>}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto h-ctl text-xs text-fg-mute"
          onClick={() => setMcpSetupOpen(true)}
        >
          <Plug className="mr-1 h-3.5 w-3.5" />
          MCP
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-ctl text-xs text-fg-mute"
          onClick={() => setLogVisible((v) => !v)}
        >
          <IconSwap on={logVisible} off={PanelRightOpen} icon={PanelRightClose} className="mr-1.5 h-3.5 w-3.5" />
          {logVisible ? m('hideLog') : m('showLog')}
        </Button>
      </ToolToolbar>

      {/* ── Body: [stubs] · editor [· log] ──────────────────────────────── */}
      {/* Narrow pane (small window / split view): the stub list stacks on top
          as a short scrolling list instead of a squeezed column. */}
      <div ref={bodyRef} className={cn('flex min-h-0 flex-1', narrow && 'flex-col')}>
        <div
          className={cn('flex min-h-0 shrink-0 flex-col overflow-hidden', narrow && 'max-h-40 border-b border-line')}
          style={narrow ? undefined : { width: sidebarW }}
        >
          {stubListPane}
        </div>
        {!narrow && (
          <div
            onPointerDown={startSidebarDrag}
            className={cn(
              'group relative w-px shrink-0 cursor-col-resize bg-line transition-colors hover:bg-acc/40',
              dragging && 'bg-acc/60',
            )}
          >
            <span className="absolute -inset-x-1 inset-y-0" />
          </div>
        )}

        <div className="flex min-h-0 min-w-0 flex-1">
          <SplitPane
            direction="horizontal"
            {...logLayout}
            // The log has its own switch in the toolbar; hidden, the editor
            // is alone.
            solo={logVisible ? logLayout.solo : 'first'}
            minPanePx={300}
            first={editorPane}
            second={
              <RequestLog
                log={log}
                onClear={clearLog}
                stubName={(id) => config.stubs.find((s) => s.id === id)?.name}
                onSelectStub={(id) => { setSelectedId(id); logLayout.onSoloChange(null); }}
              />
            }
          />
        </div>
      </div>

      {/* Import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{m('importStubs')}</DialogTitle>
            <DialogDescription>
              {m('importDesc')}
            </DialogDescription>
          </DialogHeader>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder='{ "stubs": [ … ], "host": "127.0.0.1", "port": 8787, … }'
            spellCheck={false}
            className="h-56 w-full resize-none rounded-md border bg-card p-2 font-mono text-[11px] focus:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus"
          />
          {importError && <Callout tone="error" size="sm">{importError}</Callout>}
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setImportOpen(false)}>
              {m('cancel')}
            </Button>
            <Button type="button" size="sm" onClick={doImport} disabled={!importText.trim()}>
              {m('import')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <McpSetupDialog open={mcpSetupOpen} onClose={() => setMcpSetupOpen(false)} />
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(open) => { if (!open) setPendingDelete(null); }}
        title={m('deleteTitle')}
        description={m('deleteDesc', { name: pendingDelete?.name || m('unnamed') })}
        confirmLabel={m('delete')}
        destructive
        onConfirm={() => { if (pendingDelete) deleteStub(pendingDelete.id); setPendingDelete(null); }}
      />
    </div>
  );
}

// Small hover-action icon button used in the stub list rows.
function IconBtn({
  children, onClick, label, title, disabled,
}: {
  children: React.ReactNode;
  onClick: (e: React.MouseEvent) => void;
  label: string;
  title: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title}
      className={cn(
        'rounded p-1 text-fg-mute transition-colors',
        disabled ? 'cursor-default opacity-30' : 'hover:bg-bg-2 hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}
