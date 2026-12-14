import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import snapshot from './data/template.json';
import { Base, parse, check, tokenize, evaluate, parseDate, show, FormulaError, CellError } from './engine.js';
import { runChecks, reproduce, tally, reminderFacts } from './checks.js';
import { playReminder } from './reminder.js';
import { findDeadOptions, optionComparisons, describe } from './deadOptions.js';
import { facts } from './facts.js';
import { buildScript } from './script.js';
import formulaSource from './formula.js?raw';
import deadOptionsSource from './deadOptions.js?raw';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const setHTML = (node, html) => { if (node.dataset.html !== html) { node.dataset.html = html; node.innerHTML = html; } };
const DAY = 86400000;
const fmt = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts });
const fLong = fmt({ month: 'short', day: 'numeric', year: 'numeric' });
const fShort = fmt({ month: 'short', day: 'numeric' });
const fMonth = fmt({ month: 'long', year: 'numeric' });
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const minus = (s) => String(s).replace(/^-/, '−');
const replay = (node, cls) => {
  if (reduced.matches) return;
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
};
const whenSeen = (node, fn, threshold = 0.4) => new IntersectionObserver(([entry], io) => {
  if (!entry.isIntersecting) return;
  io.disconnect();
  fn();
}, { threshold }).observe(node);

// ---------- the base, and the numbers the page shows ----------
const base = new Base(snapshot.tables);
const F = facts(base, snapshot);
const { readOn, dead, countdown, stage, liveWord } = F;
const gy = F.table;
const reports = base.table('Reports');
const shippedText = base.readable(countdown);
const fixedText = shippedText.replace(`'${dead.text}'`, `'${liveWord}'`);
const resolveIn = (table) => (ref) => base.resolveField(table, ref);

// The countdown formula as it stands on this page. The switch and the editor
// both write it; the folders, the test sheet and the script output all read it.
// A cell as text. A formula the visitor typed may fail on a row, and Airtable shows #ERROR! there.
const cellText = (r, f, opts) => {
  try { return show(base.value(r, f, opts)); } catch { return '#ERROR!'; }
};
const live = { text: shippedText, overrides: new Map(), fixed: false };
const countdownListeners = [];
function setCountdown(text, from) {
  live.text = text;
  // An emptied box is kept as a blank, so every reader of the formula sees one that does not parse.
  live.overrides = text === shippedText ? new Map() : new Map([[countdown.id, text || ' ']]);
  // Fixed means every option it names exists and it runs on every row.
  let ok = false;
  try {
    check(parse(text));
    const c = optionComparisons(text, resolveIn(gy));
    ok = c.length > 0 && c.every((x) => x.exists) && gy.records.every((r) => cellText(r, countdown, { today: readOn, overrides: live.overrides }) !== '#ERROR!');
  } catch { ok = false; }
  const was = live.fixed;
  live.fixed = ok && text !== shippedText;
  for (const fn of countdownListeners) fn(from, was !== live.fixed);
}
const countdownValue = (r, today) => {
  try { return base.value(r, countdown, { today, overrides: live.overrides }); } catch { return null; }
};

// ---------- one pretend date, set from the calendar on the desk ----------
const dayIndex = (d) => Math.round((d - F.rangeStart) / DAY);
const dateAt = (i) => new Date(F.rangeStart.getTime() + i * DAY);
const MAX_DAY = dayIndex(F.rangeEnd);
const LOOP_END = dayIndex(F.first) + 4;
const state = { day: reduced.matches ? dayIndex(F.first) + 1 : 0, playing: false, userPaused: false, target: LOOP_END };
const dayListeners = [];
const onDay = (fn) => dayListeners.push(fn);
const today = () => dateAt(state.day);
function setDay(i, tick = false) {
  const next = Math.max(0, Math.min(MAX_DAY, i));
  const step = next - state.day;
  state.day = next;
  $('day').value = String(next);
  $('day').setAttribute('aria-valuetext', fLong.format(today()));
  for (const fn of dayListeners) fn(today(), tick && step === 1);
}

// ---------- 1. the desk ----------
const ask = money.format(F.askTotal);
$('headline').textContent = F.askCount === 1
  ? `One word keeps a ${ask} deadline from counting down.`
  : `One word keeps ${ask} in deadlines from counting down.`;
$('srcLink').href = snapshot.source;
$('deadWord').textContent = dead.text;
$('liveWord').textContent = liveWord;

// A split-flap counter. The digits live in data attributes and are drawn by
// CSS, so a reader gets one label instead of four loose characters.
const CELLS = 4;
function makeCounter() {
  const box = el('div', 'counter');
  box.setAttribute('role', 'img');
  const cells = Array.from({ length: CELLS }, () => { const c = el('span', 'flap'); c.dataset.d = ''; box.append(c); return c; });
  return { box, cells, want: '', spinning: false };
}
function paintCounter(counter, flip = true) {
  const text = counter.want.padStart(CELLS, ' ');
  counter.cells.forEach((c, i) => {
    const ch = text[i] === ' ' ? '' : text[i];
    if (c.dataset.d === ch) return;
    c.dataset.d = ch;
    if (flip) replay(c, 'flip');
  });
}
function setCounter(counter, value) {
  counter.want = value === null ? '' : minus(value);
  counter.box.setAttribute('aria-label', value === null ? 'Days left: blank' : `Days left: ${value}`);
  if (!counter.spinning) paintCounter(counter);
}
// The payoff: every flap rattles through digits, then lands on the real number.
function spinCounter(counter, delay) {
  if (reduced.matches) return paintCounter(counter, false);
  counter.spinning = true;
  const started = performance.now();
  const spin = () => {
    const t = performance.now() - started - delay;
    counter.cells.forEach((c, i) => {
      if (t > 380 + i * 170) return;
      c.dataset.d = String(Math.floor(Math.random() * 10));
    });
    if (t > 380 + CELLS * 170) { counter.spinning = false; counter.cells.forEach((c) => { c.dataset.d = '?'; }); paintCounter(counter); return; }
    setTimeout(spin, 55);
  };
  spin();
}

const folders = F.rows.map((r, i) => {
  const node = el('article', 'folder');
  node.style.setProperty('--i', String(i));
  const amount = r.cells[F.amountField.id];
  const paper = el('div', 'folder-paper');
  if (typeof amount === 'number') paper.append(el('b', '', `${money.format(amount)} ask`));
  paper.append(el('span', '', fShort.format(parseDate(F.deadlineOf(r)))));
  const front = el('div', 'folder-front');
  const counter = makeCounter();
  const stamp = el('div', 'passed', 'Passed unseen');
  stamp.hidden = true;
  front.append(counter.box);
  const label = i === 0 ? el('span', 'counter-label') : null;
  if (label) front.append(label);
  front.append(stamp);
  // Open the folder to read the row itself: field names sit one click down.
  const more = el('dl', 'paper-more');
  const liveCell = el('dd', 'paper-live');
  more.append(
    el('dt', '', stage.name), el('dd', '', r.cells[stage.id]),
    el('dt', '', F.deadlineField.name), el('dd', '', fLong.format(parseDate(F.deadlineOf(r)))),
    el('dt', '', countdown.name), liveCell,
  );
  paper.append(more);
  const tab = el('button', 'folder-tab', base.primary(r));
  tab.type = 'button';
  tab.setAttribute('aria-expanded', 'false');
  const toggle = () => tab.setAttribute('aria-expanded', String(node.classList.toggle('is-open')));
  tab.addEventListener('click', toggle);
  paper.addEventListener('click', toggle);
  node.append(tab, paper, front);
  $('folders').append(node);
  return { r, node, counter, label, stamp, liveCell, deadline: parseDate(F.deadlineOf(r)), passed: null };
});

// The folders hold the template's own sample rows, and say so beside them.
$('folders').append(el('small', 'sample-note', "The template's sample records"));

const calSheet = $('calSheet');
function drawCalendar(d, tear) {
  if (tear && !reduced.matches) {
    const old = calSheet.cloneNode(true);
    old.removeAttribute('id');
    old.classList.add('lifting');
    old.querySelector('.cal-day').classList.remove('arrive');
    calSheet.parentNode.append(old);
    old.addEventListener('animationend', () => old.remove(), { once: true });
  }
  $('calMonth').textContent = fMonth.format(d);
  calSheet.querySelector('.cal-day').textContent = d.getUTCDate();
  // The next date is drawn only once the old sheet is out of its way.
  if (tear) replay(calSheet.querySelector('.cal-day'), 'arrive');
}
function drawDesk(d, tear = false) {
  drawCalendar(d, tear);
  for (const f of folders) {
    const v = countdownValue(f.r, d);
    setCounter(f.counter, v);
    if (f.label) f.label.textContent = v === null ? 'no countdown' : 'days left';
    f.liveCell.textContent = v === null ? 'blank' : minus(v);
    f.liveCell.classList.toggle('is-blank', v === null);
    f.node.classList.toggle('is-counting', v !== null);
    f.node.classList.toggle('is-soon', typeof v === 'number' && v >= 0 && v <= 7);
    f.node.classList.toggle('is-late', typeof v === 'number' && v < 0);
    // A deadline that went by while the field showed nothing.
    const passed = v === null && d > f.deadline;
    if (passed !== f.passed) {
      f.stamp.hidden = !passed;
      if (passed && f.passed !== null) replay(f.stamp, 'thud');
      f.passed = passed;
    }
  }
}
onDay(drawDesk);

// Rows the countdown formula, as it stands on this page, gives a number to, and what they ask for.
function countingNow() {
  const rows = gy.records.filter((r) => countdownValue(r, readOn) !== null);
  return { rows: rows.length, asks: rows.reduce((s, r) => s + (r.cells[F.amountField.id] || 0), 0) };
}
function drawFixer() {
  $('hero').dataset.fixed = String(live.fixed);
  $('switch').setAttribute('aria-checked', String(live.fixed));
  const now = countingNow();
  const blank = gy.records.length - now.rows;
  setHTML($('fixerState'), live.fixed
    ? `<span><b>${plural(now.rows, 'deadline')}</b> ${now.rows === 1 ? 'gets' : 'get'} a countdown, ${esc(money.format(now.asks))} in asks.${live.text === fixedText ? ` <small>${esc(liveWord)} is my best guess.</small>` : ''}</span>`
    : `<span>${blank === gy.records.length ? `Blank on all ${blank} rows` : `Blank on ${blank} of ${gy.records.length} rows`}</span>`);
}

// Paper scraps for the moment of the fix.
const SCRAPS = ['#ffc53d', '#f96d64', '#019e7c', '#ffffff', '#06305a', '#d6eefb'];
for (let i = 0; i < 24; i++) {
  const s = el('i');
  const a = (i / 24) * Math.PI * 2 + (i % 2) * 0.3;
  s.style.setProperty('--dx', `${Math.round(Math.cos(a) * (110 + (i * 37) % 150))}px`);
  s.style.setProperty('--dy', `${Math.round(Math.sin(a) * (70 + (i * 53) % 90)) - 50}px`);
  s.style.setProperty('--r', `${(i * 97) % 360}deg`);
  s.style.background = SCRAPS[i % SCRAPS.length];
  $('burst').append(s);
}

let rewindTimer = null;
function celebrate() {
  replay($('burst'), 'go');
  replay($('desk'), 'sweep');
  folders.forEach((f, i) => spinCounter(f.counter, i * 160));
  if (reduced.matches) return;
  // Run the same weeks again, this time with the countdown showing.
  play(false);
  clearInterval(rewindTimer);
  const stride = Math.max(1, Math.ceil(state.day / 14));
  rewindTimer = setInterval(() => {
    if (state.day <= 0) { clearInterval(rewindTimer); if (!state.userPaused) play(true); return; }
    setDay(state.day - stride);
  }, 32);
}
countdownListeners.push((from, flipped) => {
  drawFixer();
  drawDesk(today());
  if (flipped && live.fixed) celebrate();
});
$('switch').addEventListener('click', () => setCountdown(live.fixed ? shippedText : fixedText, 'switch'));

// The date scrubber, with a flag on each deadline.
$('day').max = String(MAX_DAY);
for (const f of folders) {
  const mark = el('i', 'mark');
  mark.style.setProperty('--at', String(dayIndex(f.deadline) / MAX_DAY));
  $('marks').append(mark);
}
let timer = null;
function play(on, byUser = false) {
  if (byUser) state.userPaused = !on;
  state.playing = on;
  $('play').classList.toggle('is-playing', on);
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  clearTimeout(timer);
  // Loop the weeks around the first deadline, or run on to the read date if the visitor has dragged past them.
  if (on) { state.target = state.day < LOOP_END ? LOOP_END : MAX_DAY; timer = setTimeout(tick, 380); }
}
function tick() {
  if (!state.playing) return;
  if (state.day >= state.target) {
    timer = setTimeout(() => { if (state.playing) { setDay(0); state.target = LOOP_END; timer = setTimeout(tick, 700); } }, 2400);
    return;
  }
  setDay(state.day + 1, true);
  timer = setTimeout(tick, 190);
}
$('play').addEventListener('click', () => { clearInterval(rewindTimer); play(!state.playing, true); });
$('day').addEventListener('input', (e) => { clearInterval(rewindTimer); play(false, true); setDay(+e.target.value); });
// Plays only while the desk is on screen, and never under reduced motion.
new IntersectionObserver(([entry]) => {
  if (reduced.matches || state.userPaused) return;
  play(entry.isIntersecting);
}, { threshold: 0.3 }).observe($('desk'));

// ---------- 2. any formula, on the template's rows ----------
const PICKS = [
  { label: 'Deadline countdown', table: 'Grant Years', field: dead.field, lanes: 'Stage' },
  { label: 'Report urgency', table: 'Reports', field: 'Urgency', lanes: 'Status' },
  { label: 'Outcome', table: 'Grant Years', field: 'Outcome', lanes: 'Stage' },
  { label: 'Award countdown', table: 'Grant Years', field: 'Days Until Award Ends', lanes: 'Stage' },
  // A starting point for the visitor's own formula; not a field in the template.
  { label: 'Your own', table: 'Grant Years', lanes: 'Stage', formula: "IF({Amount Awarded}, ROUND({Total Received} / {Amount Awarded} * 100) & '% banked')" },
];
const bench = { pick: PICKS[0], tiles: [], held: null };
const formulaBox = $('formula');
const isCountdownPick = () => bench.pick.field === dead.field && bench.pick.table === gy.name;

function paintEditor(src, issues) {
  let tokens = [];
  try { tokens = tokenize(src); } catch { /* show plain text */ }
  const deadAt = new Set(issues.map((i) => i.start));
  let html = '', at = 0;
  for (const t of tokens) {
    html += esc(src.slice(at, t.start));
    const raw = esc(src.slice(t.start, t.end));
    const cls = t.type === 'field' ? 'tk-field' : t.type === 'string' ? (deadAt.has(t.start) ? 'tk-dead' : 'tk-str') : t.type === 'ident' ? 'tk-fn' : '';
    html += cls ? `<span class="${cls}">${raw}</span>` : raw;
    at = t.end;
  }
  $('editorInk').innerHTML = html + esc(src.slice(at)) + '\n';
}

function runBench(animate = true) {
  const table = base.table(bench.pick.table);
  const src = formulaBox.value;
  const lintBox = document.createElement('div');
  let ast = null, issues = [], error = null;
  // Anything the engine did not expect is reported in plain words, never left to break the page.
  const plain = (e) => (e instanceof FormulaError ? e : new FormulaError('This formula could not be run here.'));
  try { const tree = parse(src); check(tree); ast = tree; issues = optionComparisons(src, resolveIn(table)).filter((c) => !c.exists); } catch (e) { error = plain(e); }
  paintEditor(src, issues);
  const d = today();
  let cells = bench.tiles.map((tile) => {
    if (!ast) return { text: '', bad: false };
    try { return { text: show(evaluate(ast, base.context(tile.r, { today: d, overrides: live.overrides }))), bad: false }; }
    catch (e) {
      if (e instanceof CellError) return { text: '#ERROR!', bad: true };
      error = error || plain(e);
      return { text: '', bad: false };
    }
  });
  // A formula that fails outright shows no values at all, not the ones from before.
  if (error) cells = cells.map(() => ({ text: '', bad: false }));
  const shown = cells.filter((c) => c.text !== '' && !c.bad).length;
  bench.tiles.forEach((tile, i) => {
    const { text, bad } = cells[i];
    const pretty = /^-\d/.test(text) ? minus(text) : text;
    if (tile.val.textContent !== pretty) {
      tile.val.textContent = pretty;
      if (animate) replay(tile.node, 'flip');
    }
    tile.node.classList.toggle('has', text !== '');
    tile.node.classList.toggle('neg', /^-\d/.test(text));
    tile.node.classList.toggle('long', pretty.length > 4);
    tile.node.classList.toggle('bad', bad);
    tile.node.setAttribute('aria-label', `${tile.name}: ${text || 'blank'}`);
  });
  if (error) {
    lintBox.className = 'lint is-error';
    lintBox.append(el('p', '', error.message));
    setHTML($('benchCount'), 'Not a working formula yet');
  } else {
    setHTML($('benchCount'), `<b>${shown}</b> of ${bench.tiles.length} rows show a value${isCountdownPick() && live.fixed ? `<em>${esc(money.format(countingNow().asks))} in asks, back on the clock</em>` : ''}`);
    if (issues.length) {
      lintBox.className = 'lint is-dead';
      const issue = issues[0];
      lintBox.append(el('p', '', issue.verdict === 'always'
        ? `'${issue.text}' is not a ${issue.comparesField} option, so this test is true on every row. Use:`
        : `'${issue.text}' is not a ${issue.comparesField} option. Use:`));
      const row = el('div', 'lint-fix');
      for (const o of issue.options) {
        const b = el('button', 'chip' + (issue.text === dead.text && o === liveWord ? ' chip-go' : ''), o);
        b.type = 'button';
        b.addEventListener('click', () => {
          // Read the editor as it is now: the box may have been edited since this button was drawn.
          const now = formulaBox.value;
          let at;
          try { at = optionComparisons(now, resolveIn(base.table(bench.pick.table))).find((c) => !c.exists && c.text === issue.text); } catch { return; }
          if (!at) return;
          const q = now[at.start];
          formulaBox.value = now.slice(0, at.start) + q + o + q + now.slice(at.end);
          edited();
        });
        row.append(b);
      }
      lintBox.append(row);
    } else {
      lintBox.className = 'lint is-clean';
      lintBox.append(el('p', '', 'Every option name in this formula exists.'));
    }
  }
  // Swap the lint box in only when it says something new, so screen readers
  // are not told the same thing on every day the calendar plays through.
  const box = $('lint');
  if (box.className !== lintBox.className || box.textContent !== lintBox.textContent) {
    box.className = lintBox.className;
    box.replaceChildren(...lintBox.childNodes);
  }
  if (!bench.held || !bench.held.node.classList.contains('has')) bench.held = bench.tiles.find((t) => t.node.classList.contains('has')) || bench.held;
  drawReadout();
}
function edited() {
  if (isCountdownPick()) setCountdown(formulaBox.value, 'editor');
  else runBench();
}
function drawReadout() {
  const tile = bench.held;
  for (const t of bench.tiles) t.node.classList.toggle('is-held', t === tile);
  $('readout').textContent = tile ? tile.about : 'Tap a tile to see which row it is.';
}
function loadPick(pick) {
  bench.pick = pick;
  bench.held = null;
  const table = base.table(pick.table);
  for (const b of $('picks').children) b.setAttribute('aria-selected', String(b.dataset.label === pick.label));
  formulaBox.value = isCountdownPick() ? live.text : pick.formula || base.readable(table.fieldByName.get(pick.field));
  const colorBy = table.fieldByName.get(pick.lanes);
  const dateBy = table.fields.find((f) => f.type === 'date');
  $('tiles').textContent = '';
  // One lane per option, in the order the template lists them: its own pipeline.
  const lanes = new Map(colorBy.options.choices.map((c) => {
    const lane = el('div', 'lane');
    const label = el('span', 'lane-label', c.name);
    label.dataset.color = c.color;
    const set = el('div', 'lane-tiles');
    lane.append(label, set);
    $('tiles').append(lane);
    return [c.name, set];
  }));
  bench.tiles = table.records.map((r) => {
    const node = el('button', 'tile');
    node.type = 'button';
    const choice = colorBy.options.choices.find((c) => c.name === r.cells[colorBy.id]);
    node.dataset.color = choice ? choice.color : 'none';
    const val = el('span', 'tile-val');
    node.append(val);
    const name = base.primary(r) || 'Unnamed row';
    const when = r.cells[dateBy.id] ? `, ${dateBy.name.toLowerCase()} ${fLong.format(parseDate(r.cells[dateBy.id]))}` : '';
    const tile = { r, node, val, name, about: `${name}: ${r.cells[colorBy.id] || 'no ' + colorBy.name.toLowerCase()}${when}` };
    const hold = () => { bench.held = tile; drawReadout(); };
    node.addEventListener('pointerenter', hold);
    node.addEventListener('focus', hold);
    node.addEventListener('click', hold);
    (lanes.get(r.cells[colorBy.id]) || $('tiles')).append(node);
    return tile;
  });
  runBench(false);
}
for (const pick of PICKS) {
  const b = el('button', 'pick', pick.label);
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.dataset.label = pick.label;
  b.addEventListener('click', () => { loadPick(pick); if (pick.formula) formulaBox.focus(); });
  $('picks').append(b);
}
formulaBox.addEventListener('input', edited);
formulaBox.addEventListener('scroll', () => { $('editorInk').scrollTop = formulaBox.scrollTop; });
onDay((d) => {
  $('benchScope').textContent = `Dated ${fLong.format(d)} by the calendar above.`;
  runBench();
});
countdownListeners.push((from, flipped) => {
  if (isCountdownPick() && from !== 'editor') formulaBox.value = live.text;
  runBench();
  if (flipped && live.fixed && isCountdownPick()) replay($('tiles'), 'win');
});

// ---------- 3. the reminder rule ----------
const rem = reminderFacts(base, readOn);
const remReport = rem.next || rem.overdue[rem.overdue.length - 1];
const remDue = parseDate(rem.due(remReport));
const OFFSETS = [-2, -1, 0, 1, 2, 3, 4];
const post = { down: new Set([0]), rule: 'today', at: -1, timer: null };
const TRIGGER_DOC = 'https://support.airtable.com/articles/7369519794-airtable-automation-trigger-when-record-matches-conditions';
const RULES = [
  { id: 'today', label: 'Due today', note: "the template's rule, as written" },
  { id: 'scan', label: 'Daily scan: due, not reminded', note: 'my proposed fix, simulated; ticks Reminded once emailed' },
];
$('postReport').innerHTML = `<b>${esc(base.primary(remReport))}</b>, due ${esc(fLong.format(remDue))} <small>next open sample report</small>`;
const dayButtons = OFFSETS.map((o) => {
  const d = new Date(remDue.getTime() + o * DAY);
  const b = el('button', 'dayb' + (o === 0 ? ' is-due' : ''));
  b.type = 'button';
  b.append(el('span', 'dayb-num', String(d.getUTCDate())));
  b.append(el('i', 'env'));
  b.addEventListener('click', () => {
    if (post.down.has(o)) post.down.delete(o); else post.down.add(o);
    drawPost(true);
  });
  $('days').append(b);
  return { o, d, b };
});
for (const r of RULES) {
  const b = el('button', 'chip rule-chip');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.dataset.rule = r.id;
  b.innerHTML = `${esc(r.label)} <small>${r.id === 'scan' ? '<i class="tickbox" aria-hidden="true"></i>' : ''}${esc(r.note)}</small>`;
  b.addEventListener('click', () => { post.rule = r.id; drawPost(true); });
  $('rule').append(b);
}
// The day the email goes out, or null if it never does within the week shown.
const sendOffset = () => playReminder(post.rule, OFFSETS, post.down).sent;
function drawPost(restart = false) {
  const send = sendOffset();
  for (const { o, d, b } of dayButtons) {
    const down = post.down.has(o);
    b.classList.toggle('is-down', down);
    b.classList.toggle('is-sent', send === o);
    b.classList.toggle('is-missed', o === 0 && send !== 0);
    b.setAttribute('aria-pressed', String(down));
    b.setAttribute('aria-label', `${fShort.format(d)}${o === 0 ? ', due date' : ''}: Airtable ${down ? 'down' : 'up'}${send === o ? ', reminder sent' : ''}`);
  }
  for (const b of $('rule').children) b.setAttribute('aria-checked', String(b.dataset.rule === post.rule));
  const due = fShort.format(remDue);
  let verdict;
  if (send === 0) verdict = `<b class="ok">Sent ${esc(due)}</b> The assignee gets the email on the day.`;
  else if (send === null && post.rule === 'today') verdict = `<b class="no">Never sent</b> The rule only matches on ${esc(due)}. <small>Assumes missed <a href="${TRIGGER_DOC}" target="_blank" rel="noopener">triggers</a> aren't retried.</small>`;
  else if (send === null) verdict = `<b class="no">Not sent yet</b> The first scan after the outage sends it.`;
  else verdict = `<b class="late">Sent ${esc(fShort.format(new Date(remDue.getTime() + send * DAY)))}</b> ${plural(send, 'day')} late, by the first scan after the outage.`;
  setHTML($('postVerdict'), verdict);
  if (restart) { post.at = -1; walkPost(); }
}
// A marker walks the week so the rule is seen firing, or not firing.
function walkPost() {
  clearTimeout(post.timer);
  // The Reminded box is ticked from the day the scan's email goes out.
  const sentAt = post.rule === 'scan' ? OFFSETS.indexOf(sendOffset()) : -1;
  const tick = (on) => $('rule').classList.toggle('is-ticked', sentAt >= 0 && on);
  if (reduced.matches) { $('days').classList.add('is-done'); tick(true); return; }
  $('days').classList.remove('is-done');
  post.at++;
  tick(post.at >= sentAt);
  dayButtons.forEach(({ b }, i) => { b.classList.toggle('is-today', i === post.at); b.classList.toggle('is-past', i <= post.at); });
  if (post.at >= dayButtons.length) { post.at = -1; post.timer = setTimeout(walkPost, 2600); return; }
  post.timer = setTimeout(walkPost, 520);
}
setHTML($('postAlso'), `<b>${rem.overdue.length}</b> open ${rem.overdue.length === 1 ? 'report' : 'reports'} in the template ${rem.overdue.length === 1 ? 'is' : 'are'} already past due. "Due today" cannot reach ${rem.overdue.length === 1 ? 'it' : 'them'}. <small>Your <a href="https://claribase.com/what-to-do-when-airtable-is-down/" target="_blank" rel="noopener">outage post</a> has clients rerun missed automations by hand.</small>`);
drawPost();
new IntersectionObserver(([entry]) => {
  clearTimeout(post.timer);
  if (entry.isIntersecting) { post.at = -1; walkPost(); }
}, { threshold: 0.5 }).observe($('days'));

// ---------- 4. rename an option ----------
const status = reports.fieldByName.get('Status');
const rename = { field: status, from: 'Accepted', to: '', typed: false };
const computed = base.tables.flatMap((t) => t.fields.filter((f) => f.type === 'formula' || f.type === 'rollup'));
const slips = [];
for (const t of [reports, gy]) {
  const group = el('div', 'slip-group');
  group.append(el('span', 'slip-label', t.name));
  const row = el('div', 'slip-row');
  for (const r of t.records) {
    const s = el('i', 'slip');
    const by = t === reports ? status : stage;
    const choice = by.options.choices.find((c) => c.name === r.cells[by.id]);
    s.dataset.color = choice ? choice.color : 'none';
    s.title = base.primary(r) || 'Unnamed row';
    row.append(s);
    slips.push({ r, node: s, changed: false });
  }
  group.append(row);
  $('slips').append(group);
}
function drawOptions() {
  for (const [id, field, label] of [['optStage', stage, 'Stage'], ['optStatus', status, 'Report status']]) {
    const row = $(id);
    row.textContent = '';
    row.append(el('span', 'optrow-label', label));
    for (const c of field.options.choices) {
      const b = el('button', 'chip', c.name);
      b.type = 'button';
      b.dataset.color = c.color;
      b.setAttribute('aria-pressed', String(rename.field === field && rename.from === c.name));
      b.addEventListener('click', () => {
        Object.assign(rename, { field, from: c.name, to: '', typed: true });
        $('newName').value = '';
        drawOptions();
        runRename();
        $('newName').focus();
      });
      row.append(b);
    }
  }
}
// Formulas whose text names this option, found by parsing and independent of
// whether any cell happens to change.
function namedIn(field, option) {
  const out = [];
  for (const f of field.table.fields) {
    if (f.type !== 'formula') continue;
    const text = live.overrides.get(f.id) || f.options.formula;
    try { if (optionComparisons(text, resolveIn(field.table)).some((c) => c.comparesField === field.name && c.text === option)) out.push(f.name); } catch { /* an unreadable formula is listed on the test sheet */ }
  }
  return out;
}
function runRename() {
  const d = today();
  const to = rename.to.trim();
  const active = to && to !== rename.from;
  const before = { today: d, overrides: live.overrides };
  const after = { ...before, rename: active ? { fieldId: rename.field.id, from: rename.from, to } : null };
  const hits = [];
  const changedRecords = new Set();
  let cells = 0;
  if (active) {
    for (const f of computed) {
      let n = 0, sample = null;
      for (const r of f.table.records) {
        const a = cellText(r, f, before);
        const b = cellText(r, f, after);
        if (a !== b) { n++; changedRecords.add(r.id); sample = sample || { before: a, after: b }; }
      }
      if (n) { hits.push({ f, n, sample }); cells += n; }
    }
  }
  for (const s of slips) {
    const now = changedRecords.has(s.r.id);
    if (now !== s.changed) { s.changed = now; s.node.classList.toggle('is-changed', now); if (now) replay(s.node, 'flip'); }
  }
  const refs = namedIn(rename.field, rename.from);
  const named = refs.length
    ? `${plural(refs.length, 'formula')} ${refs.length === 1 ? 'names' : 'name'} ${esc(rename.from)} in ${refs.length === 1 ? 'its' : 'their'} text: ${esc(refs.join(', '))}.`
    : `No formula names ${esc(rename.from)} in its text.`;
  setHTML($('renameCount'), active
    ? `<b>${cells}</b> ${cells === 1 ? 'cell changes' : 'cells change'} on ${changedRecords.size} of ${slips.length} records. <small>${named}</small>`
    : `Type a new name for ${esc(rename.from)}. <small>${named}</small>`);
  const box = $('hits');
  // Redraw only when the result changed, so a playing calendar does not make it flicker.
  const signature = JSON.stringify(hits.map((h) => [h.f.id, h.n, h.sample]));
  if (signature === box.dataset.signature) return;
  box.dataset.signature = signature;
  box.textContent = '';
  for (const h of hits) {
    const row = el('p', 'hit');
    row.innerHTML = `<span class="hit-field"><b>${esc(h.f.name)}</b> ${h.n} ${h.n === 1 ? 'row' : 'rows'}</span><span class="hit-change"><s>${esc(minus(h.sample.before) || 'blank')}</s><i aria-hidden="true"></i><em>${esc(minus(h.sample.after) || 'blank')}</em></span>`;
    box.append(row);
  }
}
$('newName').placeholder = 'new name';
$('newName').addEventListener('input', (e) => { rename.to = e.target.value; rename.typed = true; runRename(); });
drawOptions();
onDay(() => runRename());
countdownListeners.push(() => runRename());
// The first time the section scrolls in, type an example so it is never static.
whenSeen($('newName'), () => {
  if (rename.typed) return;
  const word = 'Approved';
  if (reduced.matches) { $('newName').value = rename.to = word; runRename(); return; }
  let i = 0;
  const type = () => {
    if (rename.typed) return;
    $('newName').value = rename.to = word.slice(0, ++i);
    if (i < word.length) setTimeout(type, 90); else runRename();
  };
  setTimeout(type, 350);
}, 0.6);

// ---------- 5. the whole check ----------
const STATUS = {
  fail: { label: 'Fix before handoff', tally: 'to fix' },
  flag: { label: 'Worth a look', tally: 'worth a look' },
  pass: { label: 'Holds', tally: 'hold' },
  unverified: { label: 'Not verified', tally: 'not verified' },
};
let checks = runChecks(base, snapshot, live.overrides);
let chosen = 'dead-option';
function drawFinding() {
  const c = checks.find((x) => x.id === chosen) || checks[0];
  const box = $('finding');
  box.dataset.status = c.status;
  box.textContent = '';
  box.append(el('p', 'finding-status', STATUS[c.status].label), el('h3', '', c.title), el('p', 'finding-sum', c.summary));
  if (c.id === 'dead-option' && c.status === 'fail') {
    const b = el('button', 'btn', `Swap in ${liveWord}`);
    b.type = 'button';
    b.addEventListener('click', () => setCountdown(fixedText, 'sheet'));
    box.append(b);
  }
  if (c.evidence.length) {
    const b = el('button', 'btn btn-quiet', 'Show the evidence');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', () => {
      const dl = el('dl', 'evidence');
      for (const [k, v] of c.evidence) dl.append(el('dt', '', k), el('dd', '', v));
      b.replaceWith(dl);
    });
    box.append(b);
  }
  for (const s of document.querySelectorAll('.stamp')) s.setAttribute('aria-pressed', String(s.dataset.id === c.id));
}
function drawSheet(animate, only) {
  const t = tally(checks);
  $('checkTotal').textContent = String(checks.length);
  $('tally').textContent = '';
  for (const k of ['pass', 'fail', 'flag', 'unverified']) {
    const b = el('button', 'tally-item');
    b.type = 'button';
    b.dataset.status = k;
    b.innerHTML = `<b>${t[k]}</b> ${STATUS[k].tally}`;
    b.addEventListener('click', () => { const first = checks.find((c) => c.status === k); if (first) { chosen = first.id; drawFinding(); } });
    $('tally').append(b);
  }
  const rows = $('stampRows');
  rows.textContent = '';
  let n = 0;
  for (const group of [...new Set(checks.map((c) => c.group))]) {
    const row = el('div', 'stamprow');
    row.append(el('span', 'stamprow-label', group));
    const set = el('div', 'stampset');
    for (const c of checks.filter((x) => x.group === group)) {
      const s = el('button', 'stamp');
      s.type = 'button';
      s.dataset.status = c.status;
      s.dataset.id = c.id;
      s.title = c.title;
      s.setAttribute('aria-label', `${STATUS[c.status].label}: ${c.title}`);
      s.style.setProperty('--i', String(only ? 0 : n));
      n++;
      s.style.setProperty('--tilt', `${((n * 37) % 15) - 7}deg`);
      s.addEventListener('click', () => { chosen = c.id; drawFinding(); });
      if (animate && !reduced.matches && (!only || c.id === only)) s.classList.add(only ? 'restamp' : 'stamping');
      set.append(s);
    }
    row.append(set);
    rows.append(row);
  }
  drawFinding();
}
drawSheet(false);
$('rerun').addEventListener('click', () => { checks = runChecks(base, snapshot, live.overrides); drawSheet(true); });
whenSeen($('stampRows'), () => drawSheet(true), 0.5);

// The script's own output, printed here as soon as it is on screen.
const scriptText = buildScript(formulaSource, deadOptionsSource);
let consoleSeen = false;
function runConsole() {
  const out = $('console');
  out.textContent = '';
  const patched = snapshot.tables.map((t) => ({ ...t, fields: t.fields.map((f) => (live.overrides.has(f.id) ? { ...f, options: { ...f.options, formula: live.overrides.get(f.id) } } : f)) }));
  const { comparisons, unread } = findDeadOptions(patched);
  const bad = comparisons.filter((c) => !c.exists);
  const lines = [
    { ok: true, text: `${comparisons.length - bad.length} comparisons name an option that exists` },
    ...bad.map((c) => ({ ok: false, text: describe(c) })),
    ...unread.map((u) => ({ ok: false, text: `${u.table} → ${u.field}: not read (${u.reason})` })),
  ];
  if (!bad.length && !unread.length) lines.push({ ok: true, text: 'Nothing to fix before handoff' });
  lines.forEach((l, i) => {
    const p = el('p', `console-line ${l.ok ? 'is-ok' : 'is-bad'}`, l.text);
    p.style.setProperty('--i', String(i));
    out.append(p);
  });
}
whenSeen($('console'), () => { consoleSeen = true; runConsole(); }, 0.6);
$('showScript').addEventListener('click', (e) => {
  const code = $('code');
  const open = code.hidden;
  if (open && !code.firstChild) code.append(el('pre', '', scriptText));
  code.hidden = !open;
  e.currentTarget.setAttribute('aria-expanded', String(open));
  e.currentTarget.textContent = open ? 'Hide the script' : 'Show the script';
});
$('copyScript').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  try { await navigator.clipboard.writeText(scriptText); b.textContent = 'Copied'; }
  catch { $('code').hidden = true; $('showScript').click(); b.textContent = 'Select and copy below'; }
  setTimeout(() => { b.textContent = 'Copy the script'; }, 2200);
});
countdownListeners.push((from, flipped) => {
  checks = runChecks(base, snapshot, live.overrides);
  drawSheet(flipped, 'dead-option');
  if (consoleSeen) runConsole();
});

// ---------- footer ----------
const rep = reproduce(base, readOn);
const matched = rep.reduce((s, r) => s + r.match, 0), total = rep.reduce((s, r) => s + r.total, 0);
$('engineProof').textContent = `This engine reproduces ${matched} of ${total} values Airtable computed for the template.`;
$('promise').textContent = `Every number here is computed from the template as read on ${fLong.format(readOn)}. The calendar only pretends the date.`;
for (const [label, href] of [
  ['The template', snapshot.source],
  ['Your write-up', 'https://claribase.com/grant-tracking-in-airtable-for-nonprofits/'],
  ['Formula reference', 'https://support.airtable.com/docs/formula-field-reference'],
  ['Schema API', 'https://airtable.com/developers/web/api/field-model'],
]) {
  const a = el('a', '', label);
  a.href = href; a.target = '_blank'; a.rel = 'noopener';
  $('sources').append(a);
}

// ---------- go ----------
drawFixer();
loadPick(PICKS[0]);
setDay(state.day);
