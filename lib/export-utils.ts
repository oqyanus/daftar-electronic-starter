import type { InkStroke } from './types';

const EMBEDDED_IMAGE_PATTERN = /^data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml);base64,[a-z0-9+/=\s]+$/i;

export function isSafeEmbeddedImageDataUrl(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= 12 * 1024 * 1024
    && EMBEDDED_IMAGE_PATTERN.test(value);
}

function finiteClamp(value: unknown, minimum: number, maximum: number, fallback: number): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(minimum, Math.min(maximum, numeric));
}

export function normalizeExportImageWidth(value: unknown, fallback = 70): number {
  return finiteClamp(value, 15, 100, fallback);
}

export function normalizeExportFontSize(value: unknown, fallback = 14): number {
  return finiteClamp(value, 10, 24, fallback);
}

/** Produce a bounded, XML-safe stroke snapshot even when imported backup data is malformed. */
export function normalizeExportInkStroke(value: InkStroke): InkStroke {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<InkStroke>
    : {};
  const color = typeof source.color === 'string' && /^#[0-9a-f]{6}$/i.test(source.color)
    ? source.color
    : '#172b45';
  const width = finiteClamp(source.width, 0.5, 32, 2);
  const points = Array.isArray(source.points)
    ? source.points.slice(0, 50000).map((rawPoint) => {
        const point = rawPoint && typeof rawPoint === 'object'
          ? rawPoint as { x?: unknown; y?: unknown; pressure?: unknown; t?: unknown }
          : {};
        const normalized: { x: number; y: number; pressure?: number; t?: number } = {
          x: finiteClamp(point.x, 0, 1000, 0),
          y: finiteClamp(point.y, 0, 1414, 0),
        };
        if (typeof point.pressure === 'number' && Number.isFinite(point.pressure)) {
          normalized.pressure = finiteClamp(point.pressure, 0, 1, 0);
        }
        if (typeof point.t === 'number' && Number.isFinite(point.t)) {
          normalized.t = Math.max(0, Math.min(3600000, point.t));
        }
        return normalized;
      })
    : [];
  return {
    id: typeof source.id === 'string' ? source.id.slice(0, 128) : 'export-stroke',
    color,
    width,
    points,
  };
}
