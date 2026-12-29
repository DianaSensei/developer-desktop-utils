import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { ColorPicker } from '@/components/ui/color-picker';
import { IconButton } from '@/components/ui/icon-button';
import { Segmented } from '@/components/ui/segmented';
import { CopyButton } from '@/components/ui/copy-button';
import { ArrowLeftRight, Download, Upload, X, QrCode as QrCodeIcon, ScanLine, ExternalLink, ClipboardPaste } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import QRCode from 'qrcode';
import { type PluginSdk, usePluginSdkFor, usePluginState } from '@/platform';
import { useHandedText } from '@/hooks/useHandedText';
import { hasHandedText, subscribeHandoff } from '@/lib/toolHandoff';
import { useQuickPaste, useQuickPasteHint } from '@/hooks/useQuickPaste';
import { useTauriFileDrop } from '@/hooks/useTauriFileDrop';
import { useImagePaste } from '@/hooks/useImagePaste';
import { useInputHistory } from '@/hooks/useInputHistory';
import { copyImageToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { isTauri } from '@/lib/platform';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/QRCodeTool.messages';
import { ButtonGroup } from '@/components/ui/button-group';
import { IconTurn } from '@/components/ui/icon-motion';
import { ToggleChip } from '@/components/ui/toggle-chip';
import { ToolToolbar } from '@/components/ui/tool-layout';
import { ToolForm } from '@/components/ui/tool-section';
import { EmptyState } from '@/components/ui/empty-state';

type FrameStyle = 'none' | 'border' | 'scan-bottom' | 'scan-top';
type LogoPreset = 'none' | 'scan-me' | '📱' | '🔗' | '📶' | 'custom';

// Internal canvas size (2× for retina); displayed at half size via CSS
const CANVAS_SIZE = 560;
const FRAME_PAD   = 40;
const LABEL_H     = 84;
const QUIET_ZONE  = 4; // modules of quiet zone around QR

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y,     x + w, y + r,     r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x,     y + h, x,     y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x,     y,     x + r, y,         r);
  ctx.closePath();
}

// Returns the bounding box (in canvas px) that the logo+background will occupy
function getLogoBounds(
  ctx: CanvasRenderingContext2D,
  preset: LogoPreset,
  customImage: HTMLImageElement | null,
  cx: number,
  cy: number,
): { x: number; y: number; w: number; h: number } {
  const PAD = 18;
  let w = 0, h = 0;

  if (preset === 'scan-me') {
    const fontSize = CANVAS_SIZE * 0.054;
    ctx.font = `bold ${fontSize}px sans-serif`;
    const textW = Math.max(ctx.measureText('SCAN').width, ctx.measureText('ME').width);
    const textH = fontSize * 2 + fontSize * 0.3;
    w = textW + PAD * 2;
    h = textH + PAD * 2;
  } else if (preset === 'custom' && customImage) {
    const maxSide = CANVAS_SIZE * 0.22;
    const iw = customImage.naturalWidth  || customImage.width;
    const ih = customImage.naturalHeight || customImage.height;
    const scale = Math.min(maxSide / iw, maxSide / ih);
    w = iw * scale + PAD * 2;
    h = ih * scale + PAD * 2;
  } else if (preset !== 'none') {
    // emoji
    const fontSize = CANVAS_SIZE * 0.13;
    w = h = fontSize + PAD * 2;
  }

  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

interface RenderOpts {
  text: string;
  darkColor: string;
  lightColor: string;
  transparent: boolean;
  frame: FrameStyle;
  logo: LogoPreset;
  customImage: HTMLImageElement | null;
}

async function renderToCanvas(opts: RenderOpts): Promise<HTMLCanvasElement | null> {
  if (!opts.text.trim()) return null;

  const hasLogo     = opts.logo !== 'none';
  const hasBorder   = opts.frame !== 'none';
  const labelBottom = opts.frame === 'scan-bottom';
  const labelTop    = opts.frame === 'scan-top';
  const framePad    = hasBorder ? FRAME_PAD : 0;
  const topH        = labelTop    ? LABEL_H : 0;
  const botH        = labelBottom ? LABEL_H : 0;

  // ── Step 1: get raw QR module matrix ──────────────────────────────────────
  const qr = QRCode.create(opts.text, {
    errorCorrectionLevel: hasLogo ? 'H' : 'M',
  });
  const moduleCount = qr.modules.size;
  const totalModules = moduleCount + QUIET_ZONE * 2;
  const modulePx = Math.floor(CANVAS_SIZE / totalModules);
  const qrPx = modulePx * totalModules; // actual rendered QR area

  // ── Step 2: build output canvas ───────────────────────────────────────────
  const totalW = qrPx + framePad * 2;
  const totalH = qrPx + framePad * 2 + topH + botH;

  const canvas = document.createElement('canvas');
  canvas.width  = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;

  // `bgColor` backs the logo zone so a logo stays legible even on a transparent QR.
  // When transparent, leave the canvas unpainted so light modules are see-through.
  const bgColor = opts.transparent ? '#FFFFFF' : opts.lightColor;
  if (!opts.transparent) {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, totalW, totalH);
  }

  // ── Step 3: measure logo zone ─────────────────────────────────────────────
  const qrOriginX = framePad;
  const qrOriginY = topH + framePad;
  const cx = qrOriginX + qrPx / 2;
  const cy = qrOriginY + qrPx / 2;

  let drawBox  = { x: 0, y: 0, w: 0, h: 0 }; // white bg / logo draw area
  let skipBox  = { x: 0, y: 0, w: 0, h: 0 }; // module skip area (slightly larger)
  const SKIP_MARGIN = modulePx;               // 1 extra module on every side

  if (hasLogo) {
    drawBox = getLogoBounds(ctx, opts.logo, opts.customImage, cx, cy);
    skipBox = {
      x: drawBox.x - SKIP_MARGIN,
      y: drawBox.y - SKIP_MARGIN,
      w: drawBox.w + SKIP_MARGIN * 2,
      h: drawBox.h + SKIP_MARGIN * 2,
    };
  }

  // ── Step 4: draw QR modules, skipping any inside the (larger) skip zone ───
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (!qr.modules.data[row * moduleCount + col]) continue;

      const px = qrOriginX + (col + QUIET_ZONE) * modulePx;
      const py = qrOriginY + (row + QUIET_ZONE) * modulePx;

      if (hasLogo) {
        const mcx = px + modulePx / 2;
        const mcy = py + modulePx / 2;
        if (
          mcx >= skipBox.x && mcx <= skipBox.x + skipBox.w &&
          mcy >= skipBox.y && mcy <= skipBox.y + skipBox.h
        ) continue;
      }

      ctx.fillStyle = opts.darkColor;
      ctx.fillRect(px, py, modulePx, modulePx);
    }
  }

  // ── Step 5: draw logo clipped to its box ──────────────────────────────────
  if (hasLogo) {
    const PAD    = 18;
    const RADIUS = 20;
    const { x: bx, y: by, w: bw, h: bh } = drawBox;

    // White rounded background filling the skip zone (covers any gap between draw/skip boxes)
    ctx.fillStyle = bgColor;
    roundedRect(ctx, skipBox.x, skipBox.y, skipBox.w, skipBox.h, RADIUS + SKIP_MARGIN);
    ctx.fill();

    // Clip subsequent drawing to the exact logo draw box
    ctx.save();
    roundedRect(ctx, bx, by, bw, bh, RADIUS);
    ctx.clip();

    // White inside clip (clean base)
    ctx.fillStyle = bgColor;
    ctx.fillRect(bx, by, bw, bh);

    if (opts.logo === 'scan-me') {
      const fontSize = CANVAS_SIZE * 0.054;
      const lineGap  = fontSize * 0.3;
      ctx.font         = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle    = opts.darkColor;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('SCAN', cx, by + PAD);
      ctx.fillText('ME',   cx, by + PAD + fontSize + lineGap);

    } else if (opts.logo === 'custom' && opts.customImage) {
      const maxSide = CANVAS_SIZE * 0.22;
      const iw = opts.customImage.naturalWidth  || opts.customImage.width;
      const ih = opts.customImage.naturalHeight || opts.customImage.height;
      const scale = Math.min(maxSide / iw, maxSide / ih);
      ctx.drawImage(opts.customImage, cx - (iw * scale) / 2, cy - (ih * scale) / 2, iw * scale, ih * scale);

    } else {
      // emoji — draw at a size guaranteed to fit inside the clipped box
      const availSize = Math.min(bw, bh) - PAD * 2;
      ctx.font         = `${availSize}px serif`;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.logo, cx, cy);
    }

    ctx.restore();
  }

  // ── Step 6: frame border ──────────────────────────────────────────────────
  if (hasBorder) {
    ctx.strokeStyle = opts.darkColor;
    ctx.lineWidth   = 4;
    ctx.strokeRect(framePad / 2, topH + framePad / 2, qrPx + framePad, qrPx + framePad);
  }

  // ── Step 7: label bands ───────────────────────────────────────────────────
  const drawLabel = (y: number) => {
    ctx.fillStyle    = opts.darkColor;
    ctx.fillRect(0, y, totalW, LABEL_H);
    ctx.fillStyle    = '#FFFFFF';
    ctx.font         = `bold ${CANVAS_SIZE * 0.048}px sans-serif`;
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SCAN ME', totalW / 2, y + LABEL_H / 2);
  };
  if (labelTop)    drawLabel(0);
  if (labelBottom) drawLabel(totalH - LABEL_H);

  return canvas;
}

// ── File & clipboard helpers ──────────────────────────────────────────────────

async function downloadPng(sdk: PluginSdk, canvas: HTMLCanvasElement) {
  const dataUrl = canvas.toDataURL('image/png');
  if (isTauri) {
    const path = await sdk.files.pickSave({
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
      defaultPath: 'qrcode.png',
    });
    if (!path) return;
    const base64 = dataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes  = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    await sdk.files.writeBytes(path, bytes);
  } else {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'qrcode.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}

async function pickImageFile(sdk: PluginSdk): Promise<{ dataUrl: string; img: HTMLImageElement } | null> {
  let dataUrl = '';
  if (isTauri) {
    const picked = await sdk.files.pickOpen({
      filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    });
    const selected = picked?.[0];
    if (!selected) return null;
    const bytes  = await sdk.files.readBytes(selected);
    const base64 = btoa(String.fromCharCode(...bytes));
    const ext    = selected.split('.').pop()?.toLowerCase() ?? 'png';
    dataUrl = `data:image/${ext};base64,${base64}`;
  } else {
    dataUrl = await new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) { resolve(''); return; }
        const reader = new FileReader();
        reader.onload = (e) => resolve((e.target?.result as string) ?? '');
        reader.readAsDataURL(file);
      };
      input.click();
    });
  }
  if (!dataUrl) return null;
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = dataUrl; });
  return { dataUrl, img };
}

// ── UI constants ──────────────────────────────────────────────────────────────

const FRAME_OPTIONS: Array<{ value: FrameStyle; label: string }> = [
  { value: 'none',        label: 'None'        },
  { value: 'border',      label: 'Border'      },
  { value: 'scan-bottom', label: 'Label below' },
  { value: 'scan-top',    label: 'Label above' },
];

const LOGO_PRESETS: Array<{ value: LogoPreset; display: string }> = [
  { value: 'none',    display: '∅'       },
  { value: 'scan-me', display: 'SCAN\nME'},
  { value: '📱',      display: '📱'      },
  { value: '🔗',      display: '🔗'      },
  { value: '📶',      display: '📶'      },
];

// ── Component ─────────────────────────────────────────────────────────────────

function QrGenerator() {
  const m = useMessages(MESSAGES);
  const quickPasteHint = useQuickPasteHint();
  const sdk = usePluginSdkFor('qrcode');
  const [text,        setText]        = usePluginState(sdk, 'qrcode:text',        '', { legacyKey: 'devtool:qrcode:text' });
  const [darkColor,   setDarkColor]   = usePluginState(sdk, 'qrcode:dark',        '#000000', { legacyKey: 'devtool:qrcode:dark' });
  const [lightColor,  setLightColor]  = usePluginState(sdk, 'qrcode:light',       '#FFFFFF', { legacyKey: 'devtool:qrcode:light' });
  const [transparent, setTransparent] = usePluginState(sdk, 'qrcode:transparent', false, { legacyKey: 'devtool:qrcode:transparent' });
  const [frame,       setFrame]       = usePluginState<FrameStyle>(sdk, 'qrcode:frame', 'none', { legacyKey: 'devtool:qrcode:frame' });
  const [logo,        setLogo]        = usePluginState<LogoPreset>(sdk, 'qrcode:logo',  'none', { legacyKey: 'devtool:qrcode:logo' });

  const [customImageUrl, setCustomImageUrl] = useState('');
  const customImageRef = useRef<HTMLImageElement | null>(null);

  const [dataUrl, setDataUrl] = useState('');
  const [error,   setError]   = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useQuickPaste(setText);
  useHandedText('qrcode', (text) => setText(text.trim()));
  useInputHistory(text, setText);

  useEffect(() => {
    let cancelled = false;
    renderToCanvas({ text, darkColor, lightColor, transparent, frame, logo, customImage: customImageRef.current })
      .then((c) => {
        if (cancelled) return;
        if (!c) { setDataUrl(''); setError(''); canvasRef.current = null; return; }
        canvasRef.current = c;
        setDataUrl(c.toDataURL('image/png'));
        setError('');
      })
      .catch(() => { if (!cancelled) { setError(m('generateFailed')); setDataUrl(''); } });
    return () => { cancelled = true; };
  }, [text, darkColor, lightColor, transparent, frame, logo, customImageUrl]);

  const [colorSwaps, setColorSwaps] = useState(0);

  const handleUpload = async () => {
    try {
      const result = await pickImageFile(sdk);
      if (!result) return;
      customImageRef.current = result.img;
      setCustomImageUrl(result.dataUrl);
      setLogo('custom');
      setError('');
    } catch { setError(m('loadImageFailed')); }
  };

  const clearCustomImage = () => {
    customImageRef.current = null;
    setCustomImageUrl('');
    setLogo('none');
  };

  const copyImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return false;
    try {
      const blob = await new Promise<Blob>((res, rej) =>
        canvas.toBlob((b) => (b ? res(b) : rej()), 'image/png')
      );
      await copyImageToClipboard(blob);
      return true;
    } catch { setError(m('imageClipboardUnsupported')); return false; }
  };

  const chip = (active: boolean) =>
    cn('rounded-lg border text-xs font-medium transition-colors cursor-pointer select-none',
      active
        ? 'border-acc/30 bg-acc/10 text-acc-ink'
        : 'border-line bg-bg hover:border-acc/60 hover:bg-bg-2/50');

  return (
    <div className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:items-start">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={m('inputPlaceholder', { hint: quickPasteHint })}
            className="h-ctl-lg"
          />
        </div>

        <div className="rounded-lg border divide-y text-sm">
          {/* Frame */}
          <div className="flex items-center gap-3 px-3 py-2.5">
            <span className="w-12 shrink-0 text-xs text-fg-mute font-medium">{m('frame')}</span>
            <div className="flex gap-1.5 flex-wrap">
              {FRAME_OPTIONS.map((f) => (
                <button key={f.value} type="button" onClick={() => setFrame(f.value)} aria-pressed={frame === f.value}
                  className={cn(chip(frame === f.value), 'px-2.5 py-1')}>
                  {m(`frame.${f.value}` as 'frame.none')}
                </button>
              ))}
            </div>
          </div>

          {/* Logo */}
          <div className="flex items-center gap-3 px-3 py-2.5">
            <span className="w-12 shrink-0 text-xs text-fg-mute font-medium">{m('logo')}</span>
            <div className="flex gap-1.5 flex-wrap items-center">
              {LOGO_PRESETS.map((l) => (
                <button key={l.value} type="button" aria-pressed={logo === l.value}
                  onClick={() => { setLogo(l.value); if (l.value !== 'custom') { customImageRef.current = null; setCustomImageUrl(''); } }}
                  className={cn(chip(logo === l.value), 'px-2 py-1 leading-tight')}
                  style={{ minWidth: 38 }}>
                  {l.display.includes('\n')
                    ? <span className="flex flex-col items-center leading-none gap-px">
                        {l.display.split('\n').map((line, i) => <span key={i}>{line}</span>)}
                      </span>
                    : l.display}
                </button>
              ))}
              {customImageUrl
                ? <div className={cn(chip(logo === 'custom'), 'flex items-center gap-1 px-1.5 py-1')}>
                    <img src={customImageUrl} alt="logo" className="h-5 w-5 object-contain rounded" />
                    <button
                      type="button"
                      onClick={clearCustomImage}
                      aria-label={m('removeLogo')}
                      title={m('removeLogo')}
                      className="rounded text-fg-mute transition-colors hover:text-fg focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                : <button type="button" onClick={handleUpload} className={cn(chip(false), 'flex items-center gap-1 px-2 py-1')}>
                    <Upload className="h-3 w-3" />
                    {m('upload')}
                  </button>
              }
            </div>
          </div>

          {/* Color */}
          <div className="flex items-center gap-3 px-3 py-2.5">
            <span className="w-12 shrink-0 text-xs text-fg-mute font-medium">{m('color')}</span>
            <div className="flex items-center gap-3 flex-wrap">
              {/* The two colors read as one pair, with the swap between them. */}
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-1.5" title={m('foreground')}>
                  <ColorPicker value={darkColor} onChange={setDarkColor} title={m('foreground')} />
                  <span className="text-xs text-fg-mute font-mono">{darkColor.toUpperCase()}</span>
                </div>
                <IconButton
                  size="xs"
                  disabled={transparent}
                  onClick={() => { setColorSwaps((n) => n + 1); setDarkColor(lightColor); setLightColor(darkColor); }}
                  title={m('swapColors')}
                  aria-label={m('swapColors')}
                >
                  <IconTurn icon={ArrowLeftRight} turns={colorSwaps} by={180} className="h-3.5 w-3.5" />
                </IconButton>
                <div className={cn('flex items-center gap-1.5', transparent && 'opacity-40')} title={m('background')}>
                  <ColorPicker
                    value={lightColor}
                    disabled={transparent}
                    onChange={(c) => { setLightColor(c); setTransparent(false); }}
                    title={m('background')}
                  />
                  <span className="text-xs text-fg-mute font-mono">
                    {transparent ? m('transparent') : lightColor.toUpperCase()}
                  </span>
                </div>
              </div>
              <ToggleChip pressed={transparent} onPressedChange={setTransparent}>
                {m('transparentBg')}
              </ToggleChip>
            </div>
          </div>
        </div>

        {error && <Callout tone="error" size="sm">{error}</Callout>}
      </div>

      {/* Preview keeps its place before there is a code, so typing the first
          character does not move the options. */}
      <div className="space-y-3">
        <div className="flex min-h-[330px] items-center justify-center rounded-lg border border-line bg-card p-6">
          {dataUrl
            ? <img src={dataUrl} alt={m('qrAlt')} className="w-[280px] max-w-full" />
            : <EmptyState icon={QrCodeIcon} title={m('previewEmpty')} />}
        </div>
        <ButtonGroup className="flex" aria-label={m('exportLabel')}>
          <CopyButton copyAction={copyImage} disabled={!dataUrl} variant="default" size="default" label={m('copyImage')} copiedLabel={m('copied')} title={m('copyImage')} iconClassName="h-4 w-4 [&_svg]:text-current" className="flex-1" />
          <Button onClick={() => canvasRef.current && downloadPng(sdk, canvasRef.current)} disabled={!dataUrl} variant="outline" title={m('downloadPng')} aria-label={m('downloadPng')} className="gap-1.5">
            <Download className="h-4 w-4" />
            PNG
          </Button>
        </ButtonGroup>
      </div>
    </div>
  );
}

// ── QR Reader (decode content from an image) ───────────────────────────────────

async function decodeQrFromImage(img: HTMLImageElement): Promise<string | null> {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, w, h);
  const jsQR = (await import('jsqr')).default;
  const code = jsQR(data, width, height);
  return code?.data ?? null;
}

function QrReader() {
  const m = useMessages(MESSAGES);
  const quickPasteHint = useQuickPasteHint();
  const sdk = usePluginSdkFor('qrcode');
  const [imageUrl, setImageUrl] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Monotonic token so a slow decode of an earlier image can't overwrite the
  // result of a newer one (rapid paste/drop/upload).
  const runId = useRef(0);

  const run = async (img: HTMLImageElement, dataUrl: string) => {
    const id = ++runId.current;
    setLoading(true); setError(''); setResult(''); setImageUrl(dataUrl);
    try {
      const text = await decodeQrFromImage(img);
      if (id !== runId.current) return;
      if (text) setResult(text);
      else setError(m('noQrFound'));
    } catch {
      if (id !== runId.current) return;
      setError(m('readImageFailed'));
    } finally {
      if (id === runId.current) setLoading(false);
    }
  };

  const handleUpload = async () => {
    try {
      const r = await pickImageFile(sdk);
      if (!r) return;
      await run(r.img, r.dataUrl);
    } catch {
      setError(m('loadImageFailedDot'));
    }
  };

  // Decode a QR from an image pasted via clipboard (⌘V or the Paste button).
  const loadFromDataUrl = (dataUrl: string) => {
    const img = new Image();
    img.onload = () => run(img, dataUrl);
    img.onerror = () => setError(m('loadImageFailedDot'));
    img.src = dataUrl;
  };
  useImagePaste(loadFromDataUrl);

  // OS file drop (Finder / Explorer) under Tauri: read the dropped path into a
  // data URL via the backend, then decode it like any other image.
  const loadFromPath = async (path: string) => {
    try {
      const file = await sdk.native.invoke<{ mime: string; dataUrl: string }>('read_file_data_url', { path });
      if (!file.mime.startsWith('image/')) { setError(m('notAnImage')); return; }
      loadFromDataUrl(file.dataUrl);
    } catch {
      setError(m('dropReadFailed'));
    }
  };
  const { dropRef, dragging } = useTauriFileDrop<HTMLDivElement>((paths) => {
    if (paths[0]) void loadFromPath(paths[0]);
  });

  const pasteFromClipboard = async () => {
    const { readImageFromClipboard } = await import('@/lib/clipboard');
    const dataUrl = await readImageFromClipboard();
    if (dataUrl) loadFromDataUrl(dataUrl);
    else setError(m('noClipboardImage'));
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => run(img, dataUrl);
      img.onerror = () => setError(m('loadImageFailedDot'));
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const isUrl = /^https?:\/\//i.test(result.trim());
  const openLink = async () => {
    const url = result.trim();
    if (isTauri) {
      await sdk.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  };

  return (
    <div className="space-y-4">
      <div
        ref={dropRef}
        onClick={handleUpload}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors',
          dragging ? 'border-acc bg-acc/5' : 'hover:border-acc/60 hover:bg-bg-2/40',
        )}
      >
        {loading
          ? <Spinner size="lg" className="text-fg-mute" />
          : <Upload className="h-6 w-6 text-fg-mute" />}
        <p className="text-sm font-medium">{m('dropHint')}</p>
        <p className="text-xs text-fg-mute">{m('formats')}</p>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); void pasteFromClipboard(); }}
          className="mt-1 inline-flex items-center gap-1.5 rounded-md border border-line bg-bg px-2.5 py-1 text-xs font-medium text-fg-mute transition-colors hover:bg-bg-2/50 hover:text-fg"
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          {m('pasteFromClipboard', { hint: quickPasteHint })}
        </button>
      </div>

      {error && <Callout tone="error" size="sm">{error}</Callout>}

      {imageUrl && (
        <div className="flex justify-center rounded-lg border bg-bg p-6 shadow-sm">
          <img src={imageUrl} alt={m('uploadedAlt')} className="w-[200px] max-w-full object-contain" />
        </div>
      )}

      {result && (
        <div className="space-y-2">
          <span className="text-xs font-medium text-fg-mute">{m('decodedContent')}</span>
          <Textarea value={result} readOnly className="min-h-[80px] resize-y font-mono text-sm" />
          <div className="flex gap-2">
            <CopyButton value={() => result} label={m('copyContent')} variant="default" size="default" className="flex-1" iconClassName="h-4 w-4" />
            {isUrl && (
              <Button onClick={openLink} variant="outline" className="flex-1">
                <ExternalLink className="h-4 w-4 mr-2" />
                {m('openLink')}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Root: Generate / Read toggle ────────────────────────────────────────────────

type QrMode = 'generate' | 'read';

export function QRCodeTool() {
  const m = useMessages(MESSAGES);
  const sdk = usePluginSdkFor('qrcode');
  const [mode, setMode] = usePluginState<QrMode>(sdk, 'qrcode:mode', 'generate', { legacyKey: 'devtool:qrcode:mode' });
  // Text from ⌘K is for the generator; the reader has no input for it.
  useEffect(() => {
    const show = () => { if (hasHandedText('qrcode')) setMode('generate'); };
    show();
    return subscribeHandoff(show);
  }, [setMode]);

  return (
    <div className="flex h-full flex-col">
      <ToolToolbar>
        <Segmented
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'generate', label: m('generate'), icon: QrCodeIcon },
            { value: 'read', label: m('read'), icon: ScanLine },
          ]}
          aria-label={m('modeLabel')}
        />
      </ToolToolbar>
      <ToolForm>
        {mode === 'generate' ? <QrGenerator /> : <QrReader />}
      </ToolForm>
    </div>
  );
}
