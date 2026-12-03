// Counters kept on the board (PROTOCOL.md §18, rev 0.60 draft): the map's
// `count` section and the rumble entries that set it. The checks are map.c's
// rules for the section (§18.2, §18.5), so the mock refuses what the module
// refuses, and the template and bar arithmetic is firmware/core/count.c's,
// so the page previews a panel exactly as the module will draw it.
// Platform-free, so the tests and the mock use it too.

import { RUMBLE_CODE_MAX, LED_FX as LIGHT_FX, bindsOf, textsOf, usedCodes } from './rumble.js';

// shared/protocol.h; tools/test_web.mjs checks every one against it.
export const COUNT_MAX_VARS = 8;
export const COUNT_MAX_KEYS = 16;
export const COUNT_MAX_ACTIONS = 4;
export const COUNT_MAX_VIEWS = 8;
export const COUNT_MAX_RULES = 4;
export const COUNT_MAX_LEDS = 8;
export const COUNT_UNDO_DEPTH = 8;
export const COUNT_VIEW_MS = 50;
export const COUNT_NAME_MAX = 8;
// firmware/core/count.h's COUNT_RUMBLE_MAX, an implementation cap
export const COUNT_RUMBLE_MAX = 32;
const ROWS_MAX = 8, COLS_MAX = 32;          // DISP_MAX_ROWS, DISP_MAX_COLS

const isObj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** A rumble entry that sets counters (§18.5): {code, count:"reset"} or {code, count, set}. */
export const isCountEntry = (e) => isObj(e) && 'count' in e;
export const countEntriesOf = (map) => (Array.isArray(map?.rumble) ? map.rumble : []).filter(isCountEntry);

/** count.c's count_name_ok(). */
export const nameOk = (s) => typeof s === 'string' && /^[a-z][a-z0-9_]{0,7}$/.test(s) && s !== 'reset';

// ---- templates --------------------------------------------------------------

// The placeholder whose `{` is at s[i]: {kind, a, b, n} with n its length
// including both braces, or null. count.c's placeholder(), step for step: the
// text runs to the first `}`, and splits at its first `:` or `-`.
function placeholder(vars, s, i) {
  const end = s.indexOf('}', i + 1);
  if (end < 0) return null;
  const body = s.slice(i + 1, end);
  const m = /[:-]/.exec(body);
  const find = (name) => vars.findIndex(v => v.name === name);
  const a = find(m ? body.slice(0, m.index) : body);
  if (a < 0 || !(m ? m.index : body.length)) return null;
  if (!m) return { kind: 'value', a, b: -1, n: end - i + 1 };
  const rest = body.slice(m.index + 1);
  if (m[0] === ':') {
    if (rest !== 'left' || !vars[a].full) return null;
    return { kind: 'left', a, b: -1, n: end - i + 1 };
  }
  const b = rest ? find(rest) : -1;
  // one unit for both, or the difference has none to be shown in
  return b < 0 || vars[b].unit !== vars[a].unit ? null : { kind: 'diff', a, b, n: end - i + 1 };
}

/** count_template_ok(): the variable indices it names, or null if it is not a good template. */
export function templateVars(vars, s) {
  const used = new Set();
  for (let i = 0; i < s.length;) {
    if (s.charCodeAt(i) < 0x20 || s.charCodeAt(i) > 0x7E) return null;
    if (s[i] !== '{') { i++; continue; }
    if (s[i + 1] === '{') { i += 2; continue; }
    const p = placeholder(vars, s, i);
    if (!p) return null;
    used.add(p.a);
    if (p.b >= 0) used.add(p.b);
    i += p.n;
  }
  return [...used];
}

const varsOf = (count) => (count?.vars ?? []).map(v => ({ ...VAR_DEFAULTS, ...v }));
const VAR_DEFAULTS = { max: 255, init: 0, unit: 1, full: 0 };

/** A value per variable name: the given ones, else each variable's init. */
const valuesOf = (count, values = {}) =>
  Object.fromEntries(varsOf(count).map(v => [v.name, Number.isInteger(values[v.name]) ? values[v.name] : v.init]));

/** count_render_row(): template `s` with its placeholders filled in, clipped to 32 characters. */
export function renderTemplate(count, values, s) {
  const vars = varsOf(count), val = valuesOf(count, values);
  let out = '';
  for (let i = 0; i < s.length && out.length < COLS_MAX;) {
    if (s[i] !== '{') { out += s[i++]; continue; }
    if (s[i + 1] === '{') { out += '{'; i += 2; continue; }
    const p = placeholder(vars, s, i);
    if (!p) { out += s[i++]; continue; }
    const v = vars[p.a], x = val[v.name];
    const n = p.kind === 'left' ? Math.ceil((v.full - Math.min(x, v.full)) / v.unit)
            : p.kind === 'diff' ? Math.floor(Math.max(0, x - val[vars[p.b].name]) / v.unit)
            : Math.floor(x / v.unit);
    out += String(n);
    i += p.n;
  }
  return out.slice(0, COLS_MAX);
}

/** count_bar_value(): a bar view's VALUE, 0-255, rounded up so one unit is never empty. */
export function barValue(count, values, view) {
  const v = varsOf(count).find(x => x.name === view?.bar);
  if (!v || !v.full) return 0;
  const x = Math.min(valuesOf(count, values)[v.name], v.full);
  return Math.ceil(255 * x / v.full);
}

/**
 * count_row_attr(): the attribute row r of a view is drawn with now. Its own,
 * with the inverse and colour bits of the last rule for that row whose
 * variable has reached its `at`; double height is always the row's own (§18.4).
 */
export function rowAttr(count, values, view, r) {
  const val = valuesOf(count, values);
  let a = view.attrs?.[r] ?? 0;
  for (const q of view.when ?? [])
    if (q.row === r && val[q.var] >= q.at) a = (a & 0x02) | (q.attr & ~0x02);
  return a;
}

/**
 * count_led_look(): the look LED `led` of tile `addr` takes from the light
 * rules now, {rgb, fx}, from the last rule for it whose variable has reached
 * its `at`; null when none has, and the LED shows its map colour (§18.4).
 */
export function ledLook(count, values, addr, led) {
  const val = valuesOf(count, isObj(values) ? values : {});
  let look = null;
  for (const q of count?.leds ?? [])
    if (q.addr === addr && q.led === led && val[q.var] >= q.at)
      look = { rgb: q.rgb === 'off' ? '000000' : q.rgb.toUpperCase(), fx: q.fx ?? 'solid' };
  return look;
}

/**
 * A view as the panel will show it: one string per panel row (the bar's row
 * holds the bar as `█` cells), and each row's attribute. count_step()'s
 * layout, using the panel's size when there is a tile to say what it is.
 */
export function previewView(count, values, view, cols = 13, rows = 8) {
  const text = [], attrs = [];
  for (let r = 0; r < rows; r++) {
    const tpl = view.rows?.[r] ?? '';
    text.push(tpl ? renderTemplate(count, values, tpl).slice(0, cols).padEnd(cols) : ' '.repeat(cols));
    attrs.push(tpl ? rowAttr(count, values, view, r) : 0);
  }
  if (view.bar && (view.row ?? 0) < rows && (view.col ?? 0) < cols) {
    const r = view.row ?? 0, c = view.col ?? 0, w = Math.min(view.width ?? cols - c, cols - c);
    const val = barValue(count, values, view);
    // a cell per whole 1/w of VALUE, and at least one for any non-zero VALUE (§14.3, §14.12)
    const lit = val ? Math.max(1, Math.floor(val * w / 255)) : 0;
    // the unfilled part is blank: a bar has no track outline (§14.3)
    text[r] = text[r].slice(0, c) + '█'.repeat(lit) + ' '.repeat(w - lit) + text[r].slice(c + w);
  }
  return { text, attrs };
}

// ---- what the Counters screen says about a layout ---------------------------

/**
 * Why `s` is not a good row template, in words a person can act on, or null
 * when it is one. `vars` is the section's `vars`. The module only answers
 * `count`, so the screen asks this before it sends a row.
 */
export function templateProblem(vars, s) {
  const vs = (vars ?? []).map(v => ({ ...VAR_DEFAULTS, ...v }));
  const has = (name) => vs.find(v => v.name === name);
  for (let i = 0; i < s.length;) {
    if (s.charCodeAt(i) < 0x20 || s.charCodeAt(i) > 0x7E) return `"${s[i]}" is not a character a panel can show`;
    if (s[i] !== '{') { i++; continue; }
    if (s[i + 1] === '{') { i += 2; continue; }
    const p = placeholder(vs, s, i);
    if (p) { i += p.n; continue; }
    const end = s.indexOf('}', i + 1);
    if (end < 0) return 'A { needs a closing }. To show a brace itself, write {{';
    const body = s.slice(i + 1, end), m = /[:-]/.exec(body);
    const a = m ? body.slice(0, m.index) : body;
    if (!a) return 'Empty braces: put a counter\'s name between them, as in {name}';
    if (!has(a)) return `{${body}}: there is no counter called "${a}"`;
    const rest = body.slice(m.index + 1);
    if (m[0] === ':') return rest !== 'left' ? `{${body}}: after the colon only "left" is understood`
                                             : `{${body}} needs "${a}" to have a goal to count down to`;
    if (!rest) return `{${body}}: name the counter to take away`;
    if (!has(rest)) return `{${body}}: there is no counter called "${rest}"`;
    return `{${body}}: "${a}" counts in steps of ${has(a).unit} and "${rest}" in steps of ${has(rest).unit}. A difference needs both the same`;
  }
  return null;
}

/**
 * The most characters a row template can grow to, with every counter at the
 * value that prints longest. An upper bound: the screen warns when it is past
 * the panel's width, where the tile would clip the row (§18.4).
 */
export function templateWidthMax(count, s) {
  const vars = varsOf(count);
  let n = 0;
  for (let i = 0; i < s.length;) {
    if (s[i] !== '{') { n++; i++; continue; }
    if (s[i + 1] === '{') { n++; i += 2; continue; }
    const p = placeholder(vars, s, i);
    if (!p) { n++; i++; continue; }
    const v = vars[p.a];
    n += String(p.kind === 'left' ? Math.ceil(v.full / v.unit) : Math.floor(v.max / v.unit)).length;
    i += p.n;
  }
  return n;
}

/**
 * Everything in the map that names variable `name`: the keys that change it,
 * the display tiles that show it, and the rumble codes that set it or reset
 * every counter.
 */
export function usesOf(map, name) {
  const c = map?.count ?? {}, vars = varsOf(c), idx = vars.findIndex(v => v.name === name);
  const entries = countEntriesOf(map);
  return {
    keys: (c.keys ?? []).filter(k => k.do !== 'undo' && k.do.some(a => (a.add ?? a.set) === name)).map(k => ({ addr: k.addr, key: k.key })),
    views: (c.views ?? []).filter(w => w.bar === name || (w.when ?? []).some(q => q.var === name) ||
      (w.rows ?? []).some(r => templateVars(vars, r)?.includes(idx))).map(w => w.addr),
    lights: (c.leds ?? []).filter(q => q.var === name).map(q => ({ addr: q.addr, led: q.led, at: q.at })),
    sets: entries.filter(e => e.count === name).map(e => e.code),
    resets: entries.filter(e => e.count === 'reset').map(e => e.code),
  };
}

// ---- the check (map.c) ------------------------------------------------------

const fail = (o = {}) => ({ err: 'count', ...o });

/**
 * map.c's check of a `count` section and of the rumble count entries that
 * name it: { err, name?, addr? } for the first fault, or { canonical, rumble },
 * the section and the count entries as the module would hand them back.
 * The rest of the map is read for the cross-checks: a view's tile must not be
 * a rumble legend's or message's (§18.2), and a variable's trigger must not be
 * an encoder's (§18.6).
 */
export function countCheck(map) {
  const c = map?.count;
  const entries = countEntriesOf(map);
  if (c === undefined) return entries.length ? { err: 'rumble' } : { canonical: undefined, rumble: [] };
  if (!isObj(c)) return fail();
  for (const k of Object.keys(c)) if (!['vars', 'keys', 'views', 'leds'].includes(k)) return fail();
  const vars = c.vars ?? [], keys = c.keys ?? [], views = c.views ?? [], leds = c.leds ?? [];
  if (![vars, keys, views, leds].every(Array.isArray)) return fail();
  if (vars.length > COUNT_MAX_VARS || keys.length > COUNT_MAX_KEYS || views.length > COUNT_MAX_VIEWS) return fail();
  if (c.leds !== undefined && (leds.length < 1 || leds.length > COUNT_MAX_LEDS)) return fail();

  const outVars = [], names = new Set(), trig = new Set();
  const encTrig = new Set((map.enc ?? []).map(e => e.trigger).filter(Boolean));
  for (const v of vars) {
    if (!isObj(v) || !nameOk(v.name)) return fail(typeof v?.name === 'string' ? { name: v.name } : {});
    const at = { name: v.name };
    if (names.has(v.name)) return fail(at);
    for (const k of Object.keys(v)) if (!['name', 'max', 'init', 'unit', 'full', 'trigger'].includes(k)) return fail(at);
    const max = v.max ?? 255, init = v.init ?? 0, unit = v.unit ?? 1;
    if (!isInt(max, 1, 255) || !isInt(init, 0, max) || !isInt(unit, 1, 255)) return fail(at);
    if (v.full !== undefined && !isInt(v.full, 1, max)) return fail(at);
    if (v.trigger !== undefined) {
      if (v.trigger !== 'lt' && v.trigger !== 'rt') return fail(at);
      if (trig.has(v.trigger) || encTrig.has(v.trigger)) return fail(at);
      trig.add(v.trigger);
    }
    names.add(v.name);
    outVars.push({ name: v.name, ...(max !== 255 ? { max } : {}), ...(init ? { init } : {}), ...(unit !== 1 ? { unit } : {}),
                   ...(v.full !== undefined ? { full: v.full } : {}), ...(v.trigger ? { trigger: v.trigger } : {}) });
  }
  const full = (name) => outVars.find(v => v.name === name);
  const withDefaults = outVars.map(v => ({ ...VAR_DEFAULTS, ...v }));

  const outKeys = [], keyAt = new Set();
  for (const k of keys) {
    if (!isObj(k) || !isInt(k.addr, 1, 31) || !isInt(k.key, 0, 15)) return fail();
    const at = { addr: k.addr };
    if (keyAt.has(`${k.addr}:${k.key}`)) return fail(at);
    keyAt.add(`${k.addr}:${k.key}`);
    if (k.do === 'undo') { outKeys.push({ addr: k.addr, key: k.key, do: 'undo' }); continue; }
    if (!Array.isArray(k.do) || k.do.length < 1 || k.do.length > COUNT_MAX_ACTIONS) return fail(at);
    const seen = new Set(), acts = [];
    for (const a of k.do) {
      if (!isObj(a) || Object.keys(a).length !== 2 || !Number.isInteger(a.n)) return fail(at);
      const op = 'add' in a ? 'add' : 'set' in a ? 'set' : null, name = op && a[op];
      const v = op && full(name);
      if (!v || seen.has(name)) return fail(at);
      if (op === 'add' ? !isInt(a.n, -255, 255) : !isInt(a.n, 0, v.max ?? 255)) return fail(at);
      seen.add(name);
      acts.push({ [op]: name, n: a.n });
    }
    outKeys.push({ addr: k.addr, key: k.key, do: acts });
  }

  // a view's tile is no rumble legend's or message's: the two would fight over one panel
  const rumbleTiles = new Set([...bindsOf(map), ...textsOf(map)].map(e => e.addr));
  const outViews = [], viewAt = new Set();
  for (const w of views) {
    if (!isObj(w) || !isInt(w.addr, 1, 31)) return fail();
    const at = { addr: w.addr };
    if (viewAt.has(w.addr) || rumbleTiles.has(w.addr)) return fail(at);
    viewAt.add(w.addr);
    for (const k of Object.keys(w)) if (!['addr', 'bar', 'row', 'col', 'width', 'rows', 'attrs', 'when'].includes(k)) return fail(at);
    const rows = w.rows ?? [];
    if (w.bar === undefined && w.rows === undefined) return fail(at);
    if (!Array.isArray(rows) || rows.length > ROWS_MAX) return fail(at);
    if (w.rows !== undefined && rows.length < 1) return fail(at);
    for (const r of rows)
      if (typeof r !== 'string' || r.length > COLS_MAX || !templateVars(withDefaults, r)) return fail(at);
    if (w.attrs !== undefined && (!Array.isArray(w.attrs) || w.attrs.length !== rows.length ||
        !w.attrs.every(a => isInt(a, 0, 255)))) return fail(at);
    const out = { addr: w.addr }, barPart = {};
    if (w.bar !== undefined) {
      const v = full(w.bar);
      if (!v || !v.full) return fail(at);
      const row = w.row ?? 0, col = w.col ?? 0;
      if (!isInt(row, 0, ROWS_MAX - 1) || !isInt(col, 0, COLS_MAX - 1)) return fail(at);
      if (w.width !== undefined && !isInt(w.width, 1, COLS_MAX)) return fail(at);
      if (rows[row]) return fail(at);            // the bar takes a row the text leaves empty
      Object.assign(barPart, { bar: w.bar, ...(row ? { row } : {}), ...(col ? { col } : {}),
                           ...(w.width !== undefined ? { width: w.width } : {}) });
    } else if (['row', 'col', 'width'].some(k => k in w)) return fail(at);
    // canonical: trailing empty rows go, and attrs only when one is set
    let n = rows.length;
    while (n && !rows[n - 1]) n--;
    if (!n && w.bar === undefined) return fail(at);    // nothing left to show
    if (n) {
      out.rows = rows.slice(0, n);
      const attrs = (w.attrs ?? []).slice(0, n);
      if (attrs.some(Boolean)) out.attrs = Array.from({ length: n }, (_, i) => attrs[i] ?? 0);
    }
    // rules: a row with text, a value the variable can reach, and never the row's height
    const when = [];
    if (w.when !== undefined) {
      if (!Array.isArray(w.when) || w.when.length < 1 || w.when.length > COUNT_MAX_RULES) return fail(at);
      for (const q of w.when) {
        if (!isObj(q) || Object.keys(q).length !== 4 || !['var', 'at', 'row', 'attr'].every(k => k in q)) return fail(at);
        const v = full(q.var);
        if (!v || !isInt(q.at, 1, v.max ?? 255) || !isInt(q.row, 0, n - 1) || !rows[q.row] ||
            !isInt(q.attr, 0, 255) || (q.attr & 0x02)) return fail(at);
        if (when.some(x => x.var === q.var && x.at === q.at && x.row === q.row)) return fail(at);
        when.push({ var: q.var, at: q.at, row: q.row, attr: q.attr });
      }
    }
    // map.c's order: addr, rows, attrs, the bar, then the rules
    outViews.push({ ...out, ...barPart, ...(when.length ? { when } : {}) });
  }

  // light rules (§18.4): an LED from a value its variable can reach, each (var, at, addr, led) once
  const outLeds = [];
  for (const q of leds) {
    if (!isObj(q)) return fail();
    const at = isInt(q.addr, 0, 255) ? { addr: q.addr } : {};
    if (Object.keys(q).some(k => !['var', 'at', 'addr', 'led', 'rgb', 'fx'].includes(k)) ||
        !['var', 'at', 'addr', 'led', 'rgb'].every(k => k in q)) return fail(at);
    const v = full(q.var);
    if (!v || !isInt(q.at, 1, v.max ?? 255) || !isInt(q.addr, 1, 31) || !isInt(q.led, 0, 31)) return fail(at);
    if (!(q.rgb === 'off' || (typeof q.rgb === 'string' && /^[0-9a-fA-F]{6}$/.test(q.rgb)))) return fail(at);
    if (q.fx !== undefined && !LIGHT_FX.includes(q.fx)) return fail(at);
    if (outLeds.some(x => x.var === q.var && x.at === q.at && x.addr === q.addr && x.led === q.led)) return fail(at);
    const rgb = q.rgb === 'off' || /^0{6}$/.test(q.rgb) ? 'off' : q.rgb.toUpperCase();
    outLeds.push({ var: q.var, at: q.at, addr: q.addr, led: q.led, rgb, ...(q.fx && q.fx !== 'solid' ? { fx: q.fx } : {}) });
  }

  // §18.5: the rumble entries that set counters
  const outRumble = [], rumbleAt = new Set();
  if (entries.length > COUNT_RUMBLE_MAX || (entries.length && !outVars.length)) return { err: 'rumble' };
  for (const e of entries) {
    if (!isInt(e.code, 1, RUMBLE_CODE_MAX) || typeof e.count !== 'string') return { err: 'rumble' };
    const extra = Object.keys(e).filter(k => !['code', 'count', 'set'].includes(k));
    if (extra.length) return { err: 'rumble' };
    if (e.count === 'reset') {
      if ('set' in e) return { err: 'rumble' };
    } else {
      const v = full(e.count);
      if (!v || !isInt(e.set, 0, v.max ?? 255)) return { err: 'rumble' };
    }
    if (rumbleAt.has(`${e.code}:${e.count}`)) return { err: 'rumble' };
    rumbleAt.add(`${e.code}:${e.count}`);
    outRumble.push(e.count === 'reset' ? { code: e.code, count: 'reset' } : { code: e.code, count: e.count, set: e.set });
  }
  outRumble.sort((a, b) => a.code - b.code || (b.count === 'reset') - (a.count === 'reset'));

  const canonical = {
    ...(outVars.length ? { vars: outVars } : {}),
    ...(outKeys.length ? { keys: outKeys } : {}),
    ...(outViews.length ? { views: outViews } : {}),
    ...(outLeds.length ? { leds: outLeds } : {}),
  };
  return { canonical, rumble: outRumble };
}

// ---- what count.c does with them, for the mock ----------------------------

/** Values after boot, `map set` and a rumble `reset`. */
export const initialValues = (count) => valuesOf(count);

/**
 * One press of key (addr, key): the new values and the undo record, or null
 * when the key counts nothing. `undo` is the stack, newest last; the press
 * returns a new one. Mirrors press() and count_undo() in count.c.
 */
export function pressKey(count, values, undo, addr, key) {
  const k = (count?.keys ?? []).find(x => x.addr === addr && x.key === key);
  if (!k) return null;
  const vars = varsOf(count);
  const val = { ...values };
  if (k.do === 'undo') {
    if (!undo.length) return { values: val, undo };
    const top = undo[undo.length - 1];
    return { values: { ...val, ...top }, undo: undo.slice(0, -1) };
  }
  const old = {};
  for (const a of k.do) {
    const op = 'add' in a ? 'add' : 'set', name = a[op], v = vars.find(x => x.name === name);
    if (!v) continue;
    const now = Math.max(0, Math.min(v.max, op === 'add' ? val[name] + a.n : a.n));
    if (now === val[name]) continue;
    if (!(name in old)) old[name] = val[name];
    val[name] = now;
  }
  if (!Object.keys(old).length) return { values: val, undo };
  return { values: val, undo: [...undo, old].slice(-COUNT_UNDO_DEPTH) };
}

/** A rumble code's count entries applied, reset first (§18.5); null if the code has none. */
export function applyCountRumble(map, values, code) {
  const es = countEntriesOf(map).filter(e => e.code === code);
  if (!es.length || !code) return null;
  let val = { ...values };
  if (es.some(e => e.count === 'reset')) val = initialValues(map.count);
  const vars = varsOf(map.count);
  for (const e of es) {
    const v = vars.find(x => x.name === e.count);
    if (v) val[e.count] = Math.min(v.max, e.set);
  }
  return val;
}

// ---- editing helpers ------------------------------------------------------

const clone = (map) => structuredClone(map ?? { v: 1, bind: [] });
const section = (m) => (m.count ??= {});
const tidy = (m) => {
  const c = m.count;
  if (!c) return m;
  for (const k of ['vars', 'keys', 'views', 'leds']) if (c[k] && !c[k].length) delete c[k];
  if (!Object.keys(c).length) delete m.count;
  return m;
};

/** The map with variable `name` replaced by `v` (or added), or removed when v is null. */
export function withVar(map, name, v) {
  const m = clone(map), c = section(m);
  const list = c.vars ?? [];
  const i = list.findIndex(x => x.name === name);
  if (v === null) {
    if (i >= 0) list.splice(i, 1);
    // nothing may name a variable that is gone
    c.keys = (c.keys ?? []).map(k => k.do === 'undo' ? k : { ...k, do: k.do.filter(a => (a.add ?? a.set) !== name) })
                           .filter(k => k.do === 'undo' || k.do.length);
    c.views = (c.views ?? []).map(w => {
      const out = { ...w };
      if (out.bar === name) { delete out.bar; delete out.row; delete out.col; delete out.width; }
      if (out.rows) out.rows = out.rows.map(r => templateVars(varsOf({ vars: list }), r) ? r : '');
      return tidyRules({ ...out, ...(out.when ? { when: out.when.filter(q => q.var !== name) } : {}) });
    }).filter(w => w.bar || (w.rows ?? []).some(Boolean));
    c.leds = (c.leds ?? []).filter(q => q.var !== name);
    m.rumble = (m.rumble ?? []).filter(e => !(isCountEntry(e) && e.count === name));
  } else if (i >= 0) {
    list[i] = v;
    if (v.name !== name) renameVar(m, name, v.name);
  } else list.push(v);
  c.vars = list;
  return tidy(m);
}

// Every reference to `from` now names `to`: key actions, bars, templates and rumble entries.
function renameVar(m, from, to) {
  const c = m.count;
  const re = new RegExp(`\\{${from}(?=[}:-])|(?<=\\{[a-z0-9_]+-)${from}(?=\\})`, 'g');
  for (const k of c.keys ?? []) if (k.do !== 'undo') for (const a of k.do) {
    if (a.add === from) a.add = to;
    if (a.set === from) a.set = to;
  }
  for (const w of c.views ?? []) {
    if (w.bar === from) w.bar = to;
    for (const q of w.when ?? []) if (q.var === from) q.var = to;
    if (w.rows) w.rows = w.rows.map(r => r.replace(re, (s) => s.startsWith('{') ? `{${to}` : to));
  }
  for (const q of c.leds ?? []) if (q.var === from) q.var = to;
  for (const e of m.rumble ?? []) if (isCountEntry(e) && e.count === from) e.count = to;
}

/** A view without the rules its rows no longer carry: one for a row that has lost its text. */
export function tidyRules(view) {
  if (!view.when) return view;
  const when = view.when.filter(q => view.rows?.[q.row]);
  const { when: _, ...rest } = view;
  return when.length ? { ...rest, when } : rest;
}

/** The map with the key entry for (addr, key) set to `entry` ({addr, key, do}), or removed when null. */
export function withKey(map, addr, key, entry) {
  const m = clone(map), c = section(m);
  const list = (c.keys ?? []).filter(k => !(k.addr === addr && k.key === key));
  if (entry) list.push(entry);
  list.sort((a, b) => a.addr - b.addr || a.key - b.key);
  c.keys = list;
  return tidy(m);
}

/** The map with the view on tile `addr` set to `view`, or removed when null. */
export function withView(map, addr, view) {
  const m = clone(map), c = section(m);
  const list = (c.views ?? []).filter(w => w.addr !== addr);
  if (view) list.push({ ...view, addr });
  list.sort((a, b) => a.addr - b.addr);
  c.views = list;
  return tidy(m);
}

/** The map with the light rules for LED `led` of tile `addr` replaced by
 *  `rules` ({var, at, rgb, fx?} each, in the order they apply). */
export function withLights(map, addr, led, rules) {
  const m = clone(map), c = section(m);
  c.leds = [...(c.leds ?? []).filter(q => !(q.addr === addr && q.led === led)),
            ...rules.map(q => ({ var: q.var, at: q.at, addr, led, rgb: q.rgb, ...(q.fx && q.fx !== 'solid' ? { fx: q.fx } : {}) }))];
  return tidy(m);
}

/** The map with code's count entries replaced by `entries` ({count, set?} each). */
export function withCountCode(map, code, entries) {
  const m = clone(map);
  m.rumble = [...(m.rumble ?? []).filter(e => !(isCountEntry(e) && e.code === code)),
              ...entries.map(e => e.count === 'reset' ? { code, count: 'reset' } : { code, count: e.count, set: e.set })];
  return m;
}

/** The ButtonBoard helper call for a code that sets counters: sendCode(), which
 *  sends every time, where showLegend() would drop a second reset as a repeat. */
export const countCall = (code) => `board.sendCode(${code});`;

// ---- a first layout to learn from -------------------------------------------

/**
 * The smallest layout that shows every part working: one counter, a key
 * ({addr, key}) that adds one, optionally a second that undoes, and
 * optionally a display with the count in double height. Replaces any `count`
 * section.
 */
export function simpleTally(map, addKey, undoKey, dispAddr) {
  const m = clone(map);
  m.count = {
    vars: [{ name: 'score' }],
    keys: [{ ...addKey, do: [{ add: 'score', n: 1 }] }, ...(undoKey ? [{ ...undoKey, do: 'undo' }] : [])]
      .sort((a, b) => a.addr - b.addr || a.key - b.key),
    ...(dispAddr ? { views: [{ addr: dispAddr, rows: ['SCORE {score}'], attrs: [2] }] } : {}),
  };
  m.rumble = (m.rumble ?? []).filter(e => !isCountEntry(e));
  return m;
}

// ---- the BIOBUZZ layout of §18.2 ---------------------------------------------

/**
 * §18.2's example on the tiles given: five keys (POLLEN, NECTAR, UNDO, TIP,
 * NECTAR in), and optionally a display tile. The TIP key lights yellow from 4
 * tips and green from 7, as the display's tips row does, unless `light` is
 * false: the map is refused if that key's tile has no LED under it. `keys` is the address of a tile
 * whose first five keys take the jobs in that order, or five {addr, key} on
 * any tiles, so five single-key tiles serve as well as one tile of five. Its
 * two robot codes (match start, 60 seconds left) take the lowest codes the
 * map does not use yet. Replaces any `count` section the map had.
 */
export const BIOBUZZ_JOBS = ['POLLEN', 'NECTAR', 'UNDO', 'TIP', 'NECTAR in'];
export function biobuzz(map, keys, dispAddr, light = true) {
  const m = clone(map);
  const at = Array.isArray(keys) ? keys : BIOBUZZ_JOBS.map((_, key) => ({ addr: keys, key }));
  const free = Array.from({ length: RUMBLE_CODE_MAX }, (_, i) => i + 1)
    .filter(c => !usedCodes({ rumble: (m.rumble ?? []).filter(e => !isCountEntry(e)) }).includes(c));
  const [start, sixty] = free;
  m.count = {
    vars: [
      { name: 'tips', trigger: 'rt' },
      { name: 'fill', unit: 10, full: 80 },
      { name: 'unlock', max: 5 },
      { name: 'entered', max: 5 },
    ],
    keys: [
      { ...at[0], do: [{ add: 'fill', n: 10 }] },
      { ...at[1], do: [{ add: 'fill', n: 17 }] },
      { ...at[2], do: 'undo' },
      { ...at[3], do: [{ add: 'tips', n: 1 }, { set: 'fill', n: 0 }, { add: 'unlock', n: 1 }] },
      { ...at[4], do: [{ add: 'entered', n: 1 }] },
    ].sort((a, b) => a.addr - b.addr || a.key - b.key),
    ...(dispAddr ? { views: [{ addr: dispAddr,
      rows: ['TIPS {tips} /4 /7', '', 'TIP IN <={fill:left}', '', '', 'NECTAR OK {unlock-entered}'],
      attrs: [2, 0, 0, 0, 0, 0], bar: 'fill', row: 3,
      when: [{ var: 'tips', at: 4, row: 0, attr: 12 }, { var: 'tips', at: 7, row: 0, attr: 8 }] }] } : {}),
    ...(light ? { leds: [{ var: 'tips', at: 4, addr: at[3].addr, led: at[3].key, rgb: 'FFFF00' },
                         { var: 'tips', at: 7, addr: at[3].addr, led: at[3].key, rgb: '00FF00' }] } : {}),
  };
  // an encoder may already hold RT
  if ((m.enc ?? []).some(e => e.trigger === 'rt')) delete m.count.vars[0].trigger;
  m.rumble = (m.rumble ?? []).filter(e => !isCountEntry(e));
  if (start) m.rumble.push({ code: start, count: 'reset' });
  if (sixty) m.rumble.push({ code: sixty, count: 'unlock', set: 5 });
  return m;
}
