// The handoff test. Every check runs on the template snapshot and returns
// counts it worked out itself. A check is "pass" only when every item it looked
// at was positively verified; things a share link does not expose come back
// as "unverified".

import { parseDate, show } from './engine.js';
import { findDeadOptions } from './deadOptions.js';

const norm = (v) => (v === null || v === undefined || v === '' ? '' : show(v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const MONTH = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };

// Pull "Month D, YYYY" dates out of free text (what the AI field writes).
export function datesInText(text) {
  const out = [];
  const re = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/gi;
  let m;
  while ((m = re.exec(text || ''))) {
    out.push(`${m[3]}-${String(MONTH[m[1].toLowerCase()]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`);
  }
  return out;
}

// Recompute every formula and roll-up and compare with the value Airtable returned.
export function reproduce(base, today) {
  const rows = [];
  for (const t of base.tables) {
    for (const f of t.fields) {
      if (f.type !== 'formula' && f.type !== 'rollup') continue;
      let match = 0, total = 0;
      const misses = [];
      for (const r of t.records) {
        total++;
        let mine;
        try { mine = norm(base.value(r, f, { today })); } catch (e) { mine = 'error: ' + e.message; }
        const theirs = norm(r.airtable[f.id]);
        if (mine === theirs) match++;
        else misses.push({ record: base.primary(r) || '(unnamed row)', mine, theirs });
      }
      rows.push({ table: t.name, field: f.name, type: f.type, match, total, misses });
    }
  }
  return rows;
}

// The report reminder as Claribase's write-up words it: a report is due today,
// its status is not submitted, email the assignee. "Open" here is the template's
// own Is Open field. Nothing in this function reads the automation itself.
export function reminderFacts(base, today) {
  const R = base.table('Reports');
  const f = (n) => R.fieldByName.get(n);
  const days = (r) => base.value(r, f('Days Until Due'), { today });
  const open = R.records.filter((r) => base.value(r, f('Is Open'), { today }) === 1 && r.cells[f('Due Date').id]);
  const byDue = (a, b) => a.cells[f('Due Date').id].localeCompare(b.cells[f('Due Date').id]);
  return {
    open,
    overdue: open.filter((r) => days(r) < 0).sort(byDue),
    next: open.filter((r) => days(r) >= 0).sort(byDue)[0] || null,
    due: (r) => r.cells[f('Due Date').id],
    assignee: (r) => r.cells[f('Assignee').id],
  };
}

// `overrides` is a Map of field ID to formula text: the page passes the
// visitor's fix so the sheet can be run again on the corrected formula.
export function runChecks(base, snapshot, overrides = new Map()) {
  const today = parseDate(snapshot.readOn);
  const T = (n) => base.table(n);
  const F = (t, n) => T(t).fieldByName.get(n);
  const cell = (r, t, n) => r.cells[F(t, n).id];
  const out = [];
  const add = (c) => out.push(c);
  const patched = base.tables.map((t) => ({
    ...t,
    fields: t.fields.map((f) => (overrides.has(f.id) ? { ...f, options: { ...f.options, formula: overrides.get(f.id) } } : f)),
  }));

  // A cell under the visitor's formula. One they typed may fail on a row, and
  // Airtable shows #ERROR! there.
  const ERR = '#ERROR!';
  const shownAs = (r, f) => { try { return norm(base.value(r, f, { today, overrides })); } catch { return ERR; } };

  // --- 1 & 2: option names inside formulas -------------------------------
  const shipped = findDeadOptions(base.tables);
  const { comparisons, unread } = overrides.size ? findDeadOptions(patched) : shipped;
  const shippedDead = shipped.comparisons.filter((l) => !l.exists);
  const dead = comparisons.filter((l) => !l.exists);
  const alive = comparisons.filter((l) => l.exists);
  for (const d of dead) {
    const f = F(d.table, d.field);
    const rows = T(d.table).records;
    const blankRows = rows.filter((r) => shownAs(r, f) === '').length;
    add({
      id: 'dead-option', status: 'fail', group: 'Formulas',
      title: `${d.field} asks for a ${d.comparesField.toLowerCase()} called ${d.text}`,
      summary: d.verdict === 'never'
        ? `The ${d.comparesField} list has no ${d.text}, so the field is blank on ${blankRows} of ${rows.length} rows. Airtable shows no error for this.`
        : `The ${d.comparesField} list has no ${d.text}, so "is not ${d.text}" is true on every row. Airtable shows no error for this.`,
      evidence: [
        ['Field', `${d.table} → ${d.field}`],
        ['Formula', overrides.get(f.id) || base.readable(f)],
        [`${d.comparesField} options`, d.options.join(', ')],
      ],
      data: { ...d, blankRows, rows: rows.length },
    });
  }
  // A dead name the visitor has corrected on the page: verified again on the new text.
  for (const d of shippedDead) {
    if (dead.some((x) => x.table === d.table && x.field === d.field)) continue;
    const f = F(d.table, d.field);
    const now = alive.filter((x) => x.table === d.table && x.field === d.field);
    if (!now.length) continue;
    const cells = T(d.table).records.map((r) => shownAs(r, f));
    const shown = cells.filter((c) => c !== '' && c !== ERR).length;
    const errors = cells.filter((c) => c === ERR).length;
    // Green only when the new formula also runs on every row.
    add({
      id: 'dead-option', status: errors ? 'fail' : 'pass', group: 'Formulas',
      title: errors ? `${d.field} names a real ${d.comparesField.toLowerCase()} but does not run` : `${d.field} now names a real ${d.comparesField.toLowerCase()}`,
      summary: errors
        ? `With your change it gives an error on ${errors} of ${cells.length} rows as of ${snapshot.readOn}.`
        : `With your change it shows a value on ${shown} of ${cells.length} rows as of ${snapshot.readOn}. This is fixed on this page only. Your template is untouched.`,
      evidence: [['Field', `${d.table} → ${d.field}`], ['Formula', overrides.get(f.id)], ['Was', `${d.comparesField} ${d.op} '${d.text}'`]],
    });
  }
  const others = alive.filter((l) => !shippedDead.some((d) => d.table === l.table && d.field === l.field));
  const aliveFields = new Set(others.map((l) => l.table + '/' + l.field));
  add({
    id: 'live-options', status: unread.length ? 'flag' : others.length ? 'pass' : 'unverified', group: 'Formulas',
    title: unread.length ? `${plural(unread.length, 'formula')} could not be read` : 'Every other option name inside a formula exists',
    summary: `${plural(others.length, 'comparison')} in ${plural(aliveFields.size, 'formula')} point at an option that is really on the list.${unread.length ? ` ${plural(unread.length, 'formula')} did not parse, so ${unread.length === 1 ? 'it is' : 'they are'} unchecked.` : ''}`,
    evidence: [...others.map((l) => [`${l.table} → ${l.field}`, `${l.comparesField} ${l.op} '${l.text}'`]), ...unread.map((u) => [`${u.table} → ${u.field}`, `not read: ${u.reason}`])],
  });

  // --- 3 & 4: recompute -------------------------------------------------
  const rep = reproduce(base, today);
  const forms = rep.filter((r) => r.type === 'formula');
  const rolls = rep.filter((r) => r.type === 'rollup');
  const sum = (a, k) => a.reduce((s, r) => s + r[k], 0);
  add({
    id: 'formulas-reproduce', status: sum(forms, 'match') === sum(forms, 'total') ? 'pass' : 'flag', group: 'Formulas',
    title: 'Recomputing every formula gives what Airtable shows',
    summary: `${sum(forms, 'match')} of ${sum(forms, 'total')} cells across ${plural(forms.length, 'formula')} match the values Airtable returned on ${snapshot.readOn}.`,
    evidence: forms.map((r) => [`${r.table} → ${r.field}`, `${r.match} of ${r.total}`]),
  });
  add({
    id: 'rollups-reproduce', status: sum(rolls, 'match') === sum(rolls, 'total') ? 'pass' : 'flag', group: 'Formulas',
    title: 'Roll-ups add up from their linked records',
    summary: `${sum(rolls, 'match')} of ${sum(rolls, 'total')} roll-up cells match when rebuilt from the payments and reports they link to.`,
    evidence: rolls.map((r) => [`${r.table} → ${r.field}`, `${r.match} of ${r.total}`]),
  });

  // --- records -----------------------------------------------------------
  const complete = (table, names) => {
    const recs = T(table).records;
    const bad = recs.filter((r) => names.some((n) => { const v = cell(r, table, n); return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length); }));
    return { total: recs.length, ok: recs.length - bad.length, bad };
  };
  const rc = complete('Reports', ['Due Date', 'Status', 'Assignee', 'Grant Year']);
  add({
    id: 'reports-complete', status: rc.ok === rc.total ? 'pass' : 'flag', group: 'Records',
    title: 'Every report has a due date, a status, an owner and an award',
    summary: `${rc.ok} of ${rc.total} reports have all four, so a reminder always has someone to go to.`,
    evidence: [['Fields checked', 'Reports → Due Date, Status, Assignee, Grant Year']],
  });
  const tc = complete('Transactions', ['Amount', 'Date Received', 'Grant Year']);
  add({
    id: 'payments-complete', status: tc.ok === tc.total ? 'pass' : 'flag', group: 'Records',
    title: 'Every payment has an amount, a date and an award',
    summary: `${tc.ok} of ${tc.total} payments are complete.`,
    evidence: [['Fields checked', 'Transactions → Amount, Date Received, Grant Year']],
  });
  const gy = T('Grant Years');
  const awarded = gy.records.filter((r) => typeof cell(r, 'Grant Years', 'Amount Awarded') === 'number');
  const over = awarded.filter((r) => base.value(r, F('Grant Years', 'Total Received'), { today }) > cell(r, 'Grant Years', 'Amount Awarded'));
  add({
    id: 'not-overpaid', status: over.length ? 'flag' : 'pass', group: 'Records',
    title: 'No award has banked more than it was awarded',
    summary: `${awarded.length - over.length} of ${awarded.length} awards have payments at or under the award amount.`,
    evidence: [['Compared', 'Grant Years → Total Received against Amount Awarded']],
  });
  const empty = gy.records.filter((r) => !cell(r, 'Grant Years', 'Grant Year Name') && !(cell(r, 'Grant Years', 'Grant') || []).length);
  if (empty.length) {
    add({
      id: 'empty-rows', status: 'flag', group: 'Records',
      title: `${plural(empty.length, 'Grant Years row')} ${empty.length === 1 ? 'is' : 'are'} empty`,
      summary: `It has a stage and nothing else: no name, no grant, no deadline. It still counts in any stage total.`,
      evidence: empty.map((r) => ['Row', `Stage: ${cell(r, 'Grant Years', 'Stage') || 'blank'}, every other typed field blank`]),
    });
  }
  const named = gy.records.filter((r) => cell(r, 'Grant Years', 'Grant Year Name'));
  const linked = named.filter((r) => (cell(r, 'Grant Years', 'Grant') || []).length === 1);
  add({
    id: 'years-linked', status: linked.length === named.length ? 'pass' : 'flag', group: 'Records',
    title: 'Every named grant year belongs to exactly one grant',
    summary: `${linked.length} of ${named.length} named grant years link to one grant, which is what keeps each year's history separate.`,
    evidence: [['Link checked', 'Grant Years → Grant']],
  });
  // duplicate grants: same funder and same funder page
  const groups = new Map();
  for (const r of T('Grants').records) {
    const key = (cell(r, 'Grants', 'Funder') || []).join() + '|' + (cell(r, 'Grants', 'Funder Page') || '').replace(/\/$/, '').toLowerCase();
    groups.set(key, [...(groups.get(key) || []), r]);
  }
  const dupes = [...groups.values()].filter((g) => g.length > 1);
  if (dupes.length) {
    const g = dupes[0];
    const funder = base.primary(base.recordById.get(cell(g[0], 'Grants', 'Funder')[0]));
    add({
      id: 'duplicate-grants', status: 'flag', group: 'Records',
      title: `${funder} is entered as ${plural(g.length, 'grant')} with the same page`,
      summary: `${g.map((r) => `"${cell(r, 'Grants', 'Grant Name')}"`).join(' and ')} share one funder and one link. ${g.filter((r) => !(cell(r, 'Grants', 'Grant Years') || []).length).length} of them has no grant year.`,
      evidence: g.map((r) => [cell(r, 'Grants', 'Grant Name'), `${cell(r, 'Grants', 'Funder Page')} · ${plural((cell(r, 'Grants', 'Grant Years') || []).length, 'grant year')}`]),
    });
  } else {
    add({ id: 'duplicate-grants', status: 'pass', group: 'Records', title: 'No grant is entered twice', summary: `${T('Grants').records.length} grants, each with its own funder and page.`, evidence: [] });
  }
  const noLocal = T('Funders').records.filter((r) => /no local-government type/i.test(cell(r, 'Funders', 'Notes') || ''));
  if (noLocal.length) {
    add({
      id: 'funder-type', status: 'flag', group: 'Records',
      title: `${plural(noLocal.length, 'city funder')} sit under a state label`,
      summary: `Their own notes say the type list has no local-government option. One more option would let a view split city money from state money.`,
      evidence: noLocal.map((r) => [cell(r, 'Funders', 'Organization Name'), `Funder Type: ${cell(r, 'Funders', 'Funder Type')}`]),
    });
  }

  // --- AI fields against typed data -------------------------------------
  // Every grant lands in exactly one of five piles, and the piles are counted.
  const aiField = T('Grants').fields.find((f) => f.name.startsWith('Deadline Found'));
  const pile = { agree: [], disagree: [], untyped: [], unasked: [] };
  for (const g of T('Grants').records) {
    const text = g.cells[aiField.id];
    const years = (cell(g, 'Grants', 'Grant Years') || []).map((id) => base.recordById.get(id)).filter(Boolean);
    const typed = years.map((y) => cell(y, 'Grant Years', 'Application Deadline')).filter(Boolean).sort();
    const name = cell(g, 'Grants', 'Grant Name');
    if (!text) pile.unasked.push([name, typed.length ? `no AI answer yet, typed ${typed.join(', ')}` : 'no AI answer yet, no typed deadline']);
    else if (!typed.length) pile.untyped.push([name, `AI field says "${text.slice(0, 60)}", no typed deadline to compare`]);
    else if (datesInText(text).some((d) => typed.includes(d))) pile.agree.push([name, `typed ${typed.filter((d) => datesInText(text).includes(d)).join(', ')}, AI field found the same day`]);
    else pile.disagree.push([name, `typed ${typed.join(', ')}, AI field says "${text.slice(0, 60)}"`]);
  }
  const compared = pile.agree.length + pile.disagree.length;
  const unchecked = pile.untyped.length + pile.unasked.length;
  add({
    id: 'ai-compare', status: !compared ? 'unverified' : pile.disagree.length ? 'flag' : 'pass', group: 'AI fields',
    title: `${pile.agree.length} of ${compared} AI-read deadlines match the typed date`,
    summary: pile.disagree.length
      ? `${plural(pile.disagree.length, 'grant')} ${pile.disagree.length === 1 ? 'has' : 'have'} a typed deadline the AI field did not find on the funder's page. A person should confirm where that date came from.`
      : `Where both exist, the AI field and the typed deadline give the same day.`,
    evidence: [...pile.disagree, ...pile.agree],
    data: { compared, agree: pile.agree.length, disagree: pile.disagree.length },
  });
  add({
    id: 'ai-unchecked', status: 'unverified', group: 'AI fields',
    title: `${plural(unchecked, 'grant')} with nothing to compare`,
    summary: `${pile.unasked.length} have no AI answer yet and ${pile.untyped.length} ${pile.untyped.length === 1 ? 'has' : 'have'} an AI answer with no typed deadline. With the ${compared} compared, that is all ${T('Grants').records.length} grants. Whether an AI answer is right always needs a person.`,
    evidence: [...pile.untyped, ...pile.unasked],
    data: { unchecked, total: T('Grants').records.length },
  });

  // --- documentation -----------------------------------------------------
  for (const d of shippedDead) {
    const stale = T(d.table).fields.filter((f) => new RegExp(`\\b${d.text}\\b`).test(f.description || ''));
    if (stale.length) {
      add({
        id: 'stale-notes', status: 'flag', group: 'Notes',
        title: `${plural(stale.length, 'field note')} still ${stale.length === 1 ? 'says' : 'say'} ${d.text}`,
        summary: `The written notes still describe a stage called ${d.text}, so the next builder goes looking for an option the list does not have.`,
        evidence: stale.map((f) => [f.name, f.description.match(new RegExp(`[^.]*\\b${d.text}\\b[^.]*\\.?`))[0].trim()]),
      });
    }
  }
  // Every table in the schema counts, including the one with no rows.
  const allFields = base.tables.flatMap((t) => t.fields);
  const noted = allFields.filter((f) => f.description);
  const unnoted = allFields.filter((f) => !f.description);
  const unnotedBy = base.tables.map((t) => [t.name, t.fields.filter((f) => !f.description)]).filter(([, fs]) => fs.length);
  add({
    id: 'notes-coverage', status: unnoted.length ? 'flag' : 'pass', group: 'Notes',
    title: unnoted.length ? `${noted.length} of ${allFields.length} fields carry a written note` : 'Every field carries a written note',
    summary: unnoted.length
      ? `Counted across all ${base.tables.length} tables. The ${unnoted.length} without a note: ${unnotedBy.map(([n, fs]) => `${fs.length} in ${n}`).join(', ')}.`
      : `All ${allFields.length} fields in ${base.tables.length} tables explain themselves.`,
    evidence: unnoted.map((f) => [f.table.name, f.name]),
    data: { noted: noted.length, total: allFields.length },
  });

  // --- the reminder rule, as the write-up words it ------------------------
  const rem = reminderFacts(base, today);
  add({
    id: 'reminder-rule', status: rem.overdue.length ? 'flag' : 'unverified', group: 'Reminders',
    title: 'The reminder rule gets one day per report',
    summary: `Your write-up gives the rule as "due date of today". ${plural(rem.overdue.length, 'open report')} in the template ${rem.overdue.length === 1 ? 'is' : 'are'} past due on ${snapshot.readOn}, and that rule cannot email about ${rem.overdue.length === 1 ? 'it' : 'them'} again. A reminder missed on its day stays missed.`,
    evidence: [
      ...rem.overdue.map((r) => [base.primary(r), `due ${rem.due(r)}, still open`]),
      ['Rule read from', 'claribase.com/grant-tracking-in-airtable-for-nonprofits'],
      ['Rerun advice', 'claribase.com/what-to-do-when-airtable-is-down'],
    ],
    data: { overdue: rem.overdue.length },
  });

  // --- what a share link cannot show --------------------------------------
  add({
    id: 'automation', status: 'unverified', group: 'Not visible',
    title: 'The reminder automation itself',
    summary: 'A share link does not include automations, so how the reminder is really built is unchecked. The check above only runs the rule as the write-up words it.',
    evidence: [['Described in', 'claribase.com/grant-tracking-in-airtable-for-nonprofits']],
  });
  add({
    id: 'interfaces', status: 'unverified', group: 'Not visible',
    title: 'Dashboards and interfaces',
    summary: 'A field note mentions an "All Time Grants Received" dashboard. Interfaces are not in a share link, so its numbers are untested.',
    evidence: [['Mentioned in', 'Grant Years → Funder (field note)']],
  });

  return out;
}

export const tally = (checks) => checks.reduce((t, c) => ({ ...t, [c.status]: (t[c.status] || 0) + 1 }), { pass: 0, fail: 0, flag: 0, unverified: 0 });
