import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type { DiffAction, SyncDiffItem, SyncSettings } from '../shared/types';
import { api, type DashboardState, type ExportCsvResponse } from './api';

type Tab = 'overview' | 'diff' | 'history' | 'settings';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function actionLabel(action: DiffAction): string {
  switch (action) {
    case 'new':
      return 'Nuevo';
    case 'modified':
      return 'Modificado';
    case 'unchanged':
      return 'Sin cambios';
    case 'excluded':
      return 'Excluido';
  }
}

function matchMethodLabel(method: SyncDiffItem['matchMethod']): string {
  switch (method) {
    case 'isbn13':
      return 'Coincide ISBN-13';
    case 'isbn10':
      return 'Coincide ISBN-10';
    case 'isbn-converted':
      return 'Coincide ISBN (10↔13)';
    case 'title-author':
      return 'Coincide Título + Autor';
    case 'local-history':
      return 'Historial local';
    case 'none':
      return 'No está en Goodreads';
  }
}

export default function App() {
  const [state, setState] = useState<DashboardState | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [forceRefresh, setForceRefresh] = useState(false);
  const [filter, setFilter] = useState<'all' | DiffAction>('all');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [markAsSyncedOnExport, setMarkAsSyncedOnExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastExport, setLastExport] = useState<ExportCsvResponse | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);

  const grFileInputRef = useRef<HTMLInputElement | null>(null);
  const librishJsonInputRef = useRef<HTMLInputElement | null>(null);
  const wasRunningRef = useRef(false);

  const refreshState = useCallback(async (resetSelection = false) => {
    try {
      const data = await api.getState();
      setState(data);
      if (resetSelection) {
        const defaults = data.diff.items
          .filter((i) => i.action === 'new' || i.action === 'modified')
          .map((i) => i.librishId);
        setSelectedIds(new Set(defaults));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshState(true);
  }, [refreshState]);

  // Poll automation status while a Playwright task is running
  useEffect(() => {
    const running = state?.automation.running ?? false;
    if (!running) {
      if (wasRunningRef.current) {
        wasRunningRef.current = false;
        void refreshState(true);
      }
      return;
    }
    wasRunningRef.current = true;

    const timer = window.setInterval(async () => {
      try {
        const auto = await api.getAutomationStatus();
        setState((prev) => (prev ? { ...prev, automation: auto } : prev));
        if (!auto.running) {
          wasRunningRef.current = false;
          await refreshState(true);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [state?.automation.running, refreshState]);

  const diffItems = state?.diff.items ?? [];
  const summary = state?.diff.summary ?? {
    librishTotal: 0,
    goodreadsTotal: 0,
    newCount: 0,
    modifiedCount: 0,
    unchangedCount: 0,
    excludedCount: 0,
  };

  const pendingCount = summary.newCount + summary.modifiedCount;

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return diffItems.filter((item) => {
      if (filter !== 'all' && item.action !== filter) return false;
      if (!q) return true;
      const d = item.librish.bookDetail;
      const haystack = [
        d.title,
        d.subtitle,
        ...d.authors,
        d.isbn13,
        d.isbn10,
        ...item.librish.shelves,
        item.mapped?.['Exclusive Shelf'] ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [diffItems, filter, search]);

  const handleExtractLibrish = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.extractLibrish(forceRefresh);
      setState((prev) => (prev ? { ...prev, automation: res.automation } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadGoodreadsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const next = await api.uploadGoodreadsCsv(file);
      setState(next);
      setSelectedIds(
        new Set(
          next.diff.items
            .filter((i) => i.action === 'new' || i.action === 'modified')
            .map((i) => i.librishId)
        )
      );
      setNotice(`CSV de Goodreads cargado (${next.goodreadsMeta?.count ?? 0} libros).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportLibrishJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const next = await api.importLibrishJson(file);
      setState(next);
      setSelectedIds(
        new Set(
          next.diff.items
            .filter((i) => i.action === 'new' || i.action === 'modified')
            .map((i) => i.librishId)
        )
      );
      setNotice(`Biblioteca de Librish cargada desde JSON (${next.librishMeta?.count ?? 0} libros).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAssistedGoodreadsExport = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.assistedGoodreadsExport();
      setState((prev) => (prev ? { ...prev, automation: res.automation } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportCsv = async (idsOverride?: string[]) => {
    const ids = idsOverride ?? Array.from(selectedIds);
    if (ids.length === 0) {
      setError('Selecciona al menos un libro para generar el CSV.');
      return;
    }
    setError(null);
    setNotice(null);
    setExporting(true);
    try {
      const result = await api.exportSyncCsv(ids, markAsSyncedOnExport);
      setLastExport(result);
      setShowExportModal(true);
      setState(result.state);
      setNotice(
        `CSV generado con ${result.run.bookCount} libro(s). Ya puedes descargarlo o abrir Goodreads Import asistido.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleAssistedUpload = async (filename: string) => {
    setError(null);
    try {
      const res = await api.assistedGoodreadsUpload(filename);
      setState((prev) => (prev ? { ...prev, automation: res.automation } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSettingChange = async (patch: Partial<SyncSettings>) => {
    setError(null);
    try {
      const next = await api.updateSettings(patch);
      setState(next);
      setNotice('Configuración guardada y diferencias recalculadas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadDemo = async () => {
    setError(null);
    try {
      const next = await api.loadDemo();
      setState(next);
      setSelectedIds(
        new Set(
          next.diff.items
            .filter((i) => i.action === 'new' || i.action === 'modified')
            .map((i) => i.librishId)
        )
      );
      setNotice('Datos de ejemplo cargados. Explora la pestaña "Cambios" para ver cómo funciona el emparejamiento y la exportación CSV.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleReset = async () => {
    if (!window.confirm('¿Seguro que quieres borrar los snapshots e historial local?')) return;
    setError(null);
    setLastExport(null);
    try {
      const next = await api.resetState();
      setState(next);
      setSelectedIds(new Set());
      setNotice('Datos locales reiniciados.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectByActions = (actions: DiffAction[]) => {
    const allowed = new Set(actions);
    setSelectedIds(
      new Set(
        diffItems
          .filter((i) => allowed.has(i.action) && i.mapped)
          .map((i) => i.librishId)
      )
    );
  };

  if (loading) {
    return (
      <div className="empty-state" style={{ marginTop: 80 }}>
        <Loader2 size={28} className="spin" />
        <p>Cargando Book-Sync…</p>
      </div>
    );
  }

  const auto = state?.automation;

  return (
    <div className="app-shell">
      <input
        ref={grFileInputRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={handleUploadGoodreadsCsv}
      />
      <input
        ref={librishJsonInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={handleImportLibrishJson}
      />

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-icon">
              <BookOpen size={20} />
            </div>
            <div>
              <div className="brand-title">
                Book-Sync
                <span className="direction-pill">
                  Librish <ArrowRight size={12} /> Goodreads
                </span>
              </div>
              <div className="brand-subtitle">
                Sincronización diferencial local · Sin contraseñas almacenadas
              </div>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Navegación principal">
            <button
              className={`nav-tab ${tab === 'overview' ? 'active' : ''}`}
              onClick={() => setTab('overview')}
            >
              Panel
            </button>
            <button
              className={`nav-tab ${tab === 'diff' ? 'active' : ''}`}
              onClick={() => setTab('diff')}
            >
              Cambios
              {pendingCount > 0 && <span className="tab-count">{pendingCount}</span>}
            </button>
            <button
              className={`nav-tab ${tab === 'history' ? 'active' : ''}`}
              onClick={() => setTab('history')}
            >
              <History size={15} />
              Historial
            </button>
            <button
              className={`nav-tab ${tab === 'settings' ? 'active' : ''}`}
              onClick={() => setTab('settings')}
            >
              <Settings size={15} />
              Configuración
            </button>
          </nav>

          <div className="topbar-actions">
            {!state?.librishMeta && (
              <button className="btn btn-secondary btn-sm" onClick={handleLoadDemo}>
                <Sparkles size={14} /> Probar con demo
              </button>
            )}
            {(state?.librishMeta || state?.goodreadsMeta || (state?.history.length ?? 0) > 0) && (
              <button className="btn btn-ghost btn-sm" onClick={handleReset} title="Limpiar datos locales">
                <Trash2 size={14} /> Reiniciar
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="main-content">
        {error && (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setError(null)}>
              Cerrar
            </button>
          </div>
        )}

        {notice && (
          <div className="alert alert-success">
            <span>{notice}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setNotice(null)}>
              Cerrar
            </button>
          </div>
        )}

        {auto && (auto.running || auto.error || auto.logs.length > 0) && (
          <section className="automation-panel" aria-live="polite">
            <div className="automation-header">
              <div className="automation-title">
                {auto.running ? (
                  <span className={`pulse-dot ${auto.waitingForLogin ? 'warn' : ''}`} />
                ) : auto.error ? (
                  <XCircle size={18} color="#fca5a5" />
                ) : (
                  <CheckCircle2 size={18} color="#6ee7b7" />
                )}
                <span>
                  Navegador asistido: <strong>{auto.step}</strong>
                </span>
              </div>
              {auto.running && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => void api.cancelAutomation().then(() => refreshState(false))}
                >
                  Cancelar
                </button>
              )}
            </div>
            {auto.logs.length > 0 && (
              <div className="automation-logs">
                {auto.logs.map((entry, idx) => (
                  <div key={`${entry.timestamp}-${idx}`} className={`log-line log-${entry.level}`}>
                    <span className="log-time">
                      {new Date(entry.timestamp).toLocaleTimeString('es-ES')}
                    </span>
                    <span>{entry.message}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {lastExport && (
          <div className="alert alert-success" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <div>
              <strong>CSV listo para Goodreads:</strong> {lastExport.run.bookCount} libro(s) (
              {lastExport.run.newCount} nuevos, {lastExport.run.modifiedCount} modificados).
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {lastExport.downloadUrls.map((url, idx) => (
                <a key={url} className="btn btn-secondary btn-sm" href={url} download>
                  <Download size={14} />
                  {lastExport.downloadUrls.length > 1
                    ? `Descargar parte ${idx + 1}`
                    : 'Descargar CSV'}
                </a>
              ))}
              <button
                className="btn btn-goodreads btn-sm"
                disabled={auto?.running}
                onClick={() => void handleAssistedUpload(lastExport.run.filename)}
              >
                <Upload size={14} /> Adjuntar en Goodreads (asistido)
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: OVERVIEW */}
        {tab === 'overview' && (
          <>
            <section className="stats-grid">
              <div className="stat-card">
                <div className="stat-label">En Librish</div>
                <div className="stat-value emerald">{summary.librishTotal}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">En Goodreads</div>
                <div className="stat-value walnut">{summary.goodreadsTotal}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Nuevos</div>
                <div className="stat-value emerald">{summary.newCount}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Modificados</div>
                <div className="stat-value amber">{summary.modifiedCount}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Sin cambios</div>
                <div className="stat-value">{summary.unchangedCount}</div>
              </div>
            </section>

            <section className="pipeline-grid">
              {/* Step 1: Librish */}
              <article className="card step-card">
                <div>
                  <div className={`step-badge ${state?.librishMeta ? 'done' : ''}`}>
                    {state?.librishMeta ? <CheckCircle2 size={14} /> : 'Paso 1'} · Origen
                  </div>
                  <h2 className="step-title">Leer biblioteca de Librish</h2>
                  <p className="step-desc">
                    Abre <code>librish.app</code> en una ventana del navegador. Inicia sesión tú
                    mismo y la app leerá automáticamente tus libros, notas, fechas y valoraciones.
                  </p>
                </div>

                {state?.librishMeta ? (
                  <div className="meta-box">
                    <strong>{state.librishMeta.count} libros cargados</strong>
                    <div>Actualizado: {formatDateTime(state.librishMeta.fetchedAt)}</div>
                    <div>
                      Origen:{' '}
                      {state.librishMeta.source === 'playwright'
                        ? 'Sesión web Librish'
                        : state.librishMeta.source === 'demo'
                          ? 'Datos de ejemplo'
                          : 'JSON manual'}
                    </div>
                  </div>
                ) : (
                  <div className="meta-box">Aún no se ha leído tu biblioteca de Librish.</div>
                )}

                <div className="step-actions">
                  <button
                    className="btn btn-primary"
                    disabled={auto?.running}
                    onClick={handleExtractLibrish}
                  >
                    <RefreshCw size={16} className={auto?.task === 'librish-extract' && auto.running ? 'spin' : ''} />
                    {state?.librishMeta ? 'Volver a leer desde Librish' : 'Conectar con Librish'}
                  </button>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={forceRefresh}
                      onChange={(e) => setForceRefresh(e.target.checked)}
                    />
                    Forzar recarga limpia desde el servidor de Librish
                  </label>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => librishJsonInputRef.current?.click()}
                  >
                    Importar respaldo JSON manualmente
                  </button>
                </div>
              </article>

              {/* Step 2: Goodreads Baseline */}
              <article className="card step-card">
                <div>
                  <div className={`step-badge ${state?.goodreadsMeta ? 'done' : ''}`}>
                    {state?.goodreadsMeta ? <CheckCircle2 size={14} /> : 'Paso 2'} · Comparación
                  </div>
                  <h2 className="step-title">Cargar base actual de Goodreads</h2>
                  <p className="step-desc">
                    Sube tu último <code>goodreads_library_export.csv</code> para detectar duplicados
                    por ISBN/título y sincronizar solo libros nuevos o modificados.
                  </p>
                </div>

                {state?.goodreadsMeta ? (
                  <div className="meta-box">
                    <strong>{state.goodreadsMeta.count} libros en Goodreads</strong>
                    <div>Archivo: {state.goodreadsMeta.filename}</div>
                    <div>Cargado: {formatDateTime(state.goodreadsMeta.loadedAt)}</div>
                  </div>
                ) : (
                  <div className="meta-box">
                    Opcional en la primera vez, pero <strong>muy recomendable</strong> para evitar
                    duplicados si ya tienes libros en Goodreads.
                  </div>
                )}

                <div className="step-actions">
                  <button
                    className="btn btn-goodreads"
                    onClick={() => grFileInputRef.current?.click()}
                  >
                    <Upload size={16} /> Subir CSV de Goodreads
                  </button>
                  <button
                    className="btn btn-secondary"
                    disabled={auto?.running}
                    onClick={handleAssistedGoodreadsExport}
                  >
                    <Download size={16} /> Exportar desde Goodreads (asistido)
                  </button>
                  <a
                    className="btn btn-ghost btn-sm"
                    href="https://www.goodreads.com/review/import"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Abrir Goodreads Import/Export <ExternalLink size={13} />
                  </a>
                </div>
              </article>

              {/* Step 3: Export & Sync */}
              <article className="card step-card">
                <div>
                  <div className={`step-badge ${pendingCount === 0 && summary.librishTotal > 0 ? 'done' : ''}`}>
                    Paso 3 · Destino
                  </div>
                  <h2 className="step-title">Generar y subir a Goodreads</h2>
                  <p className="step-desc">
                    Revisa los cambios detectados, genera el CSV oficial de Goodreads y adjúntalo
                    automáticamente en la página de importación para confirmar.
                  </p>
                </div>

                <div className="meta-box">
                  {summary.librishTotal === 0 ? (
                    <span>Completa primero el Paso 1 para calcular diferencias.</span>
                  ) : pendingCount === 0 ? (
                    <strong>¡Todo está sincronizado! No hay cambios pendientes.</strong>
                  ) : (
                    <>
                      <strong>{pendingCount} libro(s) con cambios pendientes</strong>
                      <div>
                        {summary.newCount} nuevo(s) · {summary.modifiedCount} modificado(s)
                      </div>
                    </>
                  )}
                </div>

                <div className="step-actions">
                  <button
                    className="btn btn-primary"
                    disabled={summary.librishTotal === 0}
                    onClick={() => setTab('diff')}
                  >
                    <FileSpreadsheet size={16} /> Revisar cambios ({pendingCount})
                  </button>
                  <button
                    className="btn btn-secondary"
                    disabled={pendingCount === 0 || exporting}
                    onClick={() => {
                      const ids = diffItems
                        .filter((i) => i.action === 'new' || i.action === 'modified')
                        .map((i) => i.librishId);
                      void handleExportCsv(ids);
                    }}
                  >
                    {exporting ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
                    Generar CSV diferencial ahora
                  </button>
                  {lastExport && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                      <a
                        className="btn btn-secondary btn-sm"
                        style={{ flex: 1 }}
                        href={lastExport.downloadUrls[0]}
                        download
                      >
                        <Download size={14} /> Descargar último CSV
                      </a>
                      <button
                        className="btn btn-goodreads btn-sm"
                        style={{ flex: 1 }}
                        disabled={auto?.running}
                        onClick={() => void handleAssistedUpload(lastExport.run.filename)}
                      >
                        <Upload size={14} /> Adjuntar en Goodreads
                      </button>
                    </div>
                  )}
                </div>
              </article>
            </section>
          </>
        )}

        {/* TAB 2: DIFF REVIEW */}
        {tab === 'diff' && (
          <section>
            {diffItems.length === 0 ? (
              <div className="card empty-state">
                <BookOpen size={34} />
                <h3>No hay libros cargados todavía</h3>
                <p>
                  Ve al <strong>Panel</strong> para leer tu biblioteca de Librish o carga los datos
                  de ejemplo para probar la interfaz.
                </p>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 14 }}>
                  <button className="btn btn-primary" onClick={() => setTab('overview')}>
                    Ir al Panel
                  </button>
                  <button className="btn btn-secondary" onClick={handleLoadDemo}>
                    <Sparkles size={15} /> Cargar demo
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="toolbar">
                  <div className="filter-pills">
                    {(
                      [
                        ['all', `Todos (${diffItems.length})`],
                        ['new', `Nuevos (${summary.newCount})`],
                        ['modified', `Modificados (${summary.modifiedCount})`],
                        ['unchanged', `Sin cambios (${summary.unchangedCount})`],
                        ['excluded', `Excluidos (${summary.excludedCount})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        className={`pill ${filter === key ? 'active' : ''}`}
                        onClick={() => setFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="search-wrap">
                    <Search size={15} />
                    <input
                      className="search-input"
                      placeholder="Buscar por título, autor, ISBN o etiqueta..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                </div>

                <div className="selection-bar">
                  <div>
                    Mostrando <strong>{filteredItems.length}</strong> libros ·{' '}
                    <strong>{selectedIds.size}</strong> seleccionados para exportar
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => selectByActions(['new'])}
                    >
                      Solo nuevos ({summary.newCount})
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => selectByActions(['new', 'modified'])}
                    >
                      Nuevos + modificados ({pendingCount})
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      Limpiar selección
                    </button>
                  </div>
                </div>

                <div className="book-list">
                  {filteredItems.map((item) => {
                    const d = item.librish.bookDetail;
                    const checked = selectedIds.has(item.librishId);
                    const canSelect = item.action !== 'excluded' && Boolean(item.mapped);
                    const cover = d.thumbnail || d.coverImageUrl;

                    return (
                      <div
                        key={item.librishId}
                        className={`book-row ${checked ? 'selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canSelect}
                          onChange={() => toggleSelect(item.librishId)}
                          aria-label={`Seleccionar ${d.title}`}
                        />

                        <div className="book-cover">
                          {cover ? (
                            <img src={cover} alt="" loading="lazy" />
                          ) : (
                            (d.title[0] || '?').toUpperCase()
                          )}
                        </div>

                        <div>
                          <div className="book-title">
                            {d.title}
                            {d.subtitle ? `: ${d.subtitle}` : ''}
                          </div>
                          <div className="book-meta">
                            <span>{d.authors.join(', ') || 'Autor desconocido'}</span>
                            {(d.isbn13 || d.isbn10) && (
                              <span>ISBN: {d.isbn13 || d.isbn10}</span>
                            )}
                            <span>
                              Librish: <strong>{item.librish.status}</strong>
                              {item.librish.rating > 0 ? ` · ${item.librish.rating} ★` : ''}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                            <span className={`badge badge-${item.action}`}>
                              {actionLabel(item.action)}
                            </span>
                            <span className="badge badge-match">
                              {matchMethodLabel(item.matchMethod)}
                            </span>
                            {item.mapped && (
                              <span className="badge badge-unchanged">
                                → {item.mapped['Exclusive Shelf']}
                                {Number(item.mapped['My Rating']) > 0
                                  ? ` · ${item.mapped['My Rating']} ★`
                                  : ''}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="diff-chips">
                          {item.action === 'excluded' && (
                            <div className="diff-chip">{item.excludeReason}</div>
                          )}
                          {item.action === 'new' && item.mapped && (
                            <div className="diff-chip">
                              Se añadirá a <strong>{item.mapped['Exclusive Shelf']}</strong>
                              {item.mapped['Date Read']
                                ? ` (leído el ${item.mapped['Date Read']})`
                                : ''}
                              {item.mapped.Bookshelves ? (
                                <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>
                                  Etiquetas: {item.mapped.Bookshelves}
                                </div>
                              ) : null}
                            </div>
                          )}
                          {item.changes.map((c) => (
                            <div key={c.field} className="diff-chip">
                              <strong>{c.label}:</strong>{' '}
                              <span className="diff-before">{c.before}</span> →{' '}
                              <span className="diff-after">{c.after}</span>
                            </div>
                          ))}
                          {item.action === 'unchanged' && (
                            <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                              Idéntico en Goodreads
                            </span>
                          )}
                        </div>

                        <div>
                          {item.goodreadsUrl && (
                            <a
                              className="btn btn-ghost btn-sm"
                              href={item.goodreadsUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="Ver libro en Goodreads"
                            >
                              Goodreads <ExternalLink size={13} />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {selectedIds.size > 0 && (
                  <div className="sticky-export-bar">
                    <div>
                      <strong>{selectedIds.size} libro(s) seleccionados</strong> para exportar en CSV
                      de Goodreads
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                      <label
                        className="checkbox-row"
                        style={{ color: '#d5e0da', fontSize: '0.82rem' }}
                      >
                        <input
                          type="checkbox"
                          checked={markAsSyncedOnExport}
                          onChange={(e) => setMarkAsSyncedOnExport(e.target.checked)}
                        />
                        Marcar como sincronizados al exportar
                      </label>
                      <button
                        className="btn btn-primary"
                        disabled={exporting}
                        onClick={() => void handleExportCsv()}
                      >
                        {exporting ? (
                          <Loader2 size={16} className="spin" />
                        ) : (
                          <Download size={16} />
                        )}
                        Generar CSV para Goodreads
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* TAB 3: HISTORY */}
        {tab === 'history' && (
          <section className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
              <div>
                <h2 style={{ marginBottom: 6 }}>Historial de sincronizaciones</h2>
                <p className="step-desc">
                  Aquí se guardan los archivos CSV generados localmente en <code>data/exports/</code>{' '}
                  para volver a descargarlos o adjuntarlos en Goodreads cuando quieras.
                </p>
              </div>
              {(state?.syncedFingerprintCount ?? 0) > 0 && (
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    void api
                      .clearSyncedFingerprints()
                      .then((next) => {
                        setState(next);
                        setSelectedIds(
                          new Set(
                            next.diff.items
                              .filter((i) => i.action === 'new' || i.action === 'modified')
                              .map((i) => i.librishId)
                          )
                        );
                        setNotice('Marcas locales restablecidas. Todos los libros no presentes en Goodreads vuelven a mostrarse como pendientes.');
                      })
                      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                  }
                >
                  Restablecer marcas locales ({state?.syncedFingerprintCount})
                </button>
              )}
            </div>

            {!state?.history.length ? (
              <div className="empty-state">
                <History size={30} />
                <h3>Sin exportaciones aún</h3>
                <p>Cuando generes tu primer CSV diferencial, aparecerá aquí.</p>
              </div>
            ) : (
              <div className="history-list">
                {state.history.map((run) => (
                  <div key={run.id} className="meta-box history-row">
                    <div>
                      <strong>{run.filename}</strong>
                      <div>
                        {formatDateTime(run.createdAt)} · {run.bookCount} libro(s) ({run.newCount}{' '}
                        nuevos, {run.modifiedCount} modificados)
                      </div>
                      <div style={{ marginTop: 4 }}>
                        {run.appliedToBaseline ? (
                          <span className="badge badge-new">Marcado como sincronizado</span>
                        ) : (
                          <span className="badge badge-modified">Pendiente de marcar como aplicado</span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {run.csvFiles.map((file, idx) => (
                        <a
                          key={file}
                          className="btn btn-secondary btn-sm"
                          href={`/api/sync/download/${encodeURIComponent(file)}`}
                          download
                        >
                          <Download size={14} />
                          {run.csvFiles.length > 1 ? `Parte ${idx + 1}` : 'Descargar CSV'}
                        </a>
                      ))}
                      <button
                        className="btn btn-goodreads btn-sm"
                        disabled={auto?.running}
                        onClick={() => void handleAssistedUpload(run.filename)}
                      >
                        <Upload size={14} /> Subir asistido
                      </button>
                      {!run.appliedToBaseline && (
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() =>
                            void api
                              .markRunApplied(run.id)
                              .then((next) => {
                                setState(next);
                                setNotice('Sincronización marcada como aplicada.');
                              })
                              .catch((err) =>
                                setError(err instanceof Error ? err.message : String(err))
                              )
                          }
                        >
                          <CheckCircle2 size={14} /> Marcar aplicado
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: SETTINGS */}
        {tab === 'settings' && state && (
          <section className="settings-grid">
            <div className="card">
              <h2 style={{ marginBottom: 14 }}>Mapeo de estados y valoraciones</h2>

              <div className="form-group">
                <label htmlFor="wishlist-map">Libros en «Wishlist» (Librish)</label>
                <select
                  id="wishlist-map"
                  value={state.settings.wishlistMapping}
                  onChange={(e) =>
                    void handleSettingChange({
                      wishlistMapping: e.target.value as SyncSettings['wishlistMapping'],
                    })
                  }
                >
                  <option value="to-read-tagged">
                    Enviar a «to-read» + etiqueta «wishlist» (recomendado)
                  </option>
                  <option value="to-read">Enviar a «to-read» sin etiqueta extra</option>
                  <option value="exclude">No sincronizar libros en Wishlist</option>
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="abandoned-map">Libros «Abandoned» / Abandonados (Librish)</label>
                <select
                  id="abandoned-map"
                  value={state.settings.abandonedMapping}
                  onChange={(e) =>
                    void handleSettingChange({
                      abandonedMapping: e.target.value as SyncSettings['abandonedMapping'],
                    })
                  }
                >
                  <option value="to-read-tagged">
                    Enviar a «to-read» + etiqueta «did-not-finish»
                  </option>
                  <option value="read-tagged">
                    Enviar a «read» + etiqueta «did-not-finish»
                  </option>
                  <option value="exclude">No sincronizar libros abandonados</option>
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="rating-round">
                  Redondeo de estrellas (Librish usa 0.25★, Goodreads solo enteros 1–5★)
                </label>
                <select
                  id="rating-round"
                  value={state.settings.ratingRounding}
                  onChange={(e) =>
                    void handleSettingChange({
                      ratingRounding: e.target.value as SyncSettings['ratingRounding'],
                    })
                  }
                >
                  <option value="nearest">Al entero más cercano (ej. 4.5★ → 5★, 4.25★ → 4★)</option>
                  <option value="floor">Redondear hacia abajo (ej. 4.75★ → 4★)</option>
                  <option value="ceil">Redondear hacia arriba (ej. 4.25★ → 5★)</option>
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="max-rows">Máximo de libros por archivo CSV</label>
                <input
                  id="max-rows"
                  type="number"
                  min={50}
                  max={2000}
                  step={50}
                  value={state.settings.maxRowsPerCsv}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && val >= 50) {
                      void handleSettingChange({ maxRowsPerCsv: val });
                    }
                  }}
                />
                <small style={{ color: 'var(--text-muted)' }}>
                  Goodreads recomienda archivos de hasta 500 libros para evitar tiempos de espera.
                </small>
              </div>
            </div>

            <div className="card">
              <h2 style={{ marginBottom: 14 }}>Campos opcionales a sincronizar</h2>

              <div className="toggle-item">
                <div>
                  <strong>Estanterías personalizadas</strong>
                  <small>
                    Copia tus estanterías de Librish a la columna <code>Bookshelves</code> de
                    Goodreads sin borrar las que ya tengas en Goodreads.
                  </small>
                </div>
                <input
                  type="checkbox"
                  checked={state.settings.includeCustomShelves}
                  onChange={(e) =>
                    void handleSettingChange({ includeCustomShelves: e.target.checked })
                  }
                />
              </div>

              <div className="toggle-item">
                <div>
                  <strong>Reseñas</strong>
                  <small>
                    Incluye el texto de tus reseñas en <code>My Review</code> y marca{' '}
                    <code>Spoiler</code> si corresponde.
                  </small>
                </div>
                <input
                  type="checkbox"
                  checked={state.settings.includeReviews}
                  onChange={(e) =>
                    void handleSettingChange({ includeReviews: e.target.checked })
                  }
                />
              </div>

              <div className="toggle-item">
                <div>
                  <strong>Notas y citas personales</strong>
                  <small>
                    Agrupa tus notas y citas de Librish dentro del campo <code>Private Notes</code>{' '}
                    de Goodreads.
                  </small>
                </div>
                <input
                  type="checkbox"
                  checked={state.settings.includeNotesAndQuotes}
                  onChange={(e) =>
                    void handleSettingChange({ includeNotesAndQuotes: e.target.checked })
                  }
                />
              </div>

              <div className="toggle-item">
                <div>
                  <strong>Libros en propiedad (Owned Copies)</strong>
                  <small>
                    Marca <code>Owned Copies = 1</code> cuando el libro figura como «Owned» en
                    Librish.
                  </small>
                </div>
                <input
                  type="checkbox"
                  checked={state.settings.includeOwnedCopies}
                  onChange={(e) =>
                    void handleSettingChange({ includeOwnedCopies: e.target.checked })
                  }
                />
              </div>
            </div>
          </section>
        )}
      </main>

      {showExportModal && lastExport && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-modal-title"
          onClick={() => setShowExportModal(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <div className="step-badge done" style={{ marginBottom: 4 }}>
                  <CheckCircle2 size={14} /> CSV generado correctamente
                </div>
                <h2 id="export-modal-title">Listo para importar en Goodreads</h2>
              </div>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setShowExportModal(false)}
              >
                Cerrar
              </button>
            </div>

            <div className="meta-box">
              <strong>{lastExport.run.filename}</strong>
              <div>
                {lastExport.run.bookCount} libro(s) incluidos: {lastExport.run.newCount} nuevo(s) ·{' '}
                {lastExport.run.modifiedCount} modificado(s)
              </div>
              <div style={{ marginTop: 4 }}>
                Guardado en <code>data/exports/{lastExport.run.filename}</code>
              </div>
            </div>

            <div className="modal-actions">
              {lastExport.downloadUrls.map((url, idx) => (
                <a key={url} className="btn btn-primary" href={url} download>
                  <Download size={16} />
                  {lastExport.downloadUrls.length > 1
                    ? `Descargar CSV (parte ${idx + 1} de ${lastExport.downloadUrls.length})`
                    : 'Descargar archivo CSV'}
                </a>
              ))}

              <button
                className="btn btn-goodreads"
                disabled={auto?.running}
                onClick={() => {
                  setShowExportModal(false);
                  void handleAssistedUpload(lastExport.run.filename);
                }}
              >
                <Upload size={16} /> Abrir Goodreads y adjuntar CSV automáticamente
              </button>

              {!lastExport.run.appliedToBaseline && (
                <button
                  className="btn btn-secondary"
                  onClick={() =>
                    void api
                      .markRunApplied(lastExport.run.id)
                      .then((next) => {
                        setState(next);
                        setLastExport((prev) =>
                          prev
                            ? {
                                ...prev,
                                run: { ...prev.run, appliedToBaseline: true },
                              }
                            : prev
                        );
                        setNotice('Sincronización marcada como importada en Goodreads.');
                      })
                      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                  }
                >
                  <CheckCircle2 size={16} /> Marcar como importado en Goodreads
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
