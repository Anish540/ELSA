/**
 * @typedef {Object} Faculty
 * @property {string} id
 * @property {string} name
 * @property {string} dept
 * @property {string[]} subjects
 * @property {boolean} labQualified
 */

/**
 * @typedef {Object} TimetableEntry
 * @property {'Mon'|'Tue'|'Wed'|'Thu'|'Fri'} day
 * @property {number} period
 * @property {string} facultyId
 * @property {string} classId
 * @property {string} subject
 * @property {'theory'|'lab'} type
 */

/**
 * @typedef {Object} LedgerEntry
 * @property {string} date
 * @property {string} day
 * @property {number} period
 * @property {string} classId
 * @property {string} subject
 * @property {string} absentId
 * @property {string} substituteId
 */

/**
 * @typedef {Object} Config
 * @property {string} institution
 * @property {number} periodsPerDay
 * @property {string[]} days
 * @property {number} dailyCap
 * @property {boolean} labRequiresQualified
 * @property {{ fairness: number, dept: number, subject: number, load: number }} weights
 */

/** @type {Config} */
export const DEFAULT_CONFIG = {
  institution: 'St. Xavier Institute of Technology',
  periodsPerDay: 7,
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  dailyCap: 3,
  labRequiresQualified: true,
  weights: {
    fairness: 10,
    dept: 6,
    subject: 3,
    load: 4
  }
};

/** @type {Faculty[]} */
export const SAMPLE_FACULTY = [
  { id: 'F01', name: 'Dr. Ananya Rao', dept: 'IT', subjects: ['DBMS', 'DBMS Lab', 'Data Mining'], labQualified: true },
  { id: 'F02', name: 'Prof. Karthik Nair', dept: 'IT', subjects: ['Web Tech', 'Web Lab', 'Cloud Basics'], labQualified: true },
  { id: 'F03', name: 'Ms. Priya Menon', dept: 'IT', subjects: ['Software Eng', 'IT Ethics'], labQualified: false },
  { id: 'F04', name: 'Mr. Rohan Kulkarni', dept: 'IT', subjects: ['DBMS', 'Computer Networks'], labQualified: false },
  { id: 'F05', name: 'Dr. Meera Iyer', dept: 'CS', subjects: ['Operating Systems', 'OS Lab', 'Compilers'], labQualified: true },
  { id: 'F06', name: 'Prof. Vikram Joshi', dept: 'CS', subjects: ['Data Structures', 'DS Lab', 'Algorithms'], labQualified: true },
  { id: 'F07', name: 'Ms. Sneha Desai', dept: 'CS', subjects: ['Computer Networks', 'Python'], labQualified: false },
  { id: 'F08', name: 'Mr. Arjun Verma', dept: 'CS', subjects: ['Algorithms', 'AI Foundations'], labQualified: false },
  { id: 'F09', name: 'Dr. Kavita Sharma', dept: 'Maths', subjects: ['Discrete Math', 'Linear Algebra'], labQualified: false },
  { id: 'F10', name: 'Prof. Suresh Babu', dept: 'Maths', subjects: ['Probability', 'Statistics'], labQualified: false },
  { id: 'F11', name: 'Ms. Divya Pillai', dept: 'Maths', subjects: ['Calculus', 'Discrete Math'], labQualified: false },
  { id: 'F12', name: 'Mr. Nikhil Das', dept: 'Maths', subjects: ['Linear Algebra', 'Numerical Methods'], labQualified: false }
];

// 6 classes x 5 days x 7 periods: deterministic conflict-free grid (~55-70% load per faculty).
// On Wed P3, both CS lab-qualified staff (F05, F06) teach labs while F01 has DBMS Lab.
// If F01 and F02 are absent on Wed, Wed P3 DBMS Lab has no lab-qualified free substitute.
const RAW_SCHEDULE = {
  Mon: [
    ['I BSc IT-A',   ['F01|DBMS|theory', 'F04|Computer Networks|theory', 'F09|Discrete Math|theory', 'F02|Web Lab|lab', 'F02|Web Lab|lab', 'F03|Software Eng|theory', 'F11|Calculus|theory']],
    ['II BSc IT-A',  ['F02|Web Tech|theory', 'F01|DBMS Lab|lab', 'F01|DBMS Lab|lab', 'F04|DBMS|theory', 'F10|Probability|theory', 'F07|Python|theory', 'F03|IT Ethics|theory']],
    ['III BSc IT-A', ['F03|Software Eng|theory', 'F02|Cloud Basics|theory', 'F04|Computer Networks|theory', 'F01|Data Mining|theory', 'F08|AI Foundations|theory', 'F12|Numerical Methods|theory', 'F05|Compilers|theory']],
    ['I BSc CS-A',   ['F06|Data Structures|theory', 'F09|Linear Algebra|theory', 'F05|Operating Systems|theory', 'F07|Python|theory', 'F06|DS Lab|lab', 'F06|DS Lab|lab', 'F10|Statistics|theory']],
    ['II BSc CS-A',  ['F05|Compilers|theory', 'F06|Algorithms|theory', 'F07|Computer Networks|theory', 'F11|Discrete Math|theory', 'F09|Linear Algebra|theory', 'F08|AI Foundations|theory', 'F01|DBMS|theory']],
    ['III BSc CS-B', ['F08|Algorithms|theory', 'F10|Statistics|theory', 'F12|Linear Algebra|theory', 'F05|OS Lab|lab', 'F05|OS Lab|lab', 'F04|DBMS|theory', 'F07|Computer Networks|theory']]
  ],
  Tue: [
    ['I BSc IT-A',   ['F09|Discrete Math|theory', 'F01|DBMS|theory', 'F03|Software Eng|theory', 'F04|Computer Networks|theory', 'F02|Web Tech|theory', 'F11|Calculus|theory', 'F07|Python|theory']],
    ['II BSc IT-A',  ['F04|DBMS|theory', 'F02|Web Tech|theory', 'F10|Probability|theory', 'F01|Data Mining|theory', 'F03|IT Ethics|theory', 'F01|DBMS Lab|lab', 'F01|DBMS Lab|lab']],
    ['III BSc IT-A', ['F02|Cloud Basics|theory', 'F03|IT Ethics|theory', 'F01|DBMS|theory', 'F12|Numerical Methods|theory', 'F04|Computer Networks|theory', 'F08|AI Foundations|theory', 'F09|Linear Algebra|theory']],
    ['I BSc CS-A',   ['F05|Operating Systems|theory', 'F06|Data Structures|theory', 'F07|Python|theory', 'F09|Linear Algebra|theory', 'F11|Discrete Math|theory', 'F05|OS Lab|lab', 'F05|OS Lab|lab']],
    ['II BSc CS-A',  ['F06|Algorithms|theory', 'F08|AI Foundations|theory', 'F05|Compilers|theory', 'F10|Statistics|theory', 'F06|DS Lab|lab', 'F06|DS Lab|lab', 'F12|Linear Algebra|theory']],
    ['III BSc CS-B', ['F07|Computer Networks|theory', 'F11|Calculus|theory', 'F08|Algorithms|theory', 'F06|DS Lab|lab', 'F12|Numerical Methods|theory', 'F10|Probability|theory', 'F03|Software Eng|theory']]
  ],
  Wed: [
    ['I BSc IT-A',   ['F01|DBMS|theory', 'F03|Software Eng|theory', 'F09|Discrete Math|theory', 'F04|Computer Networks|theory', 'F02|Web Lab|lab', 'F02|Web Lab|lab', 'F10|Probability|theory']],
    ['II BSc IT-A',  ['F02|Web Tech|theory', 'F04|DBMS|theory', 'F03|IT Ethics|theory', 'F10|Probability|theory', 'F11|Calculus|theory', 'F07|Python|theory', 'F08|AI Foundations|theory']],
    ['III BSc IT-A', ['F03|IT Ethics|theory', 'F02|Cloud Basics|theory', 'F01|DBMS Lab|lab', 'F01|DBMS Lab|lab', 'F04|Computer Networks|theory', 'F12|Numerical Methods|theory', 'F05|Compilers|theory']],
    ['I BSc CS-A',   ['F06|Data Structures|theory', 'F05|Operating Systems|theory', 'F05|OS Lab|lab', 'F05|OS Lab|lab', 'F09|Linear Algebra|theory', 'F11|Discrete Math|theory', 'F07|Python|theory']],
    ['II BSc CS-A',  ['F05|Compilers|theory', 'F07|Computer Networks|theory', 'F06|DS Lab|lab', 'F06|DS Lab|lab', 'F08|Algorithms|theory', 'F09|Linear Algebra|theory', 'F12|Numerical Methods|theory']],
    ['III BSc CS-B', ['F08|AI Foundations|theory', 'F10|Statistics|theory', 'F07|Python|theory', 'F12|Linear Algebra|theory', 'F06|Algorithms|theory', 'F04|DBMS|theory', 'F09|Discrete Math|theory']]
  ],
  Thu: [
    ['I BSc IT-A',   ['F04|Computer Networks|theory', 'F09|Discrete Math|theory', 'F01|DBMS|theory', 'F02|Web Tech|theory', 'F03|Software Eng|theory', 'F11|Calculus|theory', 'F08|AI Foundations|theory']],
    ['II BSc IT-A',  ['F01|Data Mining|theory', 'F02|Web Lab|lab', 'F02|Web Lab|lab', 'F03|IT Ethics|theory', 'F04|DBMS|theory', 'F10|Probability|theory', 'F12|Numerical Methods|theory']],
    ['III BSc IT-A', ['F02|Cloud Basics|theory', 'F01|DBMS|theory', 'F04|Computer Networks|theory', 'F12|Numerical Methods|theory', 'F01|DBMS Lab|lab', 'F01|DBMS Lab|lab', 'F03|Software Eng|theory']],
    ['I BSc CS-A',   ['F05|Operating Systems|theory', 'F07|Python|theory', 'F06|Data Structures|theory', 'F09|Linear Algebra|theory', 'F05|OS Lab|lab', 'F05|OS Lab|lab', 'F10|Statistics|theory']],
    ['II BSc CS-A',  ['F06|Algorithms|theory', 'F05|Compilers|theory', 'F08|AI Foundations|theory', 'F11|Discrete Math|theory', 'F07|Computer Networks|theory', 'F09|Linear Algebra|theory', 'F04|DBMS|theory']],
    ['III BSc CS-B', ['F07|Computer Networks|theory', 'F08|Algorithms|theory', 'F10|Statistics|theory', 'F06|DS Lab|lab', 'F06|DS Lab|lab', 'F07|Python|theory', 'F11|Calculus|theory']]
  ],
  Fri: [
    ['I BSc IT-A',   ['F03|Software Eng|theory', 'F01|DBMS|theory', 'F02|Web Tech|theory', 'F09|Discrete Math|theory', 'F11|Calculus|theory', 'F04|Computer Networks|theory', 'F07|Python|theory']],
    ['II BSc IT-A',  ['F02|Web Tech|theory', 'F04|DBMS|theory', 'F10|Probability|theory', 'F01|Data Mining|theory', 'F03|IT Ethics|theory', 'F08|AI Foundations|theory', 'F12|Numerical Methods|theory']],
    ['III BSc IT-A', ['F01|Data Mining|theory', 'F03|IT Ethics|theory', 'F04|Computer Networks|theory', 'F02|Cloud Basics|theory', 'F12|Numerical Methods|theory', 'F09|Linear Algebra|theory', 'F10|Statistics|theory']],
    ['I BSc CS-A',   ['F06|Data Structures|theory', 'F05|Operating Systems|theory', 'F07|Python|theory', 'F11|Discrete Math|theory', 'F08|Algorithms|theory', 'F06|DS Lab|lab', 'F06|DS Lab|lab']],
    ['II BSc CS-A',  ['F05|Compilers|theory', 'F08|AI Foundations|theory', 'F06|Algorithms|theory', 'F10|Statistics|theory', 'F07|Computer Networks|theory', 'F11|Calculus|theory', 'F09|Linear Algebra|theory']],
    ['III BSc CS-B', ['F08|Algorithms|theory', 'F12|Linear Algebra|theory', 'F05|Compilers|theory', 'F07|Python|theory', 'F09|Discrete Math|theory', 'F10|Probability|theory', 'F04|DBMS|theory']]
  ]
};

/** @type {TimetableEntry[]} */
export const SAMPLE_TIMETABLE = Object.entries(RAW_SCHEDULE).flatMap(([day, classes]) =>
  classes.flatMap(([classId, slots]) =>
    slots.map((spec, idx) => {
      const [facultyId, subject, type] = spec.split('|');
      return {
        day: /** @type {TimetableEntry['day']} */ (day),
        period: idx + 1,
        facultyId,
        classId,
        subject,
        type: /** @type {TimetableEntry['type']} */ (type)
      };
    })
  )
);

/** @type {LedgerEntry[]} */
export const SAMPLE_LEDGER = [
  { date: '2026-12-01', day: 'Tue', period: 2, classId: 'I BSc IT-A', subject: 'DBMS', absentId: 'F01', substituteId: 'F04' },
  { date: '2026-12-01', day: 'Tue', period: 5, classId: 'I BSc IT-A', subject: 'Web Tech', absentId: 'F02', substituteId: 'F03' },
  { date: '2026-12-02', day: 'Wed', period: 1, classId: 'I BSc CS-A', subject: 'Data Structures', absentId: 'F06', substituteId: 'F08' },
  { date: '2026-12-02', day: 'Wed', period: 2, classId: 'II BSc CS-A', subject: 'Computer Networks', absentId: 'F07', substituteId: 'F04' },
  { date: '2026-12-03', day: 'Thu', period: 3, classId: 'III BSc CS-B', subject: 'Statistics', absentId: 'F10', substituteId: 'F11' },
  { date: '2026-12-03', day: 'Thu', period: 4, classId: 'I BSc CS-A', subject: 'Linear Algebra', absentId: 'F09', substituteId: 'F12' },
  { date: '2026-12-04', day: 'Fri', period: 1, classId: 'I BSc IT-A', subject: 'Software Eng', absentId: 'F03', substituteId: 'F04' },
  { date: '2026-12-04', day: 'Fri', period: 6, classId: 'II BSc CS-A', subject: 'Calculus', absentId: 'F11', substituteId: 'F03' },
  { date: '2026-12-07', day: 'Mon', period: 2, classId: 'III BSc IT-A', subject: 'Cloud Basics', absentId: 'F02', substituteId: 'F07' },
  { date: '2026-12-07', day: 'Mon', period: 4, classId: 'II BSc IT-A', subject: 'DBMS', absentId: 'F04', substituteId: 'F03' }
];

export const DEMO_SCENARIO = {
  date: '2026-12-09',
  absences: [
    { facultyId: 'F01', periods: 'all' },
    { facultyId: 'F02', periods: 'all' }
  ]
};
