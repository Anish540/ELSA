/**
 * Pure scheduling, scoring, verification, simulation, and notice formatting engine.
 * Zero DOM, zero localStorage, deterministic execution.
 */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * @typedef {import('./data/sample.js').Faculty} Faculty
 * @typedef {import('./data/sample.js').TimetableEntry} TimetableEntry
 * @typedef {import('./data/sample.js').LedgerEntry} LedgerEntry
 * @typedef {import('./data/sample.js').Config} Config
 * @typedef {{ facultyId: string, periods: 'all' | number[] }} Absence
 * @typedef {{ key: string, day: string, period: number, classId: string, subject: string, type: 'theory'|'lab', absentId: string }} Slot
 * @typedef {{ slotKey: string, slot: Slot, substituteId: string, score: number, reasons: string[], pinned: boolean, approvedOverCap?: boolean }} Assignment
 * @typedef {{ slot: Slot, reason: string, suggestion: string }} Unresolved
 * @typedef {{ assignments: Assignment[], unresolved: Unresolved[], stats: Object }} Plan
 */

const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
const bySlotOrder = (a, b) => a.slot.period - b.slot.period || a.slot.classId.localeCompare(b.slot.classId);

/** Derive weekday from YYYY-MM-DD in UTC. @param {string} isoDate @returns {string} */
export function weekdayOf(isoDate) {
  return WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];
}

/** Compute timetable slots affected by absences on date. @param {TimetableEntry[]} timetable @param {Absence[]} absences @param {string} date @returns {Slot[]} */
export function getAffectedSlots(timetable, absences, date) {
  const day = weekdayOf(date);
  const absMap = new Map(absences.map((a) => [a.facultyId, a.periods]));
  const slots = [];
  for (const t of timetable) {
    if (t.day !== day) continue;
    const p = absMap.get(t.facultyId);
    if (p && (p === 'all' || p.includes(t.period))) {
      slots.push({ key: `${t.day}|${t.period}|${t.classId}`, day: t.day, period: t.period, classId: t.classId, subject: t.subject, type: t.type, absentId: t.facultyId });
    }
  }
  return slots.sort((a, b) => a.period - b.period || a.classId.localeCompare(b.classId));
}

function countSubsOnDate(facultyId, date, ledger, planSoFar) {
  let c = 0;
  for (const l of ledger) if (l.date === date && l.substituteId === facultyId) c++;
  for (const a of planSoFar) if (a.substituteId === facultyId) c++;
  return c;
}

/** Evaluate all faculty against H1-H5 for a slot. @param {Slot} slot @param {any} ctx */
export function getCandidates(slot, ctx) {
  const { faculty, timetable, absences, ledger, config, date, planSoFar = [] } = ctx;
  const absentSet = new Set(absences.map((a) => a.facultyId));
  const busyTT = new Set(timetable.filter((t) => t.day === slot.day && t.period === slot.period).map((t) => t.facultyId));
  const busyPlan = new Set(planSoFar.filter((a) => a.slot.period === slot.period).map((a) => a.substituteId));
  const busyLedger = new Set(ledger.filter((l) => l.date === date && l.period === slot.period).map((l) => l.substituteId));

  const eligible = [], rejected = [];
  for (const f of faculty) {
    if (absentSet.has(f.id)) rejected.push({ facultyId: f.id, code: 'H1', reason: 'Absent on date' });
    else if (busyTT.has(f.id)) rejected.push({ facultyId: f.id, code: 'H2', reason: `Teaching in P${slot.period}` });
    else if (busyPlan.has(f.id) || busyLedger.has(f.id)) rejected.push({ facultyId: f.id, code: 'H3', reason: `Already assigned in P${slot.period}` });
    else if (slot.type === 'lab' && config.labRequiresQualified && !f.labQualified) rejected.push({ facultyId: f.id, code: 'H5', reason: 'Not lab-qualified' });
    else if (countSubsOnDate(f.id, date, ledger, planSoFar) >= config.dailyCap) rejected.push({ facultyId: f.id, code: 'H4', reason: `At daily cap (${config.dailyCap})` });
    else eligible.push({ faculty: f });
  }
  return { eligible, rejected };
}

/** Score an eligible candidate (lower is better). @param {Faculty} candidate @param {Slot} slot @param {any} ctx */
export function scoreCandidate(candidate, slot, ctx) {
  const { faculty, timetable, ledger, config, date, planSoFar = [] } = ctx;
  const w = config.weights, monthKey = date.slice(0, 7);
  const absentFaculty = faculty.find((f) => f.id === slot.absentId);
  let monthCount = 0, totalLedgerCount = 0;
  for (const l of ledger) {
    if (l.substituteId !== candidate.id) continue;
    totalLedgerCount++;
    if (l.date.startsWith(monthKey)) monthCount++;
  }
  const sameDept = absentFaculty ? candidate.dept === absentFaculty.dept : false;
  const teaches = candidate.subjects.some((s) => s.toLowerCase() === slot.subject.toLowerCase());
  const teachingPeriods = timetable.filter((t) => t.day === slot.day && t.facultyId === candidate.id).length;
  const subsToday = countSubsOnDate(candidate.id, date, ledger, planSoFar);
  const score = w.fairness * monthCount + w.dept * (sameDept ? 0 : 1) + w.subject * (teaches ? 0 : 1) + w.load * ((teachingPeriods + subsToday) / config.periodsPerDay);
  const reasons = [
    `Free in P${slot.period}`,
    sameDept ? `Same dept (${candidate.dept})` : `Cross-dept (${candidate.dept})`,
    teaches ? `Teaches ${slot.subject}` : `Load ${teachingPeriods + subsToday}/${config.periodsPerDay} today`,
    `${monthCount} substitution${monthCount === 1 ? '' : 's'} this month`
  ];
  return { score, monthCount, totalLedgerCount, reasons };
}

function unresolvedDetails(slot, rejected, config) {
  if (rejected.some((r) => r.code === 'H4')) return { reason: `All free staff are at the daily cap (${config.dailyCap})`, suggestion: 'HOD may approve an over-cap assignment' };
  if (slot.type === 'lab' && rejected.some((r) => r.code === 'H5')) return { reason: 'No lab-qualified staff free', suggestion: 'Reschedule the lab or assign a theory revision' };
  return { reason: `No staff free in P${slot.period}`, suggestion: 'Merge with a parallel section or assign self-study' };
}

/** Compute monthly fairness spread (max - min) across given faculty IDs. @param {LedgerEntry[]} ledger @param {string[]} facultyIds @param {string} monthKey */
export function fairnessSpread(ledger, facultyIds, monthKey) {
  if (!facultyIds.length) return 0;
  const counts = new Map(facultyIds.map((id) => [id, 0]));
  for (const l of ledger) if (l.date.startsWith(monthKey) && counts.has(l.substituteId)) counts.set(l.substituteId, counts.get(l.substituteId) + 1);
  const vals = [...counts.values()];
  return Math.max(...vals) - Math.min(...vals);
}

/** Build a conflict-free arrangement using most-constrained-first ordering. @param {any} input @returns {Plan} */
export function buildPlan(input) {
  const t0 = nowMs();
  const { faculty, timetable, absences, ledger, config, date, pinned = {} } = input;
  const slots = getAffectedSlots(timetable, absences, date);
  const facultyIds = faculty.map((f) => f.id), monthKey = date.slice(0, 7);
  /** @type {Assignment[]} */ const assignments = [];
  /** @type {Unresolved[]} */ const unresolved = [];
  const droppedPins = [], remaining = [];

  for (const slot of slots) {
    const pinRaw = pinned[slot.key];
    if (!pinRaw) { remaining.push(slot); continue; }
    const subId = typeof pinRaw === 'string' ? pinRaw : pinRaw.substituteId;
    const approveOverCap = typeof pinRaw === 'object' && Boolean(pinRaw.approveOverCap);
    const { eligible, rejected } = getCandidates(slot, { faculty, timetable, absences, ledger, config, date, planSoFar: assignments });
    const rej = rejected.find((r) => r.facultyId === subId);
    if (eligible.some((e) => e.faculty.id === subId) || (approveOverCap && rej?.code === 'H4')) {
      const cand = faculty.find((f) => f.id === subId);
      const scored = scoreCandidate(cand, slot, { faculty, timetable, ledger, config, date, planSoFar: assignments });
      assignments.push({ slotKey: slot.key, slot, substituteId: subId, score: scored.score, reasons: ['Pinned by HOD', ...scored.reasons], pinned: true, approvedOverCap: approveOverCap && rej?.code === 'H4' });
    } else {
      droppedPins.push({ slotKey: slot.key, facultyId: subId, reason: rej?.reason || 'Invalid faculty' });
      remaining.push(slot);
    }
  }

  while (remaining.length > 0) {
    let bestIdx = 0, bestEval = null;
    for (let i = 0; i < remaining.length; i++) {
      const ev = getCandidates(remaining[i], { faculty, timetable, absences, ledger, config, date, planSoFar: assignments });
      if (!bestEval || ev.eligible.length < bestEval.eligible.length) { bestIdx = i; bestEval = ev; }
    }
    const [slot] = remaining.splice(bestIdx, 1);
    if (!bestEval.eligible.length) { unresolved.push({ slot, ...unresolvedDetails(slot, bestEval.rejected, config) }); continue; }
    const scored = bestEval.eligible
      .map((e) => ({ faculty: e.faculty, ...scoreCandidate(e.faculty, slot, { faculty, timetable, ledger, config, date, planSoFar: assignments }) }))
      .sort((a, b) => a.score - b.score || a.totalLedgerCount - b.totalLedgerCount || a.faculty.name.localeCompare(b.faculty.name) || a.faculty.id.localeCompare(b.faculty.id));
    const minMonth = Math.min(...scored.map((s) => s.monthCount)), winner = scored[0], reasons = [...winner.reasons];
    if (scored.length > 1 && winner.monthCount === minMonth) reasons[reasons.length - 1] = `${winner.monthCount} substitution${winner.monthCount === 1 ? '' : 's'} this month (lowest of ${scored.length} eligible)`;
    assignments.push({ slotKey: slot.key, slot, substituteId: winner.faculty.id, score: winner.score, reasons, pinned: false });
  }

  assignments.sort(bySlotOrder);
  unresolved.sort(bySlotOrder);
  const projected = commitPlan(ledger, { assignments }, date);
  return {
    assignments,
    unresolved,
    stats: {
      slotsTotal: slots.length, assigned: assignments.length, unresolved: unresolved.length,
      distinctSubstitutes: new Set(assignments.map((a) => a.substituteId)).size,
      engineMs: Math.max(0, Math.round((nowMs() - t0) * 100) / 100),
      fairnessSpreadBefore: fairnessSpread(ledger, facultyIds, monthKey),
      fairnessSpreadAfter: fairnessSpread(projected, facultyIds, monthKey),
      droppedPins
    }
  };
}

/** Independent plan verifier checking H1-H5, double-bookings, and slot coverage. @param {Plan} plan @param {any} input */
export function verifyPlan(plan, input) {
  const { faculty, timetable, absences, ledger, config, date } = input;
  const violations = [], day = weekdayOf(date), facultyMap = new Map(faculty.map((f) => [f.id, f]));
  const absentSet = new Set(absences.map((a) => a.facultyId)), absPeriodMap = new Map(absences.map((a) => [a.facultyId, a.periods]));
  const expected = new Map();
  for (const t of timetable) {
    const p = absPeriodMap.get(t.facultyId);
    if (t.day === day && p && (p === 'all' || p.includes(t.period))) expected.set(`${t.day}|${t.period}|${t.classId}`, t);
  }
  const covered = new Set(), periodSubs = new Map(), dailyCounts = new Map();
  for (const l of ledger) if (l.date === date) dailyCounts.set(l.substituteId, (dailyCounts.get(l.substituteId) || 0) + 1);

  for (const a of plan.assignments || []) {
    const key = a.slotKey || a.slot?.key;
    if (covered.has(key)) violations.push(`Duplicate assignment for ${key}`);
    covered.add(key);
    const sub = facultyMap.get(a.substituteId);
    if (!sub) { violations.push(`Unknown substitute ${a.substituteId} for ${key}`); continue; }
    if (absentSet.has(sub.id)) violations.push(`H1: ${sub.name} is absent on ${date}`);
    if (timetable.some((t) => t.day === day && t.period === a.slot.period && t.facultyId === sub.id)) violations.push(`H2: ${sub.name} is teaching in P${a.slot.period}`);
    const pKey = `${a.slot.period}|${sub.id}`;
    if (periodSubs.has(pKey) || ledger.some((l) => l.date === date && l.period === a.slot.period && l.substituteId === sub.id)) violations.push(`H3: ${sub.name} double-booked in P${a.slot.period}`);
    periodSubs.set(pKey, key);
    const nextCount = (dailyCounts.get(sub.id) || 0) + 1;
    dailyCounts.set(sub.id, nextCount);
    if (nextCount > config.dailyCap && !a.approvedOverCap) violations.push(`H4: ${sub.name} exceeds daily cap (${nextCount}/${config.dailyCap})`);
    if (a.slot.type === 'lab' && config.labRequiresQualified && !sub.labQualified) violations.push(`H5: ${sub.name} is not lab-qualified for ${key}`);
  }
  for (const u of plan.unresolved || []) {
    if (covered.has(u.slot?.key)) violations.push(`Slot ${u.slot?.key} is both assigned and unresolved`);
    covered.add(u.slot?.key);
  }
  for (const key of expected.keys()) if (!covered.has(key)) violations.push(`Affected slot ${key} is missing from plan`);
  for (const key of covered) if (!expected.has(key)) violations.push(`Unexpected slot ${key} in plan`);
  return { ok: violations.length === 0, violations };
}

/** Apply a manual HOD override to a slot. @param {Plan} plan @param {string} slotKey @param {string} facultyId @param {any} input @param {{ approveOverCap?: boolean }} [opts] */
export function applyOverride(plan, slotKey, facultyId, input, opts = {}) {
  const { approveOverCap = false } = opts;
  const { faculty, timetable, absences, ledger, config, date } = input;
  const existing = plan.assignments.find((a) => a.slotKey === slotKey);
  const unres = plan.unresolved.find((u) => u.slot.key === slotKey);
  if (!existing && !unres) return { error: `Slot ${slotKey} not found` };
  const slot = existing ? existing.slot : unres.slot, cand = faculty.find((f) => f.id === facultyId);
  if (!cand) return { error: `Faculty ${facultyId} not found` };

  const others = plan.assignments.filter((a) => a.slotKey !== slotKey);
  const { eligible, rejected } = getCandidates(slot, { faculty, timetable, absences, ledger, config, date, planSoFar: others });
  const rej = rejected.find((r) => r.facultyId === facultyId);
  if (!eligible.some((e) => e.faculty.id === facultyId)) {
    if (rej?.code === 'H4' && !approveOverCap) return { error: `${cand.name} is at the daily cap (${config.dailyCap}). Enable "Approve over-cap" to assign.` };
    if (rej?.code !== 'H4') return { error: `Blocked: ${cand.name} — ${rej?.reason || 'not eligible'}` };
  }
  const scored = scoreCandidate(cand, slot, { faculty, timetable, ledger, config, date, planSoFar: others });
  const overCap = rej?.code === 'H4';
  const updated = { slotKey, slot, substituteId: facultyId, score: scored.score, reasons: [overCap ? 'Manual HOD override (over-cap approved)' : 'Manual HOD override', ...scored.reasons], pinned: true, approvedOverCap: overCap };
  const assignments = [...others, updated].sort(bySlotOrder);
  const unresolved = plan.unresolved.filter((u) => u.slot.key !== slotKey);
  const newPlan = {
    assignments,
    unresolved,
    stats: {
      ...plan.stats, assigned: assignments.length, unresolved: unresolved.length,
      distinctSubstitutes: new Set(assignments.map((a) => a.substituteId)).size,
      fairnessSpreadAfter: fairnessSpread(commitPlan(ledger, { assignments }, date), faculty.map((f) => f.id), date.slice(0, 7))
    }
  };
  return { plan: newPlan, warnings: overCap ? [`${cand.name} assigned above daily cap (${config.dailyCap})`] : [] };
}

/** Return a new ledger with confirmed assignments appended (immutable). @param {LedgerEntry[]} ledger @param {Pick<Plan, 'assignments'>} plan @param {string} date */
export function commitPlan(ledger, plan, date) {
  const assignments = plan?.assignments || [];
  if (!assignments.length) return [...ledger];
  const commitId = `c_${ledger.length}_${date}`;
  return [...ledger, ...assignments.map((a) => ({ date, day: a.slot.day, period: a.slot.period, classId: a.slot.classId, subject: a.slot.subject, absentId: a.slot.absentId, substituteId: a.substituteId, commitId }))];
}

/** Return a new ledger with the most recent commit batch removed (immutable). @param {LedgerEntry[]} ledger */
export function undoLastCommit(ledger) {
  if (!ledger.length) return [];
  const last = ledger[ledger.length - 1];
  let idx = ledger.length - 1;
  while (idx >= 0 && (last.commitId ? ledger[idx].commitId === last.commitId : ledger[idx].date === last.date)) idx--;
  return ledger.slice(0, idx + 1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Simulate N working days using 'naive' or 'classcover'. @param {any} opts */
export function simulateMonth({ faculty, timetable, config, days = 20, seed = 42, absencesPerDay = 2, strategy = 'classcover' }) {
  const rand = mulberry32(seed), base = new Date('2026-12-01T00:00:00Z'), workingDates = [];
  for (let offset = 0; workingDates.length < days; offset++) {
    const iso = new Date(base.getTime() + offset * 86400000).toISOString().slice(0, 10);
    if (config.days.includes(weekdayOf(iso))) workingDates.push(iso);
  }
  let ledger = [];
  for (const date of workingDates) {
    const pool = [...faculty], absences = [];
    for (let i = 0; i < Math.min(absencesPerDay, pool.length); i++) absences.push({ facultyId: pool.splice(Math.floor(rand() * pool.length), 1)[0].id, periods: 'all' });
    if (strategy === 'classcover') ledger = commitPlan(ledger, buildPlan({ faculty, timetable, absences, ledger, config, date }), date);
    else {
      const assignments = [];
      for (const slot of getAffectedSlots(timetable, absences, date)) {
        const { eligible } = getCandidates(slot, { faculty, timetable, absences, ledger, config, date, planSoFar: assignments });
        if (!eligible.length) continue;
        eligible.sort((a, b) => a.faculty.name.localeCompare(b.faculty.name));
        assignments.push({ slotKey: slot.key, slot, substituteId: eligible[0].faculty.id, score: 0, reasons: ['Naive'], pinned: false });
      }
      ledger = commitPlan(ledger, { assignments }, date);
    }
  }
  const counts = Object.fromEntries(faculty.map((f) => [f.id, 0]));
  for (const l of ledger) if (l.substituteId in counts) counts[l.substituteId]++;
  const vals = Object.values(counts);
  return { counts, spread: vals.length ? Math.max(...vals) - Math.min(...vals) : 0 };
}

/** Format a WhatsApp-ready plain-text notice. @param {Plan} plan @param {{ date: string, deptLabel?: string, faculty: Faculty[] }} meta */
export function formatNoticeText(plan, { date, deptLabel = 'All Depts', faculty = [] }) {
  const dt = new Date(`${date}T00:00:00Z`);
  const niceDate = `${WEEKDAYS[dt.getUTCDay()]}, ${String(dt.getUTCDate()).padStart(2, '0')} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
  const nameOf = (id) => faculty.find((f) => f.id === id)?.name || id;
  const lines = [`*Arrangement - ${niceDate}* (${deptLabel})`];
  for (const a of plan.assignments) lines.push(`P${a.slot.period} | ${a.slot.classId} | ${a.slot.subject} | ${nameOf(a.slot.absentId)} -> ${nameOf(a.substituteId)}`);
  for (const u of plan.unresolved) lines.push(`Unassigned: P${u.slot.period} | ${u.slot.classId} | ${u.reason}`);
  lines.push('_Issued by HOD_');
  return lines.join('\n');
}
