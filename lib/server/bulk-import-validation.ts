export type BulkImportPreviewRow = {
  rowNumber: number;
  name: string;
  inputMobile: string;
  phoneNumber: string | null;
  email: string | null;
  status: 'ready' | 'duplicate' | 'invalid';
  issues: string[];
};

export type BulkImportInputRow = {
  name?: unknown;
  mobile?: unknown;
  phone?: unknown;
  email?: unknown;
  rowNumber?: unknown;
};

function toAsciiDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

/** Normalizes Iranian local numbers and validates generic E.164 numbers. */
export function normalizeImportPhone(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = toAsciiDigits(String(value).trim());
  if (!raw || /[^0-9+().\s-]/.test(raw)) return null;
  let compact = raw.replace(/[().\s-]/g, '');
  if (compact.startsWith('00')) compact = '+' + compact.slice(2);

  if (/^09\d{9}$/.test(compact)) return '+98' + compact.slice(1);
  if (/^9\d{9}$/.test(compact)) return '+98' + compact;
  if (/^98\d{10}$/.test(compact)) compact = '+' + compact;
  if (/^\+98\d{10}$/.test(compact)) return compact;
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  return null;
}

function cleanName(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function cleanEmail(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email) return null;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/** Pure validation only. No user records are created by this function. */
export function validateBulkImportRows(input: unknown): BulkImportPreviewRow[] {
  if (!Array.isArray(input)) throw new Error('ساختار ردیف‌های فایل معتبر نیست.');
  if (input.length < 1 || input.length > 1000) {
    throw new Error('فایل باید بین ۱ تا ۱۰۰۰ ردیف داده داشته باشد.');
  }

  const seenPhones = new Set<string>();
  const seenEmails = new Set<string>();
  return input.map((raw, index) => {
    const row = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as BulkImportInputRow
      : {};
    const name = cleanName(row.name);
    const mobile = typeof row.mobile === 'string' || typeof row.mobile === 'number'
      ? toAsciiDigits(String(row.mobile).trim())
      : typeof row.phone === 'string' || typeof row.phone === 'number'
        ? toAsciiDigits(String(row.phone).trim())
        : '';
    const phoneNumber = normalizeImportPhone(mobile);
    const hasEmailValue = row.email !== undefined && row.email !== null && String(row.email).trim() !== '';
    const email = hasEmailValue ? cleanEmail(row.email) : null;
    const issues: string[] = [];

    if (name.length < 2 || name.length > 120) issues.push('نام باید بین ۲ تا ۱۲۰ نویسه باشد.');
    if (!phoneNumber) issues.push('شماره موبایل معتبر نیست؛ شماره ایران را با 09 یا +98 وارد کنید.');
    if (hasEmailValue && !email) issues.push('نشانی ایمیل معتبر نیست.');

    let status: BulkImportPreviewRow['status'] = issues.length ? 'invalid' : 'ready';
    if (status === 'ready' && phoneNumber && seenPhones.has(phoneNumber)) {
      status = 'duplicate';
      issues.push('شماره موبایل در همین فایل تکراری است.');
    }
    if (status === 'ready' && email && seenEmails.has(email)) {
      status = 'duplicate';
      issues.push('ایمیل در همین فایل تکراری است.');
    }
    if (phoneNumber) seenPhones.add(phoneNumber);
    if (email) seenEmails.add(email);

    return {
      rowNumber: typeof row.rowNumber === 'number' && Number.isInteger(row.rowNumber) && row.rowNumber > 1 && row.rowNumber < 1_000_002
        ? row.rowNumber
        : index + 2,
      name,
      inputMobile: mobile.slice(0, 40),
      phoneNumber,
      email,
      status,
      issues,
    };
  });
}
