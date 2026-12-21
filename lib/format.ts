// Locale-aware number + points formatting (2026-12-21 audit).
//
// Numbers use Western digits in both languages (matching the rest of
// the app's counters) with locale grouping; Arabic points labels
// follow Arabic plural rules instead of one frozen form.

export type AppLanguage = 'en' | 'ar';

/** Grouped number with Western digits, e.g. 10,000 in both languages. */
export function formatNumber(n: number, language: AppLanguage): string {
  try {
    return n.toLocaleString(language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US');
  } catch {
    return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
}

/**
 * "N points" with correct pluralization:
 *  - EN: 1 point / N points
 *  - AR: نقطة (1) / نقطتان (2) / نقاط (3–10) / نقطة (11+)
 */
export function pointsLabel(n: number, language: AppLanguage): string {
  const num = formatNumber(n, language);
  if (language === 'ar') {
    if (n === 1) return 'نقطة واحدة';
    if (n === 2) return 'نقطتان';
    if (n >= 3 && n <= 10) return `${num} نقاط`;
    return `${num} نقطة`;
  }
  return n === 1 ? '1 point' : `${num} points`;
}

/** Locale-aware short date for history/redemption lists. */
export function formatDate(
  date: Date,
  language: AppLanguage,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
): string {
  try {
    return date.toLocaleDateString(
      language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US',
      options
    );
  } catch {
    return date.toDateString();
  }
}
