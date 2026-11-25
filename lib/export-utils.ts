import type { InkStroke } from './types';

const EMBEDDED_IMAGE_PATTERN = /^data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml);base64,[a-z0-9+/=\s]+$/i;

export function isSafeEmbeddedImageDataUrl(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= 12 * 1024 * 1024
    && EMBEDDED_IMAGE_PATTERN.test(value);
}

export function normalizeExportImageWidth(value: unknown, fallback = 70): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(15, Math.min(100, numeric));
}

export function normalizeExportFontSize(value: unknown, fallback = 14): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(10, Math.min(24, numeric));
}

export function normalizeExportInkStroke(stroke: InkStroke): InkStroke {
  const color = typeof stroke.color === 'string' && /^#[0-9a-f]{6}$/i.test(stroke.color)
    ? stroke.color
    : '#172b45';
  const width = typeof stroke.width === 'number' && Number.isFinite(stroke.width)
    ? Math.max(0.5, Math.min(32, stroke.width))
    : 2;
  const points = Array.isArray(stroke.points)
    ? stroke.points.slice(0, 50000).map((point) => ({
        ...point,
        x: typeof point.x === 'number' && Number.isFinite(point.x) ? Math.max(0, Math.min(1000, point.x)) : 0,
        y: typeof point.y === 'number' && Number.isFinite(point.y) ? Math.max(0, Math.min(1414, point.y)) : 0,
      }))
    : [];
  return { ...stroke, color, width, points };
}
