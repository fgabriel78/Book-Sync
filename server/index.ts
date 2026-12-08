import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import type { GoodreadsCsvRow, SyncRunRecord, SyncSettings } from '../shared/types.js';
import { browserManager, normalizeRawLibrishBooks } from './automation/browserManager.js';
import { buildDemoSnapshots } from './core/demoData.js';
import { computeLibraryDiff, computeRowFingerprint } from './core/diffEngine.js';
import {
  chunkGoodreadsRows,
  generateGoodreadsCsv,
  parseGoodreadsCsv,
} from './core/goodreadsCsv.js';
import { EXPORTS_DIR, stateStore } from './storage/stateStore.js';

const PORT = Number(process.env.PORT) || 3456;

const app = express();
app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function buildDashboardPayload() {
  const state = stateStore.getState();
  const librishBooks = state.librishSnapshot?.books ?? [];
  const goodreadsBooks = state.goodreadsSnapshot?.books ?? [];
  const diff = computeLibraryDiff(
    librishBooks,
    goodreadsBooks,
    state.settings,
    state.syncedFingerprints
  );

  return {
    librishMeta: state.librishSnapshot
      ? {
          uid: state.librishSnapshot.uid,
          fetchedAt: state.librishSnapshot.fetchedAt,
          source: state.librishSnapshot.source,
          count: state.librishSnapshot.books.length,
        }
      : null,
    goodreadsMeta: state.goodreadsSnapshot
      ? {
          loadedAt: state.goodreadsSnapshot.loadedAt,
          filename: state.goodreadsSnapshot.filename,
          source: state.goodreadsSnapshot.source,
          count: state.goodreadsSnapshot.books.length,
        }
      : null,
    settings: state.settings,
    history: state.history,
    syncedFingerprintCount: Object.keys(state.syncedFingerprints).length,
    diff,
    automation: browserManager.getStatus(),
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

app.get('/api/state', (_req, res) => {
  res.json(buildDashboardPayload());
});

app.get('/api/automation/status', (_req, res) => {
  res.json(browserManager.getStatus());
});

app.post('/api/automation/cancel', async (_req, res) => {
  await browserManager.cancel();
  res.json({ ok: true, automation: browserManager.getStatus() });
});

app.put('/api/settings', async (req, res) => {
  try {
    const patch = req.body as Partial<SyncSettings>;
    await stateStore.updateSettings(patch);
    res.json(buildDashboardPayload());
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/librish/extract', async (req, res) => {
  try {
    const forceRefresh = Boolean(req.body?.forceRefresh);
    await browserManager.extractLibrishLibrary({
      forceRefresh,
      onComplete: async (snapshot) => {
        await stateStore.setLibrishSnapshot(snapshot);
      },
    });
    res.json({ started: true, automation: browserManager.getStatus() });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/librish/import-json', upload.single('file'), async (req, res) => {
  try {
    let rawJsonText = '';
    if (req.file) {
      rawJsonText = req.file.buffer.toString('utf-8');
    } else if (typeof req.body?.json === 'string') {
      rawJsonText = req.body.json;
    } else {
      res.status(400).json({ error: 'Adjunta un archivo JSON de Librish.' });
      return;
    }

    const parsed = JSON.parse(rawJsonText);
    const rawBooks = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.books)
        ? parsed.books
        : null;

    if (!rawBooks) {
      res.status(400).json({
        error: 'El archivo JSON no contiene un array de libros válido (esperado array o { books: [...] }).',
      });
      return;
    }

    const books = normalizeRawLibrishBooks(rawBooks);
    await stateStore.setLibrishSnapshot({
      uid: String(parsed?.uid || 'manual-import'),
      fetchedAt: new Date().toISOString(),
      sourceVersionMillis: null,
      source: 'manual-json',
      books,
    });

    res.json(buildDashboardPayload());
  } catch (err) {
    res.status(400).json({
      error: `No se pudo leer el JSON: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/api/goodreads/upload-csv', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Debes seleccionar el archivo CSV exportado de Goodreads.' });
      return;
    }
    const csvText = req.file.buffer.toString('utf-8');
    const books = parseGoodreadsCsv(csvText);

    await stateStore.setGoodreadsSnapshot({
      loadedAt: new Date().toISOString(),
      filename: req.file.originalname || 'goodreads_library_export.csv',
      source: 'upload',
      books,
    });

    res.json(buildDashboardPayload());
  } catch (err) {
    res.status(400).json({
      error: `Error leyendo el CSV de Goodreads: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/api/goodreads/assisted-export', async (_req, res) => {
  try {
    await browserManager.assistedGoodreadsExport({
      onComplete: async (snapshot) => {
        await stateStore.setGoodreadsSnapshot(snapshot);
      },
    });
    res.json({ started: true, automation: browserManager.getStatus() });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sync/export-csv', async (req, res) => {
  try {
    const requestedIds: string[] = Array.isArray(req.body?.librishIds)
      ? req.body.librishIds
      : [];
    const markAsSynced = Boolean(req.body?.markAsSynced);

    const state = stateStore.getState();
    const librishBooks = state.librishSnapshot?.books ?? [];
    const goodreadsBooks = state.goodreadsSnapshot?.books ?? [];
    const diff = computeLibraryDiff(
      librishBooks,
      goodreadsBooks,
      state.settings,
      state.syncedFingerprints
    );

    const selectedSet = new Set(requestedIds);
    const chosenItems = diff.items.filter((item) => {
      if (!item.mapped || item.action === 'excluded') return false;
      if (selectedSet.size > 0) return selectedSet.has(item.librishId);
      return item.action === 'new' || item.action === 'modified';
    });

    if (chosenItems.length === 0) {
      res.status(400).json({
        error: 'No hay libros seleccionados o pendientes para exportar.',
      });
      return;
    }

    const rows: GoodreadsCsvRow[] = chosenItems
      .map((item) => item.mapped)
      .filter((r): r is GoodreadsCsvRow => Boolean(r));

    const chunks = chunkGoodreadsRows(rows, state.settings.maxRowsPerCsv);
    await fs.mkdir(EXPORTS_DIR, { recursive: true });

    const runId = crypto.randomBytes(4).toString('hex');
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csvFiles: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const suffix = chunks.length > 1 ? `_parte${i + 1}de${chunks.length}` : '';
      const filename = `librish_to_goodreads_${dateStamp}_${runId}${suffix}.csv`;
      const csvContent = generateGoodreadsCsv(chunks[i]);
      await fs.writeFile(path.join(EXPORTS_DIR, filename), csvContent, 'utf-8');
      csvFiles.push(filename);
    }

    const fingerprints: Record<string, string> = {};
    if (markAsSynced) {
      for (const item of chosenItems) {
        if (item.mapped) {
          fingerprints[item.librishId] = computeRowFingerprint(item.mapped);
        }
      }
    }

    const run: SyncRunRecord = {
      id: runId,
      createdAt: new Date().toISOString(),
      bookCount: chosenItems.length,
      newCount: chosenItems.filter((i) => i.action === 'new').length,
      modifiedCount: chosenItems.filter((i) => i.action === 'modified').length,
      filename: csvFiles[0],
      appliedToBaseline: markAsSynced,
      librishIds: chosenItems.map((i) => i.librishId),
      csvFiles,
    };

    await stateStore.addSyncRun(run, markAsSynced ? fingerprints : undefined);

    res.json({
      run,
      downloadUrls: csvFiles.map((f) => `/api/sync/download/${encodeURIComponent(f)}`),
      state: buildDashboardPayload(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/sync/download/:filename', async (req, res) => {
  const safeName = path.basename(req.params.filename);
  if (!safeName.endsWith('.csv')) {
    res.status(400).json({ error: 'Nombre de archivo inválido.' });
    return;
  }
  const fullPath = path.join(EXPORTS_DIR, safeName);
  try {
    await fs.access(fullPath);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    const content = await fs.readFile(fullPath, 'utf-8');
    res.send(content);
  } catch {
    res.status(404).json({ error: 'Archivo CSV no encontrado.' });
  }
});

app.post('/api/sync/assisted-upload', async (req, res) => {
  try {
    const filename = path.basename(String(req.body?.filename || ''));
    if (!filename.endsWith('.csv')) {
      res.status(400).json({ error: 'Archivo CSV no especificado o inválido.' });
      return;
    }
    const fullPath = path.join(EXPORTS_DIR, filename);
    await fs.access(fullPath);
    await browserManager.assistedGoodreadsUpload(fullPath);
    res.json({ started: true, automation: browserManager.getStatus() });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post('/api/sync/history/:id/mark-applied', async (req, res) => {
  const runId = req.params.id;
  const state = stateStore.getState();
  const run = state.history.find((r) => r.id === runId);
  if (!run) {
    res.status(404).json({ error: 'Registro de sincronización no encontrado.' });
    return;
  }

  const librishBooks = state.librishSnapshot?.books ?? [];
  const goodreadsBooks = state.goodreadsSnapshot?.books ?? [];
  const diff = computeLibraryDiff(
    librishBooks,
    goodreadsBooks,
    state.settings,
    state.syncedFingerprints
  );

  const idSet = new Set(run.librishIds);
  const fingerprints: Record<string, string> = {};
  for (const item of diff.items) {
    if (idSet.has(item.librishId) && item.mapped) {
      fingerprints[item.librishId] = computeRowFingerprint(item.mapped);
    }
  }

  await stateStore.markRunApplied(runId, fingerprints);
  res.json(buildDashboardPayload());
});

app.post('/api/sync/clear-fingerprints', async (_req, res) => {
  await stateStore.clearSyncedFingerprints();
  res.json(buildDashboardPayload());
});

app.post('/api/demo/load', async (_req, res) => {
  const { librish, goodreads } = buildDemoSnapshots();
  await stateStore.setLibrishSnapshot(librish);
  await stateStore.setGoodreadsSnapshot(goodreads);
  res.json(buildDashboardPayload());
});

app.post('/api/state/reset', async (_req, res) => {
  await stateStore.resetAll();
  res.json(buildDashboardPayload());
});

// Serve built React frontend if present (production mode)
const distDir = path.resolve(process.cwd(), 'dist');
app.use(express.static(distDir));
app.get('/{*splat}', async (req, res, next) => {
  if (req.path.startsWith('/api')) {
    next();
    return;
  }
  try {
    const html = await fs.readFile(path.join(distDir, 'index.html'), 'utf-8');
    res.type('html').send(html);
  } catch {
    res.status(404).send('Ejecuta "npm run dev" o "npm run build" para cargar la interfaz web.');
  }
});

async function main() {
  await stateStore.init();
  app.listen(PORT, () => {
    console.log(`[Book-Sync] Servidor API escuchando en http://localhost:${PORT}`);
  });
}

void main();
