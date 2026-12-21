// The request-engine switch in a request's Settings tab: Standard | Native |
// curl. Picking curl first runs the readiness checks on this machine and only
// switches when nothing failed, so a request can never end up pointed at an
// engine that cannot run.

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Segmented } from '@/components/ui/segmented';
import { Spinner } from '@/components/ui/spinner';
import { SettingGroup, SettingRow } from '@/components/ui/setting-row';
import { getPluginSdk } from '@/platform';
import { checkCurl, type CurlCheckItem, type CurlReport, type Transport } from './nativeTransport';
import { errToString } from './engine';
import { t, type ApiMessageKey } from './i18n';

const ICON: Record<CurlCheckItem['status'], { Icon: typeof Info; cls: string }> = {
  pass: { Icon: CheckCircle2, cls: 'text-ok' },
  warn: { Icon: AlertTriangle, cls: 'text-warn' },
  fail: { Icon: XCircle, cls: 'text-bad' },
  info: { Icon: Info, cls: 'text-fg-mute' },
};

// One line per check: icon, name, then the detail in muted text.
export function CurlReportView({ report }: { report: CurlReport }) {
  const summary = [report.version && `curl ${report.version}`, report.tls].filter(Boolean).join(' · ');
  return (
    <div className="space-y-2 rounded-md border bg-bg-2/30 p-3">
      {summary && <div className="font-mono text-xs text-fg">{summary}</div>}
      <ul className="space-y-1.5">
        {report.checks.map((c) => {
          const { Icon, cls } = ICON[c.status];
          return (
            <li key={c.id} className="flex items-start gap-2 text-xs">
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${cls}`} role="img" aria-label={t(`curl.status.${c.status}` as ApiMessageKey)} />
              <div className="min-w-0">
                <span className="text-fg">{t(`curl.check.${c.id}` as ApiMessageKey)}</span>
                {c.detail && <span className="ml-1.5 break-all font-mono text-[11px] text-fg-mute">{c.detail}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface Props {
  value: Transport;
  onChange: (next: Transport) => void;
}

export function TransportSetting({ value, onChange }: Props) {
  const isTauri = getPluginSdk('api-client').env.isTauri;
  const [report, setReport] = useState<CurlReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCheck = async (): Promise<boolean> => {
    setChecking(true);
    setError(null);
    try {
      const r = await checkCurl();
      setReport(r);
      return r.ok;
    } catch (e) {
      setError(t('curl.checkFailed', { error: errToString(e) }));
      return false;
    } finally {
      setChecking(false);
    }
  };

  const select = async (next: Transport) => {
    if (next === value || checking) return;
    setError(null);
    if (next === 'standard') { onChange(next); return; }
    if (!isTauri) { setError(t('req.engineDesktopOnly')); return; }
    if (next === 'curl') {
      if (await runCheck()) onChange('curl');
      return;
    }
    onChange(next);
  };

  // The checklist is for curl: show it while curl is the engine, or when a
  // check just refused it.
  const showPanel = value === 'curl' || (report !== null && !report.ok);

  return (
    <SettingGroup title={t('req.engineGroup')}>
      <SettingRow
        title={t('req.engine')}
        description={t(`req.engine.${value}Desc` as ApiMessageKey)}
        control={
          <Segmented<Transport>
            size="sm"
            value={value}
            onValueChange={(v) => { void select(v); }}
            aria-label={t('req.engine')}
            options={[
              { value: 'standard', label: t('req.engine.standard') },
              { value: 'native', label: t('req.engine.native') },
              { value: 'curl', label: t('req.engine.curl') },
            ]}
          />
        }
      />
      {(checking || error || showPanel) && (
        <div className="space-y-2 px-3 pb-3" aria-live="polite">
          {checking && <div className="flex items-center gap-2 text-xs text-fg-mute"><Spinner size="sm" /> {t('curl.checking')}</div>}
          {error && <Callout tone="error" size="sm">{error}</Callout>}
          {!checking && report && !report.ok && <Callout tone="error" size="sm">{t('curl.notReady')}</Callout>}
          {!checking && showPanel && report && <CurlReportView report={report} />}
          {!checking && showPanel && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-ok">{report?.ok ? t('curl.ready') : ''}</span>
              <Button variant="outline" size="sm" onClick={() => { void runCheck(); }}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> {report ? t('curl.recheck') : t('curl.check')}
              </Button>
            </div>
          )}
        </div>
      )}
    </SettingGroup>
  );
}
