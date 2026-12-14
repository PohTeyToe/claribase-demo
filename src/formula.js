// Reads Airtable formula text into a tree: tokenizer, parser, walker.
// No evaluation here, so the copyable script can carry this file on its own.

export class FormulaError extends Error {}
// A problem with one row's data (a blank date, text where a number goes).
// Airtable shows #ERROR! in that cell and carries on with the other rows.
export class CellError extends FormulaError {}

// ---------- tokenizer ----------
export function tokenize(src) {
  const out = [];
  let i = 0;
  const push = (type, value, start) => out.push({ type, value, start, end: i });
  while (i < src.length) {
    const c = src[i];
    const start = i;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') {
      const j = src.indexOf('}', i);
      if (j < 0) throw new FormulaError('A field name is missing its closing }');
      i = j + 1;
      push('field', src.slice(start + 1, j), start);
    } else if (c === "'" || c === '"' || c === '‘' || c === '’' || c === '“' || c === '”') {
      const close = c === '‘' ? '’' : c === '“' ? '”' : c;
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== close) {
        if (src[j] === '\\' && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new FormulaError('A piece of text is missing its closing quote');
      i = j + 1;
      push('string', s, start);
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      if (!/^(\d+\.?\d*|\.\d+)$/.test(src.slice(start, i))) throw new FormulaError(`"${src.slice(start, i)}" is not a number`);
      push('number', parseFloat(src.slice(start, i)), start);
    } else if (/[A-Za-z_]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;
      push('ident', src.slice(start, i), start);
    } else if ('<>!='.includes(c)) {
      i++;
      if (src[i] === '=') i++;
      const op = src.slice(start, i);
      if (op === '!') throw new FormulaError('Use != for "is not"');
      push('op', op, start);
    } else if ('+-*/&(),'.includes(c)) {
      i++;
      push(c === '(' || c === ')' || c === ',' ? c : 'op', c, start);
    } else {
      throw new FormulaError(`Unexpected character "${c}"`);
    }
  }
  return out;
}

// ---------- parser ----------
export function parse(src) {
  const t = tokenize(src);
  let p = 0;
  const peek = () => t[p];
  const eat = (type, value) => {
    const k = t[p];
    if (k && k.type === type && (value === undefined || k.value === value)) { p++; return k; }
    return null;
  };
  const need = (type, what) => {
    const k = eat(type);
    if (!k) throw new FormulaError(`Expected ${what}`);
    return k;
  };
  const binary = (next, ops) => () => {
    let left = next();
    for (;;) {
      const k = peek();
      if (k && k.type === 'op' && ops.includes(k.value)) {
        p++;
        left = { type: 'bin', op: k.value, left, right: next(), start: left.start, end: t[p - 1].end };
      } else return left;
    }
  };
  const primary = () => {
    const k = peek();
    if (!k) throw new FormulaError('The formula ends too early');
    if (eat('number')) return { type: 'num', value: k.value, start: k.start, end: k.end };
    if (eat('string')) return { type: 'str', value: k.value, start: k.start, end: k.end };
    if (eat('field')) return { type: 'field', name: k.value, start: k.start, end: k.end };
    if (eat('(')) { const e = expr(); need(')', 'a closing )'); return e; }
    if (k.type === 'op' && k.value === '-') { p++; const e = primary(); return { type: 'neg', arg: e, start: k.start, end: e.end }; }
    if (eat('ident')) {
      const name = k.value.toUpperCase();
      if (!eat('(')) {
        if (name === 'TRUE') return { type: 'num', value: 1, start: k.start, end: k.end };
        if (name === 'FALSE') return { type: 'num', value: 0, start: k.start, end: k.end };
        return { type: 'var', name: k.value, start: k.start, end: k.end };
      }
      const args = [];
      if (!eat(')')) {
        do { args.push(expr()); } while (eat(','));
        need(')', `a closing ) for ${name}`);
      }
      return { type: 'call', name, args, start: k.start, end: t[p - 1].end };
    }
    throw new FormulaError(`Unexpected "${k.value}"`);
  };
  const mul = binary(primary, ['*', '/']);
  const add = binary(mul, ['+', '-']);
  const cat = binary(add, ['&']);
  const cmp = binary(cat, ['=', '!=', '<', '>', '<=', '>=']);
  const expr = cmp;
  const ast = expr();
  if (p < t.length) throw new FormulaError(`Unexpected "${t[p].value}"`);
  return ast;
}

export function walk(node, fn) {
  if (!node) return;
  fn(node);
  if (node.type === 'bin') { walk(node.left, fn); walk(node.right, fn); }
  else if (node.type === 'neg') walk(node.arg, fn);
  else if (node.type === 'call') node.args.forEach((a) => walk(a, fn));
}
