import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, validateFaculty, validateTimetable, validateAbsences } from '../src/validate.js';
import { DEFAULT_CONFIG, SAMPLE_FACULTY, SAMPLE_TIMETABLE } from '../src/data/sample.js';

test('sample data passes validateFaculty and validateTimetable', () => {
  const fRes = validateFaculty(SAMPLE_FACULTY);
  assert.equal(fRes.ok, true, JSON.stringify(fRes.errors));
  const tRes = validateTimetable(SAMPLE_TIMETABLE, SAMPLE_FACULTY, DEFAULT_CONFIG);
  assert.equal(tRes.ok, true, JSON.stringify(tRes.errors));
});

test('parseCsv handles BOM, CRLF, and quoted fields', () => {
  const csv = '\uFEFFid,name,dept,subjects,labQualified\r\nF01,"Rao, Ananya",IT,"DBMS;""DBMS Lab""",true\r\n';
  const parsed = parseCsv(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].name, 'Rao, Ananya');
  assert.equal(parsed.rows[0].subjects, 'DBMS;"DBMS Lab"');
});

test('parseCsv rejects malformed row with row number and >1MB or >5000 rows', () => {
  const bad = 'id,name\n1,Alice\n2,Bob,Extra\n';
  const res = parseCsv(bad);
  assert.equal(res.ok, false);
  assert.equal(res.errors[0].row, 3);

  const big = 'a,b\n' + 'x,y\n'.repeat(5001);
  const resRows = parseCsv(big);
  assert.equal(resRows.ok, false);
  assert.match(resRows.errors[0].message, /5000/);

  const huge = 'a\n' + 'x'.repeat(1024 * 1024 + 10);
  const resBytes = parseCsv(huge);
  assert.equal(resBytes.ok, false);
  assert.match(resBytes.errors[0].message, /1 MB/);
});

test('validateTimetable rejects unknown faculty and clashing rows', () => {
  const unknown = [{ day: 'Mon', period: 1, facultyId: 'F99', classId: 'I BSc IT-A', subject: 'DBMS', type: 'theory' }];
  const r1 = validateTimetable(unknown, SAMPLE_FACULTY, DEFAULT_CONFIG);
  assert.equal(r1.ok, false);
  assert.equal(r1.errors[0].field, 'facultyId');
  assert.equal(r1.errors[0].row, 2);

  const clash = [
    { day: 'Mon', period: 1, facultyId: 'F01', classId: 'I BSc IT-A', subject: 'DBMS', type: 'theory' },
    { day: 'Mon', period: 1, facultyId: 'F01', classId: 'II BSc IT-A', subject: 'DBMS', type: 'theory' }
  ];
  const r2 = validateTimetable(clash, SAMPLE_FACULTY, DEFAULT_CONFIG);
  assert.equal(r2.ok, false);
  assert.equal(r2.errors[0].row, 3);
  assert.match(r2.errors[0].message, /double-booked/);
});

test('validateAbsences rejects Sunday and emits INFO for zero affected slots', () => {
  const sunday = validateAbsences([{ facultyId: 'F01', periods: 'all' }], SAMPLE_FACULTY, DEFAULT_CONFIG, '2026-12-13');
  assert.equal(sunday.ok, false);
  assert.match(sunday.errors[0].message, /Sunday/);

  // F01 is free on Wed P7 in SAMPLE_TIMETABLE
  const zeroSlots = validateAbsences([{ facultyId: 'F01', periods: [7] }], SAMPLE_FACULTY, DEFAULT_CONFIG, '2026-12-09', SAMPLE_TIMETABLE);
  assert.equal(zeroSlots.ok, true);
  assert.equal(zeroSlots.infos.length, 1);
  assert.equal(zeroSlots.infos[0].facultyId, 'F01');
});
