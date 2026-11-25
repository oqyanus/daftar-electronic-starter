import type { InkStroke } from './types';

export type InkRecognitionLanguage = 'fa' | 'en-US';
export type NativeInkPoint = { x: number; y: number; t: number };
export type NativeInkStroke = { points: NativeInkPoint[] };
export type NativeInkRecognitionLine = { writingArea: { width: number; height: number }; strokes: NativeInkStroke[] };
export type NativeInkRecognitionRequest = {
  type: 'recognize-ink';
  requestId: string;
  pageId: string;
  language: InkRecognitionLanguage;
  writingArea: { width: number; height: number };
  preContext?: string;
  /** Handwriting is clustered into single-line regions because ML Kit's writing area models one line. */
  lines: NativeInkRecognitionLine[];
  strokes: NativeInkStroke[];
};
export type NativeInkRecognitionResult = {
  type: 'daap:ink-recognition-result';
  requestId: string;
  pageId: string;
  language: InkRecognitionLanguage;
  text?: string;
  candidates?: string[];
  error?: string;
  engine?: string;
};

export type NativeInkModelState = 'checking' | 'not-downloaded' | 'downloading' | 'ready' | 'error';

export type NativeInkModelStatus = {
  type: 'daap:ink-model-status';
  requestId: string;
  language: InkRecognitionLanguage;
  state: NativeInkModelState;
  error?: string;
};

export type NativeInkBridge = { postMessage: (message: string) => void };

declare global {
  interface Window { DAAPNativeInk?: NativeInkBridge }
}

/**
 * Converts the app's normalized vector strokes to the platform-neutral
 * payload consumed by the Android/iOS ML Kit bridge. Legacy strokes without
 * timestamps receive monotonic synthetic timestamps without mutating source data.
 */
export function createInkRecognitionRequest(args: {
  requestId: string;
  pageId: string;
  language: InkRecognitionLanguage;
  strokes: InkStroke[];
  preContext?: string;
}): NativeInkRecognitionRequest {
  let fallbackTime = 0;
  const strokes = args.strokes
    .map((stroke) => ({
      points: stroke.points.map((point) => {
        const t = Number.isFinite(point.t) ? Math.max(fallbackTime, Number(point.t)) : fallbackTime;
        fallbackTime = t + 16;
        return {
          x: Math.max(0, Math.min(1000, Math.round(point.x))),
          y: Math.max(0, Math.min(1414, Math.round(point.y))),
          t,
        };
      }),
    }))
    .filter((stroke) => stroke.points.length > 0);

  // ML Kit's WritingArea is optimized for one line of writing. Group strokes
  // by their vertical center, preserving the original stroke order within each line.
  const groups: Array<{ firstIndex: number; minY: number; maxY: number; centerY: number; strokes: NativeInkStroke[] }> = [];
  strokes.forEach((stroke, index) => {
    const ys = stroke.points.map((point) => point.y);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const centerY = (minY + maxY) / 2;
    const matching = groups.find((group) => Math.abs(group.centerY - centerY) <= 28);
    if (matching) {
      const oldCount = matching.strokes.length;
      matching.minY = Math.min(matching.minY, minY);
      matching.maxY = Math.max(matching.maxY, maxY);
      matching.centerY = ((matching.centerY * oldCount) + centerY) / (oldCount + 1);
      matching.strokes.push(stroke);
    } else {
      groups.push({ firstIndex: index, minY, maxY, centerY, strokes: [stroke] });
    }
  });
  groups.sort((a, b) => a.firstIndex - b.firstIndex);
  const lines = groups.map((group) => {
    const top = Math.max(0, group.minY - 16);
    const bottom = Math.min(1414, group.maxY + 16);
    const height = Math.max(48, bottom - top);
    return {
      writingArea: { width: 1000, height },
      strokes: group.strokes.map((stroke) => ({
        points: stroke.points.map((point) => ({ ...point, y: Math.max(0, point.y - top) })),
      })),
    };
  });
  return {
    type: 'recognize-ink',
    requestId: args.requestId,
    pageId: args.pageId,
    language: args.language,
    writingArea: { width: 1000, height: 1414 },
    ...(args.preContext?.trim() ? { preContext: args.preContext.trim().slice(-20) } : {}),
    lines,
    strokes,
  };
}

export function validateNativeInkResult(value: unknown): value is NativeInkRecognitionResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<NativeInkRecognitionResult>;
  return result.type === 'daap:ink-recognition-result'
    && typeof result.requestId === 'string'
    && typeof result.pageId === 'string'
    && (result.language === 'fa' || result.language === 'en-US')
    && (result.text === undefined || typeof result.text === 'string')
    && (result.candidates === undefined || (Array.isArray(result.candidates) && result.candidates.every((item) => typeof item === 'string')))
    && (result.error === undefined || typeof result.error === 'string');
}

export function sendInkRecognitionRequest(request: NativeInkRecognitionRequest): boolean {
  if (typeof window === 'undefined' || !window.DAAPNativeInk?.postMessage) return false;
  window.DAAPNativeInk.postMessage(JSON.stringify(request));
  return true;
}

export function validateNativeInkModelStatus(value: unknown): value is NativeInkModelStatus {
  if (!value || typeof value !== 'object') return false;
  const status = value as Partial<NativeInkModelStatus>;
  return status.type === 'daap:ink-model-status'
    && typeof status.requestId === 'string'
    && (status.language === 'fa' || status.language === 'en-US')
    && (status.state === 'checking' || status.state === 'not-downloaded'
      || status.state === 'downloading' || status.state === 'ready' || status.state === 'error')
    && (status.error === undefined || typeof status.error === 'string');
}

function sendInkModelCommand(
  type: 'ink-model-status' | 'download-ink-model',
  requestId: string,
  language: InkRecognitionLanguage
): boolean {
  if (typeof window === 'undefined' || !window.DAAPNativeInk?.postMessage) return false;
  window.DAAPNativeInk.postMessage(JSON.stringify({ type, requestId, language }));
  return true;
}

export function requestInkModelStatus(requestId: string, language: InkRecognitionLanguage): boolean {
  return sendInkModelCommand('ink-model-status', requestId, language);
}

export function downloadInkModel(requestId: string, language: InkRecognitionLanguage): boolean {
  return sendInkModelCommand('download-ink-model', requestId, language);
}
