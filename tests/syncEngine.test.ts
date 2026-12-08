import { describe, expect, it } from 'vitest';
import { DEFAULT_SYNC_SETTINGS, type LibrishBook, type SyncSettings } from '../shared/types.js';
import { buildDemoSnapshots } from '../server/core/demoData.js';
import { computeLibraryDiff, computeRowFingerprint } from '../server/core/diffEngine.js';
import {
  chunkGoodreadsRows,
  generateGoodreadsCsv,
  GOODREADS_CSV_HEADERS,
  parseGoodreadsCsv,
} from '../server/core/goodreadsCsv.js';
import { mapLibrishToGoodreadsRow, roundRatingForGoodreads } from '../server/core/mapper.js';
import {
  authorsMatch,
  cleanGoodreadsExcelFormula,
  isbn10To13,
  isbn13To10,
  normalizeIsbn,
  slugifyGoodreadsShelf,
} from '../server/core/normalize.js';

describe('Normalization utilities', () => {
  it('strips Goodreads Excel formulas from ISBN fields', () => {
    expect(cleanGoodreadsExcelFormula('="9788497592208"')).toBe('9788497592208');
    expect(cleanGoodreadsExcelFormula('=""')).toBe('');
    expect(normalizeIsbn('="978-84-9759-220-8"')).toBe('9788497592208');
  });

  it('converts accurately between ISBN-10 and ISBN-13', () => {
    expect(isbn10To13('0306406152')).toBe('9780306406157');
    expect(isbn13To10('9780306406157')).toBe('0306406152');
    expect(isbn10To13('8497592204')).toBe('9788497592208');
    expect(isbn13To10('9788497592208')).toBe('8497592204');
  });

  it('matches authors across diacritics and Last, First format', () => {
    expect(authorsMatch('Gabriel García Márquez', 'Garcia Marquez, Gabriel')).toBe(true);
    expect(authorsMatch('Carlos Ruiz Zafón', 'Carlos Ruiz Zafon')).toBe(true);
    expect(authorsMatch('Andy Weir', 'George Orwell')).toBe(false);
  });

  it('slugifies custom shelves for Goodreads', () => {
    expect(slugifyGoodreadsShelf('Ciencia Ficción 2026!')).toBe('ciencia-ficcion-2026');
  });
});

describe('Mapper and quarter-star ratings', () => {
  it('rounds quarter-star ratings according to settings', () => {
    expect(roundRatingForGoodreads(4.5, 'nearest')).toBe(5);
    expect(roundRatingForGoodreads(4.25, 'nearest')).toBe(4);
    expect(roundRatingForGoodreads(4.75, 'floor')).toBe(4);
    expect(roundRatingForGoodreads(4.25, 'ceil')).toBe(5);
    expect(roundRatingForGoodreads(0.25, 'floor')).toBe(1);
    expect(roundRatingForGoodreads(0, 'nearest')).toBe(0);
  });

  it('maps Librish statuses, shelves, notes, and owned copies', () => {
    const { librish } = buildDemoSnapshots();
    const cienAnios = librish.books[0];
    const mapped = mapLibrishToGoodreadsRow(cienAnios, DEFAULT_SYNC_SETTINGS);
    expect(mapped.excluded).toBe(false);
    expect(mapped.row?.['Exclusive Shelf']).toBe('read');
    expect(mapped.row?.['My Rating']).toBe('5');
    expect(mapped.row?.['Owned Copies']).toBe('1');
    expect(mapped.row?.Bookshelves).toContain('clasicos');
    expect(mapped.row?.['Private Notes']).toContain('Buendía');
    expect(mapped.row?.['My Review']).toContain('Macondo');
  });

  it('excludes Wishlist and Abandoned when configured', () => {
    const { librish } = buildDemoSnapshots();
    const strictSettings: SyncSettings = {
      ...DEFAULT_SYNC_SETTINGS,
      wishlistMapping: 'exclude',
      abandonedMapping: 'exclude',
    };
    const wishlist = librish.books.find((b) => b.status === 'Wishlist')!;
    const abandoned = librish.books.find((b) => b.status === 'Abandoned')!;
    expect(mapLibrishToGoodreadsRow(wishlist, strictSettings).excluded).toBe(true);
    expect(mapLibrishToGoodreadsRow(abandoned, strictSettings).excluded).toBe(true);
  });
});

describe('Goodreads CSV parser and generator', () => {
  it('generates valid 24-column Goodreads CSV and round-trips special characters', () => {
    const { librish } = buildDemoSnapshots();
    const rows = librish.books
      .map((b) => mapLibrishToGoodreadsRow(b, DEFAULT_SYNC_SETTINGS).row)
      .filter((r): r is NonNullable<typeof r> => Boolean(r));

    const csv = generateGoodreadsCsv(rows);
    const firstLine = csv.split(/\r?\n/)[0];
    expect(firstLine.split(',')).toEqual([...GOODREADS_CSV_HEADERS]);

    const parsed = parseGoodreadsCsv(csv);
    expect(parsed).toHaveLength(rows.length);
    expect(parsed[0].title).toBe('Cien años de soledad');
    expect(parsed[0].isbn13).toBe('9788497592208');
    expect(parsed[0].myRating).toBe(5);
    expect(parsed[0].privateNotes).toContain('Buendía');
  });

  it('splits large exports into Goodreads-safe chunks', () => {
    const { librish } = buildDemoSnapshots();
    const row = mapLibrishToGoodreadsRow(librish.books[0], DEFAULT_SYNC_SETTINGS).row!;
    const chunks = chunkGoodreadsRows(Array(12).fill(row), 5);
    expect(chunks.map((c) => c.length)).toEqual([5, 5, 2]);
  });
});

describe('Differential sync engine', () => {
  it('classifies new, modified, and unchanged books accurately', () => {
    const { librish, goodreads } = buildDemoSnapshots();
    const diff = computeLibraryDiff(librish.books, goodreads.books, DEFAULT_SYNC_SETTINGS);

    expect(diff.summary.librishTotal).toBe(6);
    expect(diff.summary.goodreadsTotal).toBe(2);
    expect(diff.summary.newCount).toBe(4);
    expect(diff.summary.modifiedCount).toBe(1);
    expect(diff.summary.unchangedCount).toBe(1);

    const zafon = diff.items.find((i) => i.librishId === 'lib-3');
    expect(zafon?.action).toBe('modified');
    expect(zafon?.matchMethod).toBe('isbn13');
    expect(zafon?.mapped?.['Book Id']).toBe('1232');
    expect(zafon?.changes.map((c) => c.field)).toContain('exclusiveShelf');
    expect(zafon?.changes.map((c) => c.field)).toContain('myRating');

    const orwell = diff.items.find((i) => i.librishId === 'lib-4');
    expect(orwell?.action).toBe('unchanged');
  });

  it('matches by ISBN-10 <-> ISBN-13 conversion and Title+Author when ISBN is missing', () => {
    const librishBook: LibrishBook = {
      id: 'conv-1',
      status: 'Finished',
      ownershipStatus: 'Not Owned',
      addedAt: null,
      importAddedAt: null,
      updatedAt: null,
      readingStartedAt: null,
      readingEndedAt: null,
      abandonedAt: null,
      pagesRead: 0,
      percentageRead: 100,
      rating: 4,
      hasReview: false,
      shelves: [],
      notes: [],
      quotes: [],
      workId: '',
      bookDetail: {
        title: 'El nombre del viento',
        subtitle: 'Crónica del asesino de reyes 1',
        authors: ['Patrick Rothfuss'],
        authorSortKey: 'Rothfuss, Patrick',
        coverImageUrl: '',
        thumbnail: '',
        pages: 880,
        language: 'es',
        publisher: '',
        publishedDate: '',
        firstPublishedYear: 2007,
        isbn10: '',
        isbn13: '',
        binding: '',
        parentBookId: '',
        workId: '',
      },
    };

    const grCsv = [
      GOODREADS_CSV_HEADERS.join(','),
      '99999,"El nombre del viento","Rothfuss, Patrick","Rothfuss, Patrick","",="","",4,4.5,"","",880,2007,2007,"","","","",read,"","","",1,0',
      '88888,"Libro ISBN-10","Autor Prueba","Prueba, Autor","",="0306406152",="",5,4.0,"","",200,2020,2020,"","","","",read,"","","",1,0',
    ].join('\n');
    const grBooks = parseGoodreadsCsv(grCsv);
    expect(grBooks[1].isbn).toBe('0306406152');

    const librishIsbn13Only: LibrishBook = {
      ...librishBook,
      id: 'conv-2',
      rating: 5,
      bookDetail: {
        ...librishBook.bookDetail,
        title: 'Libro con título distinto en Librish',
        subtitle: '',
        authors: ['Otro Formato'],
        isbn10: '',
        isbn13: '9780306406157',
      },
    };

    const diff = computeLibraryDiff([librishBook, librishIsbn13Only], grBooks, DEFAULT_SYNC_SETTINGS);
    const byTitle = diff.items.find((i) => i.librishId === 'conv-1');
    const byConv = diff.items.find((i) => i.librishId === 'conv-2');
    expect(byTitle?.matchMethod).toBe('title-author');
    expect(byTitle?.action).toBe('unchanged');
    expect(byConv?.matchMethod).toBe('isbn-converted');
    expect(byConv?.action).toBe('unchanged');
  });

  it('tracks previously synced books using local fingerprints when Goodreads baseline is absent', () => {
    const { librish } = buildDemoSnapshots();
    const book = librish.books[0];
    const mapped = mapLibrishToGoodreadsRow(book, DEFAULT_SYNC_SETTINGS).row!;
    const fp = computeRowFingerprint(mapped);

    const diffUnchanged = computeLibraryDiff([book], [], DEFAULT_SYNC_SETTINGS, {
      [book.id]: fp,
    });
    expect(diffUnchanged.items[0].action).toBe('unchanged');
    expect(diffUnchanged.items[0].matchMethod).toBe('local-history');

    const updatedBook: LibrishBook = { ...book, rating: 3 };
    const diffModified = computeLibraryDiff([updatedBook], [], DEFAULT_SYNC_SETTINGS, {
      [book.id]: fp,
    });
    expect(diffModified.items[0].action).toBe('modified');
  });
});
