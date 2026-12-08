import type {
  AutomationStatus,
  DiffResult,
  SyncRunRecord,
  SyncSettings,
} from '../shared/types';

export interface DashboardState {
  librishMeta: {
    uid: string;
    fetchedAt: string;
    source: 'playwright' | 'manual-json' | 'demo';
    count: number;
  } | null;
  goodreadsMeta: {
    loadedAt: string;
    filename: string;
    source: 'upload' | 'playwright' | 'demo';
    count: number;
  } | null;
  settings: SyncSettings;
  history: SyncRunRecord[];
  syncedFingerprintCount: number;
  diff: DiffResult;
  automation: AutomationStatus;
}

export interface ExportCsvResponse {
  run: SyncRunRecord;
  downloadUrls: string[];
  state: DashboardState;
}

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getState: () => fetch('/api/state').then(handleResponse<DashboardState>),

  getAutomationStatus: () =>
    fetch('/api/automation/status').then(handleResponse<AutomationStatus>),

  cancelAutomation: () =>
    fetch('/api/automation/cancel', { method: 'POST' }).then(
      handleResponse<{ ok: boolean; automation: AutomationStatus }>
    ),

  updateSettings: (patch: Partial<SyncSettings>) =>
    fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then(handleResponse<DashboardState>),

  extractLibrish: (forceRefresh: boolean) =>
    fetch('/api/librish/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceRefresh }),
    }).then(handleResponse<{ started: boolean; automation: AutomationStatus }>),

  importLibrishJson: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return fetch('/api/librish/import-json', {
      method: 'POST',
      body: form,
    }).then(handleResponse<DashboardState>);
  },

  uploadGoodreadsCsv: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return fetch('/api/goodreads/upload-csv', {
      method: 'POST',
      body: form,
    }).then(handleResponse<DashboardState>);
  },

  assistedGoodreadsExport: () =>
    fetch('/api/goodreads/assisted-export', { method: 'POST' }).then(
      handleResponse<{ started: boolean; automation: AutomationStatus }>
    ),

  exportSyncCsv: (librishIds: string[], markAsSynced: boolean) =>
    fetch('/api/sync/export-csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ librishIds, markAsSynced }),
    }).then(handleResponse<ExportCsvResponse>),

  assistedGoodreadsUpload: (filename: string) =>
    fetch('/api/sync/assisted-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
    }).then(handleResponse<{ started: boolean; automation: AutomationStatus }>),

  markRunApplied: (runId: string) =>
    fetch(`/api/sync/history/${encodeURIComponent(runId)}/mark-applied`, {
      method: 'POST',
    }).then(handleResponse<DashboardState>),

  clearSyncedFingerprints: () =>
    fetch('/api/sync/clear-fingerprints', { method: 'POST' }).then(
      handleResponse<DashboardState>
    ),

  loadDemo: () =>
    fetch('/api/demo/load', { method: 'POST' }).then(handleResponse<DashboardState>),

  resetState: () =>
    fetch('/api/state/reset', { method: 'POST' }).then(handleResponse<DashboardState>),
};
