/**
 * Normalization helpers for ISBNs, book titles, authors, dates, and Goodreads shelf slugs.
 */

export function cleanGoodreadsExcelFormula(value: string | null | undefined): string {
  if (!value) return '';
  let v = String(value).trim();
  // Goodreads exports ISBNs as ="9780123456789" or =""
  if (v.startsWith('="') && v.endsWith('"')) {
    v = v.slice(2, -1);
  } else if (v.startsWith('=')) {
    v = v.slice(1);
  }
  return v.replace(/^["']+|["']+$/g, '').trim();
}

export function normalizeIsbn(raw: string | null | undefined): string {
  const cleaned = cleanGoodreadsExcelFormula(raw)
    .toUpperCase()
    .replace(/[^0-9X]/g, '');
  if (cleaned.length === 10 || cleaned.length === 13) {
    return cleaned;
  }
  return '';
}

export function isbn10To13(isbn10: string): string {
  const clean = normalizeIsbn(isbn10);
  if (clean.length !== 10) return '';
  const body = '978' + clean.slice(0, 9);
  if (!/^\d{12}$/.test(body)) return '';
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(body[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return body + String(check);
}

export function isbn13To10(isbn13: string): string {
  const clean = normalizeIsbn(isbn13);
  if (clean.length !== 13 || !clean.startsWith('978')) return '';
  const body = clean.slice(3, 12);
  if (!/^\d{9}$/.test(body)) return '';
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(body[i]) * (10 - i);
  }
  const rem = (11 - (sum % 11)) % 11;
  const check = rem === 10 ? 'X' : String(rem);
  return body + check;
}

export function normalizeText(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripSubtitle(title: string): string {
  if (!title) return '';
  // Remove subtitle after ':', ' - ', or trailing parenthetical series info
  const withoutParens = title.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s*\[[^\]]*\]\s*/g, ' ');
  const colonIdx = withoutParens.indexOf(':');
  const base = colonIdx > 2 ? withoutParens.slice(0, colonIdx) : withoutParens;
  return normalizeText(base);
}

export function normalizeAuthorTokens(author: string | null | undefined): string[] {
  if (!author) return [];
  // Handle "Last, First" -> "First Last"
  const reordered = author.includes(',')
    ? author
        .split(',')
        .map((p) => p.trim())
        .reverse()
        .join(' ')
    : author;
  return normalizeText(reordered)
    .split(' ')
    .filter((token) => token.length > 1);
}

export function authorsMatch(authorA: string, authorB: string): boolean {
  const aNorm = normalizeText(authorA);
  const bNorm = normalizeText(authorB);
  if (!aNorm || !bNorm) return false;
  if (aNorm === bNorm) return true;

  const tokensA = normalizeAuthorTokens(authorA);
  const tokensB = normalizeAuthorTokens(authorB);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const setB = new Set(tokensB);
  const overlap = tokensA.filter((t) => setB.has(t));
  const minLen = Math.min(tokensA.length, tokensB.length);

  // Full match on the shorter name, or strong overlap including surname
  if (overlap.length >= minLen) return true;
  const lastA = tokensA[tokensA.length - 1];
  const lastB = tokensB[tokensB.length - 1];
  if (lastA === lastB && overlap.length >= 1 && (tokensA.length === 1 || tokensB.length === 1 || overlap.length >= 2)) {
    return true;
  }
  return false;
}

export function formatGoodreadsDate(input: number | string | Date | null | undefined): string {
  if (input === null || input === undefined || input === '') return '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const ymd = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (ymd) {
      return `${ymd[1]}/${ymd[2].padStart(2, '0')}/${ymd[3].padStart(2, '0')}`;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) return '';
    input = parsed;
  }
  const d = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(d.getTime())) return '';
  const year = d.getFullYear();
  if (year < 1900 || year > 2100) return '';
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}/${month}/${day}`;
}

export function extractYear(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const m = String(dateStr).match(/\b(1[5-9]\d{2}|20\d{2}|2100)\b/);
  return m ? m[1] : '';
}

export function slugifyGoodreadsShelf(shelf: string): string {
  return shelf
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function toAuthorLastFirst(author: string, authorSortKey?: string): string {
  if (authorSortKey && authorSortKey.includes(',')) {
    return authorSortKey.trim();
  }
  const trimmed = author.trim();
  if (!trimmed) return '';
  if (trimmed.includes(',')) return trimmed;
  const parts = trimmed.split(/\s+/);
  if (parts.length <= 1) return trimmed;
  const last = parts[parts.length - 1];
  const rest = parts.slice(0, -1).join(' ');
  return `${last}, ${rest}`;
}
