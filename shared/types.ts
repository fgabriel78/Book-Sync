export type LibrishStatus =
  | 'Wishlist'
  | 'To Read'
  | 'Reading'
  | 'Finished'
  | 'Abandoned'
  | string;

export type LibrishOwnershipStatus =
  | 'Owned'
  | 'Borrowed'
  | 'Public Library'
  | 'Gifted'
  | 'Sold'
  | 'Lost'
  | 'Not Owned'
  | string;

export interface LibrishNoteOrQuote {
  text: string;
  page?: number | null;
  date?: number | null;
}

export interface LibrishBook {
  id: string;
  status: LibrishStatus;
  ownershipStatus: LibrishOwnershipStatus;
  addedAt: number | null;
  importAddedAt: number | null;
  updatedAt: number | null;
  readingStartedAt: number | null;
  readingEndedAt: number | null;
  abandonedAt: number | null;
  pagesRead: number;
  percentageRead: number;
  rating: number; // 0 to 5 in 0.25 increments
  hasReview: boolean;
  reviewText?: string;
  reviewSpoiler?: boolean;
  shelves: string[];
  notes: LibrishNoteOrQuote[];
  quotes: LibrishNoteOrQuote[];
  workId: string;
  bookDetail: {
    title: string;
    subtitle: string;
    authors: string[];
    authorSortKey: string;
    coverImageUrl: string;
    thumbnail: string;
    pages: number;
    language: string;
    publisher: string;
    publishedDate: string;
    firstPublishedYear: number | null;
    isbn10: string;
    isbn13: string;
    binding: string;
    parentBookId: string;
    workId: string;
  };
}

export interface GoodreadsBook {
  bookId: string;
  title: string;
  author: string;
  authorLf: string;
  additionalAuthors: string;
  isbn: string;
  isbn13: string;
  myRating: number;
  averageRating: string;
  publisher: string;
  binding: string;
  numberOfPages: string;
  yearPublished: string;
  originalPublicationYear: string;
  dateRead: string;
  dateAdded: string;
  bookshelves: string[];
  exclusiveShelf: string;
  myReview: string;
  spoiler: string;
  privateNotes: string;
  readCount: string;
  ownedCopies: string;
}

export interface GoodreadsCsvRow {
  'Book Id': string;
  Title: string;
  Author: string;
  'Author l-f': string;
  'Additional Authors': string;
  ISBN: string;
  ISBN13: string;
  'My Rating': string;
  'Average Rating': string;
  Publisher: string;
  Binding: string;
  'Number of Pages': string;
  'Year Published': string;
  'Original Publication Year': string;
  'Date Read': string;
  'Date Added': string;
  Bookshelves: string;
  'Bookshelves with positions': string;
  'Exclusive Shelf': string;
  'My Review': string;
  Spoiler: string;
  'Private Notes': string;
  'Read Count': string;
  'Owned Copies': string;
}

export interface SyncSettings {
  wishlistMapping: 'to-read-tagged' | 'to-read' | 'exclude';
  abandonedMapping: 'to-read-tagged' | 'read-tagged' | 'exclude';
  ratingRounding: 'nearest' | 'floor' | 'ceil';
  includeCustomShelves: boolean;
  includeNotesAndQuotes: boolean;
  includeOwnedCopies: boolean;
  includeReviews: boolean;
  maxRowsPerCsv: number;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  wishlistMapping: 'to-read-tagged',
  abandonedMapping: 'to-read-tagged',
  ratingRounding: 'nearest',
  includeCustomShelves: true,
  includeNotesAndQuotes: true,
  includeOwnedCopies: true,
  includeReviews: true,
  maxRowsPerCsv: 500,
};

export interface FieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export type DiffAction = 'new' | 'modified' | 'unchanged' | 'excluded';

export type MatchMethod =
  | 'isbn13'
  | 'isbn10'
  | 'isbn-converted'
  | 'title-author'
  | 'local-history'
  | 'none';

export interface SyncDiffItem {
  librishId: string;
  action: DiffAction;
  excludeReason?: string;
  matchMethod: MatchMethod;
  librish: LibrishBook;
  goodreads?: GoodreadsBook;
  mapped?: GoodreadsCsvRow;
  changes: FieldDiff[];
  goodreadsUrl?: string;
}

export interface SyncSummary {
  librishTotal: number;
  goodreadsTotal: number;
  newCount: number;
  modifiedCount: number;
  unchangedCount: number;
  excludedCount: number;
}

export interface DiffResult {
  summary: SyncSummary;
  items: SyncDiffItem[];
  computedAt: string;
}

export interface LibrishSnapshot {
  uid: string;
  fetchedAt: string;
  sourceVersionMillis: number | null;
  source: 'playwright' | 'manual-json' | 'demo';
  books: LibrishBook[];
}

export interface GoodreadsSnapshot {
  loadedAt: string;
  filename: string;
  source: 'upload' | 'playwright' | 'demo';
  books: GoodreadsBook[];
}

export interface SyncRunRecord {
  id: string;
  createdAt: string;
  bookCount: number;
  newCount: number;
  modifiedCount: number;
  filename: string;
  appliedToBaseline: boolean;
  librishIds: string[];
  csvFiles: string[];
}

export interface PersistedState {
  librishSnapshot: LibrishSnapshot | null;
  goodreadsSnapshot: GoodreadsSnapshot | null;
  settings: SyncSettings;
  history: SyncRunRecord[];
  /** Fingerprints of books previously marked as synced (librishId -> fingerprint) */
  syncedFingerprints: Record<string, string>;
}

export interface AutomationLogEntry {
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface AutomationStatus {
  running: boolean;
  task: 'idle' | 'librish-extract' | 'goodreads-export' | 'goodreads-upload';
  step: string;
  waitingForLogin: boolean;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  logs: AutomationLogEntry[];
}
