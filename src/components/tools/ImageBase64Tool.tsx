import { useState, useCallback, useMemo } from 'react';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { Upload, X, AlertCircle, ClipboardPaste } from 'lucide-react';
import { CopyButton } from '@/components/ui/copy-button';
import { Segmented } from '@/components/ui/segmented';
import { DropZone } from '@/components/ui/drop-zone';
import { useImagePaste } from '@/hooks/useImagePaste';
import { copyImageToClipboard, readImageFromClipboard } from '@/lib/clipboard';
import { base64ToBytes, dataUrlToImageBlob, useObjectUrl } from '@/lib/imageBlob';
import { useQuickPasteHint } from '@/hooks/useQuickPaste';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/EncodeHashEncrypt.messages';

type Mode = 'encode' | 'decode';

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(1))} ${sizes[i]}`;
}

// Decodes pasted input into an image Blob; the <img> then gets a blob: URL
// made from those bytes, never the pasted text itself. A data: URL must
// declare an image MIME type (a pasted `data:text/html,...` is rejected);
// bare base64 gets its type from the magic bytes.
function decodeToImageBlob(raw: string): Blob | null {
  const s = raw.trim();
  if (s.startsWith('data:')) return dataUrlToImageBlob(s);
  const bytes = base64ToBytes(s);
  if (!bytes) return null;
  return new Blob([bytes as BlobPart], { type: sniffImageMime(bytes) });
}

function sniffImageMime(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp';
  return 'image/png';
}

export function ImageBase64Tool() {
  const m = useMessages(MESSAGES);
  const quickPasteHint = useQuickPasteHint();
  const sdk = usePluginSdkFor('base64');
  const [mode, setMode] = usePluginState<Mode>(sdk, 'imgbase64:mode', 'encode', { legacyKey: 'devtool:imgbase64:mode' });

  // Encode side
  const [encodeDataUrl, setEncodeDataUrl] = useState<string | null>(null);
  const [encodeFile, setEncodeFile] = useState<File | null>(null);

  // Decode side
  const [decodeInput, setDecodeInput] = usePluginState(sdk, 'imgbase64:input', '', { legacyKey: 'devtool:imgbase64:input' });
  const [decodeError, setDecodeError] = useState(false);

  const processImageFile = useCallback((f: File) => {
    if (!f.type.startsWith('image/')) return;
    setEncodeFile(f);
    const reader = new FileReader();
    reader.onload = (e) => setEncodeDataUrl(e.target?.result as string);
    reader.readAsDataURL(f);
  }, []);

  // Load an image straight from a data URL (clipboard paste, or an OS file drop
  // read through Tauri) and synthesize a File so the size/type info line still
  // renders. `name` is used when known (dropped files); paste falls back to a
  // generic name.
  const loadFromDataUrl = useCallback((dataUrl: string, name?: string) => {
    setEncodeDataUrl(dataUrl);
    fetch(dataUrl)
      .then((r) => r.blob())
      .then((b) => {
        const ext = (b.type.split('/')[1] || 'png').split('+')[0];
        setEncodeFile(new File([b], name ?? `pasted-image.${ext}`, { type: b.type || 'image/png' }));
      })
      .catch(() => setEncodeFile(null));
  }, []);

  // OS file drop (Finder / Explorer) under Tauri: read the dropped path into a
  // data URL via the backend, then load it like any other image.
  const loadFromPath = useCallback(async (path: string) => {
    try {
      const file = await sdk.native.invoke<{ name: string; mime: string; dataUrl: string }>(
        'read_file_data_url',
        { path },
      );
      if (!file.mime.startsWith('image/')) return; // ignore non-images
      loadFromDataUrl(file.dataUrl, file.name);
    } catch {
      /* unreadable / too large — ignore */
    }
  }, [loadFromDataUrl]);

  // ⌘V / Ctrl+V captures an image from the clipboard while on the encode tab.
  useImagePaste(loadFromDataUrl, mode === 'encode' && !encodeDataUrl);

  const pasteFromClipboard = useCallback(async () => {
    const dataUrl = await readImageFromClipboard();
    if (dataUrl) loadFromDataUrl(dataUrl);
  }, [loadFromDataUrl]);

  const clearEncode = () => {
    setEncodeFile(null);
    setEncodeDataUrl(null);
  };

  const base64Only = encodeDataUrl ? encodeDataUrl.split(',')[1] : '';

  const decodeBlob = useMemo(() => (decodeInput.trim() ? decodeToImageBlob(decodeInput) : null), [decodeInput]);
  const decodeUrl = useObjectUrl(decodeBlob);

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-4 space-y-4">

        {/* Mode tabs */}
        <Segmented
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'encode', label: m('imageToBase64') },
            { value: 'decode', label: m('base64ToImage') },
          ]}
          aria-label={m('imageModeLabel')}
        />

        {mode === 'encode' ? (
          <div className="space-y-3">
            {/* Drop zone */}
            {!encodeDataUrl ? (
              <DropZone
                icon={Upload}
                title={m('dropImage')}
                hint={m('dropImageHint')}
                accept="image/*"
                onFiles={(files) => { const f = files[0]; if (f) processImageFile(f); }}
                onPaths={(paths) => { if (paths[0]) void loadFromPath(paths[0]); }}
              >
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); void pasteFromClipboard(); }}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-md border border-line bg-bg px-2.5 py-1 text-xs font-medium text-fg-mute transition-colors hover:bg-bg-2/50 hover:text-fg"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  {m('pasteFromClipboard', { hint: quickPasteHint })}
                </button>
              </DropZone>
            ) : (
              <div className="space-y-3">
                {/* Preview */}
                <div className="relative rounded-lg border bg-bg-2/20 p-3 flex items-center justify-center min-h-[160px]">
                  <img src={encodeDataUrl} alt="preview" className="max-h-48 max-w-full rounded object-contain" />
                  <button
                    type="button"
                    onClick={clearEncode}
                    aria-label={m('removeImage')}
                    title={m('removeImage')}
                    className="absolute top-2 right-2 p-1 rounded-md bg-bg/80 border hover:bg-bg-2 text-fg-mute hover:text-fg transition-colors focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* File info */}
                {encodeFile && (
                  <p className="text-[11px] text-fg-mute">
                    {encodeFile.name} · {formatBytes(encodeFile.size)} · {encodeFile.type}
                  </p>
                )}

                {/* Base64 output */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-fg-mute">{m('rawBase64')}</span>
                    <div className="flex gap-1.5">
                      <CopyButton
                        value={base64Only}
                        label={m('copyRaw')}
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[11px] text-fg-mute hover:text-fg"
                        iconClassName="h-3 w-3"
                      />
                      <CopyButton
                        value={() => encodeDataUrl ?? ''}
                        label={m('copyDataUrl')}
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[11px] text-fg-mute hover:text-fg"
                        iconClassName="h-3 w-3"
                      />
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-bg-2/30 px-3 py-2 max-h-36 overflow-y-auto">
                    <p className="font-mono text-[11px] break-all text-fg/80 leading-relaxed">{base64Only}</p>
                  </div>
                  <p className="text-[11px] text-fg-mute">
                    Base64 length: {base64Only.length.toLocaleString()} chars · ~{formatBytes(Math.ceil(base64Only.length * 0.75))}
                  </p>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Input */}
            <div className="space-y-1.5">
              <span className="text-xs text-fg-mute">{m('pasteBase64')}</span>
              <textarea
                value={decodeInput}
                onChange={(e) => { setDecodeInput(e.target.value); setDecodeError(false); }}
                placeholder={m('base64Placeholder')}
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[11px] leading-relaxed resize-none h-24 outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus placeholder:text-fg-mute/50"
              />
            </div>

            {/* Rendered image */}
            {decodeBlob && (
              <div className="relative rounded-lg border bg-bg-2/20 p-3 flex items-center justify-center min-h-[160px]">
                {decodeUrl && <img
                  key={decodeUrl}
                  src={decodeUrl}
                  alt="decoded"
                  className="max-h-64 max-w-full rounded object-contain"
                  onError={() => setDecodeError(true)}
                  onLoad={() => setDecodeError(false)}
                />}
                {!decodeError && (
                  <CopyButton
                    copyAction={async () => {
                      try {
                        await copyImageToClipboard(decodeBlob);
                        return true;
                      } catch {
                        return false;
                      }
                    }}
                    label={m('copyImage')}
                    variant="ghost"
                    size="sm"
                    className="absolute top-2 right-2 h-ctl bg-bg/80 px-2 text-[11px] text-fg-mute hover:text-fg"
                    iconClassName="h-3 w-3"
                  />
                )}
              </div>
            )}

            {(decodeError || (decodeInput.trim() && decodeBlob == null)) && (
              <div className="flex items-center gap-2 rounded-lg border border-bad/20 bg-bad/8 px-3 py-2">
                <AlertCircle className="h-3.5 w-3.5 text-bad shrink-0" />
                <p className="text-xs text-bad">{m('renderFailed')}</p>
              </div>
            )}

            {!decodeInput.trim() && (
              <p className="text-xs text-fg-mute">{m('imageWillAppear')}</p>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
