import type { NotebookPageStyle } from './types';

export type NotebookPageStyleOption = {
  id: NotebookPageStyle;
  title: string;
  description: string;
};

export const NOTEBOOK_PAGE_STYLES: NotebookPageStyleOption[] = [
  { id: 'ruled', title: 'خط‌دار معمولی', description: 'خطوط استاندارد برای یادداشت روزانه' },
  { id: 'ruled-narrow', title: 'خط‌دار باریک', description: 'فاصله کم برای نوشتن ریزتر' },
  { id: 'ruled-wide', title: 'خط‌دار فاصله‌دار', description: 'فاصله بیشتر برای دست‌خط درشت' },
  { id: 'english-two-line', title: 'انگلیسی دوخطی', description: 'خط بالا و خط پایه با فاصله ۱۲٫۷ میلی‌متر؛ مناسب تمرین دست‌نویسی انگلیسی' },
  { id: 'english-three-line', title: 'انگلیسی سه‌خطی', description: 'سه خط راهنما با فاصله‌های ۶٫۳۵ میلی‌متر؛ مناسب حروف بلند، کوتاه و دنباله‌دار' },
  { id: 'grid', title: 'شطرنجی', description: 'مناسب ریاضی، نمودار و رسم شکل' },
  { id: 'dotted', title: 'نقطه‌ای', description: 'مناسب طراحی و یادداشت آزاد' },
  { id: 'plain', title: 'بدون خط', description: 'صفحه سفید و ساده' },
];

const PAGE_STYLE_IDS = new Set<string>(NOTEBOOK_PAGE_STYLES.map((item) => item.id));
export function isNotebookPageStyle(value: unknown): value is NotebookPageStyle {
  return typeof value === 'string' && PAGE_STYLE_IDS.has(value);
}
