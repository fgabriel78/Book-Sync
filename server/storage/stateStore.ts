import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_SYNC_SETTINGS,
  type GoodreadsSnapshot,
  type LibrishSnapshot,
  type PersistedState,
  type SyncRunRecord,
  type SyncSettings,
} from '../../shared/types.js';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

function createEmptyState(): PersistedState {
  return {
    librishSnapshot: null,
    goodreadsSnapshot: null,
    settings: { ...DEFAULT_SYNC_SETTINGS },
    history: [],
    syncedFingerprints: {},
  };
}

class StateStore {
  private state: PersistedState = createEmptyState();
  private loaded = false;

  async init(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.mkdir(EXPORTS_DIR, { recursive: true });

    try {
      const raw = await fs.readFile(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      this.state = {
        librishSnapshot: parsed.librishSnapshot ?? null,
        goodreadsSnapshot: parsed.goodreadsSnapshot ?? null,
        settings: {
          ...DEFAULT_SYNC_SETTINGS,
          ...(parsed.settings ?? {}),
        },
        history: Array.isArray(parsed.history) ? parsed.history : [],
        syncedFingerprints:
          parsed.syncedFingerprints && typeof parsed.syncedFingerprints === 'object'
            ? parsed.syncedFingerprints
            : {},
      };
    } catch {
      this.state = createEmptyState();
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmpFile = `${STATE_FILE}.tmp`;
    await fs.writeFile(tmpFile, JSON.stringify(this.state, null, 2), 'utf-8');
    await fs.rename(tmpFile, STATE_FILE);
  }

  getState(): PersistedState {
    return this.state;
  }

  async setLibrishSnapshot(snapshot: LibrishSnapshot | null): Promise<void> {
    this.state.librishSnapshot = snapshot;
    await this.persist();
  }

  async setGoodreadsSnapshot(snapshot: GoodreadsSnapshot | null): Promise<void> {
    this.state.goodreadsSnapshot = snapshot;
    await this.persist();
  }

  async updateSettings(patch: Partial<SyncSettings>): Promise<SyncSettings> {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
    };
    await this.persist();
    return this.state.settings;
  }

  async addSyncRun(
    run: SyncRunRecord,
    fingerprintsToRecord?: Record<string, string>
  ): Promise<void> {
    this.state.history.unshift(run);
    if (this.state.history.length > 50) {
      this.state.history = this.state.history.slice(0, 50);
    }
    if (fingerprintsToRecord) {
      this.state.syncedFingerprints = {
        ...this.state.syncedFingerprints,
        ...fingerprintsToRecord,
      };
    }
    await this.persist();
  }

  async markRunApplied(
    runId: string,
    fingerprintsToRecord: Record<string, string>
  ): Promise<SyncRunRecord | null> {
    const run = this.state.history.find((r) => r.id === runId);
    if (!run) return null;
    run.appliedToBaseline = true;
    this.state.syncedFingerprints = {
      ...this.state.syncedFingerprints,
      ...fingerprintsToRecord,
    };
    await this.persist();
    return run;
  }

  async clearSyncedFingerprints(): Promise<void> {
    this.state.syncedFingerprints = {};
    for (const run of this.state.history) {
      run.appliedToBaseline = false;
    }
    await this.persist();
  }

  async resetAll(): Promise<void> {
    this.state = createEmptyState();
    await this.persist();
  }
}

export const stateStore = new StateStore();
