import { describe, expect, it } from 'vitest';
import { base64ToBytes, dataUrlToImageBlob, imageMimeOf } from './imageBlob';

describe('imageMimeOf', () => {
  it('keeps only an image type/subtype', () => {
    expect(imageMimeOf('image/PNG; charset=binary')).toBe('image/png');
    expect(imageMimeOf('image/svg+xml')).toBe('image/svg+xml');
    expect(imageMimeOf('text/html')).toBeNull();
    expect(imageMimeOf('image/png" onerror="x')).toBeNull();
    expect(imageMimeOf(undefined)).toBeNull();
  });
});

describe('base64ToBytes', () => {
  it('decodes standard and url-safe base64, ignoring whitespace', () => {
    expect(Array.from(base64ToBytes('iVBO\nRw==') ?? [])).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(Array.from(base64ToBytes('-_8=') ?? [])).toEqual([0xfb, 0xff]);
  });

  it('rejects anything that is not base64', () => {
    expect(base64ToBytes('')).toBeNull();
    expect(base64ToBytes('abc,<script>')).toBeNull();
    expect(base64ToBytes('javascript:alert(1)')).toBeNull();
  });
});

describe('dataUrlToImageBlob', () => {
  it('accepts base64 and percent-encoded image data URLs', () => {
    const png = dataUrlToImageBlob('data:image/png;base64,iVBORw==');
    expect(png?.type).toBe('image/png');
    expect(png?.size).toBe(4);
    const svg = dataUrlToImageBlob('data:image/svg+xml,%3Csvg%2F%3E');
    expect(svg?.type).toBe('image/svg+xml');
    expect(svg?.size).toBe(6);
  });

  it('rejects non-image types and malformed URLs', () => {
    expect(dataUrlToImageBlob('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(dataUrlToImageBlob('data:image/png;base64,***')).toBeNull();
    expect(dataUrlToImageBlob('data:image/png')).toBeNull();
  });
});
