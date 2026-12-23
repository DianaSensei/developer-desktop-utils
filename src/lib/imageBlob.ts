import { useEffect, useMemo, useState } from 'react';

/**
 * Turning untrusted text (a pasted base64 string, an HTTP response's
 * Content-Type and body) into something an <img> can show.
 *
 * The bytes go into a Blob and the <img> gets a `blob:` URL that this module
 * creates. No part of the input string is ever written into the `src`
 * attribute, so a crafted Content-Type or data: URL cannot change what the
 * attribute says (CodeQL js/xss-through-dom). The webview CSP already allows
 * `img-src blob:`.
 */

const IMAGE_MIME = /^image\/[a-z0-9][a-z0-9.+-]*$/;
const BASE64 = /^[A-Za-z0-9+/_-]*={0,2}$/;

/** The lower-cased `type/subtype` of a Content-Type if it names an image. */
export function imageMimeOf(contentType: string | null | undefined): string | null {
  const t = (contentType ?? '').split(';')[0].trim().toLowerCase();
  return IMAGE_MIME.test(t) ? t : null;
}

/** Decodes standard or URL-safe base64 (whitespace ignored); null if invalid. */
export function base64ToBytes(base64: string): Uint8Array | null {
  const clean = base64.replace(/\s+/g, '');
  if (!clean || !BASE64.test(clean)) return null;
  let bin: string;
  try {
    bin = atob(clean.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.codePointAt(i) ?? 0;
  return out;
}

/** An image Blob from base64 bytes, or null when the base64 is invalid. */
export function base64ToImageBlob(base64: string, mime: string): Blob | null {
  const bytes = base64ToBytes(base64);
  return bytes ? new Blob([bytes as BlobPart], { type: mime }) : null;
}

/**
 * An image Blob from a `data:image/...` URL (base64 or percent-encoded, e.g.
 * an inline SVG). Null for any other MIME type or a malformed URL.
 */
export function dataUrlToImageBlob(dataUrl: string): Blob | null {
  const match = /^data:([^,]*),([\s\S]*)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const params = match[1].split(';');
  const mime = imageMimeOf(params[0]);
  if (!mime) return null;
  const isBase64 = params.slice(1).some((p) => p.trim().toLowerCase() === 'base64');
  if (isBase64) return base64ToImageBlob(match[2], mime);
  try {
    return new Blob([decodeURIComponent(match[2])], { type: mime });
  } catch {
    return null;
  }
}

/**
 * A `blob:` URL for `blob`, revoked when the blob changes or the component
 * unmounts. Null until the URL exists and whenever `blob` is null.
 */
export function useObjectUrl(blob: Blob | null): string | null {
  const [entry, setEntry] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob || typeof URL.createObjectURL !== 'function') return undefined;
    const url = URL.createObjectURL(blob);
    setEntry({ blob, url });
    return () => {
      URL.revokeObjectURL(url);
      setEntry((cur) => (cur?.url === url ? null : cur));
    };
  }, [blob]);
  // A URL made for an earlier blob is never handed out for the current one.
  return entry && entry.blob === blob ? entry.url : null;
}

/** `useObjectUrl` for a base64 image body; `invalid` when it does not decode. */
export function useBase64ImageUrl(
  base64: string | null | undefined,
  mime: string,
): { url: string | null; blob: Blob | null; invalid: boolean } {
  const blob = useMemo(() => (base64 ? base64ToImageBlob(base64, mime) : null), [base64, mime]);
  const url = useObjectUrl(blob);
  return { url, blob, invalid: !!base64 && !blob };
}
