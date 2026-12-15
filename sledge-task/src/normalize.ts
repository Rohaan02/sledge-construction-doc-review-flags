const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export interface ParsedDate { iso: string; ambiguous: boolean }

const valid = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Parses ISO, US numeric (MM/DD/YYYY), "March 3, 2026" and "3-Mar-26". Returns null if nothing valid is found. */
export function parseDate(s: string | null): ParsedDate | null {
  if (!s) return null;
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return valid(y, mo, d) ? { iso: iso(y, mo, d), ambiguous: false } : null;
  }
  m = s.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\b/);
  if (m) {
    const a = +m[1], b = +m[2];
    let y = +m[3];
    if (y < 100) y += 2000;
    // Default to US order. If the first part cannot be a month, the writer used DD/MM.
    let mo = a, d = b, ambiguous = a <= 12 && b <= 12 && a !== b;
    if (a > 12 && b <= 12) { mo = b; d = a; ambiguous = false; }
    return valid(y, mo, d) ? { iso: iso(y, mo, d), ambiguous } : null;
  }
  m = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/);
  if (m) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (mi >= 0 && valid(+m[3], mi + 1, +m[2])) return { iso: iso(+m[3], mi + 1, +m[2]), ambiguous: false };
  }
  m = s.match(/\b(\d{1,2})[- ]([A-Za-z]{3,9})[- ,]+(\d{2,4})\b/);
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    if (mi >= 0 && valid(y, mi + 1, +m[1])) return { iso: iso(y, mi + 1, +m[1]), ambiguous: false };
  }
  return null;
}

/** "$12,450.00", "USD 3,100.50", "(1,200.00)" and "-50" all parse; returns cents-rounded number or null. */
export function parseMoney(s: string | null): number | null {
  if (!s) return null;
  const m = s.match(/(\(|-)?\s*(?:USD|US\$|\$)?\s*(\d[\d,]*(?:\.\d+)?)\s*(\))?/i);
  if (!m) return null;
  const n = parseFloat(m[2].replace(/,/g, ''));
  if (Number.isNaN(n)) return null;
  return Math.round((m[1] || m[3] ? -n : n) * 100) / 100;
}

export function parsePercent(s: string | null): number | null {
  const m = s?.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? parseFloat(m[1]) : null;
}

const SUFFIXES = new Set(['llc', 'inc', 'incorporated', 'co', 'corp', 'corporation', 'ltd', 'company', 'lp', 'llp']);

/** Lowercase, strip punctuation and legal suffixes: "Apex Electrical, LLC" -> "apex electrical". */
export function normalizeVendor(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !SUFFIXES.has(t))
    .join(' ');
}

export const compactVendor = (name: string) => normalizeVendor(name).replace(/\s/g, '');

export const normalizeId = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
