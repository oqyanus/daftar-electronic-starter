import type { NotebookPaperSize } from './types';

export type NotebookPaperSizeDefinition = {
  id: NotebookPaperSize; title: string; dimensions: string;
  widthMm: number; heightMm: number; docxWidth: number; docxHeight: number;
};

export const NOTEBOOK_PAPER_SIZES: readonly NotebookPaperSizeDefinition[] = [
  { id: 'a4', title: 'A4', dimensions: '۲۱۰ × ۲۹۷ میلی‌متر', widthMm: 210, heightMm: 297, docxWidth: 11906, docxHeight: 16838 },
  { id: 'a5', title: 'A5', dimensions: '۱۴۸ × ۲۱۰ میلی‌متر', widthMm: 148, heightMm: 210, docxWidth: 8391, docxHeight: 11906 },
  { id: 'letter', title: 'Letter', dimensions: '۸٫۵ × ۱۱ اینچ', widthMm: 215.9, heightMm: 279.4, docxWidth: 12240, docxHeight: 15840 },
];

export function isNotebookPaperSize(value: unknown): value is NotebookPaperSize {
  return typeof value === 'string' && NOTEBOOK_PAPER_SIZES.some((item) => item.id === value);
}

export function getNotebookPaperSize(value: unknown): NotebookPaperSizeDefinition {
  return NOTEBOOK_PAPER_SIZES.find((item) => item.id === value) ?? NOTEBOOK_PAPER_SIZES[0];
}
