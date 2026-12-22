// What went wrong with saved data while the app started, said once the window
// is up: the secret vault could not be opened, or the settings file was
// damaged. Startup itself never stops for either (main.tsx).

import { useState } from 'react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useMessages } from '@/contexts/LocaleContext';
import { flushPersistentStore, settingsRecovery } from '@/lib/persistentStore';
import { resetVault, vaultStartupError, vaultStatus } from '@/platform';
import MESSAGES from './StartupProblems.messages';

/** Tools read the vault when they mount, so they start over with it. */
async function reload() {
  await flushPersistentStore();
  window.location.reload();
}

export function VaultProblemDialog({ error, onClose }: { error: string; onClose: () => void }) {
  const m = useMessages(MESSAGES);
  const [shown, setShown] = useState(error);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const retry = async () => {
    setBusy(true);
    try {
      const status = await vaultStatus();
      if (!status || status.readable) await reload();
      else setShown(status.error ?? error);
    } catch (e) {
      setShown(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (confirming) {
    return (
      <ConfirmDialog
        open
        onOpenChange={setConfirming}
        title={m('resetTitle')}
        description={m('resetBody')}
        confirmLabel={m('resetConfirm')}
        onConfirm={async () => {
          await resetVault();
          await reload();
        }}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{m('vaultTitle')}</DialogTitle>
          <DialogDescription>{m('vaultBody')}</DialogDescription>
        </DialogHeader>
        <Callout tone="warning" size="sm">{shown}</Callout>
        <p className="text-xs text-fg-mute">{m('vaultHint')}</p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setConfirming(true)} disabled={busy}>{m('newVault')}</Button>
          <Button variant="outline" onClick={onClose} disabled={busy}>{m('later')}</Button>
          <Button autoFocus onClick={() => void retry()} disabled={busy}>{m('retry')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsRecoveryDialog({ lost, onClose }: { lost: boolean; onClose: () => void }) {
  const m = useMessages(MESSAGES);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{m('settingsTitle')}</DialogTitle>
          <DialogDescription>{m(lost ? 'settingsLost' : 'settingsBackup')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onClose}>{m('ok')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function StartupProblems() {
  const [recovery, setRecovery] = useState(settingsRecovery);
  const [vaultError, setVaultError] = useState(vaultStartupError);

  // One at a time, the settings file first.
  if (recovery) return <SettingsRecoveryDialog lost={recovery === 'lost'} onClose={() => setRecovery(null)} />;
  if (vaultError) return <VaultProblemDialog error={vaultError} onClose={() => setVaultError(null)} />;
  return null;
}
