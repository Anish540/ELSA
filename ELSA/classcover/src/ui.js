import {
  buildPlan, verifyPlan, applyOverride, commitPlan, undoLastCommit, fairnessSpread, simulateMonth, formatNoticeText
} from './engine.js';
import { parseCsv, validateFaculty, validateTimetable, validateAbsences } from './validate.js';
import { loadState, saveData, saveLedger, saveConfig, resetDemoData } from './store.js';
import { DEMO_SCENARIO } from './data/sample.js';

const $ = (id) => document.getElementById(id);
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'hidden') node.hidden = Boolean(v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const ch of children.flat()) {
    if (ch !== null && ch !== undefined && ch !== false) {
      node.appendChild(typeof ch === 'string' || typeof ch === 'number' ? document.createTextNode(String(ch)) : ch);
    }
  }
  return node;
}

const initial = loadState();
let state = initial.state;
const ui = { date: DEMO_SCENARIO.date, absences: [], pinned: {}, search: '', plan: null, verification: { ok: true, violations: [] }, overrideMessages: [], simSeed: 42 };

function showBanner(node, type, msg) {
  node.textContent = '';
  if (!msg) { node.hidden = true; return; }
  node.className = `banner banner-${type}`;
  node.textContent = msg;
  node.hidden = false;
}

function setBannerList(container, items) {
  container.textContent = '';
  items.forEach(({ type, text }) => container.appendChild(el('div', { class: `banner banner-${type}` }, text)));
}

function syncTabs(activeId) {
  for (const t of document.querySelectorAll('[role="tab"]')) {
    const sel = t.id === activeId;
    t.setAttribute('aria-selected', String(sel));
    t.tabIndex = sel ? 0 : -1;
    const panel = $(t.getAttribute('aria-controls'));
    if (panel) panel.hidden = !sel;
  }
}

function setupTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => syncTabs(tab.id));
    tab.addEventListener('keydown', (e) => {
      const next = e.key === 'ArrowRight' ? (idx + 1) % tabs.length : e.key === 'ArrowLeft' ? (idx - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (next === -1) return;
      e.preventDefault();
      tabs[next].focus();
      syncTabs(tabs[next].id);
    });
  });
}

function renderAbsenteeList() {
  const list = $('absentee-list');
  list.textContent = '';
  const q = ui.search.trim().toLowerCase(), absMap = new Map(ui.absences.map((a) => [a.facultyId, a]));
  const filtered = state.faculty.filter((f) => !q || f.name.toLowerCase().includes(q) || f.dept.toLowerCase().includes(q));
  if (!filtered.length) { list.appendChild(el('p', { class: 'muted' }, 'No faculty match your filter.')); return; }

  for (const f of filtered) {
    const abs = absMap.get(f.id);
    const cb = el('input', { type: 'checkbox', 'aria-label': `Mark ${f.name} absent` });
    cb.checked = Boolean(abs);
    cb.addEventListener('change', () => {
      ui.absences = cb.checked ? [...ui.absences, { facultyId: f.id, periods: 'all' }] : ui.absences.filter((a) => a.facultyId !== f.id);
      ui.overrideMessages = [];
      renderAll();
    });
    const item = el('div', { class: 'absentee-item' },
      el('label', { class: 'absentee-toggle' }, cb, el('span', {}, f.name, ' ', el('span', { class: 'absentee-meta' }, `(${f.dept}${f.labQualified ? ', Lab' : ''})`)))
    );
    if (abs) {
      const isAll = abs.periods === 'all';
      const rAll = el('input', { type: 'radio', name: `mode-${f.id}` }); rAll.checked = isAll;
      rAll.addEventListener('change', () => { abs.periods = 'all'; recomputeAndRenderPlan(); });
      const rPart = el('input', { type: 'radio', name: `mode-${f.id}` }); rPart.checked = !isAll;
      rPart.addEventListener('change', () => { abs.periods = [1]; renderAbsenteeList(); recomputeAndRenderPlan(); });
      const controls = el('div', { class: 'period-controls' }, el('div', { class: 'period-mode' }, el('label', {}, rAll, 'Full day'), el('label', {}, rPart, 'Specific periods')));
      if (!isAll) {
        const pills = el('div', { class: 'period-pills' });
        for (let p = 1; p <= state.config.periodsPerDay; p++) {
          const pc = el('input', { type: 'checkbox', 'aria-label': `${f.name} period ${p}` });
          pc.checked = Array.isArray(abs.periods) && abs.periods.includes(p);
          pc.addEventListener('change', () => {
            const set = new Set(Array.isArray(abs.periods) ? abs.periods : []);
            if (pc.checked) set.add(p); else set.delete(p);
            abs.periods = [...set].sort((a, b) => a - b);
            recomputeAndRenderPlan();
          });
          pills.appendChild(el('label', { class: 'period-pill' }, pc, `P${p}`));
        }
        controls.appendChild(pills);
      }
      item.appendChild(controls);
    }
    list.appendChild(item);
  }
}

function makeSubSelect(slot, currentSubId) {
  const sel = el('select', { 'aria-label': `Substitute for P${slot.period} ${slot.classId}` }, el('option', { value: '' }, currentSubId ? '-- Change substitute --' : '-- Assign manually --'));
  for (const f of state.faculty) {
    const opt = el('option', { value: f.id }, `${f.name} (${f.dept}${f.labQualified ? ', Lab' : ''})`);
    if (f.id === currentSubId) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => {
    const picked = sel.value;
    if (!picked) { sel.value = currentSubId || ''; return; }
    const input = { faculty: state.faculty, timetable: state.timetable, absences: ui.absences, ledger: state.ledger, config: state.config, date: ui.date };
    const approveOverCap = $('approve-over-cap').checked;
    const res = applyOverride(ui.plan, slot.key, picked, input, { approveOverCap });
    if (res.error) {
      ui.overrideMessages = [{ type: 'err', text: res.error }];
      sel.value = currentSubId || '';
      setBannerList($('plan-messages'), ui.overrideMessages);
      return;
    }
    ui.pinned[slot.key] = { substituteId: picked, approveOverCap };
    ui.plan = res.plan;
    ui.verification = verifyPlan(ui.plan, input);
    ui.overrideMessages = (res.warnings || []).map((w) => ({ type: 'warn', text: w }));
    renderPlanView();
    renderImpact();
  });
  return sel;
}

function recomputeAndRenderPlan() {
  const val = validateAbsences(ui.absences, state.faculty, state.config, ui.date, state.timetable);
  const msgs = [...ui.overrideMessages, ...val.errors.map((e) => ({ type: 'err', text: e.message })), ...val.infos.map((i) => ({ type: 'info', text: i.message }))];
  if (!val.ok) { ui.plan = null; ui.verification = { ok: true, violations: [] }; renderPlanView(msgs); return; }

  const input = { faculty: state.faculty, timetable: state.timetable, absences: val.data, ledger: state.ledger, config: state.config, date: ui.date, pinned: ui.pinned };
  ui.plan = buildPlan(input);
  ui.verification = verifyPlan(ui.plan, input);
  for (const d of ui.plan.stats.droppedPins || []) msgs.push({ type: 'warn', text: `Dropped prior override for ${d.slotKey}: ${d.reason}` });
  if (!ui.verification.ok) for (const v of ui.verification.violations) msgs.push({ type: 'err', text: `Verification: ${v}` });
  renderPlanView(msgs);
}

function renderPlanView(msgs = ui.overrideMessages) {
  const sum = $('plan-summary'), tbody = $('plan-tbody'), plan = ui.plan;
  sum.textContent = ''; tbody.textContent = '';
  setBannerList($('plan-messages'), msgs);

  const hasRows = Boolean(plan && (plan.assignments.length || plan.unresolved.length));
  $('plan-table').hidden = !hasRows; $('plan-empty').hidden = hasRows;
  $('btn-copy-notice').disabled = !hasRows; $('btn-print-notice').disabled = !hasRows;
  $('btn-confirm-plan').disabled = !(plan && plan.assignments.length);
  $('btn-undo-confirm').disabled = !state.ledger.length;
  if (!plan) return;

  const s = plan.stats;
  sum.append(
    el('span', { class: 'pill' }, `Slots: ${s.slotsTotal}`),
    el('span', { class: 'pill pill-ok' }, `Assigned: ${s.assigned}`),
    el('span', { class: s.unresolved ? 'pill pill-warn' : 'pill pill-ok' }, `Unresolved: ${s.unresolved}`),
    el('span', { class: 'pill' }, `Engine: ${s.engineMs} ms`),
    el('span', { class: ui.verification.ok ? 'pill pill-ok' : 'pill pill-err' }, ui.verification.ok ? '✓ Verified: 0 violations' : `⚠ ${ui.verification.violations.length} violations`)
  );

  const fMap = new Map(state.faculty.map((f) => [f.id, f]));
  const rows = [...plan.assignments.map((a) => ({ k: 'a', slot: a.slot, item: a })), ...plan.unresolved.map((u) => ({ k: 'u', slot: u.slot, item: u }))]
    .sort((a, b) => a.slot.period - b.slot.period || a.slot.classId.localeCompare(b.slot.classId));

  for (const r of rows) {
    const absName = fMap.get(r.slot.absentId)?.name || r.slot.absentId;
    if (r.k === 'a') {
      const a = r.item;
      const badge = el('span', { class: `status-badge ${a.pinned ? 'status-overridden' : 'status-assigned'}` }, a.pinned ? '✎ Overridden' : '✓ Assigned');
      tbody.appendChild(el('tr', {}, el('th', { scope: 'row' }, `P${r.slot.period}`), el('td', {}, r.slot.classId), el('td', {}, `${r.slot.subject} (${r.slot.type})`), el('td', {}, absName), el('td', {}, badge, makeSubSelect(r.slot, a.substituteId)), el('td', {}, el('ul', { class: 'reason-list' }, a.reasons.map((t) => el('li', {}, t))))));
    } else {
      const u = r.item;
      tbody.appendChild(el('tr', {}, el('th', { scope: 'row' }, `P${r.slot.period}`), el('td', {}, r.slot.classId), el('td', {}, `${r.slot.subject} (${r.slot.type})`), el('td', {}, absName), el('td', {}, el('span', { class: 'status-badge status-unresolved' }, '⚠ Unresolved'), makeSubSelect(r.slot, '')), el('td', {}, el('strong', {}, u.reason), el('div', { class: 'muted' }, u.suggestion))));
    }
  }
  $('print-institution').textContent = state.config.institution;
  $('print-meta').textContent = `Substitute Arrangement Notice — Date: ${ui.date}`;
}

function renderFairness() {
  const monthInput = $('fairness-month');
  if (!monthInput.value) monthInput.value = ui.date.slice(0, 7);
  const monthKey = monthInput.value, counts = new Map(state.faculty.map((f) => [f.id, 0]));
  for (const l of state.ledger) if (l.date.startsWith(monthKey) && counts.has(l.substituteId)) counts.set(l.substituteId, counts.get(l.substituteId) + 1);
  const vals = [...counts.values()], maxVal = Math.max(1, ...vals);
  const spread = fairnessSpread(state.ledger, state.faculty.map((f) => f.id), monthKey);
  $('fairness-summary').textContent = `Month ${monthKey} | Total confirmed substitutions: ${vals.reduce((a, b) => a + b, 0)} | Fairness spread (max - min): ${spread}`;
  const box = $('fairness-bars'); box.textContent = '';
  if (!state.faculty.length) { box.appendChild(el('div', { class: 'empty-state' }, 'No faculty loaded.')); return; }
  for (const f of [...state.faculty].sort((a, b) => (counts.get(b.id) - counts.get(a.id)) || a.name.localeCompare(b.name))) {
    const c = counts.get(f.id) || 0;
    box.appendChild(el('div', { class: 'bar-row' }, el('span', {}, `${f.name} (${f.dept})`), el('div', { class: 'bar-track', 'aria-hidden': 'true' }, el('div', { class: 'bar-fill', style: `width:${Math.round((c / maxVal) * 100)}%` })), el('strong', {}, String(c))));
  }
}

function renderDataPanel() {
  $('cfg-institution').value = state.config.institution; $('cfg-cap').value = state.config.dailyCap;
  $('cfg-w-fairness').value = state.config.weights.fairness; $('cfg-w-dept').value = state.config.weights.dept;
  $('cfg-w-subject').value = state.config.weights.subject; $('cfg-w-load').value = state.config.weights.load;
  $('cfg-lab-req').checked = Boolean(state.config.labRequiresQualified);

  const daySel = $('tt-day-filter'), prev = daySel.value || state.config.days[0];
  daySel.textContent = '';
  for (const d of state.config.days) daySel.appendChild(el('option', { value: d }, d));
  daySel.value = state.config.days.includes(prev) ? prev : state.config.days[0];

  const grid = $('timetable-grid'), fMap = new Map(state.faculty.map((f) => [f.id, f.name]));
  grid.textContent = '';
  const classes = [...new Set(state.timetable.map((t) => t.classId))].sort();
  if (!classes.length) { grid.appendChild(el('tbody', {}, el('tr', {}, el('td', {}, 'No timetable entries loaded.')))); return; }
  const head = el('tr', {}, el('th', { scope: 'col' }, 'Class'));
  for (let p = 1; p <= state.config.periodsPerDay; p++) head.appendChild(el('th', { scope: 'col' }, `P${p}`));
  const tbody = el('tbody');
  for (const cls of classes) {
    const tr = el('tr', {}, el('th', { scope: 'row' }, cls));
    for (let p = 1; p <= state.config.periodsPerDay; p++) {
      const e = state.timetable.find((t) => t.day === daySel.value && t.classId === cls && t.period === p);
      tr.appendChild(el('td', {}, e ? `${e.subject} — ${fMap.get(e.facultyId) || e.facultyId}` : '—'));
    }
    tbody.appendChild(tr);
  }
  grid.append(el('thead', {}, head), tbody);
}

function renderImpact() {
  const baseEl = $('manual-baseline');
  if (state.config.baselineMinutes && !baseEl.value) baseEl.value = state.config.baselineMinutes;
  const baseVal = Number(baseEl.value), hasBase = Number.isFinite(baseVal) && baseVal > 0;
  const metrics = [
    ['Engine execution time', ui.plan ? `${ui.plan.stats.engineMs} ms` : 'Run a plan'],
    ['Time saved vs manual', hasBase && ui.plan ? `${Math.max(0, baseVal - ui.plan.stats.engineMs / 60000).toFixed(2)} min` : 'Enter baseline above'],
    ['Plan constraint violations', ui.plan ? String(ui.verification.violations.length) : '0 (no plan)'],
    ['Manual baseline (mins)', hasBase ? `${baseVal} min` : 'Not measured yet']
  ];
  const grid = $('impact-metrics'); grid.textContent = '';
  for (const [k, v] of metrics) grid.appendChild(el('div', { class: 'metric-box' }, el('div', { class: 'metric-label' }, k), el('div', { class: 'metric-val' }, v)));

  const naive = simulateMonth({ faculty: state.faculty, timetable: state.timetable, config: state.config, days: 20, seed: ui.simSeed, strategy: 'naive' });
  const cc = simulateMonth({ faculty: state.faculty, timetable: state.timetable, config: state.config, days: 20, seed: ui.simSeed, strategy: 'classcover' });
  $('sim-meta').textContent = `20 working days, 2 absences/day (seed ${ui.simSeed})`;
  const simWrap = $('impact-sim-bars'); simWrap.textContent = '';
  for (const [title, sim] of [['Naive (alphabetical first free)', naive], ['ClassCover (fairness-weighted)', cc]]) {
    const maxC = Math.max(1, ...Object.values(sim.counts));
    const box = el('div', { class: 'metric-box' }, el('strong', {}, `${title} — Spread: ${sim.spread}`));
    for (const f of state.faculty) {
      const c = sim.counts[f.id] || 0;
      box.appendChild(el('div', { class: 'bar-row' }, el('span', {}, f.name), el('div', { class: 'bar-track', 'aria-hidden': 'true' }, el('div', { class: 'bar-fill', style: `width:${Math.round((c / maxC) * 100)}%` })), el('strong', {}, String(c))));
    }
    simWrap.appendChild(box);
  }
}

function renderAll() {
  $('institution-subtitle').textContent = `${state.config.institution} — Substitute Planner`;
  if (initial.notice) showBanner($('storage-banner'), 'warn', initial.notice);
  renderAbsenteeList(); recomputeAndRenderPlan(); renderFairness(); renderDataPanel(); renderImpact();
}

function downloadCsv(filename, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = el('a', { href: url, download: filename }); document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

async function handleCsvImport(inputEl, validator, onValid) {
  const file = inputEl.files?.[0];
  if (!file) return;
  const parsed = parseCsv(await file.text());
  const res = parsed.ok ? validator(parsed.rows) : parsed;
  if (!res.ok) { showBanner($('import-status'), 'err', res.errors.map((x) => `Row ${x.row} (${x.field}): ${x.message}`).join(' | ')); return; }
  onValid(res.data);
  saveData({ faculty: state.faculty, timetable: state.timetable });
  renderAll();
}

function setupActions() {
  $('arrange-date').value = ui.date;
  $('arrange-date').addEventListener('change', (e) => { ui.date = e.target.value; ui.pinned = {}; ui.overrideMessages = []; recomputeAndRenderPlan(); renderFairness(); });
  $('faculty-search').addEventListener('input', (e) => { ui.search = e.target.value; renderAbsenteeList(); });
  $('btn-demo-scenario').addEventListener('click', () => {
    ui.date = DEMO_SCENARIO.date; $('arrange-date').value = ui.date; ui.absences = structuredClone(DEMO_SCENARIO.absences);
    ui.pinned = {}; ui.overrideMessages = []; renderAll();
  });
  $('btn-copy-notice').addEventListener('click', async () => {
    if (!ui.plan) return;
    const text = formatNoticeText(ui.plan, { date: ui.date, deptLabel: state.config.institution, faculty: state.faculty });
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = el('textarea', { readonly: 'true' }, text); document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    showBanner($('action-feedback'), 'ok', 'WhatsApp notice copied to clipboard.');
  });
  $('btn-print-notice').addEventListener('click', () => window.print());
  $('btn-confirm-plan').addEventListener('click', () => {
    if (!ui.plan || !ui.plan.assignments.length) return;
    const count = ui.plan.assignments.length;
    state.ledger = commitPlan(state.ledger, ui.plan, ui.date);
    const saved = saveLedger(state.ledger); ui.pinned = {}; renderFairness(); renderImpact();
    $('btn-confirm-plan').disabled = true; $('btn-undo-confirm').disabled = !state.ledger.length;
    showBanner($('action-feedback'), saved.ok ? 'ok' : 'warn', saved.notice || `Confirmed ${count} slots into ledger for ${ui.date}.`);
  });
  $('btn-undo-confirm').addEventListener('click', () => {
    state.ledger = undoLastCommit(state.ledger); saveLedger(state.ledger); renderAll();
    showBanner($('action-feedback'), 'info', 'Undid last confirmed arrangement.');
  });
  $('btn-reset-demo').addEventListener('click', () => {
    state = resetDemoData().state; ui.absences = []; ui.pinned = {}; ui.overrideMessages = []; $('manual-baseline').value = ''; renderAll();
    showBanner($('action-feedback'), 'info', 'Demo data restored.');
  });
  $('fairness-month').addEventListener('change', renderFairness);
  $('tt-day-filter').addEventListener('change', renderDataPanel);
  $('btn-tpl-faculty').addEventListener('click', () => downloadCsv('faculty-template.csv', 'id,name,dept,subjects,labQualified\nF01,Dr. Ananya Rao,IT,DBMS;DBMS Lab,true\n'));
  $('btn-tpl-timetable').addEventListener('click', () => downloadCsv('timetable-template.csv', 'day,period,facultyId,classId,subject,type\nMon,1,F01,I BSc IT-A,DBMS,theory\n'));
  $('csv-faculty').addEventListener('change', (e) => handleCsvImport(e.target, validateFaculty, (d) => { state.faculty = d; showBanner($('import-status'), 'ok', `Imported ${d.length} faculty.`); }));
  $('csv-timetable').addEventListener('change', (e) => handleCsvImport(e.target, (r) => validateTimetable(r, state.faculty, state.config), (d) => { state.timetable = d; showBanner($('import-status'), 'ok', `Imported ${d.length} timetable slots.`); }));
  $('config-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.config = {
      ...state.config, institution: $('cfg-institution').value.trim() || 'Department', dailyCap: Math.max(1, Number($('cfg-cap').value) || 3),
      labRequiresQualified: $('cfg-lab-req').checked,
      weights: { fairness: Number($('cfg-w-fairness').value) || 0, dept: Number($('cfg-w-dept').value) || 0, subject: Number($('cfg-w-subject').value) || 0, load: Number($('cfg-w-load').value) || 0 }
    };
    saveConfig(state.config); renderAll(); showBanner($('config-status'), 'ok', 'Configuration saved.');
  });
  $('manual-baseline').addEventListener('input', (e) => {
    const n = Number(e.target.value);
    state.config.baselineMinutes = Number.isFinite(n) && n > 0 ? n : null;
    saveConfig(state.config); renderImpact();
  });
  $('btn-run-sim').addEventListener('click', () => { ui.simSeed += 1; renderImpact(); });
}

setupTabs();
setupActions();
renderAll();
