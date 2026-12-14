// A small Airtable formula engine: tokenizer, parser, evaluator.
// It covers the functions the Grant Tracker template uses plus the common
// date, logic, number and text functions. Anything else throws a clear error.

import { FormulaError, CellError, parse, walk } from './formula.js';
export { FormulaError, CellError, tokenize, parse, walk } from './formula.js';

const DAY = 86400000;

// ---------- dates (all GMT, like TODAY() in Airtable) ----------
export const parseDate = (s) => {
  if (s instanceof Date) return s;
  if (typeof s !== 'string') return null;
  // A date, or a date with a time: 2026-08-14, 2026-08-14 15:30, 2026-08-14T15:30:00.000Z, with an optional offset.
  const m = s.trim().match(/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?\s*(Z|[+-]\d\d:?\d\d)?)?$/i);
  if (!m) return null;
  const [mo, da, hh, mi, ss] = [+m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || hh > 23 || mi > 59 || ss > 59) return null;
  let t = Date.UTC(+m[1], mo - 1, da, hh, mi, ss, +(m[7] || '0').padEnd(3, '0'));
  if (new Date(t).getUTCDate() !== da) return null; // February 30 and friends
  const zone = m[8] && m[8].toUpperCase() !== 'Z' ? m[8] : null;
  if (zone) t -= (zone[0] === '-' ? -1 : 1) * (+zone.slice(1, 3) * 60 + +zone.slice(-2)) * 60000;
  return new Date(t);
};
// Dates print without a time when the time is midnight GMT, the way a date-only field reads.
export const isoDate = (d) => {
  const iso = d.toISOString();
  if (iso.endsWith('T00:00:00.000Z')) return iso.slice(0, 10);
  return iso.slice(0, 10) + ' ' + (iso.endsWith(':00.000Z') ? iso.slice(11, 16) : iso.slice(11, 19));
};

// ---------- evaluator ----------
const blank = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
const truthy = (v) => !blank(v) && v !== 0 && v !== false;
// Airtable's reference documents date maths through DATETIME_DIFF, DATEADD and
// the IS_ functions. Anything else done to a date is refused here, not guessed.
const DATE_AS_NUMBER = 'A date cannot be used as a number here. Use DATETIME_DIFF or DATEADD.';
const DATE_AS_TEXT = 'A date cannot be used as text here. Wrap it in DATETIME_FORMAT first.';
const DATE_COMPARE = 'A date can only be compared with another date here. Try IS_BEFORE, IS_AFTER or IS_SAME.';
const num = (v) => {
  if (v instanceof Date) throw new FormulaError(DATE_AS_NUMBER);
  if (blank(v)) return 0;
  const n = typeof v === 'number' ? v : parseFloat(v);
  if (Number.isNaN(n)) throw new CellError(`"${v}" is not a number`);
  return n;
};
const str = (v) => {
  if (v instanceof Date) throw new FormulaError(DATE_AS_TEXT);
  return blank(v) ? '' : Array.isArray(v) ? v.map(str).join(', ') : String(v);
};
const date = (v, fn) => {
  const d = v instanceof Date ? v : parseDate(v);
  if (!d) throw new CellError(`${fn} needs a date written like 2026-08-14 or 2026-08-14 15:30`);
  return d;
};
const flat = (args) => args.flat(Infinity).filter((v) => !blank(v));
const UNIT = { milliseconds: 1, seconds: 1000, minutes: 60000, hours: 3600000, days: DAY, weeks: 7 * DAY };
const unitOf = (u) => {
  const k = String(u || 'seconds').toLowerCase();
  const alias = { ms: 'milliseconds', s: 'seconds', m: 'minutes', h: 'hours', d: 'days', w: 'weeks', M: 'months', y: 'years', Q: 'quarters' };
  const full = alias[u] || (k.endsWith('s') ? k : k + 's');
  return full;
};
const addMonths = (d, n) => {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
};
const monthDiff = (a, b) => {
  let m = (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + (a.getUTCMonth() - b.getUTCMonth());
  if (m > 0 && addMonths(b, m) > a) m--;
  if (m < 0 && addMonths(b, m) < a) m++;
  return m;
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad2 = (n) => String(n).padStart(2, '0');
// Format letters this engine knows. Text in [square brackets] is copied as written.
// Any other run of letters is refused, so a format never prints something Airtable would not.
const formatDate = (d, f) => {
  if (f === undefined || f === null || f === '') throw new FormulaError("DATETIME_FORMAT needs a format here, like 'YYYY-MM-DD'");
  const h12 = d.getUTCHours() % 12 || 12;
  const parts = {
    YYYY: d.getUTCFullYear(), YY: String(d.getUTCFullYear()).slice(2),
    MMMM: MONTHS[d.getUTCMonth()], MMM: MONTHS[d.getUTCMonth()].slice(0, 3),
    MM: pad2(d.getUTCMonth() + 1), M: d.getUTCMonth() + 1,
    DD: pad2(d.getUTCDate()), D: d.getUTCDate(),
    dddd: WEEKDAYS[d.getUTCDay()], ddd: WEEKDAYS[d.getUTCDay()].slice(0, 3),
    HH: pad2(d.getUTCHours()), H: d.getUTCHours(), hh: pad2(h12), h: h12,
    mm: pad2(d.getUTCMinutes()), m: d.getUTCMinutes(), ss: pad2(d.getUTCSeconds()), s: d.getUTCSeconds(),
    A: d.getUTCHours() < 12 ? 'AM' : 'PM', a: d.getUTCHours() < 12 ? 'am' : 'pm',
  };
  return String(f).replace(/\[([^\]]*)\]|[A-Za-z]+/g, (run, literal) => {
    if (literal !== undefined) return literal;
    // A run of letters must split cleanly into known parts: YYYYMMDD is three, Do and DDDD are refused.
    return run.match(/(.)\1*/g).map((k) => {
      if (!(k in parts)) throw new FormulaError(`DATETIME_FORMAT here does not know '${run}'. It knows YYYY, MMMM, MM, DD, dddd, HH, hh, mm, ss and A.`);
      return parts[k];
    }).join('');
  });
};
const SAME = { year: 4, month: 7, day: 10, hour: 13, minute: 16, second: 19 };

// Lazy functions get (args, ev) so IF only evaluates the branch it takes.
const LAZY = {
  IF: (a, ev) => (truthy(ev(a[0])) ? ev(a[1]) : a.length > 2 ? ev(a[2]) : null),
  AND: (a, ev) => (a.every((x) => truthy(ev(x))) ? 1 : 0),
  OR: (a, ev) => (a.some((x) => truthy(ev(x))) ? 1 : 0),
  SWITCH: (a, ev) => {
    const v = ev(a[0]);
    let i = 1;
    for (; i + 1 < a.length; i += 2) if (eq(ev(a[i]), v)) return ev(a[i + 1]);
    return i < a.length ? ev(a[i]) : null;
  },
};
const FN = {
  NOT: (v) => (truthy(v) ? 0 : 1),
  XOR: (...a) => (a.filter(truthy).length % 2 ? 1 : 0),
  BLANK: () => null,
  TODAY: (ctx) => ctx.today,
  NOW: (ctx) => {
    if (!ctx.now) throw new FormulaError('NOW() needs a clock, and this page only pretends the date. Use TODAY().');
    return ctx.now;
  },
  DATETIME_DIFF: (a, b, u) => {
    const d1 = date(a, 'DATETIME_DIFF'), d2 = date(b, 'DATETIME_DIFF');
    const unit = unitOf(u);
    if (unit === 'months') return monthDiff(d1, d2);
    if (unit === 'quarters') return Math.trunc(monthDiff(d1, d2) / 3);
    if (unit === 'years') return Math.trunc(monthDiff(d1, d2) / 12);
    if (!UNIT[unit]) throw new FormulaError(`DATETIME_DIFF does not know the unit '${u}'`);
    return Math.trunc((d1 - d2) / UNIT[unit]);
  },
  DATEADD: (a, n, u) => {
    const d = date(a, 'DATEADD');
    const unit = unitOf(u);
    if (unit === 'months') return addMonths(d, num(n));
    if (unit === 'quarters') return addMonths(d, num(n) * 3);
    if (unit === 'years') return addMonths(d, num(n) * 12);
    if (!UNIT[unit]) throw new FormulaError(`DATEADD does not know the unit '${u}'`);
    return new Date(d.getTime() + num(n) * UNIT[unit]);
  },
  DATETIME_FORMAT: (a, f) => formatDate(date(a, 'DATETIME_FORMAT'), f),
  IS_BEFORE: (a, b) => (date(a, 'IS_BEFORE') < date(b, 'IS_BEFORE') ? 1 : 0),
  IS_AFTER: (a, b) => (date(a, 'IS_AFTER') > date(b, 'IS_AFTER') ? 1 : 0),
  IS_SAME: (a, b, u) => {
    const d1 = date(a, 'IS_SAME'), d2 = date(b, 'IS_SAME');
    if (blank(u)) return d1.getTime() === d2.getTime() ? 1 : 0;
    const n = SAME[String(u).toLowerCase().replace(/s$/, '')];
    if (!n) throw new FormulaError(`IS_SAME here does not know the unit '${u}'`);
    return d1.toISOString().slice(0, n) === d2.toISOString().slice(0, n) ? 1 : 0;
  },
  YEAR: (a) => date(a, 'YEAR').getUTCFullYear(),
  MONTH: (a) => date(a, 'MONTH').getUTCMonth() + 1,
  DAY: (a) => date(a, 'DAY').getUTCDate(),
  WEEKDAY: (a, start) => {
    if (start !== undefined) throw new FormulaError('WEEKDAY with a start day is not in this small engine yet');
    return date(a, 'WEEKDAY').getUTCDay();
  },
  HOUR: (a) => date(a, 'HOUR').getUTCHours(),
  MINUTE: (a) => date(a, 'MINUTE').getUTCMinutes(),
  SECOND: (a) => date(a, 'SECOND').getUTCSeconds(),
  SUM: (...a) => flat(a).reduce((s, v) => s + num(v), 0),
  AVERAGE: (...a) => { const f = flat(a); return f.length ? f.reduce((s, v) => s + num(v), 0) / f.length : null; },
  COUNT: (...a) => flat(a).filter((v) => typeof v === 'number').length,
  COUNTA: (...a) => flat(a).length,
  MIN: (...a) => minmax(flat(a), Math.min),
  MAX: (...a) => minmax(flat(a), Math.max),
  ABS: (v) => Math.abs(num(v)),
  ROUND: (v, p = 0) => { const k = 10 ** num(p); return Math.round(num(v) * k) / k; },
  // Airtable: ROUNDUP goes away from zero, ROUNDDOWN toward zero, at any sign.
  ROUNDUP: (v, p = 0) => { const k = 10 ** num(p), x = num(v) * k; return (x < 0 ? -Math.ceil(-x) : Math.ceil(x)) / k; },
  ROUNDDOWN: (v, p = 0) => { const k = 10 ** num(p); return Math.trunc(num(v) * k) / k; },
  INT: (v) => Math.floor(num(v)),
  VALUE: (v) => { const n = parseFloat(String(str(v)).replace(/[^0-9.-]/g, '')); return Number.isNaN(n) ? null : n; },
  LEN: (v) => str(v).length,
  UPPER: (v) => str(v).toUpperCase(),
  LOWER: (v) => str(v).toLowerCase(),
  TRIM: (v) => str(v).trim(),
  LEFT: (v, n = 1) => str(v).slice(0, num(n)),
  RIGHT: (v, n = 1) => (num(n) ? str(v).slice(-num(n)) : ''),
  MID: (v, s, n) => str(v).substr(num(s) - 1, num(n)),
  CONCATENATE: (...a) => a.map(str).join(''),
  FIND: (needle, hay, s = 1) => str(hay).indexOf(str(needle), num(s) - 1) + 1,
  SUBSTITUTE: (v, a, b, index) => {
    if (index !== undefined) throw new FormulaError('SUBSTITUTE with an index is not in this small engine yet');
    return str(v).split(str(a)).join(str(b));
  },
};
const CTX_FN = new Set(['TODAY', 'NOW']);
export const SUPPORTED = [...Object.keys(LAZY), ...Object.keys(FN)].sort();

// How many arguments each function takes: [fewest, most]. A formula is checked
// against this before any row runs, so a wrong count is refused on every row,
// including inside an IF branch that no row happens to take.
const ANY = Infinity;
export const ARITY = {
  IF: [2, 3], AND: [1, ANY], OR: [1, ANY], SWITCH: [3, ANY],
  NOT: [1, 1], XOR: [1, ANY], BLANK: [0, 0], TODAY: [0, 0], NOW: [0, 0],
  DATETIME_DIFF: [2, 3], DATEADD: [3, 3], DATETIME_FORMAT: [1, 2],
  IS_BEFORE: [2, 2], IS_AFTER: [2, 2], IS_SAME: [2, 3],
  YEAR: [1, 1], MONTH: [1, 1], DAY: [1, 1], WEEKDAY: [1, 2], HOUR: [1, 1], MINUTE: [1, 1], SECOND: [1, 1],
  SUM: [1, ANY], AVERAGE: [1, ANY], COUNT: [1, ANY], COUNTA: [1, ANY], MIN: [1, ANY], MAX: [1, ANY],
  ABS: [1, 1], ROUND: [1, 2], ROUNDUP: [1, 2], ROUNDDOWN: [1, 2], INT: [1, 1], VALUE: [1, 1],
  LEN: [1, 1], UPPER: [1, 1], LOWER: [1, 1], TRIM: [1, 1], LEFT: [1, 2], RIGHT: [1, 2], MID: [3, 3],
  CONCATENATE: [1, ANY], FIND: [2, 3], SUBSTITUTE: [3, 4],
};
const checked = new WeakSet();
export function check(ast) {
  if (checked.has(ast)) return;
  walk(ast, (n) => {
    if (n.type !== 'call') return;
    const range = ARITY[n.name];
    if (!range) throw new FormulaError(`${n.name}() is not in this small engine yet`);
    const [min, max] = range, got = n.args.length;
    if (got >= min && got <= max) return;
    const takes = max === 0 ? 'no arguments' : max === ANY ? `at least ${min}` : min === max ? String(min) : max === min + 1 ? `${min} or ${max}` : `${min} to ${max}`;
    throw new FormulaError(`${n.name}() takes ${takes}${max === 0 ? '' : max === 1 || (max === ANY && min === 1) ? ' argument' : ' arguments'}, and this one has ${got}.`);
  });
  checked.add(ast);
}

function minmax(vals, pick) {
  if (!vals.length) return null;
  const dates = vals.every((v) => v instanceof Date);
  if (dates) return new Date(pick(...vals.map((v) => v.getTime())));
  return pick(...vals.map(num));
}
function eq(a, b) {
  if (blank(a) && blank(b)) return true;
  if (a instanceof Date || b instanceof Date) {
    if (blank(a) || blank(b)) return false;
    if (!(a instanceof Date && b instanceof Date)) throw new FormulaError(DATE_COMPARE);
    return a.getTime() === b.getTime();
  }
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (blank(a) || blank(b)) return false;
  return str(a) === str(b);
}

export function evaluate(ast, ctx) {
  check(ast);
  const ev = (n) => {
    switch (n.type) {
      case 'num': case 'str': return n.value;
      case 'field': return ctx.getField(n.name);
      case 'var':
        if (ctx.vars && n.name in ctx.vars) return ctx.vars[n.name];
        // Airtable lets a one-word field name go without braces.
        return ctx.getField(n.name);
      case 'neg': return -num(ev(n.arg));
      case 'call': {
        if (LAZY[n.name]) return LAZY[n.name](n.args, ev);
        return CTX_FN.has(n.name) ? FN[n.name](ctx) : FN[n.name](...n.args.map(ev));
      }
      case 'bin': {
        const a = ev(n.left), b = ev(n.right);
        switch (n.op) {
          case '&': return str(a) + str(b);
          case '=': return eq(a, b) ? 1 : 0;
          case '!=': return eq(a, b) ? 0 : 1;
          case '+': return num(a) + num(b);
          case '-': return num(a) - num(b);
          case '*': return num(a) * num(b);
          case '/': { const d = num(b); if (!d) throw new CellError('Division by zero'); return num(a) / d; }
          default: {
            if (blank(a) || blank(b)) return 0;
            if (a instanceof Date || b instanceof Date) {
              if (!(a instanceof Date && b instanceof Date)) throw new FormulaError(DATE_COMPARE);
              const [x1, x2] = [a.getTime(), b.getTime()];
              return (n.op === '<' ? x1 < x2 : n.op === '>' ? x1 > x2 : n.op === '<=' ? x1 <= x2 : x1 >= x2) ? 1 : 0;
            }
            const x = typeof a === 'string' && typeof b === 'string' ? [a, b] : [num(a), num(b)];
            return (n.op === '<' ? x[0] < x[1] : n.op === '>' ? x[0] > x[1] : n.op === '<=' ? x[0] <= x[1] : x[0] >= x[1]) ? 1 : 0;
          }
        }
      }
      default: throw new FormulaError('Unknown formula part');
    }
  };
  const v = ev(ast);
  return blank(v) ? null : v;
}

// ---------- a base: tables, records, computed fields ----------
// Takes tables in the shape Airtable's metadata API returns (fields with
// options.formula, options.choices, and so on) plus records keyed by field ID.
export class Base {
  constructor(tables) {
    this.tables = tables;
    this.tableById = new Map(tables.map((t) => [t.id, t]));
    this.fieldById = new Map();
    this.recordById = new Map();
    this.asts = new Map();
    for (const t of tables) {
      t.fieldByName = new Map(t.fields.map((f) => [f.name, f]));
      for (const f of t.fields) { f.table = t; this.fieldById.set(f.id, f); }
      for (const r of t.records) { r.table = t; this.recordById.set(r.id, r); }
    }
  }
  table(name) { return this.tables.find((t) => t.name === name); }
  ast(field, override) {
    const src = override ?? field.options.formula;
    const key = field.id + '\u0000' + src;
    if (!this.asts.has(key)) this.asts.set(key, parse(src));
    return this.asts.get(key);
  }
  resolveField(table, ref) {
    return this.fieldById.get(ref) && this.fieldById.get(ref).table === table ? this.fieldById.get(ref) : table.fieldByName.get(ref);
  }
  // opts: { today: Date, overrides: Map<fieldId, formulaText>, cells: Map<recordId, {fieldId: value}> }
  value(record, field, opts, depth = 0) {
    if (depth > 12) throw new FormulaError('Fields refer to each other in a loop');
    const o = field.options || {};
    const patched = opts.cells && opts.cells.get(record.id);
    const raw = patched && field.id in patched ? patched[field.id] : record.cells[field.id];
    switch (field.type) {
      case 'date': return raw ? parseDate(raw) : null;
      case 'multipleRecordLinks':
        return (raw || []).map((id) => this.primary(this.recordById.get(id))).filter(Boolean);
      case 'formula': {
        const src = opts.overrides && opts.overrides.get(field.id);
        return evaluate(this.ast(field, src), this.context(record, opts, depth));
      }
      case 'rollup': case 'multipleLookupValues': {
        const link = this.fieldById.get(o.recordLinkFieldId);
        const target = this.fieldById.get(o.fieldIdInLinkedTable);
        const ids = record.cells[link.id] || [];
        const values = ids.map((id) => this.recordById.get(id)).filter(Boolean)
          .map((r) => this.value(r, target, opts, depth + 1));
        if (field.type === 'multipleLookupValues') return values.flat();
        const key = field.id + '\u0000agg';
        if (!this.asts.has(key)) this.asts.set(key, parse(o.aggregation));
        return evaluate(this.asts.get(key), { today: opts.today, vars: { values }, getField: () => null });
      }
      case 'singleSelect': {
        // opts.rename simulates renaming an option: records carry the new
        // name, formula text keeps whatever it said before.
        const rn = opts.rename;
        if (rn && rn.fieldId === field.id && raw === rn.from) return rn.to;
        return raw === undefined ? null : raw;
      }
      default: return raw === undefined ? null : raw;
    }
  }
  primary(record) {
    if (!record) return null;
    return record.cells[record.table.primaryFieldId] || null;
  }
  context(record, opts, depth = 0) {
    return {
      today: opts.today,
      getField: (ref) => {
        const f = this.resolveField(record.table, ref);
        if (!f) throw new FormulaError(`There is no field called {${ref}} in ${record.table.name}`);
        return this.value(record, f, opts, depth + 1);
      },
    };
  }
  // Formula text with field IDs swapped for names, the way the editor shows it.
  readable(field) {
    return field.options.formula.replace(/\{(fld\w+)\}/g, (m, id) => {
      const f = this.fieldById.get(id);
      return f ? `{${f.name}}` : m;
    });
  }
}

// Numbers are trimmed to ten decimal places so 0.1 + 0.2 reads 0.3.
export const show = (v) => (v === null || v === undefined ? '' : v instanceof Date ? isoDate(v) : Array.isArray(v) ? v.map(show).join(', ') : typeof v === 'number' ? String(Math.round(v * 1e10) / 1e10) : String(v));
