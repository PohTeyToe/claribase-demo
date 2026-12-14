// Finds formulas that compare a single-select field to text that is not one of
// its options. Airtable shows no error for these. `{Stage} = 'Old name'` is
// never true, `{Stage} != 'Old name'` is true on every row, and either way the
// field stops saying anything.
//
// Each formula is parsed, so text inside a quoted string is never read as code
// and a comparison only counts when its two sides are exactly a field and a
// piece of text. A formula that cannot be parsed is listed as unread, not skipped.
//
// `tables` is the array Airtable's "Get base schema" endpoint returns:
//   GET https://api.airtable.com/v0/meta/bases/{baseId}/tables
//   (personal access token with the schema.bases:read scope)
// In that response a formula's text names fields by ID, e.g. {fldAbc123}.

import { parse, walk } from './formula.js';

// Every place one formula tests a single-select field against text.
// `resolve(ref)` returns the field a {reference} points to, by ID or by name.
export function optionComparisons(formulaText, resolve) {
  const found = [];
  // A field is written {Like This}, or bare when its name is one word.
  const isRef = (n) => n.type === 'field' || n.type === 'var';
  const test = (fieldNode, textNode, op) => {
    const target = resolve(fieldNode.name);
    if (!target || target.type !== 'singleSelect') return;
    const options = target.options.choices.map((c) => c.name);
    const exists = options.includes(textNode.value);
    found.push({
      comparesField: target.name,
      op,
      text: textNode.value,
      exists,
      // never: can never be true. always: true on every row. live: a real option.
      verdict: exists ? 'live' : op === '!=' ? 'always' : 'never',
      options,
      start: textNode.start,
      end: textNode.end,
    });
  };
  walk(parse(formulaText), (n) => {
    if (n.type === 'bin' && (n.op === '=' || n.op === '!=')) {
      if (isRef(n.left) && n.right.type === 'str') test(n.left, n.right, n.op);
      else if (isRef(n.right) && n.left.type === 'str') test(n.right, n.left, n.op);
    }
    if (n.type === 'call' && n.name === 'SWITCH' && n.args[0] && isRef(n.args[0])) {
      // SWITCH({Field}, 'a', x, 'b', y, fallback): each case is an "equals" test.
      for (let i = 1; i + 1 < n.args.length; i += 2) if (n.args[i].type === 'str') test(n.args[0], n.args[i], '=');
    }
  });
  return found;
}

export function findDeadOptions(tables) {
  const comparisons = [];
  const unread = [];
  for (const table of tables) {
    const byId = new Map(table.fields.map((f) => [f.id, f]));
    const byName = new Map(table.fields.map((f) => [f.name, f]));
    for (const field of table.fields) {
      if (field.type !== 'formula' || !field.options || !field.options.formula) continue;
      try {
        for (const c of optionComparisons(field.options.formula, (ref) => byId.get(ref) || byName.get(ref))) {
          comparisons.push({ table: table.name, field: field.name, ...c });
        }
      } catch (e) {
        unread.push({ table: table.name, field: field.name, reason: e.message });
      }
    }
  }
  return { comparisons, unread };
}

// One plain sentence per finding, shared by the page and the script.
export function describe(c) {
  const test = `{${c.comparesField}} ${c.op} '${c.text}'`;
  if (c.verdict === 'never') return `${c.table} → ${c.field}: ${test} can never be true. '${c.text}' is not a ${c.comparesField} option.`;
  if (c.verdict === 'always') return `${c.table} → ${c.field}: ${test} is true on every row. '${c.text}' is not a ${c.comparesField} option.`;
  return `${c.table} → ${c.field}: ${test} names a real option.`;
}
