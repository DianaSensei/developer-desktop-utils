import { useSyncExternalStore } from 'react';
import { ExtensionInstallDialog } from '@/components/ExtensionInstallDialog';
import { clearSelfUpdateRequest, getSelfUpdateRequest, subscribeSelfUpdate } from '@/platform/selfUpdate';

/**
 * Shows the install dialog when a plugin asks to update itself
 * (`sdk.updates.install()`): same preview, consent and restart as
 * Settings → Extensions.
 */
export function SelfUpdateHost() {
  const request = useSyncExternalStore(subscribeSelfUpdate, getSelfUpdateRequest, getSelfUpdateRequest);
  if (!request) return null;
  return (
    <ExtensionInstallDialog
      key={request.urls.join('|')}
      urls={request.urls}
      marketId={request.marketId}
      open
      onOpenChange={(open) => {
        if (!open) clearSelfUpdateRequest();
      }}
    />
  );
}
