// Everything about MCP in one place: the switch, the AI apps to connect, what
// each tool allows, and the latest calls. Settings → MCP shows it, and so does
// the dialog behind the MCP buttons of the API Client and Mock Server.

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { CopyButton } from '@/components/ui/copy-button';
import { Segmented } from '@/components/ui/segmented';
import { SettingGroup, SettingRow } from '@/components/ui/setting-row';
import { StatusChip, type StatusChipTone } from '@/components/ui/status-chip';
import { Switch } from '@/components/ui/switch';
import { useFeatures } from '@/contexts/FeatureContext';
import { useCurrentLocale, useMessages } from '@/contexts/LocaleContext';
import { useMcpAccess, useMcpEnabled, type McpAccess } from '@/hooks/useMcpAccess';
import { mcpToolRows, type McpToolRow } from '@/lib/mcpToolRows';
import { pluginBridges } from '@/platform';
import MESSAGES from './McpPanel.messages';

type M = ReturnType<typeof useMessages<typeof MESSAGES>>;

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return (await import('@tauri-apps/api/core')).invoke<T>(command, args);
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function McpPanel() {
  const m = useMessages(MESSAGES);
  const { enabled, setEnabled } = useMcpEnabled();
  return (
    <div className="space-y-5">
      <SettingGroup>
        <SettingRow
          title={m('masterTitle')}
          description={m(enabled ? 'masterOn' : 'masterOff')}
          control={<Switch checked={enabled} onCheckedChange={setEnabled} aria-label={m('masterTitle')} />}
        />
      </SettingGroup>
      <Clients m={m} />
      {enabled && <Access m={m} />}
      <RecentCalls m={m} />
    </div>
  );
}

// ─── AI apps ────────────────────────────────────────────────────────────────

/** `ClientStatus` in src-tauri/src/mcp_clients.rs. */
interface AiClient {
  id: string;
  name: string;
  file: string;
  state: 'missing' | 'none' | 'connected' | 'outdated' | 'unreadable';
}

function Clients({ m }: { m: M }) {
  const [clients, setClients] = useState<AiClient[] | null>(null);
  const [serverPath, setServerPath] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, path] = await Promise.all([call<AiClient[]>('mcp_clients'), call<string>('mcp_sidecar_path')]);
      setClients(list);
      setServerPath(path);
    } catch (e) {
      setClients([]);
      if (!message(e).includes('dev build')) setNotice({ tone: 'error', text: message(e) });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const change = async (client: AiClient, command: 'mcp_client_connect' | 'mcp_client_disconnect') => {
    setBusy(client.id);
    setNotice(null);
    try {
      await call(command, { id: client.id });
      setNotice({ tone: 'success', text: m(command === 'mcp_client_connect' ? 'clientDone' : 'clientRemoved', { name: client.name }) });
    } catch (e) {
      setNotice({ tone: 'error', text: message(e) });
    }
    await load();
    setBusy(null);
  };

  if (clients === null) return null;
  const found = clients.filter((c) => c.state !== 'missing');
  const missing = clients.filter((c) => c.state === 'missing').map((c) => c.name);

  return (
    <div className="space-y-2">
      <SettingGroup title={m('clientsTitle')}>
        {found.map((c) => (
          <SettingRow
            key={c.id}
            title={c.name}
            description={
              c.state === 'outdated' ? m('clientOutdated')
                : c.state === 'unreadable' ? m('clientUnreadable', { file: c.file })
                  : c.state === 'none' ? <span className="break-all">{m('clientFile', { file: c.file })}</span> : undefined
            }
            control={
              c.state === 'connected' ? (
                <>
                  <StatusChip tone="ok">{m('connected')}</StatusChip>
                  <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void change(c, 'mcp_client_disconnect')} aria-label={`${m('disconnect')} ${c.name}`}>
                    {m('disconnect')}
                  </Button>
                </>
              ) : c.state === 'unreadable' ? undefined : (
                <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void change(c, 'mcp_client_connect')} aria-label={`${m('connect')} ${c.name}`}>
                  {m(c.state === 'outdated' ? 'reconnect' : 'connect')}
                </Button>
              )
            }
          />
        ))}
        {found.length === 0 && serverPath && <SettingRow title={m('clientsNone')} />}
        {serverPath ? (
          <ByHand m={m} path={serverPath} startOpen={!found.length || found.some((c) => c.state === 'unreadable')} />
        ) : (
          <SettingRow title={m('otherTitle')} description={m('devBuild')} />
        )}
      </SettingGroup>
      {notice && <Callout tone={notice.tone} size="sm">{notice.text}</Callout>}
      {missing.length > 0 && <p className="px-0.5 text-[11px] text-fg-mute">{m('clientsMissing', { names: missing.join(', ') })}</p>}
    </div>
  );
}

/** For an app that is not listed, so closed while the buttons above will do. */
function ByHand({ m, path, startOpen }: { m: M; path: string; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  // `--scope user`: without it Claude Code adds the server to the folder the
  // command is run in, and to no other.
  const command = `claude mcp add devtool --scope user -- "${path}"`;
  const json = JSON.stringify({ mcpServers: { devtool: { command: path, args: [] } } }, null, 2);
  return (
    <SettingRow
      title={m('otherTitle')}
      description={m('otherHint')}
      control={
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {m(open ? 'otherHide' : 'otherShow')}
        </Button>
      }
      preview={open && (
        <div className="space-y-2.5">
          {([['otherCommand', command], ['otherJson', json]] as const).map(([label, text]) => (
            <div key={label}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-mute">{m(label)}</span>
                <CopyButton value={text} aria-label={m(label)} />
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-line bg-bg-2 px-3 py-2 font-mono text-[11px]">{text}</pre>
            </div>
          ))}
        </div>
      )}
    />
  );
}

// ─── Access per tool ────────────────────────────────────────────────────────

const CAN: Record<string, keyof typeof MESSAGES> = {
  'api-client': 'can_api_client',
  'mock-server': 'can_mock_server',
  base64: 'can_base64',
  jwt: 'can_jwt',
  json: 'can_json',
  'data-converter': 'can_data_converter',
  'unix-time': 'can_unix_time',
  network: 'can_network',
};

const LEVELS: McpAccess[] = ['off', 'read', 'full'];

/** These change nothing, so "read only" and "full" would be the same. */
const READ_ONLY_TOOLS = new Set(['base64', 'jwt', 'json', 'data-converter', 'unix-time', 'network']);

function Access({ m }: { m: M }) {
  const { accessOf, setAccess } = useMcpAccess();
  const { isFeatureEnabled } = useFeatures();
  const plugins = useSyncExternalStore(pluginBridges.subscribe, pluginBridges.snapshot);

  const describe = ({ id, plugin }: McpToolRow) => {
    if (!plugin) return m(CAN[id]);
    if (accessOf(id) === 'off') return m('can_plugin');
    if (!isFeatureEnabled(id)) return m('pluginHidden');
    const state = plugins.get(id);
    return m(state === 'needs-update' ? 'needsUpdate' : state === 'failed' ? 'pluginFailed' : 'can_plugin');
  };

  return (
    <div className="space-y-2">
      <SettingGroup title={m('accessTitle')}>
        {mcpToolRows().map((row) => (
          <SettingRow
            key={row.id}
            title={row.label}
            description={describe(row)}
            control={
              READ_ONLY_TOOLS.has(row.id) ? (
                <Switch
                  checked={accessOf(row.id) !== 'off'}
                  onCheckedChange={(on) => setAccess(row.id, on ? 'full' : 'off')}
                  aria-label={m('accessOf', { name: row.label })}
                />
              ) : (
                <Segmented
                  tone="quiet"
                  size="sm"
                  value={accessOf(row.id)}
                  onValueChange={(access) => setAccess(row.id, access)}
                  options={LEVELS.map((value) => ({ value, label: m(value) }))}
                  aria-label={m('accessOf', { name: row.label })}
                />
              )
            }
          />
        ))}
      </SettingGroup>
      <p className="px-0.5 text-[11px] text-fg-mute">{m('accessHint')}</p>
    </div>
  );
}

// ─── Recent calls ───────────────────────────────────────────────────────────

/** `Activity` in src-tauri/src/mcp_bridge.rs. */
interface McpCall {
  at: number;
  client: string;
  tool: string;
  outcome: 'ok' | 'error' | 'refused' | 'cancelled';
  ms: number;
}

const SHOWN = 6;
const TONE: Record<McpCall['outcome'], StatusChipTone> = { ok: 'ok', error: 'bad', refused: 'warn', cancelled: 'warn' };

function RecentCalls({ m }: { m: M }) {
  const locale = useCurrentLocale();
  const [calls, setCalls] = useState<McpCall[]>([]);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let gone = false;
    let unlisten: (() => void) | undefined;
    const load = () => void call<McpCall[]>('mcp_activity').then((list) => { if (!gone) setCalls(list); }, () => {});
    load();
    void import('@tauri-apps/api/event')
      .then(({ listen }) => listen('mcp:activity', load))
      .then((stop) => { if (gone) stop(); else unlisten = stop; })
      .catch((e: unknown) => console.error('[mcp] recent calls will not refresh by themselves', e));
    return () => { gone = true; unlisten?.(); };
  }, []);

  return (
    <SettingGroup title={m('activityTitle')}>
      {calls.length === 0 && <p className="px-3.5 py-3 text-xs text-fg-mute">{m('activityEmpty')}</p>}
      {(all ? calls : calls.slice(0, SHOWN)).map((c, i) => (
        <div key={`${c.at}-${i}`} className="flex items-center gap-3 border-b border-line-soft px-3.5 py-2 text-xs last:border-b-0">
          <span className="shrink-0 tabular-nums text-fg-mute">
            {new Date(c.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
          <span className="min-w-0 flex-1 truncate font-mono">{c.tool}</span>
          <span className="hidden min-w-0 truncate text-fg-mute sm:block">{c.client}</span>
          <span className="shrink-0 tabular-nums text-fg-mute">{c.ms} ms</span>
          <StatusChip tone={TONE[c.outcome]}>{m(c.outcome)}</StatusChip>
        </div>
      ))}
      {!all && calls.length > SHOWN && (
        <Button variant="ghost" size="sm" className="m-1" onClick={() => setAll(true)}>{m('activityMore', { n: calls.length })}</Button>
      )}
    </SettingGroup>
  );
}
