import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright';
import type {
  AutomationLogEntry,
  AutomationStatus,
  GoodreadsSnapshot,
  LibrishBook,
  LibrishNoteOrQuote,
  LibrishSnapshot,
} from '../../shared/types.js';
import { parseGoodreadsCsv } from '../core/goodreadsCsv.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PROFILE_DIR = path.join(DATA_DIR, 'browser-profile');
const DOWNLOADS_DIR = path.join(DATA_DIR, 'downloads');

function createInitialStatus(): AutomationStatus {
  return {
    running: false,
    task: 'idle',
    step: 'Listo',
    waitingForLogin: false,
    startedAt: null,
    completedAt: null,
    error: null,
    logs: [],
  };
}

function normalizeNotesOrQuotes(items: unknown): LibrishNoteOrQuote[] {
  if (!Array.isArray(items)) return [];
  const result: LibrishNoteOrQuote[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const text = String(rec.text ?? rec.quote ?? rec.note ?? rec.content ?? '').trim();
    if (!text) continue;
    const pageRaw = Number(rec.page ?? rec.pageNumber);
    const dateRaw = typeof rec.date === 'number' ? rec.date : null;
    result.push({
      text,
      page: Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : null,
      date: dateRaw,
    });
  }
  return result;
}

export function normalizeRawLibrishBooks(rawBooks: unknown[]): LibrishBook[] {
  const books: LibrishBook[] = [];
  for (const entry of rawBooks) {
    if (!entry || typeof entry !== 'object') continue;
    const b = entry as Record<string, unknown>;
    const d =
      b.bookDetail && typeof b.bookDetail === 'object'
        ? (b.bookDetail as Record<string, unknown>)
        : {};

    const toMillis = (v: unknown): number | null => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string') {
        const parsed = Date.parse(v);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    };

    const toStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    const toNum = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const toStrArr = (v: unknown): string[] =>
      Array.isArray(v)
        ? v
            .map((x) => {
              if (typeof x === 'string') return x.trim();
              if (x && typeof x === 'object' && 'name' in x) {
                return String((x as Record<string, unknown>).name ?? '').trim();
              }
              return '';
            })
            .filter(Boolean)
        : [];

    const id = toStr(b.id) || `book-${books.length + 1}`;
    const firstPubRaw = Number(d.firstPublishedYear);

    books.push({
      id,
      status: toStr(b.status) || 'To Read',
      ownershipStatus: toStr(b.ownershipStatus),
      addedAt: toMillis(b.addedAt),
      importAddedAt: toMillis(b.importAddedAt),
      updatedAt: toMillis(b.updatedAt),
      readingStartedAt: toMillis(b.readingStartedAt),
      readingEndedAt: toMillis(b.readingEndedAt),
      abandonedAt: toMillis(b.abandonedAt),
      pagesRead: toNum(b.pagesRead),
      percentageRead: toNum(b.percentageRead),
      rating: toNum(b.rating),
      hasReview: b.hasReview === true,
      reviewText: toStr(b.reviewText),
      reviewSpoiler: b.reviewSpoiler === true,
      shelves: toStrArr(b.shelves),
      notes: normalizeNotesOrQuotes(b.notes),
      quotes: normalizeNotesOrQuotes(b.quotes),
      workId: toStr(b.workId) || toStr(d.workId),
      bookDetail: {
        title: toStr(d.title) || 'Sin título',
        subtitle: toStr(d.subtitle),
        authors: toStrArr(d.authors),
        authorSortKey: toStr(d.authorSortKey),
        coverImageUrl: toStr(d.coverImageUrl),
        thumbnail: toStr(d.thumbnail),
        pages: toNum(d.pages),
        language: toStr(d.language),
        publisher: toStr(d.publisher),
        publishedDate: toStr(d.publishedDate),
        firstPublishedYear:
          Number.isFinite(firstPubRaw) && firstPubRaw > 0 ? firstPubRaw : null,
        isbn10: toStr(d.isbn10),
        isbn13: toStr(d.isbn13),
        binding: toStr(d.binding),
        parentBookId: toStr(d.parentBookId),
        workId: toStr(d.workId) || toStr(b.workId),
      },
    });
  }
  return books;
}

class BrowserAutomationManager {
  private status: AutomationStatus = createInitialStatus();
  private activeContext: BrowserContext | null = null;
  private cancelled = false;

  getStatus(): AutomationStatus {
    return {
      ...this.status,
      logs: [...this.status.logs],
    };
  }

  private log(level: AutomationLogEntry['level'], message: string, step?: string): void {
    this.status.logs.push({
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (this.status.logs.length > 80) {
      this.status.logs.shift();
    }
    if (step) {
      this.status.step = step;
    }
  }

  private async launchBrowser(): Promise<BrowserContext> {
    await fs.mkdir(PROFILE_DIR, { recursive: true });
    await fs.mkdir(DOWNLOADS_DIR, { recursive: true });

    const commonOpts = {
      headless: false,
      viewport: { width: 1280, height: 860 },
      acceptDownloads: true,
      ignoreDefaultArgs: ['--no-sandbox'],
      args: ['--disable-blink-features=AutomationControlled'],
    };

    // Try Playwright Chromium first, then fallback to Edge / Chrome installed on Windows
    const attempts: Array<{ label: string; channel?: 'msedge' | 'chrome' }> = [
      { label: 'Chromium (Playwright)' },
      { label: 'Microsoft Edge', channel: 'msedge' },
      { label: 'Google Chrome', channel: 'chrome' },
    ];

    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        this.log('info', `Abriendo navegador con ${attempt.label}...`, 'Iniciando navegador');
        const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
          ...commonOpts,
          ...(attempt.channel ? { channel: attempt.channel } : {}),
        });
        this.activeContext = ctx;
        return ctx;
      } catch (err) {
        lastError = err;
      }
    }

    throw new Error(
      `No se pudo abrir ningún navegador compatible. Ejecuta "npm run install:browser" para instalar Chromium. Detalle: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    );
  }

  private async closeBrowserSafely(): Promise<void> {
    if (this.activeContext) {
      try {
        await this.activeContext.close();
      } catch {
        // Ignore already-closed browser errors
      }
      this.activeContext = null;
    }
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    this.log('warn', 'Operación cancelada por el usuario.', 'Cancelado');
    await this.closeBrowserSafely();
    this.status.running = false;
    this.status.waitingForLogin = false;
    this.status.completedAt = new Date().toISOString();
  }

  private beginTask(task: AutomationStatus['task'], step: string): void {
    if (this.status.running) {
      throw new Error('Ya hay una tarea de navegador en curso. Espera o cancélala primero.');
    }
    this.cancelled = false;
    this.status = {
      running: true,
      task,
      step,
      waitingForLogin: false,
      startedAt: new Date().toISOString(),
      completedAt: null,
      error: null,
      logs: [],
    };
  }

  private finishTask(error?: string): void {
    this.status.running = false;
    this.status.waitingForLogin = false;
    this.status.completedAt = new Date().toISOString();
    if (error) {
      this.status.error = error;
      this.status.step = 'Error';
      this.log('error', error);
    } else if (!this.cancelled) {
      this.status.step = 'Completado';
    }
  }

  async extractLibrishLibrary(options: {
    forceRefresh?: boolean;
    onComplete: (snapshot: LibrishSnapshot) => Promise<void>;
  }): Promise<void> {
    this.beginTask('librish-extract', 'Abriendo librish.app');

    // Run asynchronously so HTTP caller returns immediately and polls /api/automation/status
    void (async () => {
      try {
        const ctx = await this.launchBrowser();
        const page = ctx.pages()[0] || (await ctx.newPage());

        this.log('info', 'Navegando a https://librish.app/app/library ...', 'Cargando Librish');
        await page.goto('https://librish.app/app/library', {
          waitUntil: 'domcontentloaded',
          timeout: 45_000,
        });

        if (options.forceRefresh) {
          this.log(
            'info',
            'Limpiando caché local de Librish para forzar sincronización fresca desde tu cuenta...',
            'Forzando recarga'
          );
          await this.deleteLibrishIndexedDb(page);
          await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
        }

        const deadline = Date.now() + 5 * 60 * 1000; // 5 min to allow manual login
        let loginPromptShown = false;
        let repairedBrokenDb = false;
        let extractedRecord: {
          uid: string;
          sourceVersionMillis: number | null;
          cachedAtMillis: number;
          books: unknown[];
        } | null = null;

        while (Date.now() < deadline) {
          if (this.cancelled) return;
          if (page.isClosed()) {
            throw new Error('La ventana del navegador se cerró antes de completar la extracción.');
          }

          const url = page.url();
          const isAuthPage =
            url.includes('/login') ||
            url.includes('/signin') ||
            url.includes('accounts.google.com') ||
            url.includes('appleid.apple.com');

          if (isAuthPage || !url.includes('librish.app/app/')) {
            if (!loginPromptShown) {
              loginPromptShown = true;
              this.status.waitingForLogin = true;
              this.log(
                'warn',
                'Inicia sesión en tu cuenta de Librish en la ventana del navegador. La extracción continuará automáticamente al cargar tu biblioteca.',
                'Esperando inicio de sesión en Librish'
              );
            }
            await page.waitForTimeout(1500);
            continue;
          }

          // If user landed on /app/home or another /app/ route after login, guide them to /app/library
          if (!url.includes('/app/library')) {
            this.status.waitingForLogin = false;
            this.log('info', 'Sesión detectada. Abriendo tu biblioteca en /app/library...', 'Abriendo biblioteca');
            await page.goto('https://librish.app/app/library', {
              waitUntil: 'domcontentloaded',
              timeout: 45_000,
            });
            await page.waitForTimeout(2000);
          }

          this.status.waitingForLogin = false;
          this.status.step = 'Leyendo biblioteca desde IndexedDB de Librish';

          const cacheResult = await this.readLibrishIndexedDb(page);

          if (cacheResult.status === 'corrupted-empty' && !repairedBrokenDb) {
            repairedBrokenDb = true;
            this.log(
              'warn',
              'Detectada caché IndexedDB incompleta de un intento anterior. Reparando y recargando tu biblioteca...',
              'Reparando caché local'
            );
            await this.deleteLibrishIndexedDb(page);
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
            await page.waitForTimeout(2500);
            continue;
          }

          if (
            cacheResult.status === 'ready' &&
            cacheResult.data &&
            Array.isArray(cacheResult.data.books) &&
            cacheResult.data.books.length > 0
          ) {
            const firstRead = cacheResult.data;
            // Wait briefly and re-read once to ensure incremental sync finished
            this.log(
              'info',
              `Detectados ${firstRead.books.length} libros en caché. Verificando que la sincronización haya terminado...`
            );
            await page.waitForTimeout(2000);
            const verified = await this.readLibrishIndexedDb(page);
            extractedRecord =
              verified.status === 'ready' &&
              verified.data &&
              verified.data.books.length >= firstRead.books.length
                ? verified.data
                : firstRead;
            break;
          }

          await page.waitForTimeout(1500);
        }

        if (this.cancelled) return;
        if (!extractedRecord) {
          throw new Error(
            'Tiempo agotado esperando la biblioteca de Librish. Asegúrate de iniciar sesión y abrir "Mi biblioteca".'
          );
        }

        const normalizedBooks = normalizeRawLibrishBooks(extractedRecord.books);
        this.log(
          'success',
          `Extraídos ${normalizedBooks.length} libros de Librish correctamente.`,
          'Guardando snapshot'
        );

        const snapshot: LibrishSnapshot = {
          uid: extractedRecord.uid,
          fetchedAt: new Date().toISOString(),
          sourceVersionMillis: extractedRecord.sourceVersionMillis,
          source: 'playwright',
          books: normalizedBooks,
        };

        await options.onComplete(snapshot);
        await this.closeBrowserSafely();
        this.finishTask();
      } catch (err) {
        await this.closeBrowserSafely();
        if (!this.cancelled) {
          this.finishTask(err instanceof Error ? err.message : String(err));
        }
      }
    })();
  }

  private async deleteLibrishIndexedDb(page: Page): Promise<void> {
    try {
      await page.evaluate(async () => {
        await new Promise<void>((resolve) => {
          try {
            const req = indexedDB.deleteDatabase('librish-web');
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          } catch {
            resolve();
          }
        });
      });
    } catch {
      // Ignore deletion errors
    }
  }

  private async readLibrishIndexedDb(page: Page): Promise<{
    status: 'not-created' | 'corrupted-empty' | 'empty' | 'ready';
    data?: {
      uid: string;
      sourceVersionMillis: number | null;
      cachedAtMillis: number;
      books: unknown[];
    };
  }> {
    try {
      return await page.evaluate(async () => {
        // IMPORTANT: Check if 'librish-web' already exists before calling indexedDB.open()!
        // Calling indexedDB.open('librish-web', 1) before Librish creates the DB would create
        // an empty v1 database without the 'library-cache' store, preventing Librish's
        // onupgradeneeded handler from ever running.
        if (typeof indexedDB.databases === 'function') {
          const dbs = await indexedDB.databases();
          const exists = dbs.some((d) => d.name === 'librish-web');
          if (!exists) {
            return { status: 'not-created' as const };
          }
        }

        return await new Promise<{
          status: 'not-created' | 'corrupted-empty' | 'empty' | 'ready';
          data?: {
            uid: string;
            sourceVersionMillis: number | null;
            cachedAtMillis: number;
            books: unknown[];
          };
        }>((resolve) => {
          try {
            const req = indexedDB.open('librish-web');
            req.onerror = () => resolve({ status: 'not-created' });
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('library-cache')) {
                db.close();
                resolve({ status: 'corrupted-empty' });
                return;
              }
              const tx = db.transaction('library-cache', 'readonly');
              const store = tx.objectStore('library-cache');
              const getAll = store.getAll();
              getAll.onsuccess = () => {
                const rows = Array.isArray(getAll.result) ? getAll.result : [];
                db.close();
                if (rows.length === 0) {
                  resolve({ status: 'empty' });
                  return;
                }
                // Pick most recently cached entry with books
                rows.sort(
                  (a, b) => (Number(b?.cachedAtMillis) || 0) - (Number(a?.cachedAtMillis) || 0)
                );
                const best = rows[0];
                if (best && Array.isArray(best.books) && best.books.length > 0) {
                  resolve({
                    status: 'ready',
                    data: {
                      uid: String(best.uid || 'unknown'),
                      sourceVersionMillis:
                        typeof best.sourceVersionMillis === 'number'
                          ? best.sourceVersionMillis
                          : null,
                      cachedAtMillis: Number(best.cachedAtMillis) || Date.now(),
                      books: best.books,
                    },
                  });
                } else {
                  resolve({ status: 'empty' });
                }
              };
              getAll.onerror = () => {
                db.close();
                resolve({ status: 'empty' });
              };
            };
          } catch {
            resolve({ status: 'not-created' });
          }
        });
      });
    } catch {
      return { status: 'not-created' };
    }
  }

  async assistedGoodreadsExport(options: {
    onComplete: (snapshot: GoodreadsSnapshot) => Promise<void>;
  }): Promise<void> {
    this.beginTask('goodreads-export', 'Abriendo Goodreads Import/Export');

    void (async () => {
      try {
        const ctx = await this.launchBrowser();
        const page = ctx.pages()[0] || (await ctx.newPage());

        let downloadedPath: string | null = null;
        let downloadedName = 'goodreads_library_export.csv';

        page.on('download', async (download) => {
          try {
            const suggested = download.suggestedFilename() || 'goodreads_library_export.csv';
            downloadedName = suggested;
            const targetPath = path.join(DOWNLOADS_DIR, `${Date.now()}-${suggested}`);
            await download.saveAs(targetPath);
            downloadedPath = targetPath;
            this.log('success', `Descarga capturada automáticamente: ${suggested}`);
          } catch (err) {
            this.log(
              'error',
              `Error guardando descarga: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        });

        this.log(
          'info',
          'Abriendo https://www.goodreads.com/review/import ...',
          'Cargando Goodreads'
        );
        await page.goto('https://www.goodreads.com/review/import', {
          waitUntil: 'domcontentloaded',
          timeout: 45_000,
        });

        this.status.waitingForLogin = true;
        this.log(
          'warn',
          'Inicia sesión en Goodreads si es necesario, pulsa "Export Library" y luego haz clic en el enlace generado ("Your export from..."). La app detectará el CSV automáticamente.',
          'Esperando exportación CSV en Goodreads'
        );

        const deadline = Date.now() + 8 * 60 * 1000;
        while (Date.now() < deadline) {
          if (this.cancelled) return;
          if (downloadedPath) break;
          if (page.isClosed()) {
            throw new Error('Se cerró el navegador antes de descargar el CSV de Goodreads.');
          }
          await page.waitForTimeout(1000);
        }

        if (this.cancelled) return;
        if (!downloadedPath) {
          throw new Error('Tiempo agotado esperando la descarga del archivo CSV de Goodreads.');
        }

        const csvContent = await fs.readFile(downloadedPath, 'utf-8');
        const books = parseGoodreadsCsv(csvContent);

        const snapshot: GoodreadsSnapshot = {
          loadedAt: new Date().toISOString(),
          filename: downloadedName,
          source: 'playwright',
          books,
        };

        await options.onComplete(snapshot);
        this.log(
          'success',
          `Biblioteca de Goodreads cargada: ${books.length} libros encontrados.`,
          'Completado'
        );
        await this.closeBrowserSafely();
        this.finishTask();
      } catch (err) {
        await this.closeBrowserSafely();
        if (!this.cancelled) {
          this.finishTask(err instanceof Error ? err.message : String(err));
        }
      }
    })();
  }

  async assistedGoodreadsUpload(csvFilePath: string): Promise<void> {
    this.beginTask('goodreads-upload', 'Abriendo Goodreads para importar CSV');

    void (async () => {
      try {
        const ctx = await this.launchBrowser();
        const page = ctx.pages()[0] || (await ctx.newPage());

        this.log(
          'info',
          'Abriendo https://www.goodreads.com/review/import ...',
          'Cargando página de importación'
        );
        await page.goto('https://www.goodreads.com/review/import', {
          waitUntil: 'domcontentloaded',
          timeout: 45_000,
        });

        const deadline = Date.now() + 5 * 60 * 1000;
        let attached = false;
        let loginNotified = false;

        while (Date.now() < deadline) {
          if (this.cancelled) return;
          if (page.isClosed()) {
            this.log('info', 'Ventana del navegador cerrada.');
            break;
          }

          const fileInput = page.locator('input#import_file, input[type="file"]').first();
          const count = await fileInput.count().catch(() => 0);

          if (count > 0 && !attached) {
            this.status.waitingForLogin = false;
            await fileInput.setInputFiles(csvFilePath);
            attached = true;
            this.log(
              'success',
              `Archivo ${path.basename(csvFilePath)} adjuntado automáticamente en Goodreads. Revisa la página y pulsa "Import Books" para confirmar.`,
              'CSV adjuntado — confirma en Goodreads'
            );
            // Keep browser open for user to click "Import Books" and watch progress
            this.finishTask();
            return;
          }

          if (!loginNotified) {
            loginNotified = true;
            this.status.waitingForLogin = true;
            this.log(
              'warn',
              'Inicia sesión en Goodreads en la ventana abierta. En cuanto aparezca el formulario de importación, adjuntaremos tu CSV automáticamente.',
              'Esperando inicio de sesión en Goodreads'
            );
          }

          await page.waitForTimeout(1200);
        }

        if (!attached && !this.cancelled) {
          throw new Error('No se encontró el campo de carga CSV en Goodreads antes del límite de tiempo.');
        }
      } catch (err) {
        if (!this.cancelled) {
          this.finishTask(err instanceof Error ? err.message : String(err));
        }
      }
    })();
  }
}

export const browserManager = new BrowserAutomationManager();
