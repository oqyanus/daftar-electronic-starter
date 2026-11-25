export type NotebookPageStyle = 'ruled' | 'ruled-narrow' | 'ruled-wide' | 'grid' | 'dotted' | 'english-two-line' | 'english-three-line' | 'plain';
export type NotebookPaperSize = 'a4' | 'a5' | 'letter';

export type FormulaDomain = 'ریاضی' | 'فیزیک' | 'شیمی' | 'مهندسی' | 'آمار' | 'مالی' | 'سایر';
export type FormulaEntry = {
  id: string;
  title: string;
  domain: FormulaDomain;
  expression: string;
  description?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Notebook = {
  id: string;
  title: string;
  subject: string;
  color: string;
  /** Writing-paper pattern selected when this notebook is created. Older notebooks default to ruled. */
  pageStyle?: NotebookPageStyle;
  /** Physical page size selected for screen layout, printing, and document export. Older notebooks default to A4. */
  paperSize?: NotebookPaperSize;
  createdAt: string;
  updatedAt: string;
  lastPageId?: string;
  deletedAt?: string;
};

export type InkPoint = { x: number; y: number; pressure?: number; /** Milliseconds from the start of the stroke; optional for legacy pages. */ t?: number };
export type InkStroke = { id: string; color: string; width: number; points: InkPoint[] };
export type PageImage = { id: string; name: string; mimeType: string; dataUrl: string; widthPercent?: number };

export type NotebookPage = {
  id: string;
  notebookId: string;
  pageNumber: number;
  title: string;
  content: string;
  richHtml?: string;
  createdAt: string;
  updatedAt: string;
  syncState: 'local-only' | 'pending' | 'synced';
  subject?: string;
  teacher?: string;
  pageDate?: string;
  comment?: string;
  fontSize?: number;
  textColor?: string;
  inkStrokes?: InkStroke[];
  images?: PageImage[];
  transcriptionText?: string;
  /** Language used for digital-ink recognition, if available. */
  transcriptionLanguage?: 'fa' | 'en-US';
  /** Engine metadata is stored separately from the original vector ink. */
  transcriptionEngine?: string;
  transcriptionUpdatedAt?: string;
  transcriptionCandidates?: string[];
  /** Marks pages created automatically when text overflows an A4 page. */
  autoContinuation?: boolean;
  /** Last caret offset in the page text. */
  cursorPosition?: number;
  deletedAt?: string;
};

export type TrashRecord = {
  id: string;
  kind: 'notebook' | 'page';
  title: string;
  deletedAt: string;
  payload: Notebook | { notebook: Notebook; pages: NotebookPage[] } | NotebookPage;
};

export type LocalDocument = {
  format: 'daftar-electronic-backup';
  version: 4;
  exportedAt: string;
  preferences?: { calendar: 'persian' | 'gregorian' | 'islamic'; inkLanguage?: 'fa' | 'en-US'; inkWritingPercent?: number; homeTheme?: 'lavender' | 'mint' | 'rose' | 'sky' | 'sand' | 'custom'; homeBackgroundColor?: string; paperColor?: string; savedAt: string };
  notebooks: Notebook[];
  pages: NotebookPage[];
  formulas: FormulaEntry[];
};

// Import accepts legacy v2 backups; exports always use the current v3 format.
export type ImportableLocalDocument = Omit<LocalDocument, 'version' | 'formulas'> & { version: 2 | 3 | 4; formulas?: FormulaEntry[] };
