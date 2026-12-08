/**
 * CSV parsing and domain validation helpers (pure, zero-DOM).
 */
const MAX_CSV_BYTES = 1024 * 1024;
const MAX_CSV_ROWS = 5000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * @typedef {{ row: number, field: string, message: string }} ValidationError
 * @typedef {import('./data/sample.js').Faculty} Faculty
 * @typedef {import('./data/sample.js').TimetableEntry} TimetableEntry
 * @typedef {import('./data/sample.js').Config} Config
 */

const csvErr = (row, field, message) => ({ ok: false, headers: [], rows: [], errors: [{ row, field, message }] });

/**
 * Parse RFC-4180 CSV text (UTF-8 BOM, quoted fields, CRLF/LF; <= 1 MB and <= 5000 rows).
 * @param {string} text
 * @returns {{ ok: boolean, headers: string[], rows: Record<string, string | number>[], errors: ValidationError[] }}
 */
export function parseCsv(text) {
  if (typeof text !== 'string') return csvErr(0, 'file', 'CSV content must be text');
  if (new TextEncoder().encode(text).length > MAX_CSV_BYTES) return csvErr(0, 'file', 'CSV exceeds 1 MB limit');
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!clean.trim()) return csvErr(1, 'csv', 'CSV is empty');

  /** @type {string[][]} */
  const matrix = [];
  let row = [], cell = '', inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
      continue;
    }
    if (ch === '"') {
      if (cell.length > 0) return csvErr(matrix.length + 1, 'csv', 'Unexpected quote inside unquoted field');
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim()); cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) matrix.push(row);
      row = []; cell = '';
      if (matrix.length - 1 > MAX_CSV_ROWS) return csvErr(matrix.length, 'file', `CSV exceeds ${MAX_CSV_ROWS} row limit`);
    } else {
      cell += ch;
    }
  }
  if (inQuotes) return csvErr(matrix.length + 1, 'csv', 'Unterminated quoted field');
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((v) => v !== '')) matrix.push(row);
  }
  if (!matrix.length) return csvErr(1, 'csv', 'CSV has no rows');
  if (matrix.length - 1 > MAX_CSV_ROWS) return csvErr(matrix.length, 'file', `CSV exceeds ${MAX_CSV_ROWS} row limit`);

  const headers = matrix[0].map((h) => h.trim());
  const errors = [], rows = [];
  for (let r = 1; r < matrix.length; r++) {
    const vals = matrix[r];
    if (vals.length !== headers.length) {
      errors.push({ row: r + 1, field: 'csv', message: `Expected ${headers.length} columns, got ${vals.length}` });
      continue;
    }
    const obj = /** @type {Record<string, string | number>} */ ({ _row: r + 1 });
    headers.forEach((h, c) => { obj[h] = vals[c]; });
    rows.push(obj);
  }
  return { ok: errors.length === 0, headers, rows, errors };
}

function parseBool(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  if (['true', 'yes', '1', 'y'].includes(s)) return true;
  if (['false', 'no', '0', 'n', ''].includes(s)) return false;
  return null;
}

/**
 * Validate faculty records from CSV or objects.
 * @param {Array<Record<string, any>>} rows
 * @returns {{ ok: boolean, errors: ValidationError[], data: Faculty[] }}
 */
export function validateFaculty(rows) {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, errors: [{ row: 1, field: 'faculty', message: 'Faculty list cannot be empty' }], data: [] };
  const required = ['id', 'name', 'dept', 'subjects', 'labQualified'];
  const errors = [], seenIds = new Set(), data = [];

  rows.forEach((raw, idx) => {
    const rowNum = Number(raw._row) || idx + 2;
    for (const col of required) if (!(col in raw)) errors.push({ row: rowNum, field: col, message: `Missing column "${col}"` });
    const id = String(raw.id ?? '').trim(), name = String(raw.name ?? '').trim(), dept = String(raw.dept ?? '').trim();
    if (!id) errors.push({ row: rowNum, field: 'id', message: 'Faculty id is required' });
    else if (seenIds.has(id)) errors.push({ row: rowNum, field: 'id', message: `Duplicate faculty id "${id}"` });
    seenIds.add(id);
    if (!name) errors.push({ row: rowNum, field: 'name', message: 'Faculty name is required' });
    if (!dept) errors.push({ row: rowNum, field: 'dept', message: 'Department is required' });

    const subjects = Array.isArray(raw.subjects)
      ? raw.subjects.map((s) => String(s).trim()).filter(Boolean)
      : String(raw.subjects ?? '').split(/[;|,]/).map((s) => s.trim()).filter(Boolean);
    const labQualified = parseBool(raw.labQualified);
    if (labQualified === null) errors.push({ row: rowNum, field: 'labQualified', message: `Invalid labQualified value "${raw.labQualified}"` });
    data.push({ id, name, dept, subjects, labQualified: Boolean(labQualified) });
  });
  return errors.length ? { ok: false, errors, data: [] } : { ok: true, errors: [], data };
}

/**
 * Validate timetable entries against faculty list and config.
 * @param {Array<Record<string, any>>} rows
 * @param {Faculty[]} faculty
 * @param {Config} config
 * @returns {{ ok: boolean, errors: ValidationError[], data: TimetableEntry[] }}
 */
export function validateTimetable(rows, faculty, config) {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, errors: [{ row: 1, field: 'timetable', message: 'Timetable cannot be empty' }], data: [] };
  const required = ['day', 'period', 'facultyId', 'classId', 'subject', 'type'];
  const facultyIds = new Set(faculty.map((f) => f.id));
  const validDays = new Set(config.days);
  const facultySlots = new Set(), classSlots = new Set(), errors = [], data = [];

  rows.forEach((raw, idx) => {
    const rowNum = Number(raw._row) || idx + 2;
    for (const col of required) if (!(col in raw)) errors.push({ row: rowNum, field: col, message: `Missing column "${col}"` });
    const day = String(raw.day ?? '').trim(), period = Number(raw.period);
    const facultyId = String(raw.facultyId ?? '').trim(), classId = String(raw.classId ?? '').trim();
    const subject = String(raw.subject ?? '').trim(), type = String(raw.type ?? '').trim().toLowerCase();

    if (!validDays.has(day)) errors.push({ row: rowNum, field: 'day', message: `Invalid day "${day}" (expected ${config.days.join(', ')})` });
    if (!Number.isInteger(period) || period < 1 || period > config.periodsPerDay) errors.push({ row: rowNum, field: 'period', message: `Period must be 1..${config.periodsPerDay}, got "${raw.period}"` });
    if (!facultyIds.has(facultyId)) errors.push({ row: rowNum, field: 'facultyId', message: `Unknown facultyId "${facultyId}"` });
    if (!classId) errors.push({ row: rowNum, field: 'classId', message: 'classId is required' });
    if (!subject) errors.push({ row: rowNum, field: 'subject', message: 'subject is required' });
    if (type !== 'theory' && type !== 'lab') errors.push({ row: rowNum, field: 'type', message: `Invalid type "${raw.type}" (expected theory or lab)` });

    const fKey = `${day}|${period}|${facultyId}`, cKey = `${day}|${period}|${classId}`;
    if (facultySlots.has(fKey)) errors.push({ row: rowNum, field: 'facultyId', message: `Faculty "${facultyId}" double-booked on ${day} P${period}` });
    if (classSlots.has(cKey)) errors.push({ row: rowNum, field: 'classId', message: `Class "${classId}" has two entries on ${day} P${period}` });
    facultySlots.add(fKey); classSlots.add(cKey);
    data.push({ day: /** @type {TimetableEntry['day']} */ (day), period, facultyId, classId, subject, type: /** @type {'theory'|'lab'} */ (type) });
  });
  return errors.length ? { ok: false, errors, data: [] } : { ok: true, errors: [], data };
}

function strictWeekday(isoDate) {
  if (typeof isoDate !== 'string' || !ISO_DATE_RE.test(isoDate)) return null;
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== isoDate) return null;
  return WEEKDAYS[dt.getUTCDay()];
}

/**
 * Validate absences for a given ISO date.
 * @param {Array<{ facultyId: string, periods: 'all' | number[] }>} absences
 * @param {Faculty[]} faculty
 * @param {Config} config
 * @param {string} date
 * @param {TimetableEntry[]} [timetable]
 * @returns {{ ok: boolean, errors: ValidationError[], infos: { facultyId: string, message: string }[], data: Array<{ facultyId: string, periods: 'all' | number[] }> }}
 */
export function validateAbsences(absences, faculty, config, date, timetable) {
  const errors = [], infos = [], day = strictWeekday(date);
  if (!day) errors.push({ row: 0, field: 'date', message: `Invalid ISO date "${date}"` });
  else if (!config.days.includes(day)) {
    errors.push({ row: 0, field: 'date', message: `No classes on ${day === 'Sun' ? 'Sunday' : day === 'Sat' ? 'Saturday' : day}` });
  }
  const facultyMap = new Map(faculty.map((f) => [f.id, f]));
  const seen = new Set(), data = [];

  (absences || []).forEach((abs, idx) => {
    const row = idx + 1;
    if (!abs || !facultyMap.has(abs.facultyId)) return errors.push({ row, field: 'facultyId', message: `Unknown faculty "${abs?.facultyId ?? ''}"` });
    if (seen.has(abs.facultyId)) return errors.push({ row, field: 'facultyId', message: `Duplicate absence for "${abs.facultyId}"` });
    seen.add(abs.facultyId);

    const p = abs.periods;
    const valid = p === 'all' || (Array.isArray(p) && p.length > 0 && p.every((n) => Number.isInteger(n) && n >= 1 && n <= config.periodsPerDay));
    if (!valid) return errors.push({ row, field: 'periods', message: `Invalid periods for ${abs.facultyId}` });

    if (day && Array.isArray(timetable)) {
      const covered = timetable.filter((t) => t.day === day && t.facultyId === abs.facultyId && (p === 'all' || p.includes(t.period)));
      if (!covered.length) {
        const person = facultyMap.get(abs.facultyId);
        infos.push({ facultyId: abs.facultyId, message: `${person?.name || abs.facultyId} has 0 scheduled classes in selected periods on ${day}` });
      }
    }
    data.push({ facultyId: abs.facultyId, periods: p === 'all' ? 'all' : [...new Set(p)].sort((a, b) => a - b) });
  });
  return { ok: !errors.length, errors, infos, data: errors.length ? [] : data };
}
