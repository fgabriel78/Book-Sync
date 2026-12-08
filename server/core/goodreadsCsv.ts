import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import type { GoodreadsBook, GoodreadsCsvRow } from '../../shared/types.js';
import {
  cleanGoodreadsExcelFormula,
  formatGoodreadsDate,
  normalizeIsbn,
  slugifyGoodreadsShelf,
} from './normalize.js';

export const GOODREADS_CSV_HEADERS: ReadonlyArray<keyof GoodreadsCsvRow> = [
  'Book Id',
  'Title',
  'Author',
  'Author l-f',
  'Additional Authors',
  'ISBN',
  'ISBN13',
  'My Rating',
  'Average Rating',
  'Publisher',
  'Binding',
  'Number of Pages',
  'Year Published',
  'Original Publication Year',
  'Date Read',
  'Date Added',
  'Bookshelves',
  'Bookshelves with positions',
  'Exclusive Shelf',
  'My Review',
  'Spoiler',
  'Private Notes',
  'Read Count',
  'Owned Copies',
] as const;

export function parseGoodreadsCsv(csvText: string): GoodreadsBook[] {
  const cleanedText = csvText.replace(/^\uFEFF/, '');
  const records = parse(cleanedText, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    bom: true,
    trim: false,
  }) as Record<string, string>[];

  const books: GoodreadsBook[] = [];

  for (const raw of records) {
    // Support case-insensitive header lookup in case user edited the CSV
    const lookup = new Map<string, string>();
    for (const [k, v] of Object.entries(raw)) {
      lookup.set(k.trim().toLowerCase(), typeof v === 'string' ? v : '');
    }
    const get = (header: string): string => (lookup.get(header.toLowerCase()) || '').trim();

    const title = get('Title');
    const author = get('Author');
    if (!title && !author) continue;

    const rawRating = Number(get('My Rating'));
    const myRating = Number.isFinite(rawRating) ? Math.min(5, Math.max(0, Math.round(rawRating))) : 0;

    const rawShelves = get('Bookshelves')
      .split(',')
      .map((s) => slugifyGoodreadsShelf(s))
      .filter(Boolean);

    books.push({
      bookId: cleanGoodreadsExcelFormula(get('Book Id')),
      title,
      author,
      authorLf: get('Author l-f'),
      additionalAuthors: get('Additional Authors'),
      isbn: normalizeIsbn(get('ISBN')),
      isbn13: normalizeIsbn(get('ISBN13')),
      myRating,
      averageRating: get('Average Rating'),
      publisher: get('Publisher'),
      binding: get('Binding'),
      numberOfPages: get('Number of Pages'),
      yearPublished: get('Year Published'),
      originalPublicationYear: get('Original Publication Year'),
      dateRead: formatGoodreadsDate(get('Date Read')),
      dateAdded: formatGoodreadsDate(get('Date Added')),
      bookshelves: Array.from(new Set(rawShelves)),
      exclusiveShelf: get('Exclusive Shelf').toLowerCase() || 'to-read',
      myReview: get('My Review'),
      spoiler: get('Spoiler'),
      privateNotes: get('Private Notes'),
      readCount: get('Read Count'),
      ownedCopies: get('Owned Copies'),
    });
  }

  return books;
}

export function generateGoodreadsCsv(rows: GoodreadsCsvRow[]): string {
  const ordered = rows.map((row) =>
    GOODREADS_CSV_HEADERS.map((header) => row[header] ?? '')
  );

  return stringify(ordered, {
    header: true,
    columns: [...GOODREADS_CSV_HEADERS],
    quoted_match: /[",\r\n]/,
    record_delimiter: '\r\n',
  });
}

export function chunkGoodreadsRows(
  rows: GoodreadsCsvRow[],
  maxRowsPerFile: number
): GoodreadsCsvRow[][] {
  const limit = Math.max(1, maxRowsPerFile || 500);
  if (rows.length <= limit) return [rows];
  const chunks: GoodreadsCsvRow[][] = [];
  for (let i = 0; i < rows.length; i += limit) {
    chunks.push(rows.slice(i, i + limit));
  }
  return chunks;
}
