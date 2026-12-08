import test from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEYS, loadState, saveData, saveLedger, saveConfig, resetDemoData } from '../src/store.js';
import { SAMPLE_FACULTY, SAMPLE_TIMETABLE, DEFAULT_CONFIG } from '../src/data/sample.js';

function createStubStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('corrupt JSON in storage falls back to defaults with a visible notice', () => {
  const stub = createStubStorage({
    [STORAGE_KEYS.data]: '{not valid json',
    [STORAGE_KEYS.ledger]: JSON.stringify({ version: 99, payload: [] })
  });
  const { state, notice } = loadState(stub);
  assert.ok(notice);
  assert.match(notice, /corrupt/i);
  assert.equal(state.faculty.length, SAMPLE_FACULTY.length);
  assert.equal(state.timetable.length, SAMPLE_TIMETABLE.length);
  assert.equal(state.config.dailyCap, DEFAULT_CONFIG.dailyCap);
});

test('unavailable storage falls back safely with notice', () => {
  const { state, notice } = loadState(null);
  assert.ok(notice);
  assert.equal(state.faculty.length, SAMPLE_FACULTY.length);
});

test('save and load roundtrip plus resetDemoData', () => {
  const stub = createStubStorage();
  const customCfg = { ...DEFAULT_CONFIG, dailyCap: 2, baselineMinutes: 18 };
  saveConfig(customCfg, stub);
  saveLedger([], stub);
  saveData({ faculty: SAMPLE_FACULTY.slice(0, 3), timetable: SAMPLE_TIMETABLE.slice(0, 2) }, stub);

  const loaded = loadState(stub);
  assert.equal(loaded.notice, null);
  assert.equal(loaded.state.config.dailyCap, 2);
  assert.equal(loaded.state.config.baselineMinutes, 18);
  assert.equal(loaded.state.ledger.length, 0);
  assert.equal(loaded.state.faculty.length, 3);

  const reset = resetDemoData(stub);
  assert.equal(reset.notice, null);
  assert.equal(reset.state.faculty.length, SAMPLE_FACULTY.length);
  assert.equal(loadState(stub).state.config.dailyCap, DEFAULT_CONFIG.dailyCap);
});
