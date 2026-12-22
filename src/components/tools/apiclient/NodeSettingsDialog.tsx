// Settings dialog for a collection or folder — edits the inherited pre/post
// request scripts and the inherited auth that apply to every request nested
// inside it (Bruno-style collection/folder settings).

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Tabs } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
import { JavaScriptEditor } from '@/design-system';
import { AuthEditor } from './AuthEditor';
import { KeyValueEditor } from './KeyValueEditor';
import { scriptApiExtensions } from './scriptCompletion';
import { scriptCallsNetwork } from './collectionScripts';
import { PRE_REQUEST_SNIPPETS, POST_RESPONSE_SNIPPETS, appendSnippet } from './scriptSnippets';
import { SnippetMenu } from './SnippetMenu';
import { type Auth, type KeyValue, type RequestScript, type VarMap, newAuth } from './types';
import { t } from './i18n';

export interface NodeSettingsTarget {
  collectionId: string;
  nodeId: string | null;   // null = the collection itself
  name: string;
  kind: 'Collection' | 'Folder';
  script: RequestScript;
  auth: Auth;
  headers: KeyValue[];
  // Collection variables; a folder has none.
  variables?: KeyValue[];
}

interface Props {
  target: NodeSettingsTarget;
  onSave: (collectionId: string, nodeId: string | null, script: RequestScript) => void;
  onSaveAuth: (collectionId: string, nodeId: string | null, auth: Auth) => void;
  onSaveHeaders: (collectionId: string, nodeId: string | null, headers: KeyValue[]) => void;
  onSaveVariables: (collectionId: string, variables: KeyValue[]) => void;
  onClose: () => void;
  vars?: VarMap;
}

type NodeTab = 'auth' | 'scripts' | 'variables' | 'headers';
type ScriptPhase = 'req' | 'res';

export function NodeSettingsDialog({ target, onSave, onSaveAuth, onSaveHeaders, onSaveVariables, onClose, vars }: Props) {
  const [tab, setTab] = useState<NodeTab>('auth');
  const [phase, setPhase] = useState<ScriptPhase>('req');
  const [script, setScript] = useState<RequestScript>(target.script);
  const [auth, setAuth] = useState<Auth>(target.auth ?? newAuth());
  const [headers, setHeaders] = useState<KeyValue[]>(target.headers);

  const [variables, setVariables] = useState<KeyValue[]>(target.variables ?? []);
  const dot = (on: boolean) => (on ? <span className="inline-block h-1.5 w-1.5 rounded-full bg-ok" /> : undefined);

  const save = () => {
    onSave(target.collectionId, target.nodeId, script);
    onSaveAuth(target.collectionId, target.nodeId, auth);
    onSaveHeaders(target.collectionId, target.nodeId, headers);
    // Only when edited: a running script can change these while the dialog is open.
    if (variables !== target.variables && target.variables) onSaveVariables(target.collectionId, variables);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" scrollable>
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle>
            {t('node.settingsTitle', { kind: t(target.kind === 'Collection' ? 'node.collection' : 'node.folder') })} <span className="font-normal text-fg-mute">{target.name}</span>
          </DialogTitle>
        </DialogHeader>

        {/* The shared Tabs strip, not a hand-rolled trio of underline buttons
            — same control the request and response panels use, so a
            collection's tabs behave (and collapse into ») like every other
            tab strip in the tool. */}
        <Tabs
          tabs={[
            { id: 'auth', label: t('req.tab.auth'), badge: dot(auth.type !== 'none') },
            { id: 'scripts', label: t('node.scripts'), badge: dot(!!(script.req.trim() || script.res.trim())) },
            ...(target.variables ? [{ id: 'variables', label: t('node.variables'), badge: dot(variables.some((v) => v.key)) }] : []),
            { id: 'headers', label: t('headers'), badge: dot(headers.some((h) => h.enabled && h.key)) },
          ]}
          active={tab}
          onSelect={(id) => setTab(id as NodeTab)}
          className="px-4"
        />

        {tab === 'scripts' ? (
          // One full-height editor with a phase switch, like the request's Scripts tab.
          <ScriptPane
            kind={target.kind}
            phase={phase}
            onPhaseChange={setPhase}
            script={script}
            onScriptChange={setScript}
          />
        ) : tab === 'auth' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-[11px] text-fg-mute">
              Requests set to “Inherit auth from parent” use this {target.kind.toLowerCase()}’s authorization.
            </p>
            <AuthEditor auth={auth} onChange={setAuth} allowInherit={false} vars={vars} />
          </div>
        ) : tab === 'variables' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-[11px] text-fg-mute">{t('node.variablesDesc', { name: '{{name}}' })}</p>
            <KeyValueEditor rows={variables} onChange={setVariables} nameLabel={t('env.variable')} keyPlaceholder={t('env.variable')} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-[11px] text-fg-mute">
              Added to every request inside this {target.kind.toLowerCase()}. A request's own header
              with the same name overrides it.
            </p>
            <KeyValueEditor rows={headers} onChange={setHeaders} vars={vars} />
          </div>
        )}

        <div className="flex justify-end gap-2 border-t px-4 py-3">
          <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button onClick={save}>{t('save')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Declared outside the dialog: a component defined during render gets a new
// identity on each keystroke, rebuilding CodeMirror on every character.
function ScriptPane({ kind, phase, onPhaseChange, script, onScriptChange }: {
  kind: NodeSettingsTarget['kind'];
  phase: ScriptPhase;
  onPhaseChange: (p: ScriptPhase) => void;
  script: RequestScript;
  onScriptChange: (fn: (s: RequestScript) => RequestScript) => void;
}) {
  const isReq = phase === 'req';
  const value = isReq ? script.req : script.res;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
      <div className="flex items-center justify-between gap-2">
        <Segmented
          value={phase}
          onValueChange={onPhaseChange}
          size="sm"
          aria-label={t('req.scriptPhase')}
          options={[{ value: 'req', label: t('req.preRequest') }, { value: 'res', label: t('req.postResponse') }]}
        />
        <SnippetMenu
          snippets={isReq ? PRE_REQUEST_SNIPPETS : POST_RESPONSE_SNIPPETS}
          onInsert={(sn) => onScriptChange((v) => (isReq
            ? { ...v, req: appendSnippet(v.req, sn) }
            : { ...v, res: appendSnippet(v.res, sn) }))}
        />
      </div>
      <Label className="text-[11px] font-normal text-fg-mute">
        {t('node.runsFor', { kind: t(kind === 'Collection' ? 'node.collection' : 'node.folder').toLowerCase() })}
        {isReq ? t('node.beforeSend') : t('node.afterResponse')}
      </Label>
      <div className="flex h-72 flex-col">
        <JavaScriptEditor
          key={phase}
          value={value}
          onChange={(v) => onScriptChange((s) => (isReq ? { ...s, req: v } : { ...s, res: v }))}
          placeholder={isReq ? "pm.environment.set('timestamp', Date.now());" : "console.log('done', pm.response.code);"}
          extraExtensions={scriptApiExtensions}
        />
      </div>
      {scriptCallsNetwork(value) && (
        <Callout tone="warning" size="sm">
          {t('req.networkNotice')}
        </Callout>
      )}
    </div>
  );
}
