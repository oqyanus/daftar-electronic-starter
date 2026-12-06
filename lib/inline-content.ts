import type { PageImage } from './types';

export type InlinePart =
  | { type: 'text'; key: string; text: string }
  | { type: 'image'; key: string; image: PageImage };

export const imageToken = (id: string) => `[[[DAFTAR_IMAGE:${id}]]]`;
const tokenPattern = /\[\[\[DAFTAR_IMAGE:([a-zA-Z0-9_-]+)\]\]\]/g;

export function splitInlineContent(content: string, images: PageImage[] = []): InlinePart[] {
  const byId = new Map(images.map((image) => [image.id, image]));
  const used = new Set<string>();
  const parts: InlinePart[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  tokenPattern.lastIndex = 0;
  while ((match = tokenPattern.exec(content)) !== null) {
    if (match.index > lastIndex) parts.push({ type: 'text', key: `text-${lastIndex}`, text: content.slice(lastIndex, match.index) });
    const image = byId.get(match[1]);
    if (image) {
      parts.push({ type: 'image', key: `image-${image.id}`, image });
      used.add(image.id);
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length || parts.length === 0) parts.push({ type: 'text', key: `text-${lastIndex}`, text: content.slice(lastIndex) });

  // Images from v0.2 that were stored separately remain visible at the end.
  for (const image of images) {
    if (!used.has(image.id)) parts.push({ type: 'image', key: `image-${image.id}`, image });
  }
  return parts;
}

export function composeInlineContent(parts: InlinePart[]) {
  return parts.map((part) => part.type === 'text' ? part.text : imageToken(part.image.id)).join('');
}

export function plainTextFromInlineContent(content: string) {
  return content.replace(tokenPattern, ' ').replace(/\s+/g, ' ').trim();
}
