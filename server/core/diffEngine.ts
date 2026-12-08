import crypto from 'node:crypto';
import type {
  DiffResult,
  FieldDiff,
  GoodreadsBook,
  GoodreadsCsvRow,
  LibrishBook,
  MatchMethod,
  SyncDiffItem,
  SyncSettings,
} from '../../shared/types.js';
import { mapLibrishToGoodreadsRow } from './mapper.js';
import {
  authorsMatch,
  isbn10To13,
  isbn13To10,
  normalizeIsbn,
  normalizeText,
  slugifyGoodreadsShelf,
  stripSubtitle,
} from './normalize.js';

interface GoodreadsIndex {
  byIsbn13: Map<string, GoodreadsBook>;
  byIsbn10: Map<string, GoodreadsBook>;
  byTitleNorm: Map<string, GoodreadsBook[]>;
  byTitleShort: Map<string, GoodreadsBook[]>;
  all: GoodreadsBook[];
}

function buildGoodreadsIndex(books: GoodreadsBook[]): GoodreadsIndex {
  const byIsbn13 = new Map<string, GoodreadsBook>();
  const byIsbn10 = new Map<string, GoodreadsBook>();
  const byTitleNorm = new Map<string, GoodreadsBook[]>();
  const byTitleShort = new Map<string, GoodreadsBook[]>();

  for (const book of books) {
    const i13 = normalizeIsbn(book.isbn13);
    const i10 = normalizeIsbn(book.isbn);

    if (i13 && !byIsbn13.has(i13)) byIsbn13.set(i13, book);
    if (i10 && !byIsbn10.has(i10)) byIsbn10.set(i10, book);

    const tNorm = normalizeText(book.title);
    if (tNorm) {
      const list = byTitleNorm.get(tNorm) || [];
      list.push(book);
      byTitleNorm.set(tNorm, list);
    }

    const tShort = stripSubtitle(book.title);
    if (tShort) {
      const list = byTitleShort.get(tShort) || [];
      list.push(book);
      byTitleShort.set(tShort, list);
    }
  }

  return { byIsbn13, byIsbn10, byTitleNorm, byTitleShort, all: books };
}

function findMatchingGoodreadsBook(
  librish: LibrishBook,
  index: GoodreadsIndex
): { book?: GoodreadsBook; method: MatchMethod } {
  const lIsbn13 = normalizeIsbn(librish.bookDetail.isbn13);
  const lIsbn10 = normalizeIsbn(librish.bookDetail.isbn10);

  if (lIsbn13 && index.byIsbn13.has(lIsbn13)) {
    return { book: index.byIsbn13.get(lIsbn13), method: 'isbn13' };
  }
  if (lIsbn10 && index.byIsbn10.has(lIsbn10)) {
    return { book: index.byIsbn10.get(lIsbn10), method: 'isbn10' };
  }

  // Try ISBN-10 <-> ISBN-13 conversion
  if (lIsbn10) {
    const conv13 = isbn10To13(lIsbn10);
    if (conv13 && index.byIsbn13.has(conv13)) {
      return { book: index.byIsbn13.get(conv13), method: 'isbn-converted' };
    }
  }
  if (lIsbn13) {
    const conv10 = isbn13To10(lIsbn13);
    if (conv10 && index.byIsbn10.has(conv10)) {
      return { book: index.byIsbn10.get(conv10), method: 'isbn-converted' };
    }
  }

  // Title + Author fuzzy matching
  const fullTitle = librish.bookDetail.subtitle
    ? `${librish.bookDetail.title}: ${librish.bookDetail.subtitle}`
    : librish.bookDetail.title;
  const primaryAuthor = librish.bookDetail.authors[0] || '';

  const candidates = new Set<GoodreadsBook>();
  for (const key of [
    normalizeText(fullTitle),
    normalizeText(librish.bookDetail.title),
  ]) {
    const found = index.byTitleNorm.get(key);
    if (found) found.forEach((b) => candidates.add(b));
  }
  for (const key of [
    stripSubtitle(fullTitle),
    stripSubtitle(librish.bookDetail.title),
  ]) {
    const found = index.byTitleShort.get(key);
    if (found) found.forEach((b) => candidates.add(b));
  }

  for (const candidate of candidates) {
    if (authorsMatch(primaryAuthor, candidate.author)) {
      return { book: candidate, method: 'title-author' };
    }
  }

  return { method: 'none' };
}

function getCustomShelvesOnly(shelves: string[]): string[] {
  const exclusive = new Set(['read', 'currently-reading', 'to-read']);
  return Array.from(
    new Set(
      shelves
        .map((s) => slugifyGoodreadsShelf(s))
        .filter((s) => s && !exclusive.has(s))
    )
  ).sort();
}

export function computeRowFingerprint(row: GoodreadsCsvRow): string {
  const payload = JSON.stringify({
    exclusiveShelf: row['Exclusive Shelf'],
    rating: row['My Rating'],
    dateRead: row['Date Read'],
    bookshelves: row.Bookshelves,
    review: row['My Review'],
    spoiler: row.Spoiler,
    privateNotes: row['Private Notes'],
    ownedCopies: row['Owned Copies'],
  });
  return crypto.createHash('sha1').update(payload).digest('hex');
}

function compareMappedWithGoodreads(
  mapped: GoodreadsCsvRow,
  goodreads: GoodreadsBook,
  settings: SyncSettings
): FieldDiff[] {
  const changes: FieldDiff[] = [];

  if (mapped['Exclusive Shelf'] !== goodreads.exclusiveShelf) {
    changes.push({
      field: 'exclusiveShelf',
      label: 'Estado / Estantería',
      before: goodreads.exclusiveShelf || '(ninguno)',
      after: mapped['Exclusive Shelf'],
    });
  }

  const mappedRating = Number(mapped['My Rating']) || 0;
  if (mappedRating !== goodreads.myRating) {
    changes.push({
      field: 'myRating',
      label: 'Valoración',
      before: goodreads.myRating > 0 ? `${goodreads.myRating} ★` : 'Sin valorar',
      after: mappedRating > 0 ? `${mappedRating} ★` : 'Sin valorar',
    });
  }

  if (mapped['Date Read'] && mapped['Date Read'] !== goodreads.dateRead) {
    changes.push({
      field: 'dateRead',
      label: 'Fecha de lectura',
      before: goodreads.dateRead || '(sin fecha)',
      after: mapped['Date Read'],
    });
  }

  if (settings.includeCustomShelves) {
    const mappedCustom = getCustomShelvesOnly(
      mapped.Bookshelves.split(',').map((s) => s.trim())
    );
    const grCustom = getCustomShelvesOnly(goodreads.bookshelves);
    // Detect shelves present in Librish that are missing in Goodreads
    const missingInGr = mappedCustom.filter((s) => !grCustom.includes(s));
    if (missingInGr.length > 0) {
      changes.push({
        field: 'bookshelves',
        label: 'Etiquetas / Estanterías',
        before: grCustom.join(', ') || '(ninguna)',
        after: Array.from(new Set([...grCustom, ...mappedCustom])).sort().join(', '),
      });
    }
  }

  if (settings.includeReviews) {
    const newReview = mapped['My Review'].trim();
    const oldReview = goodreads.myReview.trim();
    if (newReview && newReview !== oldReview) {
      changes.push({
        field: 'myReview',
        label: 'Reseña',
        before: oldReview ? `${oldReview.slice(0, 60)}${oldReview.length > 60 ? '…' : ''}` : '(vacía)',
        after: `${newReview.slice(0, 60)}${newReview.length > 60 ? '…' : ''}`,
      });
    }
  }

  if (settings.includeOwnedCopies) {
    const oldOwned = goodreads.ownedCopies === '1' ? '1' : '0';
    if (mapped['Owned Copies'] === '1' && oldOwned !== '1') {
      changes.push({
        field: 'ownedCopies',
        label: 'Ejemplar propio',
        before: 'No',
        after: 'Sí (1)',
      });
    }
  }

  return changes;
}

export function computeLibraryDiff(
  librishBooks: LibrishBook[],
  goodreadsBooks: GoodreadsBook[],
  settings: SyncSettings,
  syncedFingerprints: Record<string, string> = {}
): DiffResult {
  const index = buildGoodreadsIndex(goodreadsBooks);
  const items: SyncDiffItem[] = [];

  let newCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;
  let excludedCount = 0;

  for (const librish of librishBooks) {
    const match = findMatchingGoodreadsBook(librish, index);
    const existingBookId = match.book?.bookId || '';
    const mapping = mapLibrishToGoodreadsRow(librish, settings, existingBookId);

    if (mapping.excluded || !mapping.row) {
      excludedCount++;
      items.push({
        librishId: librish.id,
        action: 'excluded',
        excludeReason: mapping.excludeReason,
        matchMethod: match.method,
        librish,
        goodreads: match.book,
        changes: [],
        goodreadsUrl: existingBookId
          ? `https://www.goodreads.com/book/show/${existingBookId}`
          : undefined,
      });
      continue;
    }

    const mapped = mapping.row;

    // If matched in Goodreads baseline CSV, compare field-by-field
    if (match.book) {
      // Preserve existing Goodreads custom shelves so we don't drop user's Goodreads-only tags
      if (settings.includeCustomShelves && match.book.bookshelves.length > 0) {
        const merged = new Set<string>(
          mapped.Bookshelves.split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        );
        for (const grShelf of getCustomShelvesOnly(match.book.bookshelves)) {
          merged.add(grShelf);
        }
        mapped.Bookshelves = Array.from(merged).join(', ');
      }

      const changes = compareMappedWithGoodreads(mapped, match.book, settings);
      if (changes.length > 0) {
        modifiedCount++;
        items.push({
          librishId: librish.id,
          action: 'modified',
          matchMethod: match.method,
          librish,
          goodreads: match.book,
          mapped,
          changes,
          goodreadsUrl: existingBookId
            ? `https://www.goodreads.com/book/show/${existingBookId}`
            : undefined,
        });
      } else {
        unchangedCount++;
        items.push({
          librishId: librish.id,
          action: 'unchanged',
          matchMethod: match.method,
          librish,
          goodreads: match.book,
          mapped,
          changes: [],
          goodreadsUrl: existingBookId
            ? `https://www.goodreads.com/book/show/${existingBookId}`
            : undefined,
        });
      }
      continue;
    }

    // Not found in Goodreads baseline; check if previously synced locally
    const prevFingerprint = syncedFingerprints[librish.id];
    const currentFingerprint = computeRowFingerprint(mapped);

    if (prevFingerprint) {
      if (prevFingerprint === currentFingerprint) {
        unchangedCount++;
        items.push({
          librishId: librish.id,
          action: 'unchanged',
          matchMethod: 'local-history',
          librish,
          mapped,
          changes: [],
        });
      } else {
        modifiedCount++;
        items.push({
          librishId: librish.id,
          action: 'modified',
          matchMethod: 'local-history',
          librish,
          mapped,
          changes: [
            {
              field: 'localSync',
              label: 'Cambios desde último envío',
              before: 'Versión sincronizada anterior',
              after: `${mapped['Exclusive Shelf']} · ${mapped['My Rating']} ★`,
            },
          ],
        });
      }
      continue;
    }

    // Brand new book!
    newCount++;
    items.push({
      librishId: librish.id,
      action: 'new',
      matchMethod: 'none',
      librish,
      mapped,
      changes: [],
    });
  }

  // Sort: new first, then modified, then unchanged, then excluded
  const order: Record<SyncDiffItem['action'], number> = {
    new: 0,
    modified: 1,
    unchanged: 2,
    excluded: 3,
  };
  items.sort((a, b) => {
    const diff = order[a.action] - order[b.action];
    if (diff !== 0) return diff;
    return (b.librish.updatedAt ?? b.librish.addedAt ?? 0) - (a.librish.updatedAt ?? a.librish.addedAt ?? 0);
  });

  return {
    summary: {
      librishTotal: librishBooks.length,
      goodreadsTotal: goodreadsBooks.length,
      newCount,
      modifiedCount,
      unchangedCount,
      excludedCount,
    },
    items,
    computedAt: new Date().toISOString(),
  };
}
