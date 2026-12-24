// The MCP panel of Settings, one click away in the tools people reach over MCP
// most (API Client → More, Mock Server → MCP).

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useMessages } from '@/contexts/LocaleContext';
import { isTauri } from '@/lib/platform';
import { McpPanel } from './McpPanel';
import MESSAGES from './McpPanel.messages';

export function McpSetupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const m = useMessages(MESSAGES);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>MCP</DialogTitle>
        </DialogHeader>
        <div className="max-h-[70vh] overflow-y-auto px-6 pb-6">
          {isTauri ? <McpPanel /> : <p className="text-sm text-fg-mute">{m('desktopOnly')}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
