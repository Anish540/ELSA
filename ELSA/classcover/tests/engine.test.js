import test from 'node:test';
import assert from 'node:assert/strict';
import {
  weekdayOf,
  getAffectedSlots,
  getCandidates,
  buildPlan,
  verifyPlan,
  applyOverride,
  commitPlan,
  undoLastCommit,
  fairnessSpread,
  simulateMonth,
  formatNoticeText
} from '../src/engine.js';
import { DEFAULT_CONFIG, SAMPLE_FACULTY, SAMPLE_TIMETABLE, DEMO_SCENARIO } from '../src/data/sample.js';

const mkConfig = (overrides = {}) => ({
  ...DEFAULT_CONFIG,
  weights: { ...DEFAULT_CONFIG.weights },
  ...overrides
});

test('weekdayOf is UTC-consistent regardless of date boundary', () => {
  assert.equal(weekdayOf('2026-12-09'), 'Wed');
  assert.equal(weekdayOf('2026-12-10'), 'Thu');
  assert.equal(weekdayOf('2026-12-13'), 'Sun');
  assert.equal(weekdayOf('2026-01-01'), 'Thu');
});

test('absent staff and busy staff are excluded; no double-booking in a plan', () => {
  const faculty = [
    { id: 'A', name: 'Absent', dept: 'IT', subjects: ['DBMS'], labQualified: false },
    { id: 'B', name: 'Busy', dept: 'IT', subjects: ['DBMS'], labQualified: false },
    { id: 'C', name: 'Free1', dept: 'IT', subjects: ['DBMS'], labQualified: false },
    { id: 'D', name: 'Free2', dept: 'CS', subjects: ['Python'], labQualified: false }
  ];
  const timetable = [
    { day: 'Mon', period: 1, facultyId: 'A', classId: 'C1', subject: 'DBMS', type: 'theory' },
    { day: 'Mon', period: 1, facultyId: 'B', classId: 'C2', subject: 'OS', type: 'theory' },
    { day: 'Mon', period: 2, facultyId: 'A', classId: 'C1', subject: 'DBMS', type: 'theory' }
  ];
  const plan = buildPlan({ faculty, timetable, absences: [{ facultyId: 'A', periods: 'all' }], ledger: [], config: mkConfig(), date: '2026-12-07' });
  assert.equal(plan.assignments.length, 2);
  assert.ok(plan.assignments.every((a) => a.substituteId !== 'A'));
  assert.notEqual(plan.assignments[0].substituteId, 'B');
  assert.equal(verifyPlan(plan, { faculty, timetable, absences: [{ facultyId: 'A', periods: 'all' }], ledger: [], config: mkConfig(), date: '2026-12-07' }).ok, true);
});

test('daily cap is respected and lab slot only gets lab-qualified staff', () => {
  const faculty = [
    { id: 'A', name: 'Absent', dept: 'IT', subjects: ['Lab'], labQualified: true },
    { id: 'Q', name: 'Qual', dept: 'IT', subjects: ['Lab'], labQualified: true },
    { id: 'U', name: 'Unqual', dept: 'IT', subjects: ['Theory'], labQualified: false }
  ];
  const timetable = [
    { day: 'Mon', period: 1, facultyId: 'A', classId: 'C1', subject: 'Lab', type: 'lab' },
    { day: 'Mon', period: 2, facultyId: 'A', classId: 'C1', subject: 'Lab', type: 'lab' },
    { day: 'Mon', period: 3, facultyId: 'A', classId: 'C1', subject: 'Theory', type: 'theory' }
  ];
  const config = mkConfig({ dailyCap: 1 });
  const plan = buildPlan({ faculty, timetable, absences: [{ facultyId: 'A', periods: 'all' }], ledger: [], config, date: '2026-12-07' });
  const lab1 = plan.assignments.find((a) => a.slot.period === 1);
  assert.equal(lab1.substituteId, 'Q');
  const p3 = plan.assignments.find((a) => a.slot.period === 3);
  assert.equal(p3.substituteId, 'U');
  // P2 is lab, Q is at dailyCap=1, U is not labQualified -> unresolved
  assert.equal(plan.unresolved.length, 1);
  assert.equal(plan.unresolved[0].slot.period, 2);
});

test('lower monthly count wins, and same-dept preferred when fairness ties', () => {
  const faculty = [
    { id: 'A', name: 'Absent', dept: 'IT', subjects: ['DBMS'], labQualified: false },
    { id: 'C1', name: 'Alpha CS', dept: 'CS', subjects: ['DBMS'], labQualified: false },
    { id: 'I1', name: 'Beta IT', dept: 'IT', subjects: ['OS'], labQualified: false }
  ];
  const timetable = [{ day: 'Mon', period: 1, facultyId: 'A', classId: 'C1', subject: 'DBMS', type: 'theory' }];
  // Tie on fairness (0 each): I1 is same dept (penalty 0 + subject 3 = 3), C1 is cross dept (penalty 6 + subject 0 = 6) -> I1 wins
  const pTie = buildPlan({ faculty, timetable, absences: [{ facultyId: 'A', periods: 'all' }], ledger: [], config: mkConfig(), date: '2026-12-07' });
  assert.equal(pTie.assignments[0].substituteId, 'I1');

  // Give I1 2 monthly substitutions -> C1 (0 monthly) now wins
  const ledger = [
    { date: '2026-12-01', day: 'Tue', period: 1, classId: 'X', subject: 'OS', absentId: 'A', substituteId: 'I1' },
    { date: '2026-12-02', day: 'Wed', period: 1, classId: 'X', subject: 'OS', absentId: 'A', substituteId: 'I1' }
  ];
  const pFair = buildPlan({ faculty, timetable, absences: [{ facultyId: 'A', periods: 'all' }], ledger, config: mkConfig(), date: '2026-12-07' });
  assert.equal(pFair.assignments[0].substituteId, 'C1');
});

test('deterministic output across runs', () => {
  const input = {
    faculty: SAMPLE_FACULTY,
    timetable: SAMPLE_TIMETABLE,
    absences: DEMO_SCENARIO.absences,
    ledger: [],
    config: mkConfig(),
    date: DEMO_SCENARIO.date
  };
  const p1 = buildPlan(input);
  const p2 = buildPlan(input);
  assert.deepEqual(p1.assignments, p2.assignments);
  assert.deepEqual(p1.unresolved, p2.unresolved);
});

test('most-constrained-first avoids leaving a slot unresolved where greedy would fail', () => {
  // Slot P1 (theory) can be covered by LabSub OR TheorySub.
  // Slot P2 (lab) can ONLY be covered by LabSub.
  // With dailyCap = 1, greedy P1 first picks LabSub (if same-dept) leaving P2 unresolved.
  // Most-constrained-first assigns P2 (1 candidate: LabSub) first, then P1 gets TheorySub -> 0 unresolved!
  const faculty = [
    { id: 'ABS', name: 'Absent', dept: 'IT', subjects: ['DBMS'], labQualified: true },
    { id: 'LAB', name: 'LabSub', dept: 'IT', subjects: ['DBMS'], labQualified: true },
    { id: 'TH', name: 'TheorySub', dept: 'CS', subjects: ['OS'], labQualified: false }
  ];
  const timetable = [
    { day: 'Mon', period: 1, facultyId: 'ABS', classId: 'C1', subject: 'DBMS', type: 'theory' },
    { day: 'Mon', period: 2, facultyId: 'ABS', classId: 'C1', subject: 'DBMS Lab', type: 'lab' }
  ];
  const plan = buildPlan({
    faculty,
    timetable,
    absences: [{ facultyId: 'ABS', periods: 'all' }],
    ledger: [],
    config: mkConfig({ dailyCap: 1 }),
    date: '2026-12-07'
  });
  assert.equal(plan.unresolved.length, 0);
  assert.equal(plan.assignments.find((a) => a.slot.period === 2).substituteId, 'LAB');
  assert.equal(plan.assignments.find((a) => a.slot.period === 1).substituteId, 'TH');
});

test('unresolved slots report exact reason for cap, lab, and no free staff', () => {
  // Demo scenario produces a lab unresolved slot on Wed P3
  const demo = buildPlan({
    faculty: SAMPLE_FACULTY,
    timetable: SAMPLE_TIMETABLE,
    absences: DEMO_SCENARIO.absences,
    ledger: [],
    config: mkConfig(),
    date: DEMO_SCENARIO.date
  });
  assert.ok(demo.unresolved.length >= 1);
  assert.equal(demo.unresolved[0].reason, 'No lab-qualified staff free');

  // All free staff at daily cap
  const fCap = [
    { id: 'A', name: 'Abs', dept: 'IT', subjects: ['X'], labQualified: false },
    { id: 'B', name: 'Sub', dept: 'IT', subjects: ['X'], labQualified: false }
  ];
  const tCap = [
    { day: 'Mon', period: 1, facultyId: 'A', classId: 'C1', subject: 'X', type: 'theory' },
    { day: 'Mon', period: 2, facultyId: 'A', classId: 'C1', subject: 'X', type: 'theory' }
  ];
  const pCap = buildPlan({ faculty: fCap, timetable: tCap, absences: [{ facultyId: 'A', periods: 'all' }], ledger: [], config: mkConfig({ dailyCap: 1 }), date: '2026-12-07' });
  assert.equal(pCap.unresolved[0].reason, 'All free staff are at the daily cap (1)');

  // No staff free
  const tNone = [
    { day: 'Mon', period: 1, facultyId: 'A', classId: 'C1', subject: 'X', type: 'theory' },
    { day: 'Mon', period: 1, facultyId: 'B', classId: 'C2', subject: 'Y', type: 'theory' }
  ];
  const pNone = buildPlan({ faculty: fCap, timetable: tNone, absences: [{ facultyId: 'A', periods: 'all' }], ledger: [], config: mkConfig(), date: '2026-12-07' });
  assert.equal(pNone.unresolved[0].reason, 'No staff free in P1');
});

test('pinned override honoured and invalid pin dropped', () => {
  const input = {
    faculty: SAMPLE_FACULTY,
    timetable: SAMPLE_TIMETABLE,
    absences: [{ facultyId: 'F01', periods: 'all' }],
    ledger: [],
    config: mkConfig(),
    date: '2026-12-09',
    pinned: {
      'Wed|1|I BSc IT-A': 'F11', // F11 is free Wed P1 -> honoured
      'Wed|3|III BSc IT-A': 'F09' // F09 is NOT labQualified for Wed P3 lab -> dropped
    }
  };
  const plan = buildPlan(input);
  const p1 = plan.assignments.find((a) => a.slotKey === 'Wed|1|I BSc IT-A');
  assert.equal(p1.substituteId, 'F11');
  assert.equal(p1.pinned, true);
  assert.equal(plan.stats.droppedPins.length, 1);
  assert.equal(plan.stats.droppedPins[0].slotKey, 'Wed|3|III BSc IT-A');
});

test('applyOverride blocks busy teacher and requires approval for over-cap', () => {
  const input = {
    faculty: SAMPLE_FACULTY,
    timetable: SAMPLE_TIMETABLE,
    absences: [{ facultyId: 'F01', periods: 'all' }],
    ledger: [],
    config: mkConfig({ dailyCap: 1 }),
    date: '2026-12-09'
  };
  const plan = buildPlan(input);
  // F09 teaches Wed P1 (I BSc IT-A? no, Wed P1 F09 is free; Wed P1 F06 teaches I BSc CS-A!)
  const blocked = applyOverride(plan, 'Wed|1|I BSc IT-A', 'F06', input);
  assert.ok(blocked.error);
  assert.match(blocked.error, /Teaching in P1/);

  // Give F11 1 confirmed sub on 2026-12-09 so F11 is at cap=1
  const capInput = {
    ...input,
    ledger: [{ date: '2026-12-09', day: 'Wed', period: 7, classId: 'III BSc CS-B', subject: 'Discrete Math', absentId: 'F09', substituteId: 'F11' }]
  };
  const planCap = buildPlan(capInput);
  const needApproval = applyOverride(planCap, 'Wed|1|I BSc IT-A', 'F11', capInput, { approveOverCap: false });
  assert.ok(needApproval.error);
  assert.match(needApproval.error, /daily cap/);

  const approved = applyOverride(planCap, 'Wed|1|I BSc IT-A', 'F11', capInput, { approveOverCap: true });
  assert.equal(approved.error, undefined);
  assert.equal(approved.warnings.length, 1);
  assert.equal(verifyPlan(approved.plan, capInput).ok, true);
});

test('confirmed ledger entries on same date block reuse in same period', () => {
  const faculty = [
    { id: 'A', name: 'Abs', dept: 'IT', subjects: ['DBMS'], labQualified: false },
    { id: 'B', name: 'ConfirmedBusy', dept: 'IT', subjects: ['DBMS'], labQualified: false }
  ];
  const timetable = [{ day: 'Mon', period: 1, facultyId: 'A', classId: 'C1', subject: 'DBMS', type: 'theory' }];
  const ledger = [{ date: '2026-12-07', day: 'Mon', period: 1, classId: 'C2', subject: 'OS', absentId: 'X', substituteId: 'B' }];
  const slot = getAffectedSlots(timetable, [{ facultyId: 'A', periods: 'all' }], '2026-12-07')[0];
  const { eligible, rejected } = getCandidates(slot, { faculty, timetable, absences: [{ facultyId: 'A', periods: 'all' }], ledger, config: mkConfig(), date: '2026-12-07', planSoFar: [] });
  assert.equal(eligible.length, 0);
  assert.equal(rejected.find((r) => r.facultyId === 'B')?.code, 'H3');
});

test('verifyPlan catches hand-made double-booking', () => {
  const input = {
    faculty: SAMPLE_FACULTY,
    timetable: SAMPLE_TIMETABLE,
    absences: [{ facultyId: 'F01', periods: 'all' }],
    ledger: [],
    config: mkConfig(),
    date: '2026-12-09'
  };
  const plan = buildPlan(input);
  const broken = structuredClone(plan);
  broken.assignments[0].substituteId = 'F06';
  const res = verifyPlan(broken, input);
  assert.equal(res.ok, false);
  assert.ok(res.violations.some((v) => v.includes('H2')));

  const twoAbsencesInput = {
    ...input,
    absences: [{ facultyId: 'F01', periods: 'all' }, { facultyId: 'F02', periods: 'all' }]
  };
  const plan2 = buildPlan(twoAbsencesInput);
  const p1Slots = plan2.assignments.filter((a) => a.slot.period === 1);
  assert.ok(p1Slots.length >= 2);
  p1Slots[1].substituteId = p1Slots[0].substituteId;
  const res2 = verifyPlan(plan2, twoAbsencesInput);
  assert.equal(res2.ok, false);
  assert.ok(res2.violations.some((v) => v.includes('H3')));
});

test('commitPlan and undoLastCommit are immutable', () => {
  const orig = [{ date: '2026-12-01', day: 'Tue', period: 1, classId: 'C1', subject: 'DBMS', absentId: 'F01', substituteId: 'F04' }];
  const snapshot = structuredClone(orig);
  const plan = {
    assignments: [
      { slotKey: 'Wed|1|I BSc IT-A', slot: { day: 'Wed', period: 1, classId: 'I BSc IT-A', subject: 'DBMS', type: 'theory', absentId: 'F01' }, substituteId: 'F11', score: 1, reasons: [], pinned: false }
    ]
  };
  const committed = commitPlan(orig, plan, '2026-12-09');
  assert.deepEqual(orig, snapshot);
  assert.equal(committed.length, 2);
  const undone = undoLastCommit(committed);
  assert.equal(undone.length, 1);
  assert.deepEqual(undone, snapshot);
});

test('simulateMonth compares naive vs classcover and formatNoticeText formats WhatsApp output', () => {
  const naive = simulateMonth({ faculty: SAMPLE_FACULTY, timetable: SAMPLE_TIMETABLE, config: mkConfig(), days: 20, seed: 7, strategy: 'naive' });
  const cc = simulateMonth({ faculty: SAMPLE_FACULTY, timetable: SAMPLE_TIMETABLE, config: mkConfig(), days: 20, seed: 7, strategy: 'classcover' });
  assert.ok(cc.spread <= naive.spread);
  assert.equal(fairnessSpread([], [], '2026-12'), 0);

  const plan = buildPlan({ faculty: SAMPLE_FACULTY, timetable: SAMPLE_TIMETABLE, absences: DEMO_SCENARIO.absences, ledger: [], config: mkConfig(), date: DEMO_SCENARIO.date });
  const text = formatNoticeText(plan, { date: DEMO_SCENARIO.date, deptLabel: 'Dept of IT', faculty: SAMPLE_FACULTY });
  assert.match(text, /\*Arrangement - Wed, 09 Dec 2026\* \(Dept of IT\)/);
  assert.match(text, /Unassigned: P3 \| III BSc IT-A \| No lab-qualified staff free/);
  assert.match(text, /_Issued by HOD_/);
});
