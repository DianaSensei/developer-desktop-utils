// Import, in one place as in Postman: choose a file, or paste a cURL command or
// the text of a file. See importFile.ts for how the format is recognised.

import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { TextEditor } from '@/design-system';
import { pickCollectionFile } from '@/lib/fileio';
import { usePluginSdkFor } from '@/platform';
import { hasSessionCredentials, looksLikeCmdFormat, parseCurl } from './curl';
import { type Imported, looksLikeCurl, readImport } from './importFile';
import { t } from './i18n';

export function ImportDialog({ open, onClose, onImported }: {
  open: boolean; onClose: () => void; onImported: (result: Imported) => void;
}) {
  const sdk = usePluginSdkFor('api-client');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const editorWrapRef = useRef<HTMLDivElement>(null);

  // Heads-up as the user pastes, before Import is pressed. A partial paste that
  // doesn't parse yet is not an error worth showing.
  const isCurl = looksLikeCurl(text);
  const cmdFormat = useMemo(() => isCurl && looksLikeCmdFormat(text), [isCurl, text]);
  const hasCreds = useMemo(() => {
    if (!isCurl) return false;
    try { return hasSessionCredentials(parseCurl(text)); } catch { return false; }
  }, [isCurl, text]);

  // CodeSurface has no autoFocus prop: focus its content once the dialog has
  // mounted it, so pasting works at once.
  useEffect(() => {
    if (!open) return;
    setError(null);
    editorWrapRef.current?.querySelector<HTMLElement>('.cm-content')?.focus();
  }, [open]);

  const run = async (source: string, name?: string) => {
    setError(null);
    try {
      const result = await readImport(source, name);
      setText('');
      onClose();
      onImported(result);
    } catch (e) {
      setError((e as Error).message || t('import.failed'));
    }
  };

  const chooseFile = async () => {
    setError(null);
    try {
      const file = await pickCollectionFile(sdk);
      if (file) await run(file.text, file.name);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" scrollable>
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle>{t('import')}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={chooseFile} className="gap-1.5">
              <FileUp className="h-3.5 w-3.5" /> {t('import.chooseFile')}
            </Button>
            <p className="min-w-0 flex-1 text-xs text-fg-mute">{t('import.formats')}</p>
          </div>
          <p className="text-xs text-fg-mute">{t('import.orPaste')}</p>
          <div ref={editorWrapRef}>
            <TextEditor
              value={text}
              onChange={setText}
              placeholder={"curl -X POST https://api.example.com/login \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"user\":\"me\"}'"}
              className="min-h-[180px]"
            />
          </div>
          {cmdFormat && (
            <Callout tone="info" size="sm" title={t('curl.cmdTitle')}>
              {t('curl.cmdA')}{' '}
              <code className="rounded bg-bg-2 px-1">^</code>{' '}{t('curl.cmdB')}{' '}
              <strong className="text-fg">Copy → Copy as cURL (bash)</strong> {t('curl.cmdC')}
            </Callout>
          )}
          {hasCreds && (
            <Callout tone="info" size="sm" title={t('curl.credTitle')}>
              {t('curl.credBody')}
            </Callout>
          )}
          {error && <Callout tone="error" size="sm">{error}</Callout>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>{t('cancel')}</Button>
            <Button size="sm" onClick={() => run(text)} disabled={!text.trim()}>{t('import')}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
