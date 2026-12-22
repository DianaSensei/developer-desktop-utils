// The method + URL + Send bar. It spans the full width above the request/response
// split (Bruno layout), so both panes sit beneath one shared address bar.

import { Code2, Send, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { methodBg, methodColor } from './method-color';
import { InlineCodeField, type InlineCodeFieldHandle } from '@/design-system';
import { paramsFromUrl } from './request';
import { parseCurl } from './curl';
import { type ApiRequest, HTTP_METHODS } from './types';
import { t } from './i18n';

interface Props {
  request: ApiRequest;
  onChange: (patch: Partial<ApiRequest>) => void;
  onRename: (name: string) => void;
  onSend: () => void;
  onCancel: () => void;
  sending: boolean;
  onGenerateCode: () => void;
  vars: Record<string, string>;
  // Collection and folders the request sits in, shown before its name.
  path: string[];
  onRevealInSidebar: () => void;
  // Lets the parent move focus into the URL field (⌘L) — see ApiClient.tsx.
  urlFieldRef?: React.Ref<InlineCodeFieldHandle>;
}

export function AddressBar({ request, onChange, onRename, onSend, onCancel, sending, onGenerateCode, vars, path, onRevealInSidebar, urlFieldRef }: Props) {
  const pathParamValues: Record<string, string> = {};
  for (const p of request.pathParams) if (p.enabled && p.key) pathParamValues[p.key] = p.value;

  // Typing in the URL keeps the Params table in sync. Ignore echoes where the
  // value is unchanged (e.g. when a params edit rewrote the URL).
  //
  // Pasting a whole `curl ...` command is also handled here: the editor is
  // single-line, so a multi-line command arrives with its `\<newline>`
  // continuations already flattened to spaces by InlineCodeField — restore the space
  // curl.ts itself would have produced before handing it to the parser.
  const handleUrl = (url: string) => {
    if (url === request.url) return;
    const trimmed = url.trim();
    if (/^curl(\s|$)/i.test(trimmed)) {
      try {
        const parsed = parseCurl(trimmed.replace(/\\\s+/g, ' '));
        if (parsed.url.trim()) {
          onChange({
            method: parsed.method,
            url: parsed.url,
            params: paramsFromUrl(parsed.url, []),
            headers: parsed.headers,
            body: parsed.body,
            auth: parsed.auth,
          });
          return;
        }
      } catch {
        // Not a parseable cURL command after all — fall through and treat the
        // paste as a literal URL edit.
      }
    }
    onChange({ url, params: paramsFromUrl(url, request.params) });
  };

  return (
    <div className="px-3 pb-2 pt-1.5">
      {/* Request name — the only other place it's editable is a double-click in
          the sidebar tree, which isn't obvious from inside the request itself.
          Blends into the bar until hovered/focused rather than sitting in its
          own bordered box, so it reads as a title, not a second input field
          stacked on top of the address bar below it. The collection and
          folders before it say which of two same-named requests this is. */}
      <div className="mb-1 flex min-w-0 items-center">
      {path.length > 0 && (
        <button
          type="button"
          onClick={onRevealInSidebar}
          title={`${path.join(' / ')} (${t('addr.revealInSidebar')})`}
          className="h-6 max-w-[50%] shrink-0 truncate rounded-sm px-1.5 text-xs text-fg-mute transition-colors hover:bg-bg-2/50 hover:text-fg"
        >
          {path.join(' / ')}<span className="pl-1.5">/</span>
        </button>
      )}
      <Input
        value={request.name}
        onChange={(e) => onRename(e.target.value)}
        placeholder={t('addr.requestName')}
        aria-label={t('addr.requestName')}
        className="h-6 min-w-0 flex-1 truncate rounded-sm border-0 bg-transparent px-1.5 text-sm font-semibold text-fg shadow-none transition-colors hover:bg-bg-2/50 focus-visible:bg-bg-2/70 focus-visible:ring-[3px] focus-visible:ring-focus"
      />
      </div>
      {/* Standard control height (h-ctl, 34px). */}
      <div className="flex items-center overflow-hidden rounded-lg border border-line bg-bg shadow-sm transition-shadow focus-within:shadow-none focus-within:ring-[3px] focus-within:ring-focus">
        {/* Method selector, tinted by method. text-xs like method labels
            elsewhere; fixed w-[5.5rem] (enough for OPTIONS) so the URL field
            does not shift when the method changes. */}
        <Select value={request.method} onValueChange={(v) => onChange({ method: v as ApiRequest['method'] })}>
          <SelectTrigger
            className={cn(
              'h-ctl w-[5.5rem] shrink-0 gap-0.5 border-0 pl-2.5 pr-1.5 text-xs font-bold uppercase tracking-wide shadow-none focus-visible:ring-0 rounded-r-none [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:opacity-70',
              methodColor(request.method),
              methodBg(request.method),
            )}
          >
            <SelectValue />
          </SelectTrigger>
          {/* min-w-0 drops SelectContent's 8rem floor so the list tracks the
              (now narrower) trigger instead of standing wider than it. */}
          <SelectContent className="min-w-0">
            {HTTP_METHODS.map((m) => (
              <SelectItem key={m} value={m} className="py-1 pl-7 pr-2 text-xs">
                <span className={cn('font-bold uppercase tracking-wide', methodColor(m))}>{m}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Divider between method and URL */}
        <span className="h-5 w-px shrink-0 bg-line" />

        <div className="flex h-ctl min-w-0 flex-1 items-center px-3">
          <InlineCodeField
            ref={urlFieldRef}
            value={request.url}
            onChange={handleUrl}
            vars={vars}
            pathParamValues={pathParamValues}
            onEnter={onSend}
            placeholder="https://api.example.com/users/{{id}}"
          />
        </div>

        {/* Code generator */}
        <IconButton onClick={onGenerateCode} title={t('addr.generateCode')} aria-label={t('addr.generateCode')}>
          <Code2 className="h-4 w-4" />
        </IconButton>

        {/* Send / Cancel — flush with the bar (no margin): at h-ctl-lg the bar
            had room to float this as an inset pill, but at the bar's now-equal
            h-ctl height there's nowhere left for an inset to come from without
            making the button shorter than every other control in the app. The
            bar's own rounded-lg + overflow-hidden already clips this flush
            corner into that curve, so it still reads as one rounded pill. */}
        {sending ? (
          <Button variant="destructive" size="sm" onClick={onCancel} title={t('addr.cancelInFlight')} className="h-ctl gap-1.5 rounded-none press">
            <X className="h-3.5 w-3.5" /> {t('cancel')}
          </Button>
        ) : (
          // sc/scMod: the shortcut printed inline (Send │ ⌘⏎) is how a new user
          // learns it exists — the response pane's splash lists it too, but
          // only until the first response replaces it.
          <Button
            size="sm"
            onClick={onSend}
            disabled={!request.url.trim()}
            title={request.url.trim() ? t('addr.sendTitle') : t('addr.enterUrl')}
            className="h-ctl gap-1.5 rounded-none shadow-sm press"
            sc="⏎"
            scMod
          >
            <Send className="h-3.5 w-3.5" /> {t('addr.send')}
          </Button>
        )}
      </div>
    </div>
  );
}
