// The numbers the first screen shows, all worked out from the snapshot.
// Nothing here is typed in: the test file asserts each one.

import { parse, walk, parseDate } from './engine.js';
import { findDeadOptions } from './deadOptions.js';

const DAY = 86400000;

export function facts(base, snapshot) {
  const readOn = parseDate(snapshot.readOn);
  const dead = findDeadOptions(base.tables).comparisons.find((c) => c.verdict === 'never');
  const table = base.table(dead.table);
  const countdown = table.fieldByName.get(dead.field);
  const stage = table.fieldByName.get(dead.comparesField);
  // Best guess at the word that was meant: the first stage on the list. The
  // Stage field note still says "Prospect through Renewal".
  const liveWord = stage.options.choices[0].name;
  const fixedFormula = countdown.options.formula.replace(`'${dead.text}'`, `'${liveWord}'`);
  const overrides = new Map([[countdown.id, fixedFormula]]);

  // The field the countdown counts toward, read from its own formula.
  let deadlineField = null;
  walk(parse(countdown.options.formula), (n) => {
    if (!deadlineField && n.type === 'call' && n.name === 'DATETIME_DIFF' && n.args[0].type === 'field') deadlineField = base.resolveField(table, n.args[0].name);
  });
  const amountField = table.fieldByName.get('Amount Requested');
  const deadlineOf = (r) => r.cells[deadlineField.id];

  // Rows the corrected formula gives a countdown to, and the shipped one leaves blank.
  const rows = table.records
    .filter((r) => deadlineOf(r)
      && base.value(r, countdown, { today: readOn, overrides }) !== null
      && base.value(r, countdown, { today: readOn }) === null)
    .sort((a, b) => deadlineOf(a).localeCompare(deadlineOf(b)));
  const asks = rows.map((r) => r.cells[amountField.id]).filter((v) => typeof v === 'number');
  const blankRows = table.records.filter((r) => base.value(r, countdown, { today: readOn }) === null).length;

  // The template's own "due soon" window, read from the Urgency formula on Reports.
  const urgency = base.table('Reports').fieldByName.get('Urgency');
  let soonDays = null;
  walk(parse(urgency.options.formula), (n) => {
    if (soonDays === null && n.type === 'bin' && n.op === '<=' && n.right.type === 'num' && n.right.value > 0) soonDays = n.right.value;
  });
  if (soonDays === null) throw new Error('The Urgency formula no longer holds a due-soon window');

  const first = parseDate(deadlineOf(rows[0]));
  const last = parseDate(deadlineOf(rows[rows.length - 1]));
  return {
    readOn, dead, table, countdown, stage, liveWord, fixedFormula, overrides,
    deadlineField, amountField, deadlineOf, rows,
    askTotal: asks.reduce((s, v) => s + v, 0), askCount: asks.length,
    blankRows, totalRows: table.records.length,
    soonDays,
    // The calendar opens one due-soon window before the first deadline and
    // ends on the day the template was read.
    rangeStart: new Date(first.getTime() - soonDays * DAY),
    rangeEnd: new Date(Math.max(readOn.getTime(), last.getTime() + 7 * DAY)),
    first, last,
  };
}
