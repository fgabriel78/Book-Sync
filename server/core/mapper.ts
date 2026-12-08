import type {
  GoodreadsCsvRow,
  LibrishBook,
  SyncSettings,
} from '../../shared/types.js';
import {
  extractYear,
  formatGoodreadsDate,
  isbn10To13,
  isbn13To10,
  normalizeIsbn,
  slugifyGoodreadsShelf,
  toAuthorLastFirst,
} from './normalize.js';

export interface MappingOutcome {
  excluded: boolean;
  excludeReason?: string;
  row?: GoodreadsCsvRow;
}

export function roundRatingForGoodreads(
  rating: number,
  mode: SyncSettings['ratingRounding']
): number {
  if (!Number.isFinite(rating) || rating <= 0) return 0;
  const clamped = Math.min(5, Math.max(0, rating));
  let rounded: number;
  if (mode === 'floor') {
    rounded = Math.floor(clamped);
  } else if (mode === 'ceil') {
    rounded = Math.ceil(clamped);
  } else {
    rounded = Math.round(clamped);
  }
  // If user gave a non-zero rating like 0.25 and chose floor, keep at least 1 star
  if (clamped > 0 && rounded === 0) return 1;
  return Math.min(5, Math.max(0, rounded));
}

export function resolveExclusiveShelfAndTags(
  status: string,
  settings: SyncSettings
): { excluded: boolean; reason?: string; exclusiveShelf: string; extraShelves: string[] } {
  const normalized = (status || '').trim().toLowerCase();

  if (normalized === 'finished' || normalized === 'read') {
    return { excluded: false, exclusiveShelf: 'read', extraShelves: [] };
  }
  if (normalized === 'reading' || normalized === 'currently reading' || normalized === 'currently-reading') {
    return { excluded: false, exclusiveShelf: 'currently-reading', extraShelves: [] };
  }
  if (normalized === 'to read' || normalized === 'to-read' || normalized === 'want to read') {
    return { excluded: false, exclusiveShelf: 'to-read', extraShelves: [] };
  }
  if (normalized === 'wishlist') {
    if (settings.wishlistMapping === 'exclude') {
      return {
        excluded: true,
        reason: 'Excluido por configuración (Wishlist)',
        exclusiveShelf: '',
        extraShelves: [],
      };
    }
    return {
      excluded: false,
      exclusiveShelf: 'to-read',
      extraShelves: settings.wishlistMapping === 'to-read-tagged' ? ['wishlist'] : [],
    };
  }
  if (normalized === 'abandoned' || normalized === 'dnf') {
    if (settings.abandonedMapping === 'exclude') {
      return {
        excluded: true,
        reason: 'Excluido por configuración (Abandonado)',
        exclusiveShelf: '',
        extraShelves: [],
      };
    }
    return {
      excluded: false,
      exclusiveShelf: settings.abandonedMapping === 'read-tagged' ? 'read' : 'to-read',
      extraShelves: ['did-not-finish'],
    };
  }

  // Unknown or empty status defaults safely to to-read
  return { excluded: false, exclusiveShelf: 'to-read', extraShelves: [] };
}

function buildPrivateNotes(book: LibrishBook, settings: SyncSettings): string {
  if (!settings.includeNotesAndQuotes) return '';
  const parts: string[] = [];

  if (book.notes && book.notes.length > 0) {
    const notesText = book.notes
      .map((n) => (n.page ? `[p. ${n.page}] ${n.text}` : n.text))
      .filter((t) => t.trim().length > 0)
      .join('\n');
    if (notesText) {
      parts.push(`Notas (Librish):\n${notesText}`);
    }
  }

  if (book.quotes && book.quotes.length > 0) {
    const quotesText = book.quotes
      .map((q) => (q.page ? `"${q.text}" (p. ${q.page})` : `"${q.text}"`))
      .filter((t) => t.trim().length > 0)
      .join('\n');
    if (quotesText) {
      parts.push(`Citas (Librish):\n${quotesText}`);
    }
  }

  return parts.join('\n\n').trim();
}

export function mapLibrishToGoodreadsRow(
  book: LibrishBook,
  settings: SyncSettings,
  existingGoodreadsBookId = ''
): MappingOutcome {
  const shelfResolution = resolveExclusiveShelfAndTags(book.status, settings);
  if (shelfResolution.excluded) {
    return {
      excluded: true,
      excludeReason: shelfResolution.reason,
    };
  }

  const detail = book.bookDetail;
  const title = detail.subtitle
    ? `${detail.title}: ${detail.subtitle}`
    : detail.title || 'Sin título';

  const authors = (detail.authors || []).map((a) => a.trim()).filter(Boolean);
  const primaryAuthor = authors[0] || 'Autor desconocido';
  const additionalAuthors = authors.slice(1).join(', ');
  const authorLf = toAuthorLastFirst(primaryAuthor, detail.authorSortKey);

  let isbn10 = normalizeIsbn(detail.isbn10);
  let isbn13 = normalizeIsbn(detail.isbn13);
  if (!isbn13 && isbn10) {
    isbn13 = isbn10To13(isbn10);
  }
  if (!isbn10 && isbn13) {
    isbn10 = isbn13To10(isbn13);
  }

  const myRating = roundRatingForGoodreads(book.rating, settings.ratingRounding);

  const dateAdded = formatGoodreadsDate(book.addedAt ?? book.importAddedAt);
  const dateRead =
    shelfResolution.exclusiveShelf === 'read'
      ? formatGoodreadsDate(book.readingEndedAt)
      : '';

  // Build deduplicated bookshelves list (Goodreads expects non-exclusive shelves in Bookshelves,
  // though including exclusive shelf when non-read is standard in exports; keeping custom + non-read exclusive is clean)
  const shelfSet = new Set<string>();
  if (shelfResolution.exclusiveShelf !== 'read') {
    shelfSet.add(shelfResolution.exclusiveShelf);
  }
  for (const extra of shelfResolution.extraShelves) {
    const slug = slugifyGoodreadsShelf(extra);
    if (slug) shelfSet.add(slug);
  }
  if (settings.includeCustomShelves && Array.isArray(book.shelves)) {
    for (const s of book.shelves) {
      const slug = slugifyGoodreadsShelf(s);
      if (slug && slug !== 'read' && slug !== 'currently-reading' && slug !== 'to-read') {
        shelfSet.add(slug);
      }
    }
  }

  const shelvesArray = Array.from(shelfSet);
  const reviewText = settings.includeReviews ? (book.reviewText || '').trim() : '';
  const spoiler = settings.includeReviews && book.reviewSpoiler && reviewText ? 'true' : '';
  const privateNotes = buildPrivateNotes(book, settings);

  const ownedCopies =
    settings.includeOwnedCopies &&
    (book.ownershipStatus || '').trim().toLowerCase() === 'owned'
      ? '1'
      : '0';

  const readCount = shelfResolution.exclusiveShelf === 'read' ? '1' : '0';

  const yearPublished = extractYear(detail.publishedDate);
  const originalYear = detail.firstPublishedYear ? String(detail.firstPublishedYear) : '';

  const row: GoodreadsCsvRow = {
    'Book Id': existingGoodreadsBookId,
    Title: title,
    Author: primaryAuthor,
    'Author l-f': authorLf,
    'Additional Authors': additionalAuthors,
    ISBN: isbn10,
    ISBN13: isbn13,
    'My Rating': String(myRating),
    'Average Rating': '',
    Publisher: detail.publisher || '',
    Binding: detail.binding || '',
    'Number of Pages': detail.pages > 0 ? String(detail.pages) : '',
    'Year Published': yearPublished,
    'Original Publication Year': originalYear,
    'Date Read': dateRead,
    'Date Added': dateAdded,
    Bookshelves: shelvesArray.join(', '),
    'Bookshelves with positions': '',
    'Exclusive Shelf': shelfResolution.exclusiveShelf,
    'My Review': reviewText,
    Spoiler: spoiler,
    'Private Notes': privateNotes,
    'Read Count': readCount,
    'Owned Copies': ownedCopies,
  };

  return { excluded: false, row };
}
