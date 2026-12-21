// Panel layouts (IMPLEMENTATION.md §119): what a display shows, as data.
//
// The JavaScript twin of tools/buttonboard/layout.py, kept equal to it by the
// shared vectors in tools/test-vectors/layout/ (§119.5), which
// tools/test_web.mjs and tools/test_bb.py both run. A layout is checked as it
// loads (`loadLayout`, or `layoutProblems` for every problem at once, which
// is what the designer shows), then `primitives(layout, snapshot, step)`
// gives what each element stages, exactly as buttonboard.draw.Layer keeps
// it, as JSON lists (layout.py's `items_json`):
//
//   ['text', x, y, text, fg565, bg565]
//   ['fill', x, y, w, h, colour565]
//   ['poly', [[x, y], ...], colour565]       a connected line
//   ['slot', n]                              a picture element: the background
//
// Pixels are not compared: drawraster.js rasterises these exactly as the
// tile does. No DOM, no I/O: node runs this as it is.
//
// Where Python and JavaScript differ (round(), //, %, float repr, slicing a
// string by code points) the Python behaviour is reproduced here.

export const GLYPH_W = 12, GLYPH_H = 16;
const DRAW_MAX = 64;
const TEXT_MAX = DRAW_MAX - 4;      // characters in one DRAW TEXT frame
const MAX_TEXT = 64;                // display.ascii_text's clip

export const KINDS = ['draw', 'grid'];
export const FORMATS = ['mmss', 'int', 'pct', 'kilo', 'money', 'upper'];
export const ALIGNS = ['left', 'right', 'centre'];

// The keys each element takes besides id and type; a key starting "_" is a
// note. Anything else is an error, so a typo is not a field quietly ignored.
export const FIELDS = {
  text: ['at', 'bind', 'value', 'format', 'fmt', 'label', 'align', 'max', 'colour', 'paper', 'scroll', 'prefix', 'suffix'],
  fill: ['at', 'size', 'colour'],
  rect: ['at', 'size', 'colour'],
  line: ['points', 'colour'],
  band: ['at', 'size', 'bind', 'colour', 'label', 'ink'],
  bar: ['at', 'size', 'bind', 'max', 'colour', 'off'],
  cells: ['at', 'size', 'n', 'gap', 'bind', 'max', 'colour', 'off'],
  digits: ['at', 'digit', 'count', 'bind', 'colour', 'suffix'],
  list: ['at', 'rows', 'pitch', 'bind', 'highlight', 'row', 'width'],
  picture: ['slot'],
};
export const TYPES = Object.keys(FIELDS);
const REQUIRED = {
  text: ['at'], fill: ['at', 'size', 'colour'], rect: ['at', 'size', 'colour'],
  line: ['points', 'colour'], band: ['at', 'size', 'colour'], bar: ['at', 'size', 'bind', 'colour'],
  cells: ['at', 'size', 'n', 'bind', 'colour'], digits: ['at', 'digit', 'count', 'bind', 'colour'],
  list: ['at', 'rows', 'pitch', 'bind', 'row'], picture: ['slot'],
};
const TOP = ['v', 'name', 'kind', 'size', 'background', 'elements'];

// Seven segments, a to g: ds_battery_gauge's and ds_claude's table. A blank
// (a leading space) is every segment off.
const SEGMENTS = { 0: '1111110', 1: '0110000', 2: '1101101', 3: '1111001', 4: '0110011', 5: '1011011',
  6: '1011111', 7: '1110000', 8: '1111111', 9: '1111011', '-': '0000001', ' ': '0000000' };

const MISSING = Symbol('missing');

// ---- Python, where JavaScript differs -----------------------------------------

/** Python 3's round(): halves to even. */
export function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
const fdiv = (a, b) => Math.floor(a / b);                  // // on ints
const pmod = (a, b) => ((a % b) + b) % b;                  // % on ints
const isDict = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);                  // JSON has no 1.0 apart from 1
const isNum = (v) => typeof v === 'number';
const cps = (s) => Array.from(s);                          // a str, by code points

/** repr() of a Python float. */
export function pyFloatRepr(v) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  let s = String(v);                                       // shortest round trip, as repr's
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  const exp = m ? +m[4] : (v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v))));
  if (exp < -4 || exp >= 16) {
    const [mant, e] = v.toExponential().split('e');
    const n = +e;
    return `${mant}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`;
  }
  if (m) s = v.toFixed(Math.max(0, -exp + (m[3]?.length ?? 0)));
  return s.includes('.') ? s : `${s}.0`;
}

// ---- colours: buttonboard.leds.rgb and draw.rgb565 ----------------------------

export const NAMED = {
  off: 'off', black: '000000', white: 'FFFFFF',
  red: 'FF0000', green: '00FF00', blue: '0000FF',
  yellow: 'FFFF00', cyan: '00FFFF', magenta: 'FF00FF',
  orange: 'FF8800', purple: '8000FF', pink: 'FF40A0',
  amber: 'FFBF00', lime: '80FF00', teal: '00FF80',
  alliance_red: 'FF0000', alliance_blue: '0000FF',
};

/** leds.rgb: a colour as six hex digits or 'off'. Throws on anything else. */
export function rgbHex(value) {
  if (value == null) return 'off';
  if (typeof value === 'string') {
    let t = value.trim();
    const low = t.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED, low)) return NAMED[low];
    if (t.startsWith('#')) t = t.slice(1);
    if (/^[0-9a-fA-F]{6}$/.test(t)) return t.toUpperCase();
    throw new Error(`not a colour: ${JSON.stringify(value)}`);
  }
  if (isInt(value) && value >= 0 && value <= 0xFFFFFF) return value.toString(16).padStart(6, '0').toUpperCase();
  if (Array.isArray(value) && value.length === 3 && value.every(c => isNum(c) && Math.trunc(c) >= 0 && Math.trunc(c) <= 255))
    return value.map(c => Math.trunc(c).toString(16).padStart(2, '0')).join('').toUpperCase();
  throw new Error(`not a colour: ${JSON.stringify(value)}`);
}

/** draw.rgb565: 5 bits red, 6 green, 5 blue; off and black are 0. */
export function rgb565(colour) {
  const t = rgbHex(colour);
  if (t === 'off') return 0;
  const v = parseInt(t, 16), r = v >> 16, g = (v >> 8) & 0xFF, b = v & 0xFF;
  return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);
}

export const isRule = (c) => isDict(c);

// ---- draw.py's clipping and its Layer -------------------------------------------

export function clipSegment(x0, y0, x1, y1, w, h) {
  const xmax = w - 1, ymax = h - 1;
  const code = (x, y) => (x < 0 ? 1 : x > xmax ? 2 : 0) | (y < 0 ? 4 : y > ymax ? 8 : 0);
  let c0 = code(x0, y0), c1 = code(x1, y1);
  for (let n = 0; n < 8; n++) {
    if (!(c0 | c1)) return [pyRound(x0), pyRound(y0), pyRound(x1), pyRound(y1)];
    if (c0 & c1) return null;
    const c = c0 || c1;
    let x, y;
    if (c & 1) { x = 0; y = y0 + (y1 - y0) * (0 - x0) / (x1 - x0); }
    else if (c & 2) { x = xmax; y = y0 + (y1 - y0) * (xmax - x0) / (x1 - x0); }
    else if (c & 4) { x = x0 + (x1 - x0) * (0 - y0) / (y1 - y0); y = 0; }
    else { x = x0 + (x1 - x0) * (ymax - y0) / (y1 - y0); y = ymax; }
    if (c === c0) { x0 = x; y0 = y; c0 = code(x, y); } else { x1 = x; y1 = y; c1 = code(x, y); }
  }
  return null;
}

export function clipPoly(points, w, h) {
  const out = [];
  let run = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const seg = clipSegment(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], w, h);
    if (!seg) { if (run.length) { out.push(run); run = []; } continue; }
    const a = [seg[0], seg[1]], b = [seg[2], seg[3]];
    const last = run[run.length - 1];
    if (last && last[0] === a[0] && last[1] === a[1]) run.push(b);
    else { if (run.length) out.push(run); run = [a, b]; }
  }
  if (run.length) out.push(run);
  return out;
}

export function clipRect(x, y, w, h, pw, ph) {
  x = pyRound(x); y = pyRound(y); w = pyRound(w); h = pyRound(h);
  const x1 = Math.min(x + w, pw), y1 = Math.min(y + h, ph);
  x = Math.max(x, 0); y = Math.max(y, 0);
  if (x1 <= x || y1 <= y) return null;
  return [x, y, x1 - x, y1 - y];
}

/** display.ascii_text: printable ASCII, anything else '?', at most 64. */
export const asciiText = (s) => cps(String(s)).slice(0, MAX_TEXT * 4)
  .map(c => { const k = c.codePointAt(0); return k >= 0x20 && k <= 0x7E ? c : '?'; }).join('').slice(0, MAX_TEXT);

/** draw.Layer, its items as JSON lists. */
export class Layer {
  constructor(width, height) { this.width = width; this.height = height; this.items = []; }

  poly(points, colour, closed = false) {
    points = points.map(([x, y]) => [+x, +y]);
    if (closed && points.length > 2) points.push(points[0]);
    if (points.length < 2) throw new Error('a line needs two points');
    const c = rgb565(colour);
    for (const piece of clipPoly(points, this.width, this.height)) this.items.push(['poly', piece, c]);
    return this;
  }

  line(x0, y0, x1, y1, colour = 'white') { return this.poly([[x0, y0], [x1, y1]], colour); }

  rect(x, y, w, h, colour = 'white') {
    return this.poly([[x, y], [x + w - 1, y], [x + w - 1, y + h - 1], [x, y + h - 1]], colour, true);
  }

  fill(x, y, w, h, colour = 'white') {
    const r = clipRect(x, y, w, h, this.width, this.height);
    if (r) this.items.push(['fill', ...r, rgb565(colour)]);
    return this;
  }

  text(x, y, text, fg = 'white', bg = 'black') {
    x = pyRound(x); y = pyRound(y);
    text = asciiText(text);
    if (y < 0 || y + GLYPH_H > this.height) return this;
    while (text && x < 0) { text = text.slice(1); x += GLYPH_W; }
    text = text.slice(0, Math.max(0, fdiv(this.width - x, GLYPH_W))).slice(0, TEXT_MAX);
    if (text) this.items.push(['text', x, y, text, rgb565(fg), rgb565(bg)]);
    return this;
  }
}

// ---- loading and checking ----------------------------------------------------------

export class LayoutError extends Error {
  constructor(msg, problems = []) { super(msg); this.name = 'LayoutError'; this.problems = problems; }
}

/** Python's %r of a string, as layout.py's messages carry ids. */
const pyr = (v) => {
  if (typeof v === 'string') return v.includes("'") && !v.includes('"') ? `"${v}"` : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (Array.isArray(v)) return `[${v.map(pyr).join(', ')}]`;
  if (isDict(v)) return `{${Object.entries(v).map(([k, x]) => `${pyr(k)}: ${pyr(x)}`).join(', ')}}`;
  return isInt(v) ? String(v) : pyFloatRepr(v);
};

class Stop extends Error {}

/** One pass of the checks over a layout. `all` keeps going past an element
 *  that fails, to list every problem; otherwise the first stops it. */
class Checker {
  constructor(obj, source, all) {
    this.o = obj; this.all = all; this.problems = [];
    this.name = (isDict(obj) && obj.name) || source || 'layout';
  }

  fail(msg, el = null, bounds = false) {
    const id = el && isDict(el) ? el.id : null;
    const where = el === null ? this.name : `${this.name}: element ${pyr(isDict(el) && 'id' in el ? el.id : '?')}`;
    this.problems.push({ id: typeof id === 'string' ? id : null, msg: `${where}: ${msg}`, bounds });
    throw new Stop();
  }

  run() {
    try { this.top(); } catch (e) { if (!(e instanceof Stop)) throw e; }
    return this.problems;
  }

  top() {
    const o = this.o;
    if (!isDict(o)) { this.problems.push({ id: null, msg: `${this.name}: a layout is a JSON object`, bounds: false }); return; }
    for (const k of Object.keys(o)) if (!TOP.includes(k) && !k.startsWith('_')) this.fail(`unknown key ${pyr(k)}`);
    if (o.v !== 1) this.fail(`\`v\` must be 1, not ${pyr(o.v)}`);
    if (!KINDS.includes(o.kind)) this.fail(`\`kind\` must be draw or grid, not ${pyr(o.kind)}`);
    if (o.kind === 'grid') this.fail('grid layouts (text tiles, §14.3) are not supported yet; only `draw`');
    const size = o.size;
    if (!(Array.isArray(size) && size.length === 2 && size.every(v => isInt(v) && v > 0)))
      this.fail(`\`size\` must be [w, h] in whole pixels, not ${pyr(size)}`);
    [this.width, this.height] = size;
    this.colour(o.background ?? 'black', null, 'background');
    const els = o.elements;
    if (!Array.isArray(els)) this.fail('`elements` must be a list');
    this.ids = new Set();
    els.forEach((el, i) => {
      try {
        if (isDict(el) && el.type === 'picture' && i !== 0) this.fail('a picture is the panel\'s background, so it must be the first element', el);
        this.element(el, [0, 0, this.width, this.height], true);
      } catch (e) {
        if (!(e instanceof Stop) || !this.all) throw e;
        if (isDict(el) && typeof el.id === 'string') this.ids.add(el.id);
      }
    });
  }

  colour(spec, el, what, label = false) {
    const one = (v) => {
      if (label) {
        if (typeof v !== 'string') this.fail(`${what}: a label is a string, not ${pyr(v)}`, el);
        return;
      }
      try { rgb565(v); } catch { this.fail(`${what}: not a colour: ${pyr(v)}`, el); }
      if (typeof v !== 'string') this.fail(`${what}: a colour is a name or "#RRGGBB", not ${pyr(v)}`, el);
    };
    if (isDict(spec)) {
      if ('map' in spec) {
        if (typeof spec.map !== 'string') this.fail(`${what}: \`map\` names a field ("" for the element's own), not ${pyr(spec.map)}`, el);
        for (const [k, v] of Object.entries(spec)) if (k !== 'map') one(v);
      } else if ('thresholds' in spec && !label) {
        for (const k of Object.keys(spec)) if (!['thresholds', 'bind', 'else'].includes(k)) this.fail(`${what}: unknown key ${pyr(k)} in a thresholds rule`, el);
        if ('bind' in spec && typeof spec.bind !== 'string') this.fail(`${what}: \`bind\` of a rule is a field path`, el);
        const steps = spec.thresholds;
        if (!(Array.isArray(steps) && steps.length)) this.fail(`${what}: \`thresholds\` is a list of [value, colour]`, el);
        let last = null;
        for (const s of steps) {
          if (!(Array.isArray(s) && s.length === 2 && isNum(s[0]))) this.fail(`${what}: a threshold is [value, colour], not ${pyr(s)}`, el);
          if (last !== null && s[0] <= last) this.fail(`${what}: thresholds must rise`, el);
          last = s[0];
          one(s[1]);
        }
        if ('else' in spec) one(spec.else);
      } else this.fail(`${what}: a rule is {"map": ...} or {"thresholds": ...}`, el);
    } else one(spec);
  }

  xy(v, el, what) {
    if (!(Array.isArray(v) && v.length === 2 && v.every(isInt))) this.fail(`\`${what}\` must be two whole numbers, not ${pyr(v)}`, el);
    return v;
  }

  inside(el, box, x, y, w, h) {
    const [bx, by, bw, bh] = box;
    if (x < bx || y < by || x + w > bx + bw || y + h > by + bh) {
      const where = bx === 0 && by === 0 && bw === this.width && bh === this.height ? `the ${bw} x ${bh} panel` : `its ${bw} x ${bh} row`;
      this.fail(`covers x ${x - bx}..${x - bx + w - 1}, y ${y - by}..${y - by + h - 1}, off ${where}`, el, true);
    }
  }

  element(el, box, top) {
    if (!isDict(el)) this.fail(`an element is an object, not ${pyr(el)}`);
    const eid = el.id;
    if (typeof eid !== 'string' || !eid) this.fail(`every element needs an \`id\` string (${pyr(el)} has none)`);
    if (this.ids.has(eid)) this.fail('the id is used twice', el);
    this.ids.add(eid);
    const kind = el.type;
    if (!(kind in FIELDS)) this.fail(`unknown type ${pyr(kind)}`, el);
    for (const k of Object.keys(el)) if (!['id', 'type', ...FIELDS[kind]].includes(k) && !k.startsWith('_')) this.fail(`unknown key ${pyr(k)} for a ${kind}`, el);
    for (const k of REQUIRED[kind]) if (!(k in el)) this.fail(`a ${kind} needs \`${k}\``, el);
    const bind = el.bind;
    if (bind !== undefined && bind !== null) {
      const ok = (typeof bind === 'string' && bind) || (kind === 'text' && 'fmt' in el && Array.isArray(bind) && bind.length
        && bind.every(b => typeof b === 'string' && b));
      if (!ok) this.fail(`\`bind\` must be a field path${kind === 'text' ? ' (or a list of them, with fmt)' : ''}, not ${pyr(bind)}`, el);
    }
    for (const k of ['colour', 'paper', 'off']) if (k in el) this.colour(el[k], el, `\`${k}\``);
    if ('ink' in el) this.colour(el.ink, el, '`ink`');
    if ('label' in el && typeof el.label !== 'string') {
      if (!(isDict(el.label) && 'map' in el.label)) this.fail('`label` is a string or a {"map": ...} of them', el);
      this.colour(el.label, el, '`label`', true);
    }
    if ('max' in el && !(isNum(el.max) && el.max > 0)) this.fail(`\`max\` must be a number above 0, not ${pyr(el.max)}`, el);
    for (const k of ['prefix', 'suffix']) if (k in el && typeof el[k] !== 'string') this.fail(`\`${k}\` is a string`, el);
    this[`check_${kind}`](el, box, top);
  }

  box(el) {
    const [x, y] = this.xy(el.at, el, 'at'), [w, h] = this.xy(el.size, el, 'size');
    if (w < 1 || h < 1) this.fail('`size` must be at least 1 x 1', el);
    return [x, y, w, h];
  }

  check_text(el, box) {
    const [x, y] = this.xy(el.at, el, 'at');
    if (('bind' in el) === ('value' in el)) this.fail('a text has `bind` or `value`, one of them', el);
    if ('value' in el && !(typeof el.value === 'string' || isNum(el.value) || typeof el.value === 'boolean')) this.fail('`value` is a string or a number', el);
    if (['format', 'fmt', 'label'].filter(k => k in el).length > 1) this.fail('a text has one of `format`, `fmt` and `label`', el);
    if ('format' in el && !FORMATS.includes(el.format)) this.fail(`unknown format ${pyr(el.format)} (one of ${FORMATS.join(', ')}, or \`fmt\`)`, el);
    if ('fmt' in el) {
      if (typeof el.fmt !== 'string') this.fail('`fmt` is a printf string', el);
      const n = fmtSlots(el.fmt);
      if (n === null) this.fail(`\`fmt\` ${pyr(el.fmt)}: only %d, %s, %f (with flags - and 0, a width and a precision) and %% are known`, el);
      const want = Array.isArray(el.bind) ? el.bind.length : 1;
      if (n !== want) this.fail(`\`fmt\` ${pyr(el.fmt)} takes ${n} value(s); \`bind\` gives ${want}`, el);
    }
    if (Array.isArray(el.bind) && !('fmt' in el)) this.fail('a list `bind` needs `fmt`', el);
    const align = el.align ?? 'left';
    if (!ALIGNS.includes(align)) this.fail(`\`align\` is left, right or centre, not ${pyr(align)}`, el);
    if ('max' in el && !isInt(el.max)) this.fail('`max` is a whole number of characters', el);
    if ('scroll' in el && typeof el.scroll !== 'boolean') this.fail('`scroll` is true or false', el);
    const n = el.max ?? 1;
    const [bx, by] = box, ax = x + bx;
    if (align === 'left') this.inside(el, box, ax, y + by, n * GLYPH_W, GLYPH_H);
    else if (align === 'right') this.inside(el, box, ax - n * GLYPH_W, y + by, n * GLYPH_W, GLYPH_H);
    else this.inside(el, box, ax - fdiv(n * GLYPH_W, 2), y + by, n * GLYPH_W, GLYPH_H);
  }

  check_fill(el, box) {
    const [x, y, w, h] = this.box(el);
    this.inside(el, box, x + box[0], y + box[1], w, h);
  }

  check_rect(el, box) { this.check_fill(el, box); }

  check_line(el, box) {
    const pts = el.points;
    if (!(Array.isArray(pts) && pts.length >= 2)) this.fail('`points` is a list of two or more [x, y]', el);
    for (const p of pts) {
      const [x, y] = this.xy(p, el, 'points');
      this.inside(el, box, x + box[0], y + box[1], 1, 1);
    }
  }

  check_band(el, box) {
    this.check_fill(el, box);
    if ('label' in el && el.size[1] < GLYPH_H) this.fail(`a band with a label is at least ${GLYPH_H} high`, el);
  }

  check_bar(el, box) { this.check_fill(el, box); }

  check_cells(el, box) {
    const [x, y, w, h] = this.box(el);
    const n = el.n, gap = el.gap ?? 0;
    if (!(isInt(n) && n > 0 && isInt(gap) && gap >= 0)) this.fail('`n` is a whole number above 0 and `gap` one of 0 or more', el);
    if (fdiv(w + gap, n) - gap < 1) this.fail(`${n} cells with a gap of ${gap} do not fit in ${w}`, el);
    this.inside(el, box, x + box[0], y + box[1], w, h);
  }

  check_digits(el, box) {
    const [x, y] = this.xy(el.at, el, 'at');
    const d = el.digit;
    if (!(Array.isArray(d) && d.length === 4 && d.every(v => isInt(v) && v >= 0))) this.fail('`digit` is [w, h, stroke, gap]', el);
    const [w, h, t, gap] = d;
    if (t < 1 || w < 2 * t + 2 || h < 4 * t + 3) this.fail(`a ${w} x ${h} digit cannot take a stroke of ${t}`, el);
    if (!(isInt(el.count) && el.count > 0)) this.fail('`count` is a whole number above 0', el);
    let total = el.count * (w + gap) - gap;
    const suffix = el.suffix ?? '';
    if (suffix) {
      total += gap + cps(suffix).length * GLYPH_W;
      if (h < GLYPH_H) this.fail(`a suffix needs digits at least ${GLYPH_H} high`, el);
    }
    this.inside(el, box, x + box[0], y + box[1], total, h);
  }

  check_list(el, box, top) {
    if (!top) this.fail('a list cannot be inside a list\'s row', el);
    const [x, y] = this.xy(el.at, el, 'at');
    const rows = el.rows, pitch = el.pitch;
    if (!(isInt(rows) && rows > 0 && isInt(pitch) && pitch > 0)) this.fail('`rows` and `pitch` are whole numbers above 0', el);
    const width = el.width ?? this.width - x;
    if (!(isInt(width) && width > 0)) this.fail('`width` is a whole number above 0', el);
    this.inside(el, box, x, y, width, rows * pitch);
    const hl = el.highlight;
    if (hl !== undefined && hl !== null) {
      if (!(isDict(hl) && typeof hl.bind === 'string' && 'colour' in hl && Object.keys(hl).every(k => k === 'bind' || k === 'colour')))
        this.fail('`highlight` is {"bind": an index field, "colour": a colour}', el);
      this.colour(hl.colour, el, 'highlight `colour`');
    }
    if (!(Array.isArray(el.row) && el.row.length)) this.fail('`row` is a list of elements', el);
    for (const r of el.row) {
      try {
        if (isDict(r) && r.type === 'picture') this.fail('a picture cannot be in a list\'s row', r);
        this.element(r, [x, y, width, pitch], false);
      } catch (e) { if (!(e instanceof Stop) || !this.all) throw e; }
    }
  }

  check_picture(el) {
    if (!(isInt(el.slot) && el.slot >= 0 && el.slot <= 255)) this.fail('`slot` is a stored picture\'s number', el);
  }
}

/**
 * Every problem with a layout, [{id, msg, bounds}]: `id` the element's (null
 * for the layout's own), `msg` layout.py's message, naming the element, and
 * `bounds` true when the element is only off the panel. [] when it loads.
 */
export function layoutProblems(obj, source) { return new Checker(obj, source, true).run(); }

/** A checked layout from its JSON text or object; throws LayoutError with
 *  layout.py's message for the first problem, as layout.load does. */
export function loadLayout(src, source) {
  let obj = src;
  if (typeof src === 'string') {
    try { obj = JSON.parse(src); } catch (e) { throw new LayoutError(`${source ?? 'layout'}: not JSON: ${e.message}`); }
  }
  const p = new Checker(obj, source, false).run();
  if (p.length) throw new LayoutError(p[0].msg, p);
  return obj;
}

// ---- values ----------------------------------------------------------------------------

/** A dotted path into a snapshot: `agent.name`, `fleet.3.state`. Missing, or null, is MISSING. */
export function lookup(scope, path) {
  let v = scope;
  for (const part of String(path).split('.')) {
    if (isDict(v)) v = Object.prototype.hasOwnProperty.call(v, part) ? v[part] : MISSING;
    else if (Array.isArray(v) && /^[0-9]+$/.test(part)) { const i = +part; v = i < v.length ? v[i] : MISSING; }
    else return MISSING;
    if (v === MISSING || v === null || v === undefined) return MISSING;
  }
  return v;
}

/** The same, with undefined for missing: for the designer. */
export const resolve = (scope, path) => { const v = lookup(scope, path); return v === MISSING ? undefined : v; };

/** A value as text with no format; null for a list or an object. */
export function plain(v) {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return isInt(v) ? String(v) : pyFloatRepr(v);
  if (typeof v === 'string') return v;
  return null;
}

/** %.Nf, rounded half up from the value times 10^N (layout.py's _fixed). */
function fixed(v, prec) {
  const neg = v < 0;
  const n = Math.floor(Math.abs(v) * 10 ** prec + 0.5);
  const s = String(n).padStart(prec + 1, '0');
  const out = s.slice(0, s.length - prec) + (prec ? `.${s.slice(s.length - prec)}` : '');
  return (neg && n ? '-' : '') + out;
}

function fmtSpecs(fmt) {
  const out = [];
  let i = 0;
  while (i < fmt.length) {
    const c = fmt[i];
    if (c !== '%') { out.push(c); i++; continue; }
    let j = i + 1, flags = '';
    while (j < fmt.length && '-0'.includes(fmt[j])) flags += fmt[j++];
    let k = j;
    while (j < fmt.length && /[0-9]/.test(fmt[j])) j++;
    const width = j > k ? +fmt.slice(k, j) : 0;
    let prec = null;
    if (j < fmt.length && fmt[j] === '.') {
      j++; k = j;
      while (j < fmt.length && /[0-9]/.test(fmt[j])) j++;
      prec = j > k ? +fmt.slice(k, j) : 0;
    }
    if (j >= fmt.length) return null;
    const conv = fmt[j];
    if (conv === '%' && !flags && !width && prec === null) out.push('%');
    else if ('dsf'.includes(conv)) out.push([flags, width, prec, conv]);
    else return null;
    i = j + 1;
  }
  return out;
}

function fmtSlots(fmt) {
  const s = fmtSpecs(fmt);
  return s === null ? null : s.filter(Array.isArray).length;
}

/** The printf subset `fmt` takes: %d (truncated), %s, %.Nf; - and 0 flags, a
 *  width. null if a value will not go in. */
export function printf(fmt, values) {
  const out = [];
  let vi = 0;
  for (const s of fmtSpecs(fmt)) {
    if (!Array.isArray(s)) { out.push(s); continue; }
    const [flags, width, prec, conv] = s;
    const v = values[vi++];
    let t;
    if (conv === 's') {
      t = plain(v);
      if (t === null) return null;
      if (prec !== null) t = cps(t).slice(0, prec).join('');
    } else {
      if (!isNum(v) || !Number.isFinite(v)) return null;
      t = conv === 'd' ? String(Math.trunc(v)) : fixed(v, prec === null ? 6 : prec);
    }
    const len = cps(t).length;
    if (len < width) {
      if (flags.includes('-')) t += ' '.repeat(width - len);
      else if (flags.includes('0') && conv !== 's') {
        const sign = t.startsWith('-') ? '-' : '';
        t = sign + t.slice(sign.length).padStart(width - sign.length, '0');
      } else t = ' '.repeat(width - len) + t;
    }
    out.push(t);
  }
  return out.join('');
}

export function mmss(v) {
  const s = Math.max(0, Math.trunc(v));
  const p2 = (n) => String(n).padStart(2, '0');
  return s < 3600 ? `${fdiv(s, 60)}:${p2(s % 60)}` : `${fdiv(s, 3600)}:${p2(fdiv(s, 60) % 60)}:${p2(s % 60)}`;
}

/** 1200 -> 1k, 1.2e6 -> 1.2M: truncated, never rounded up. */
export function kilo(v) {
  const sign = v < 0 ? '-' : '', a = Math.abs(v);
  if (a < 1000) return sign + String(Math.trunc(a));
  if (a < 1e6) return `${sign}${Math.trunc(a / 1000)}k`;
  const tenths = Math.trunc(a / 1e5);
  return sign + (tenths % 10 === 0 ? `${fdiv(tenths, 10)}M` : `${fdiv(tenths, 10)}.${tenths % 10}M`);
}

/** A value through one of FORMATS, or null if it will not go. */
export function formatted(v, fmt) {
  if (fmt === 'upper') { const t = plain(v); return t === null ? null : t.toUpperCase(); }
  if (!isNum(v) || !Number.isFinite(v)) return null;
  switch (fmt) {
    case 'mmss': return mmss(v);
    case 'int': return String(Math.trunc(v));
    case 'pct': return `${Math.trunc(v)}%`;
    case 'kilo': return kilo(v);
    case 'money': return (v < 0 && fixed(-v, 2) !== '0.00' ? '-$' : '$') + fixed(Math.abs(v), 2);
    default: return null;
  }
}

/** A colour or label: the value itself, or picked by a map or thresholds
 *  rule. null when nothing matches and there is no `else`. */
export function rule(spec, own, scope) {
  if (!isDict(spec)) return spec;
  if ('map' in spec) {
    const v = spec.map ? lookup(scope, spec.map) : own;
    const k = v === MISSING || v === undefined ? null : plain(v);
    if (k !== null && k !== 'map' && k !== 'else' && Object.prototype.hasOwnProperty.call(spec, k)) return spec[k];
    return spec.else ?? null;
  }
  const v = spec.bind ? lookup(scope, spec.bind) : own;
  let pick = null;
  if (isNum(v)) for (const [at, colour] of spec.thresholds) if (at <= v) pick = colour;
  return pick !== null ? pick : spec.else ?? null;
}

// layout.py's _c: a colour as a Layer method takes it, or null for nothing to draw.
const C = (colour) => (colour === undefined ? null : colour);

export function marquee(text, width, step) {
  const t = cps(text);
  if (t.length <= width) return text;
  const loop = [...t, ' ', ' ', ' '];
  const i = pmod(step, loop.length);
  return [...loop, ...loop].slice(i, i + width).join('');
}

// ---- drawing ------------------------------------------------------------------------------

export function segmentRects(x, y, w, h, t) {
  const runs = [];
  for (let k = 0; k < t; k++) {
    const d = fdiv(Math.abs(2 * k - (t - 1)), 2);
    const last = runs[runs.length - 1];
    if (last && last[1] === d) last[2]++; else runs.push([k, d, 1]);
  }
  const half = fdiv(t, 2), mid = y + fdiv(h, 2);
  const hseg = (x0, x1, top) => runs.map(([k, d, n]) => [x0 + d, top + k, x1 - x0 + 1 - 2 * d, n]);
  const vseg = (left, y0, y1) => runs.map(([k, d, n]) => [left + k, y0 + d, n, y1 - y0 + 1 - 2 * d]);
  const xa = x + half + 1, xb = x + w - 2 - half;
  const upper = [y + half + 1, mid - 1], lower = [mid + 1, y + h - 2 - half];
  return [hseg(xa, xb, y), vseg(x + w - t, ...upper), vseg(x + w - t, ...lower), hseg(xa, xb, y + h - t),
    vseg(x, ...lower), vseg(x, ...upper), hseg(xa, xb, mid - half)];
}

class Drawer {
  constructor(lay, step) {
    this.W = lay.size[0]; this.H = lay.size[1];
    this.bg = lay.background ?? 'black';
    this.step = step;
  }

  element(layer, el, scope, ox = 0, oy = 0, paper = null) {
    this[`_${el.type}`](layer, el, scope, ox, oy, paper === null ? this.bg : paper);
  }

  own(el, scope) { return typeof el.bind === 'string' ? lookup(scope, el.bind) : MISSING; }

  textValue(el, scope) {
    if ('fmt' in el) {
      const paths = Array.isArray(el.bind) ? el.bind : [el.bind];
      const vals = paths.map(p => lookup(scope, p));
      if (vals.includes(MISSING)) return [null, MISSING];
      return [printf(el.fmt, vals), vals.length === 1 ? vals[0] : MISSING];
    }
    const v = 'value' in el ? el.value : this.own(el, scope);
    if (v === MISSING) return [null, v];
    let t;
    if ('label' in el) t = rule(el.label, v, scope);
    else if ('format' in el) t = formatted(v, el.format);
    else t = plain(v);
    return [t, v];
  }

  fits(align, x, n) {
    const start = align === 'left' ? x : align === 'right' ? x - n * GLYPH_W : x - fdiv(n * GLYPH_W, 2);
    return [start >= 0 && start + n * GLYPH_W <= this.W, start];
  }

  _text(layer, el, scope, ox, oy, paper) {
    let [t, own] = this.textValue(el, scope);
    if (t === null || t === undefined) return;
    t = (el.prefix ?? '') + t + (el.suffix ?? '');
    const fg = C(rule(el.colour ?? 'white', own, scope));
    const bg = 'paper' in el ? C(rule(el.paper, own, scope)) : C(paper);
    if (fg === null || bg === null) return;
    const align = el.align ?? 'left';
    const x = el.at[0] + ox, y = el.at[1] + oy;
    let room = 0;
    while (room < fdiv(this.W, GLYPH_W) && this.fits(align, x, room + 1)[0]) room++;
    const width = Math.min(el.max ?? room, room);
    t = el.scroll ? marquee(t, width, this.step) : cps(t).slice(0, width).join('');
    if (t) layer.text(this.fits(align, x, cps(t).length)[1], y, t, fg, bg);
  }

  _fill(layer, el, scope, ox, oy) {
    const c = C(rule(el.colour, MISSING, scope));
    if (c !== null) layer.fill(el.at[0] + ox, el.at[1] + oy, el.size[0], el.size[1], c);
  }

  _rect(layer, el, scope, ox, oy) {
    const c = C(rule(el.colour, MISSING, scope));
    if (c !== null) layer.rect(el.at[0] + ox, el.at[1] + oy, el.size[0], el.size[1], c);
  }

  _line(layer, el, scope, ox, oy) {
    const c = C(rule(el.colour, MISSING, scope));
    if (c !== null) layer.poly(el.points.map(([x, y]) => [x + ox, y + oy]), c);
  }

  _band(layer, el, scope, ox, oy) {
    const own = this.own(el, scope);
    if ('bind' in el && own === MISSING) return;
    const c = C(rule(el.colour, own, scope));
    if (c === null) return;
    const [w, h] = el.size, x = el.at[0] + ox, y = el.at[1] + oy;
    layer.fill(x, y, w, h, c);
    let label = 'label' in el ? rule(el.label, own, scope) : null;
    const ink = C(rule(el.ink ?? 'black', own, scope));
    if (label && ink !== null) {
      label = cps(label).slice(0, fdiv(w, GLYPH_W)).join('');
      layer.text(x + fdiv(w - cps(label).length * GLYPH_W, 2), y + fdiv(h - GLYPH_H, 2), label, ink, c);
    }
  }

  amount(el, scope) {
    const v = this.own(el, scope);
    return isNum(v) && Number.isFinite(v) ? v : null;
  }

  _bar(layer, el, scope, ox, oy) {
    const v = this.amount(el, scope);
    if (v === null) return;
    const c = C(rule(el.colour, v, scope)), off = C(rule(el.off ?? this.bg, v, scope));
    const [w, h] = el.size, x = el.at[0] + ox, y = el.at[1] + oy;
    const lit = v <= 0 ? 0 : Math.min(w, Math.trunc(w * v / (el.max ?? 100)));
    if (lit && c !== null) layer.fill(x, y, lit, h, c);
    if (lit < w && off !== null) layer.fill(x + lit, y, w - lit, h, off);
  }

  _cells(layer, el, scope, ox, oy) {
    const v = this.amount(el, scope);
    if (v === null) return;
    const c = C(rule(el.colour, v, scope)), off = C(rule(el.off ?? this.bg, v, scope));
    const [w, h] = el.size, n = el.n, gap = el.gap ?? 0;
    const cw = fdiv(w + gap, n) - gap;
    const lit = v <= 0 ? 0 : Math.min(n, Math.ceil(n * v / (el.max ?? 100)));
    for (let i = 0; i < n; i++) {
      const colour = i < lit ? c : off;
      if (colour !== null) layer.fill(el.at[0] + ox + i * (cw + gap), el.at[1] + oy, cw, h, colour);
    }
  }

  _digits(layer, el, scope, ox, oy) {
    const v = this.amount(el, scope);
    if (v === null) return;
    const c = C(rule(el.colour, v, scope));
    if (c === null) return;
    const bg = C(this.bg);
    const [w, h, t, gap] = el.digit, count = el.count;
    const x = el.at[0] + ox, y = el.at[1] + oy;
    let s = String(Math.trunc(v)).padStart(count);
    if (s.length > count) s = '-'.repeat(count);
    [...s].forEach((ch, i) => {
      const segs = segmentRects(x + i * (w + gap), y, w, h, t);
      segs.forEach((seg, k) => { for (const r of seg) layer.fill(...r, SEGMENTS[ch][k] === '1' ? c : bg); });
    });
    if (el.suffix) layer.text(x + count * (w + gap), y + h - GLYPH_H, el.suffix, c, bg);
  }

  _list(layer, el, scope) {
    const items = this.own(el, scope);
    if (!Array.isArray(items)) return;
    const [x, y] = el.at;
    const width = el.width ?? this.W - x;
    let hl = null, hc = null;
    if ('highlight' in el) {
      hl = lookup(scope, el.highlight.bind);
      hl = isInt(hl) ? hl : null;
      hc = rule(el.highlight.colour, hl !== null ? hl : MISSING, scope);
    }
    items.slice(0, el.rows).forEach((item, i) => {
      const ry = y + i * el.pitch;
      let rowPaper = null;
      if (i === hl && hc !== null && hc !== undefined) {
        layer.fill(x, ry, width, el.pitch, hc);
        rowPaper = hc;
      }
      for (const r of el.row) this.element(layer, r, item, x, ry, rowPaper);
    });
  }

  _picture() {}
}

/**
 * What each element of `layout` stages for `snapshot`, in order:
 * [[id, [item, ...]], ...], each item as in the header. A picture element
 * gives [['slot', n]]. `step` moves the marquees along. The layout is checked
 * first, as layout.py's primitives() does (it throws LayoutError).
 */
export function primitives(lay, snapshot = {}, step = 0) {
  loadLayout(lay);
  return primitivesUnchecked(lay, snapshot, step);
}

/** primitives() without the check, for a layout already loaded (the designer
 *  draws a layout with an element off the panel; the Layer clips it). */
export function primitivesUnchecked(lay, snapshot = {}, step = 0) {
  const d = new Drawer(lay, step);
  return lay.elements.map(el => {
    if (el.type === 'picture') return [el.id, [['slot', el.slot]]];
    const layer = new Layer(lay.size[0], lay.size[1]);
    d.element(layer, el, snapshot);
    return [el.id, layer.items];
  });
}

// ---- for the designer ---------------------------------------------------------------------

/** The box an element can draw in, [x, y, w, h], as the load checks see it:
 *  for hit testing, the selection box and the bounds status. `panel` is [w, h]. */
export function boundsOf(el, panel) {
  const [pw] = panel;
  const [x, y] = Array.isArray(el.at) ? el.at : [0, 0];
  switch (el.type) {
    case 'text': {
      const n = el.max ?? 1, w = n * GLYPH_W, align = el.align ?? 'left';
      // An unlimited text runs to the edge it grows towards.
      if (el.max === undefined) {
        if (align === 'left') return [x, y, Math.max(GLYPH_W, pw - x), GLYPH_H];
        if (align === 'right') return [0, y, Math.max(GLYPH_W, x), GLYPH_H];
        const half = Math.min(x, pw - x);
        return [x - half, y, Math.max(GLYPH_W, 2 * half), GLYPH_H];
      }
      return [align === 'left' ? x : align === 'right' ? x - w : x - fdiv(w, 2), y, w, GLYPH_H];
    }
    case 'line': {
      const pts = Array.isArray(el.points) ? el.points : [];
      if (!pts.length) return [0, 0, 0, 0];
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      return [x0, y0, Math.max(...xs) - x0 + 1, Math.max(...ys) - y0 + 1];
    }
    case 'digits': {
      const [dw, dh, , gap] = Array.isArray(el.digit) ? el.digit : [0, 0, 0, 0];
      const n = el.count ?? 1;
      return [x, y, n * (dw + gap) - gap + (el.suffix ? gap + cps(el.suffix).length * GLYPH_W : 0), dh];
    }
    case 'list': return [x, y, el.width ?? pw - x, (el.rows ?? 1) * (el.pitch ?? GLYPH_H)];
    case 'picture': return [0, 0, panel[0], panel[1]];
    default: {
      const [w, h] = Array.isArray(el.size) ? el.size : [0, 0];
      return [x, y, w, h];
    }
  }
}

/** Every field path a layout reads, with the element reading it. Paths in a
 *  list's row are relative to an item and come back as `list.bind.0.path`. */
export function bindsOf(lay) {
  const out = [];
  const add = (path, id) => { if (typeof path === 'string' && path) out.push({ path, id }); };
  const rules = (el, id, pre) => {
    for (const k of ['colour', 'label', 'paper', 'ink', 'off']) {
      const r = el[k];
      if (isDict(r) && typeof r.map === 'string' && r.map) add(pre + r.map, id);
      if (isDict(r) && typeof r.bind === 'string' && r.bind) add(pre + r.bind, id);
    }
  };
  for (const el of lay.elements ?? []) {
    if (!isDict(el)) continue;
    if (Array.isArray(el.bind)) el.bind.forEach(p => add(p, el.id)); else add(el.bind, el.id);
    rules(el, el.id, '');
    if (el.type === 'list' && typeof el.bind === 'string') {
      if (isDict(el.highlight)) add(el.highlight.bind, el.id);
      for (const r of Array.isArray(el.row) ? el.row : []) {
        if (!isDict(r)) continue;
        const pre = `${el.bind}.0.`;
        if (Array.isArray(r.bind)) r.bind.forEach(p => add(pre + p, `${el.id}.${r.id}`)); else if (typeof r.bind === 'string') add(pre + r.bind, `${el.id}.${r.id}`);
        rules(r, `${el.id}.${r.id}`, pre);
      }
    }
  }
  return out;
}

/** The stored picture a layout shows under its drawing: {id, slot}, or null. */
export const pictureOf = (lay) => {
  const el = lay.elements.find(e => isDict(e) && e.type === 'picture');
  return el ? { id: el.id, slot: el.slot } : null;
};
