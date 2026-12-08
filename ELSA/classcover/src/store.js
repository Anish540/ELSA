import {
  DEFAULT_CONFIG,
  SAMPLE_FACULTY,
  SAMPLE_TIMETABLE,
  SAMPLE_LEDGER
} from './data/sample.js';

export const STORAGE_KEYS = {
  ledger: 'classcover:v1:ledger',
  config: 'classcover:v1:config',
  data: 'classcover:v1:data'
};

const SCHEMA_VERSION = 1;

/**
 * @typedef {Object} AppState
 * @property {import('./data/sample.js').Faculty[]} faculty
 * @property {import('./data/sample.js').TimetableEntry[]} timetable
 * @property {import('./data/sample.js').LedgerEntry[]} ledger
 * @property {import('./data/sample.js').Config & { baselineMinutes?: number | null }} config
 */

function defaultState() {
  return {
    faculty: structuredClone(SAMPLE_FACULTY),
    timetable: structuredClone(SAMPLE_TIMETABLE),
    ledger: structuredClone(SAMPLE_LEDGER),
    config: {
      ...structuredClone(DEFAULT_CONFIG),
      baselineMinutes: null
    }
  };
}

function getStorage(storageOverride) {
  if (storageOverride !== undefined) return storageOverride;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson(storage, key) {
  const raw = storage.getItem(key);
  if (raw === null || raw === undefined) return { missing: true, value: null };
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || parsed.version !== SCHEMA_VERSION) {
    throw new Error(`Invalid schema for ${key}`);
  }
  return { missing: false, value: parsed.payload };
}

function writeJson(storage, key, payload) {
  if (!storage) return { ok: false, notice: 'Browser storage unavailable; changes are kept for this session only.' };
  try {
    storage.setItem(key, JSON.stringify({ version: SCHEMA_VERSION, payload }));
    return { ok: true, notice: null };
  } catch {
    return { ok: false, notice: 'Could not save to localStorage (quota or privacy mode).' };
  }
}

/**
 * Load persisted state or fall back to defaults with a user-visible notice on error.
 * @param {Storage | null} [storageOverride]
 * @returns {{ state: AppState, notice: string | null }}
 */
export function loadState(storageOverride) {
  const defaults = defaultState();
  const storage = getStorage(storageOverride);
  if (!storage) {
    return {
      state: defaults,
      notice: 'localStorage is unavailable; running with in-memory demo data.'
    };
  }

  const notices = [];
  const state = defaultState();

  try {
    const res = readJson(storage, STORAGE_KEYS.data);
    if (!res.missing) {
      if (!Array.isArray(res.value?.faculty) || !Array.isArray(res.value?.timetable)) {
        throw new Error('Corrupt data payload');
      }
      state.faculty = res.value.faculty;
      state.timetable = res.value.timetable;
    }
  } catch {
    notices.push('Saved faculty/timetable data was corrupt and reset to demo defaults.');
  }

  try {
    const res = readJson(storage, STORAGE_KEYS.ledger);
    if (!res.missing) {
      if (!Array.isArray(res.value)) throw new Error('Corrupt ledger payload');
      state.ledger = res.value;
    }
  } catch {
    notices.push('Saved substitution ledger was corrupt and reset to demo defaults.');
  }

  try {
    const res = readJson(storage, STORAGE_KEYS.config);
    if (!res.missing) {
      if (!res.value || typeof res.value !== 'object' || !res.value.weights) {
        throw new Error('Corrupt config payload');
      }
      state.config = {
        ...defaults.config,
        ...res.value,
        weights: { ...defaults.config.weights, ...res.value.weights }
      };
    }
  } catch {
    notices.push('Saved configuration was corrupt and reset to defaults.');
  }

  return {
    state,
    notice: notices.length > 0 ? notices.join(' ') : null
  };
}

/**
 * Persist faculty and timetable data.
 * @param {{ faculty: AppState['faculty'], timetable: AppState['timetable'] }} data
 * @param {Storage | null} [storageOverride]
 */
export function saveData(data, storageOverride) {
  return writeJson(getStorage(storageOverride), STORAGE_KEYS.data, data);
}

/**
 * Persist substitution ledger.
 * @param {AppState['ledger']} ledger
 * @param {Storage | null} [storageOverride]
 */
export function saveLedger(ledger, storageOverride) {
  return writeJson(getStorage(storageOverride), STORAGE_KEYS.ledger, ledger);
}

/**
 * Persist configuration.
 * @param {AppState['config']} config
 * @param {Storage | null} [storageOverride]
 */
export function saveConfig(config, storageOverride) {
  return writeJson(getStorage(storageOverride), STORAGE_KEYS.config, config);
}

/**
 * Reset all persisted keys back to the seeded demo data.
 * @param {Storage | null} [storageOverride]
 * @returns {{ state: AppState, notice: string | null }}
 */
export function resetDemoData(storageOverride) {
  const storage = getStorage(storageOverride);
  const state = defaultState();
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEYS.data);
      storage.removeItem(STORAGE_KEYS.ledger);
      storage.removeItem(STORAGE_KEYS.config);
    } catch {
      return { state, notice: 'Reset in-memory data; could not clear localStorage.' };
    }
  }
  return { state, notice: null };
}
