// Runs the handoff test in Node and fails if the engine stops reproducing
// the values Airtable returned for the public template, or if any number the
// page shows stops being what the snapshot says.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Base, parse, evaluate, parseDate, show, SUPPORTED, ARITY, FormulaError } from '../src/engine.js';
import { playReminder } from '../src/reminder.js';
import { runChecks, reproduce, tally, datesInText, reminderFacts } from '../src/checks.js';
import { findDeadOptions, optionComparisons } from '../src/deadOptions.js';
import { facts } from '../src/facts.js';
import { buildScript } from '../src/script.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const snapshot = JSON.parse(read('../src/data/template.json'));
const base = new Base(snapshot.tables);
const today = parseDate(snapshot.readOn);

// ---- every computed cell in the snapshot ----
const rep = reproduce(base, today);
let match = 0, total = 0;
for (const r of rep) {
  match += r.match; total += r.total;
  console.log(`${r.match === r.total ? 'ok  ' : 'MISS'} ${r.table} → ${r.field}: ${r.match}/${r.total}`);
  for (const m of r.misses) console.log('     ', m);
}
assert.equal(match, total, 'engine must reproduce every computed cell');

// ---- formula semantics, against Airtable's formula field reference ----
const run = (f, t = '2026-07-30') => show(evaluate(parse(f), { today: parseDate(t), getField: () => null }));
const is = (f, want) => assert.equal(run(f), want, f);
is("DATETIME_DIFF('2026-08-14', TODAY(), 'days')", '15');
is("IF(1 = 2, 'a')", '');
is("IF(AND(1, 'x'), 'yes', 'no')", 'yes');
is("SWITCH('b', 'a', 1, 'b', 2, 3)", '2');
is("DATETIME_FORMAT(DATEADD(TODAY(), 1, 'months'), 'YYYY-MM-DD')", '2026-08-30');
is("'a' & 1 + 2", 'a3');
// ROUNDUP goes away from zero, ROUNDDOWN toward zero.
is('ROUNDUP(-1.1, 0)', '-2');
is('ROUNDUP(1.1, 0)', '2');
is('ROUNDDOWN(-1.9, 0)', '-1');
is('ROUNDDOWN(1.9, 0)', '1');
is('ROUNDUP(1.21, 1)', '1.3');
is('INT(-1.5)', '-2');
// Timestamps keep their time.
is("DATETIME_DIFF('2026-07-30 18:30', TODAY(), 'hours')", '18');
is("DATETIME_DIFF('2026-07-31T01:00:00.000Z', '2026-07-30 23:00', 'minutes')", '120');
is("DATETIME_FORMAT('2026-07-30 18:05', 'YYYY-MM-DD HH:mm')", '2026-07-30 18:05');
is("DATETIME_FORMAT('2026-07-30 18:05', 'h:mm A [on] MMMM D')", '6:05 PM on July 30');
is("DATEADD('2026-07-30 18:05', 2, 'hours')", '2026-07-30 20:05');
is("IS_SAME('2026-07-30 18:05', '2026-07-30', 'day')", '1');
is("IS_SAME('2026-07-30 18:05', '2026-07-30')", '0');
is("HOUR('2026-07-30T18:05:00+02:00')", '16');
// What the engine does not support is refused in plain words, never guessed.
assert.throws(() => run('NOPE(1)'), /not in this small engine/);
assert.throws(() => run('NOW()'), /needs a clock/);
assert.throws(() => run("DATETIME_FORMAT(TODAY(), 'Do MMMM')"), /does not know 'Do'/);
assert.throws(() => run("DATETIME_DIFF('8/14/2026', TODAY(), 'days')"), /needs a date written like/);
assert.throws(() => run("DATETIME_DIFF('2026-02-30', TODAY(), 'days')"), /needs a date written like/);
// Date maths outside the documented functions is refused, not guessed.
assert.throws(() => run("TODAY() - '2026-07-01'"), /cannot be used as a number/);
assert.throws(() => run("'Due ' & TODAY()"), /cannot be used as text/);
assert.throws(() => run("TODAY() < '2026-09-01'"), /only be compared with another date/);
assert.throws(() => run("TODAY() = '2026-07-30'"), /only be compared with another date/);
is("IF(TODAY() < DATEADD(TODAY(), 1, 'days'), 'earlier')", 'earlier');
is("'Due ' & DATETIME_FORMAT(TODAY(), 'MMM D')", 'Due Jul 30');
is('0.1 + 0.2', '0.3');
assert.throws(() => run('1.2.3 + 1'), /is not a number/);
assert.throws(() => run("WEEKDAY(TODAY(), 'Monday')"), /not in this small engine/);
// Every function has an argument count, and a wrong count is refused in plain words.
assert.deepEqual(Object.keys(ARITY).sort(), SUPPORTED);
const call = (name, n) => `${name}(${Array.from({ length: n }, () => "'2026-07-30'").join(', ')})`;
for (const name of SUPPORTED) {
  const [min, max] = ARITY[name];
  if (min > 0) assert.throws(() => run(call(name, min - 1)), (e) => e instanceof FormulaError && e.message.startsWith(`${name}() takes `), `${name} with too few`);
  if (max !== Infinity) assert.throws(() => run(call(name, max + 1)), (e) => e instanceof FormulaError && e.message.startsWith(`${name}() takes `), `${name} with too many`);
}
assert.throws(() => run('IF(1)'), { message: 'IF() takes 2 or 3 arguments, and this one has 1.' });
assert.throws(() => run('TODAY(1)'), { message: 'TODAY() takes no arguments, and this one has 1.' });
assert.throws(() => run('SUM()'), { message: 'SUM() takes at least 1 argument, and this one has 0.' });
assert.throws(() => run('ROUNDUP(-1.1)'), { message: 'ROUNDUP() takes 2 arguments, and this one has 1.' });
assert.throws(() => run("MID('abc', 1)"), { message: 'MID() takes 3 arguments, and this one has 2.' });
assert.throws(() => run("DATETIME_DIFF('2026-08-14')"), { message: 'DATETIME_DIFF() takes 2 or 3 arguments, and this one has 1.' });
// The count is checked before any row runs, so a branch no row takes is still refused.
assert.throws(() => run("IF(1, 'a', ABS())"), /ABS\(\) takes 1 argument/);
assert.throws(() => run("IF(1, 'a', NOPE(1))"), /not in this small engine/);
// No formula text makes the engine throw anything but its own plain error.
for (const f of ['IF(1)', 'IF()', 'AND()', 'SWITCH(1)', 'NOT()', 'LEFT()', 'ROUND()', 'DATEADD(TODAY())', 'IS_SAME(TODAY())', '-IF(1)', "'a' & OR()"]) {
  assert.throws(() => run(f), FormulaError, f);
}
assert.deepEqual(datesInText('due July 31, 2026, at 4:30 p.m. and August 14 2026'), ['2026-07-31', '2026-08-14']);

// ---- the option check parses, it does not pattern-match ----
const stage = { name: 'Stage', type: 'singleSelect', options: { choices: [{ name: 'Researching' }, { name: 'Applied' }] } };
const cmp = (f) => optionComparisons(f, (ref) => (ref === 'Stage' ? stage : undefined)).map((c) => `${c.op} ${c.text} ${c.verdict}`);
assert.deepEqual(cmp("{Stage} = 'Prospect'"), ['= Prospect never']);
assert.deepEqual(cmp("{Stage} != 'Prospect'"), ['!= Prospect always'], 'a "not" test against a missing option is true on every row, not never');
assert.deepEqual(cmp("'Applied' = {Stage}"), ['= Applied live']);
assert.deepEqual(cmp(`IF({Stage} = "Applied", "say {Stage} = 'Prospect' out loud")`), ['= Applied live'], 'text inside a quoted string is not code');
assert.deepEqual(cmp("SWITCH({Stage}, 'Applied', 1, 'Prospect', 2, 0)"), ['= Applied live', '= Prospect never']);
assert.deepEqual(cmp("({Stage}) = 'Prospect'"), ['= Prospect never']);
assert.deepEqual(cmp("Stage = 'Prospect'"), ['= Prospect never'], 'a one-word field name may go without braces');
assert.deepEqual(cmp("{Stage} & 'x' = 'Prospect'"), [], 'a joined value is not a bare field');
const brokenTable = [{ name: 'T', fields: [stage, { name: 'F', type: 'formula', options: { formula: "IF({Stage} = 'x'" } }] }];
assert.equal(findDeadOptions(brokenTable).unread.length, 1, 'a formula that does not parse is reported, not skipped');

// ---- the test sheet ----
const checks = runChecks(base, snapshot);
for (const c of checks) console.log(`[${c.status}] ${c.title}\n        ${c.summary}`);
console.log(tally(checks), `${match}/${total} computed cells reproduced`);
const by = (id) => checks.find((c) => c.id === id);
assert.equal(by('dead-option').status, 'fail');
assert.equal(by('dead-option').data.text, 'Prospect');
assert.equal(by('dead-option').data.blankRows, by('dead-option').data.rows);
// AI deadlines: a disagreement can never sit under a green stamp, and every grant is counted.
const ai = by('ai-compare').data;
assert.equal(by('ai-compare').status, ai.disagree ? 'flag' : 'pass');
assert.equal(ai.compared + by('ai-unchecked').data.unchecked, by('ai-unchecked').data.total);
// Notes are counted over every table in the schema.
assert.equal(by('notes-coverage').data.total, snapshot.tables.reduce((s, t) => s + t.fields.length, 0));

// ---- the first screen's numbers ----
const f = facts(base, snapshot);
console.log('headline ask', f.askTotal, 'over', f.askCount, 'of', f.rows.length, 'rows; blank', f.blankRows, 'of', f.totalRows, '; calendar', f.rangeStart.toISOString().slice(0, 10), 'to', f.rangeEnd.toISOString().slice(0, 10));
assert.equal(f.askTotal, f.rows.reduce((s, r) => s + (r.cells[f.amountField.id] || 0), 0));
assert.ok(f.rows.length > 0 && f.askTotal > 0);
assert.equal(f.blankRows, f.totalRows);
for (const r of f.rows) assert.equal(r.cells[f.stage.id], f.liveWord);

// With the visitor's fix applied, the red stamp becomes a verified green one.
const fixed = runChecks(base, snapshot, f.overrides);
assert.equal(fixed.find((c) => c.id === 'dead-option').status, 'pass');
assert.equal(fixed.length, checks.length);
// A formula the visitor typed that fails never stops the sheet, and never earns a green stamp.
for (const text of ['IF(', 'IF(1)', 'NOPE(1)', 'TODAY() - 1', "IF({Stage} = 'Prospect', IF(1))"]) {
  assert.doesNotThrow(() => runChecks(base, snapshot, new Map([[f.countdown.id, text]])), text);
}
for (const text of ["IF({Stage} = 'Researching', 1 / 0)", "IF({Stage} = 'Researching', IF(1))"]) {
  const broken = runChecks(base, snapshot, new Map([[f.countdown.id, text]])).find((c) => c.id === 'dead-option');
  assert.equal(broken.status, 'fail', text);
  assert.match(broken.summary, /gives an error on \d+ of 15 rows/);
}

// ---- the reminder rule ----
const rem = reminderFacts(base, today);
assert.equal(by('reminder-rule').data.overdue, rem.overdue.length);
for (const r of rem.overdue) assert.ok(rem.due(r) < snapshot.readOn);

// ---- the reminder, played over the week around a due date ----
const week = [-2, -1, 0, 1, 2, 3, 4];
const sentOn = (rule, down, fails) => playReminder(rule, week, new Set(down), new Set(fails)).sent;
// As written: one firing, on the due date. An outage that day and it never goes.
assert.equal(sentOn('today', []), 0);
assert.equal(sentOn('today', [0]), null);
assert.equal(sentOn('today', [-1, 1]), 0);
// The daily scan sends on the first morning Airtable is up, once.
assert.equal(sentOn('scan', []), 0);
assert.equal(sentOn('scan', [0]), 1);
assert.equal(sentOn('scan', [0, 1, 2]), 3);
assert.equal(sentOn('scan', [0, 1, 2, 3, 4]), null);
assert.equal(sentOn('scan', [-2, -1]), 0, 'nothing goes out before the due date');
// Reminded is ticked only after the email goes, so a failed email is retried the next morning.
assert.equal(sentOn('scan', [], [0]), 1);
assert.deepEqual(playReminder('scan', week, new Set(), new Set([0, 1, 2, 3, 4])), { sent: null, reminded: false });
assert.equal(playReminder('scan', week, new Set()).reminded, true);

// ---- the copyable script runs as written, on the schema shape Airtable returns ----
const script = buildScript(read('../src/formula.js'), read('../src/deadOptions.js'));
const printed = [];
const AsyncFunction = (async () => {}).constructor;
await new AsyncFunction('input', 'remoteFetchAsync', 'output', 'base', script)(
  { textAsync: async () => 'token' },
  async () => ({ ok: true, json: async () => ({ tables: snapshot.tables.map(({ id, name, fields }) => ({ id, name, fields: fields.map(({ id, name, type, options }) => ({ id, name, type, options })) })) }) }),
  { markdown: (m) => printed.push(m), table: (t) => printed.push(t) },
  { id: 'appTest' },
);
console.log(printed);
assert.match(printed[0], /^## 1 formula comparison/);
assert.equal(printed[1][0]['Text that is not an option'], 'Prospect');
console.log('all assertions hold');
