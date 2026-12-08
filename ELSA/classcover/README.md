# ClassCover

**Beyond Information** — A zero-dependency vanilla HTML/CSS/JS web app that turns a list of absent faculty into a conflict-free, fair, explained substitute arrangement plus a ready-to-share notice.

## Problem

When faculty members are absent, the Head of Department (HOD) manually scans the master timetable, identifies free staff period by period, tries to recall who covered classes recently, and writes/circulates a notice slip. Under morning time pressure, this manual workflow is slow, error-prone (double-bookings, missed lab qualifications, unattended classes), and unfair (the same approachable staff get asked repeatedly).

## Solution

ClassCover automates the substitute arrangement decision in milliseconds directly in the browser, explains *why* every substitute was chosen, verifies every generated plan with an independent constraint checker (`verifyPlan`), tracks monthly substitution fairness in a local ledger, and exports a WhatsApp-ready and print-ready notice.

## Who It Helps

- **Heads of Department (HODs) & Timetable Coordinators:** Generate, review, override, and circulate daily arrangements in seconds with zero double-bookings.
- **Faculty Members:** Transparent, auditable substitution allocation backed by monthly fairness counts and daily load caps.
- **Students & Classes:** Fewer unattended periods and qualified coverage for lab sessions.

## Features

- **Arrange Panel:** Date picker, searchable absentee list with full-day or period-specific selection, instant auto-replanning, inline manual override with hard-block protection and explicit over-cap approval, one-click WhatsApp copy, print-ready slip (`@media print`), and immutable ledger commit/undo.
- **Fairness Panel:** Per-faculty monthly substitution bar chart and fairness spread (`max - min`).
- **Data Panel:** Read-only daily timetable grid, strict CSV import (with downloadable templates) for faculty and timetable, and configurable rules/weights.
- **Impact Panel:** Editable user-measured manual baseline, measured engine execution time, independent `verifyPlan` violation count, and a seeded 20-day `simulateMonth` comparison (`naive` vs `ClassCover`).
- **Demo Scenario:** Built-in sample dataset (12 faculty across IT/CS/Maths, 6 classes, Mon–Fri x 7 periods) plus a one-click demo scenario producing both assigned slots and an explained unresolved lab slot.

## How the Engine Decides

All scheduling logic lives in pure functions inside `src/engine.js`:

1. **Hard Constraints (`H1`–`H5`):**
   - `H1`: Candidate is not absent on the arrangement date.
   - `H2`: Candidate has no scheduled class at `(weekday, period)`.
   - `H3`: Candidate is not already assigned in the current plan or confirmed ledger on `(date, period)`.
   - `H4`: Candidate's substitutions on `date` (current plan + confirmed ledger) `< config.dailyCap`.
   - `H5`: If `slot.type === 'lab'` and `config.labRequiresQualified` is enabled, `candidate.labQualified` must be `true`.

2. **Most-Constrained-First Ordering:**
   Slots are not filled greedily top-to-bottom. On each step, the engine evaluates eligible candidates for every remaining slot and picks the slot with the **fewest** eligible candidates first (ties broken by earlier period, then `classId`). This avoids exhausting scarce staff (such as lab-qualified faculty) on unconstrained theory slots.

3. **Scoring Formula (lower is better):**
   ```
   score = w.fairness * monthCount
         + w.dept     * (candidate.dept !== absentFaculty.dept ? 1 : 0)
         + w.subject  * (subjectNotInCandidateSubjects ? 1 : 0)
         + w.load     * ((teachingPeriodsThatDay + subsThatDay) / periodsPerDay)
   ```
   Deterministic tie-breakers: lower total all-time ledger count, then faculty name A–Z.

4. **Independent Verification (`verifyPlan`):**
   Re-checks `H1`–`H5`, same-period double-bookings, and complete slot coverage independently without reusing `getCandidates`.

## Assumptions

- **Whole-day substitute exclusion:** Any faculty member with an absence record on a date (even for specific periods) is excluded as a substitute for that entire date.
- **Single date per plan:** Each arrangement plan covers one ISO date (`YYYY-MM-DD`) derived in UTC (`weekdayOf`) to avoid local timezone boundary shifts.
- **User-measured baseline:** No fake time-savings numbers are fabricated; the HOD enters their own measured manual arrangement time in the Impact tab.

## Invalid-Input Handling

- **CSV Limits & Parsing (`parseCsv`):** Strips UTF-8 BOM, handles CRLF and RFC-4180 quoted fields, and rejects files over `1 MB` or `5000` data rows or with malformed column counts, reporting exact row numbers.
- **Atomic Imports:** `validateFaculty` and `validateTimetable` validate all rows (missing columns, unknown `facultyId`, invalid day/period/type, faculty or class clashes) before updating state — broken files are never partially imported.
- **Absence & Date Checks:** Invalid ISO dates and non-working days (e.g., Sunday) produce clear inline errors (`"No classes on Sunday"`). Selecting a faculty member with 0 scheduled classes in the chosen periods shows a non-blocking informational notice.
- **Resilient Storage (`store.js`):** All `localStorage` calls (`classcover:v1:ledger`, `:config`, `:data`) are wrapped in `try/catch` with schema versioning; corrupt JSON or unavailable storage falls back to demo defaults with a visible banner.

## How to Run & Test

> **Important:** ES modules (`<script type="module">`) do not load over `file://` due to browser CORS rules. Serve the `classcover/` directory over HTTP:

```bash
# Option 1: Python
python3 -m http.server 8080

# Option 2: Node serve
npx serve .
```

Then open `http://localhost:8080` (or the port printed by `serve`).

Run the automated test suite (Node.js 20+, zero dependencies):

```bash
npm test
# or directly:
node --test tests/*.test.js
```

## Project Structure

```text
classcover/
  index.html
  package.json
  README.md
  .github/
    pull_request_template.md
    workflows/
      ci.yml
      pages.yml
  src/
    engine.js         # Pure scheduling, verification, simulation, notice formatting
    validate.js       # CSV parser and domain validators
    store.js          # Versioned localStorage persistence with safe fallback
    ui.js             # Accessible DOM rendering and event wiring (no innerHTML)
    styles.css        # Mobile-first (>=360px) and @media print stylesheet
    data/
      sample.js       # Static demo dataset (12 faculty, 6 classes, seeded scenario)
  tests/
    engine.test.js
    validate.test.js
    store.test.js
```

## Measured-Improvement Method

- **Speed:** Enter a real timed manual arrangement duration (minutes) in the **Impact** tab and compare against the live `performance.now()` execution time of `buildPlan`.
- **Correctness:** `verifyPlan` independently audits every generated and overridden plan in real time (target: `0` constraint violations).
- **Fairness:** `simulateMonth` compares 20 working days of `naive` alphabetical selection against `ClassCover` fairness-weighted scheduling using a deterministic `mulberry32` PRNG so spread reductions (`max - min`) are reproducible.

## AI-Assistance Disclosure

AI pair-programming assistance was used during **development** to scaffold modules, edge-case tests, and accessibility markup. **Zero AI runs at runtime** — ClassCover uses deterministic constraint satisfaction and weighted scoring so every assignment is instant, offline-capable, reproducible, explainable to faculty, and free of API keys, network calls, or model unpredictability.

## Limitations & Future Work

- Single-institution, single-campus bell schedule (all classes share `periodsPerDay`).
- Adjacent double-period labs are evaluated per period rather than locked as a single 2-period block.
- Future enhancements: JSON/CSV export of the full monthly ledger, multi-period lab block pairing, and optional QR/share-sheet integration.

## Team & Contribution Notes

- Use feature branches (`feat/engine`, `feat/ui`, `feat/data-validation`) merged via small PRs to `main` with green CI (`npm test`).
- Follow conventional commit prefixes: `feat:`, `test:`, `fix:`, `docs:`.
- Reference the related GitHub issue in every PR using `.github/pull_request_template.md`.
