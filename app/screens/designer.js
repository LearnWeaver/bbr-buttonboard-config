// Panel designer (IMPLEMENTATION.md §119.7): open a panel layout and a file
// of snapshots, step through the snapshots, and move and edit what the panel
// draws. The panel is drawn by web/src/layout.js at the tile's true size and
// in its own font (drawraster.js), then scaled up with crisp pixels; with a
// board connected, "On tile" draws it on a drawing tile as well, resending
// only the elements whose primitives changed.
//
// It needs no board: the route is open from the gate. Nothing here touches
// the board's map, so nothing waits for the app's Save; the designer's own
// Save writes the *.panel.json.
import { state, setStatus, render as rerender, PANEL } from '../app.js';
import { esc } from '../ui.js';
import { tileTitle } from '../model.js';
import * as L from '../../src/layout.js';
import { Framebuffer, GLYPH_W, GLYPH_H } from '../../src/drawraster.js';
import { hex16 } from '../../src/util.js';
import { extrasNav } from './extrasnav.js';

// The set the designer opens with: ds_claude.py's three panels (§119.6).
const SET = ['claude-card', 'claude-context', 'claude-fleet'];
const SNAPS = 'claude-mock.jsonl';
const BASE = new URL('../../layouts/', import.meta.url);
// A copy of this site that publishes layouts/feeds.json (the BBR Info Panel site's, IMPLEMENTATION.md §122)
// opens a feed's layouts instead, and offers the others: [{id, name, layouts: [file], mock: file|null}].
const FEEDS = 'feeds.json';
const ZOOMS = [1, 2, 3, 4, 6];
const HZ = 4;

const ds = {
  set: [],              // [{file, lay, saved}]: `saved` is the JSON last opened or saved
  cur: 0,
  sel: null,            // the selected element's id
  snaps: [], snapFile: '', si: 0, step: 0,
  view: 'A', zoom: 3, grid: false,
  ruleTab: null,        // the colour editor's tab, when it differs from the colour's own kind
  loading: null, loadErr: '',
  feeds: [], feed: null,  // feeds.json's list, if this copy has one, and the feed whose layouts are open
  timer: null,          // Play
  tile: null,           // the address drawn on when On tile is on
  sent: null,           // what that tile has: {addr, name, bg, byId: Map(id -> items)}
  pushing: false, again: false,
};

const cur = () => ds.set[ds.cur];
const lay = () => cur()?.lay;
const snap = () => ds.snaps[ds.si] ?? {};
const selEl = () => lay()?.elements.find(e => e.id === ds.sel) ?? null;
const dirty = (d = cur()) => !!d && fmtLayout(d.lay) !== d.saved;
const panelOf = (l) => ({ '160x128': 'disp2', '128x128': 'screenkey1', '480x480': 'disp4' }[l.size.join('x')] ?? 'panel');

// ---- loading -------------------------------------------------------------------

async function fetchText(name) {
  const r = await fetch(new URL(name, BASE), { cache: 'no-store' });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.text();
}

export function parseSnapshots(text) {
  const t = text.trim();
  if (!t) return [];
  if (t.startsWith('[')) return JSON.parse(t);
  return t.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
}

async function loadDefaults() {
  if (ds.loading) return ds.loading;
  ds.loading = (async () => {
    try { ds.feeds = JSON.parse(await fetchText(FEEDS)); } catch { ds.feeds = []; }
    const want = new URL(location.href).searchParams.get('feed');
    const f = ds.feeds.find(x => x.id === want) ?? ds.feeds[0];
    if (f) await loadSet(f.layouts, f.mock, f.id);
    else await loadSet(SET.map(n => `${n}.panel.json`), SNAPS, null);
    // a feed this site does not have (one added from elsewhere): say so, rather than seem to have opened it
    if (want && f && f.id !== want) ds.loadErr = `${want} is not one of this site's feeds, so ${f.name} is open. Open its layouts with "Open a .panel.json…" in the file menu.`;
  })();
  await ds.loading;
  rerender();
}

/** Open these layout files and snapshots in place of whatever is open. */
async function loadSet(files, snapsFile, feed) {
  const set = [], errs = [];
  for (const file of files) {
    try {
      const l = JSON.parse(await fetchText(file));
      set.push({ file, lay: l, saved: fmtLayout(l) });
    } catch (e) { errs.push(e.message); }
  }
  let snaps = [];
  if (snapsFile) try { snaps = parseSnapshots(await fetchText(snapsFile)); } catch (e) { errs.push(e.message); }
  if (!set.length) {
    const l = blankLayout();
    set.push({ file: 'untitled.panel.json', lay: l, saved: fmtLayout(l) });
  }
  stopPlay();
  // open on the first snapshot that fills in the most of the set: a feed's first is often "fetching", with nothing to show
  const filled = (sn) => set.reduce((n, d) => { const b = bindingsFound(d.lay, sn); return n + b.all.length - b.missing.length; }, 0);
  const si = snaps.reduce((best, sn, i) => (filled(sn) > filled(snaps[best]) ? i : best), 0);
  Object.assign(ds, { set, cur: 0, snaps, snapFile: snapsFile ?? '', si, sent: null, feed });
  ds.loadErr = errs.length ? `Not found${PANEL ? '' : ' in web/layouts/'}: ${errs.join(', ')}` : '';
  ds.sel = lay().elements[0]?.id ?? null;
}

async function openFeed(id) {
  const f = ds.feeds.find(x => x.id === id);
  if (!f) return;
  if (ds.set.some(d => dirty(d)) && !confirm('Open another feed? Changes you have not saved will be lost.')) return rerender();
  await loadSet(f.layouts, f.mock, f.id);
  setStatus(`Opened ${f.name}`);
  rerender();
}

const blankLayout = () => ({ v: 1, name: 'untitled', kind: 'draw', size: [160, 128], background: 'black', elements: [] });

/** A layout as its file: top-level keys a line each, an element a line each. */
export function fmtLayout(l) {
  const j = (v) => (Array.isArray(v) ? `[${v.map(j).join(', ')}]`
    : v !== null && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${j(x)}`).join(', ')}}`
    : JSON.stringify(v));
  const parts = Object.entries(l).filter(([k]) => k !== 'elements').map(([k, v]) => `  "${k}": ${j(v)}`);
  const els = (l.elements ?? []).map(e => `    ${j(e)}`).join(',\n');
  return `{\n${parts.join(',\n')},\n  "elements": [\n${els}\n  ]\n}\n`;
}

// ---- drawing -------------------------------------------------------------------

/** Each element's items, {id, items, error}: an element that cannot draw
 *  (a half-edited one) draws nothing and says why, rather than stopping the rest. */
function renderEls(l, s, step) {
  return l.elements.map(el => {
    try { return { id: el.id, items: L.primitivesUnchecked({ ...l, elements: [el] }, s, step)[0][1].filter(i => i[0] !== 'slot') }; }
    catch (e) { return { id: el.id, items: [], error: e.message }; }
  });
}

function bgOf(l) { try { return L.rgb565(l.background ?? 'black'); } catch { return 0; } }

/** The panel into `canvas` at its true size; CSS scales it. */
function paint(canvas, l, s, step) {
  if (!canvas) return;
  const [w, h] = l.size;
  canvas.width = w; canvas.height = h;
  const fb = new Framebuffer(w, h);
  fb.clear(bgOf(l));
  if (l.elements.some(e => e.type === 'picture')) {          // a stored picture: on the tile, not here
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (((x >> 3) + (y >> 3)) & 1) fb.px[y * w + x] = 0x18E3;
  }
  for (const r of renderEls(l, s, step)) for (const it of r.items) fb.draw(it);
  const g = canvas.getContext('2d');
  const img = g.createImageData(w, h);
  fb.toImageData(img);
  g.putImageData(img, 0, 0);
}

function paintGrid(canvas, l, z) {
  if (!canvas) return;
  const [w, h] = l.size;
  canvas.width = w * z; canvas.height = h * z;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (!ds.grid || z < 3) return;
  g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= w; x++) { g.moveTo(x * z + .5, 0); g.lineTo(x * z + .5, h * z); }
  for (let y = 0; y <= h; y++) { g.moveTo(0, y * z + .5); g.lineTo(w * z, y * z + .5); }
  g.stroke();
}

// ---- geometry edits --------------------------------------------------------------

const canResize = (el) => Array.isArray(el.size);

function moveBy(el, dx, dy) {
  if (el.type === 'line') el.points = el.points.map(([x, y]) => [x + dx, y + dy]);
  else if (Array.isArray(el.at)) el.at = [el.at[0] + dx, el.at[1] + dy];
}

function resizeFrom(el, orig, corner, dx, dy) {
  let [x, y] = orig.at, [w, h] = orig.size;
  if (corner.includes('w')) { x += Math.min(dx, w - 1); w -= Math.min(dx, w - 1); }
  if (corner.includes('e')) w = Math.max(1, w + dx);
  if (corner.includes('n')) { y += Math.min(dy, h - 1); h -= Math.min(dy, h - 1); }
  if (corner.includes('s')) h = Math.max(1, h + dy);
  el.at = [x, y]; el.size = [w, h];
}

function hitTest(l, px, py) {
  for (let i = l.elements.length - 1; i >= 0; i--) {
    const el = l.elements[i];
    if (el.type === 'picture') continue;
    const [x, y, w, h] = L.boundsOf(el, l.size);
    if (px >= x && py >= y && px < x + w && py < y + h) return el;
  }
  return null;
}

// A new element of each type, bound to a field of the snapshot that suits it
// where there is one, so it shows something at once.
const DEFAULTS = {
  text: (W, f) => (f.str ? { type: 'text', at: [0, 0], bind: f.str, colour: 'white' } : { type: 'text', at: [0, 0], value: 'TEXT', colour: 'white' }),
  fill: () => ({ type: 'fill', at: [0, 0], size: [40, 16], colour: '#3A7BFF' }),
  rect: () => ({ type: 'rect', at: [0, 0], size: [40, 24], colour: 'white' }),
  line: () => ({ type: 'line', points: [[0, 0], [39, 0]], colour: 'white' }),
  band: (W, f) => ({ type: 'band', at: [0, 20], size: [W, 26], ...(f.state ? { bind: f.state } : {}), colour: '#3A7BFF', label: 'LABEL' }),
  bar: (W, f) => ({ type: 'bar', at: [0, 0], size: [W, 8], bind: f.num ?? 'value', max: 100, colour: '#00D050', off: '#141414' }),
  cells: (W, f) => ({ type: 'cells', at: [4, 22], size: [W - 8, 12], n: 10, gap: 2, bind: f.num ?? 'value', max: 100, colour: '#00E040', off: '#141414' }),
  digits: (W, f) => ({ type: 'digits', at: [0, 0], digit: [34, 58, 7, 6], count: 2, bind: f.num ?? 'value', colour: 'white' }),
  list: (W, f) => ({ type: 'list', at: [0, 16], rows: 4, pitch: 16, bind: f.list ?? 'items',
    row: [{ id: `${f.listId}-name`, type: 'text', at: [0, 0], bind: f.listField ?? 'name', colour: 'white' }] }),
  picture: () => ({ type: 'picture', slot: 0 }),
};

function fieldsForNew(l) {
  const s = snap(), all = leaves(s, 400);
  const f = {};
  f.str = all.find(([p, v]) => typeof v === 'string' && !/\.\d+\./.test(p))?.[0];
  f.num = all.find(([p, v]) => typeof v === 'number' && !/\.\d+\./.test(p) && !/^\d|\.\d+$/.test(p))?.[0];
  f.state = all.find(([p]) => /(^|\.)state$/.test(p) && !/\.\d+\./.test(p))?.[0];
  const arr = Object.entries(s).find(([, v]) => Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object');
  if (arr) { f.list = arr[0]; f.listField = Object.keys(arr[1][0]).find(k => typeof arr[1][0][k] === 'string'); }
  return f;
}

function addElement(type) {
  const l = lay();
  let n = 1;
  while (l.elements.some(e => e.id === `${type}${n}`)) n++;
  const f = fieldsForNew(l);
  f.listId = `${type}${n}`;
  const el = { id: `${type}${n}`, ...DEFAULTS[type](l.size[0], f) };
  if (type === 'picture') l.elements.unshift(el); else l.elements.push(el);
  ds.sel = el.id;
  changed();
}

// ---- snapshots ---------------------------------------------------------------------

/** Every leaf of a snapshot as [path, value], arrays by index, at most `most`. */
export function leaves(s, most = 120) {
  const out = [];
  const walk = (v, p) => {
    if (out.length >= most) return;
    if (v !== null && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k);
    } else out.push([p, v]);
  };
  walk(s, '');
  return out;
}

/** The field the Jump-to chips step through: the first bound path ending in `state`. */
function stateField(l) {
  const b = L.bindsOf(l).map(x => x.path).find(p => /(^|\.)state$/.test(p));
  if (b) return b;
  return leaves(snap()).map(([p]) => p).find(p => /(^|\.)state$/.test(p)) ?? null;
}

function bindingsFound(l, s) {
  const all = L.bindsOf(l);
  const missing = all.filter(b => L.resolve(s, b.path) === undefined);
  return { all, missing };
}

// ---- On tile -----------------------------------------------------------------------

const drawTiles = (l) => state.tiles.filter(t => t.draw && t.state !== 'offline' && t.pxW === l.size[0] && t.pxH === l.size[1]);

const hx = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const bboxOf = (it) => {
  if (it[0] === 'fill') return [it[1], it[2], it[1] + it[3] - 1, it[2] + it[4] - 1];
  if (it[0] === 'text') return [it[1], it[2], it[1] + it[3].length * GLYPH_W - 1, it[2] + GLYPH_H - 1];
  const xs = it[1].map(p => p[0]), ys = it[1].map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const touches = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const colourOfItem = (it) => (it[0] === 'text' ? it[4] : it[it.length - 1]);

/** Send items, gathering runs of one kind and colour into as few frames as the
 *  wire allows (§14.10: 16 rectangles or segments, 32 points a frame).
 *  `colour` overrides theirs, which is an erase: text is erased by filling its cells. */
async function sendItems(c, addr, items, colour = null) {
  let i = 0;
  while (i < items.length) {
    const it = items[i];
    const col = colour ?? colourOfItem(it);
    if (it[0] === 'text' && colour == null) {
      await c.dispDrawText(addr, hex16(it[4]), hex16(it[5]), it[1], it[2], it[3]);
      i++; continue;
    }
    if (it[0] === 'fill' || it[0] === 'text') {
      const rects = [];
      while (i < items.length && rects.length < 16 && (items[i][0] === 'fill' || (items[i][0] === 'text' && colour != null))
             && (colour ?? colourOfItem(items[i])) === col) {
        const b = bboxOf(items[i]);
        rects.push([b[0], b[1], b[2] - b[0] + 1, b[3] - b[1] + 1]);
        i++;
      }
      await c.dispDraw(addr, 'fill', hex16(col), rects.flat().map(hx).join(''));
      continue;
    }
    if (it[1].length > 2) {                             // a polyline: POLY frames of 32 points, each carrying on from the last
      const pts = it[1];
      for (let k = 0; k + 1 < pts.length; k += 31) await c.dispDraw(addr, 'poly', hex16(col), pts.slice(k, k + 32).flat().map(hx).join(''));
      i++; continue;
    }
    const segs = [];
    while (i < items.length && items[i][0] === 'poly' && items[i][1].length === 2 && (colour ?? colourOfItem(items[i])) === col && segs.length < 16) {
      segs.push(items[i][1].flat()); i++;
    }
    await c.dispDraw(addr, 'line', hex16(col), segs.flat().map(hx).join(''));
  }
}

/** Make the tile match the current render: erase what left, draw what came,
 *  and redraw whatever an erase cut through (draw.Canvas.flush's idea). */
async function pushNow() {
  const c = state.client, l = lay();
  if (!c || ds.tile == null || !l) return;
  const addr = ds.tile, bg = bgOf(l), pic = L.pictureOf(l);
  const now = renderEls(l, snap(), ds.step);
  let s = ds.sent;
  if (!s || s.addr !== addr || s.name !== cur().file || s.bg !== bg) {
    if (pic) await c.dispSlotShow(addr, pic.slot);
    else await c.dispDraw(addr, 'fill', hex16(bg), [0, 0, l.size[0], l.size[1]].map(hx).join(''));
    s = ds.sent = { addr, name: cur().file, bg, byId: new Map() };
  }
  const key = (it) => JSON.stringify(it);
  const damage = [], gone = [];
  const ids = new Set(now.map(r => r.id));
  for (const [id, items] of s.byId) {
    const keep = new Set((now.find(r => r.id === id)?.items ?? []).map(key));
    for (const it of items) if (!keep.has(key(it)) || !ids.has(id)) gone.push(it);
  }
  if (pic && gone.length) {
    const bs = gone.map(bboxOf);
    const b = [Math.min(...bs.map(x => x[0])), Math.min(...bs.map(x => x[1])), Math.max(...bs.map(x => x[2])), Math.max(...bs.map(x => x[3]))];
    await c.dispSlotRect(addr, pic.slot, b[0], b[1], b[2] - b[0] + 1, b[3] - b[1] + 1);
    damage.push(b);
  } else if (gone.length) {
    await sendItems(c, addr, gone, bg);
    damage.push(...gone.map(bboxOf));
  }
  const todo = [];
  for (const r of now) {
    const had = new Set((s.byId.get(r.id) ?? []).map(key));
    for (const it of r.items) {
      const b = bboxOf(it);
      if (!had.has(key(it)) || damage.some(d => touches(b, d))) { todo.push(it); damage.push(b); }
    }
  }
  await sendItems(c, addr, todo);
  s.byId = new Map(now.map(r => [r.id, r.items]));
}

function push() {
  if (ds.tile == null || !state.client) return;
  if (ds.pushing) { ds.again = true; return; }
  ds.pushing = true;
  (async () => {
    do {
      ds.again = false;
      try { await pushNow(); }
      catch (e) {
        ds.sent = null;                          // a frame that failed did not land: draw it all next time
        ds.tile = null;
        setStatus(`On tile stopped: ${e.message}`, 'fault');
        rerender();
      }
    } while (ds.again && ds.tile != null);
    ds.pushing = false;
  })();
}

// ---- updates ---------------------------------------------------------------------------

/** After an edit: everything that shows the layout. */
function changed() { record(); rerender(); push(); }

// ---- undo ------------------------------------------------------------------------------
// Each open layout keeps its own history as the JSON before each edit. An edit is whatever
// ends in changed(): one field, one drag, a burst of arrow-key nudges.
const UNDO_MAX = 200;

/** Start a layout's history at what it holds now, if it has none yet. */
function track(d) {
  if (d && d.last === undefined) { d.last = fmtLayout(d.lay); d.lastSel = ds.sel; d.undo = []; d.redo = []; }
}

function record() {
  const d = cur();
  if (!d) return;
  track(d);
  const now = fmtLayout(d.lay);
  if (now !== d.last) {
    d.undo.push({ text: d.last, sel: d.lastSel });
    if (d.undo.length > UNDO_MAX) d.undo.shift();
    d.redo = [];
    d.last = now;
  }
  d.lastSel = ds.sel;
}

/** Undo (or, `back` false, redo) the current layout's last edit. */
function undo(back = true) {
  const d = cur();
  if (!d) return;
  track(d);
  const from = back ? d.undo : d.redo, to = back ? d.redo : d.undo;
  const e = from.pop();
  if (!e) return setStatus(back ? 'Nothing to undo' : 'Nothing to redo');
  to.push({ text: d.last, sel: ds.sel });
  d.lay = JSON.parse(e.text);
  d.last = e.text;
  ds.sel = d.lay.elements.some(x => x.id === e.sel) ? e.sel : (d.lay.elements[0]?.id ?? null);
  d.lastSel = ds.sel;
  rerender(); push();
}

/** Remove the selected element; the next one down (or the last) is selected after. */
function removeSel() {
  const l = lay(), el = selEl();
  if (!l || !el) return;
  const i = l.elements.indexOf(el);
  l.elements.splice(i, 1);
  ds.sel = l.elements[Math.min(i, l.elements.length - 1)]?.id ?? null;
  changed();
}

/** After a snapshot step: only the panels and the data strip, so a field being typed in keeps its focus. */
function stepped() {
  const root = document.querySelector('#screen .designer');
  if (!root) return;
  root.querySelectorAll('canvas[data-panel]').forEach(cv => paint(cv, ds.set[+cv.dataset.panel].lay, snap(), ds.step));
  const strip = root.querySelector('.dz-data');
  if (strip) strip.outerHTML = dataStrip();
  const st = root.querySelector('.dz-under .dz-found');
  if (st) st.outerHTML = foundChip();
  push();
}

/** While dragging: the stage and the numbers, nothing else. */
function dragged() {
  const root = document.querySelector('#screen .designer');
  if (!root) return;
  paint(root.querySelector('canvas[data-panel]'), lay(), snap(), ds.step);
  const box = root.querySelector('.dz-sel');
  if (box) box.outerHTML = selBox();
  const el = selEl();
  if (el) {
    const [x, y, w, h] = L.boundsOf(el, lay().size);
    for (const [k, v] of Object.entries({ x, y, w, h })) { const i = root.querySelector(`[data-geo="${k}"]`); if (i) i.value = v; }
  }
  const b = root.querySelector('.dz-bounds');
  if (b) b.outerHTML = boundsChip();
}

// ---- views -----------------------------------------------------------------------------

function topBar() {
  const l = lay(), d = cur();
  const tiles = state.client ? drawTiles(l) : [];
  const onTile = ds.tile != null;
  const tileChip = !state.client
    ? (PANEL ? '<a class="chip" href="#gate">Connect the panel to draw on it</a>'
             : '<span class="chip" title="Connect a board to draw on a tile">On tile · no board</span>')
    : !tiles.length ? `<span class="chip" title="No drawing tile of ${l.size.join(' × ')} is online">On tile · none fits</span>`
    : `<button class="chip ${onTile ? 'ok' : ''} dz-ontile" aria-pressed="${onTile}"><span class="dot"></span>On tile</button>
       ${tiles.length > 1 || onTile ? `<select class="dz-tilepick" aria-label="Tile to draw on">${tiles.map(t =>
         `<option value="${t.addr}" ${t.addr === (ds.tile ?? tiles[0].addr) ? 'selected' : ''}>${esc(tileTitle(state.map, t.addr))} · ${t.type}</option>`).join('')}</select>` : ''}`;
  const feedPick = ds.feeds.length ? `<label class="dz-feed">Feed <select data-feed aria-label="Feed">${ds.feeds.map(f =>
    `<option value="${esc(f.id)}" ${f.id === ds.feed ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : '';
  return `<div class="dz-top card">
    ${feedPick}
    <details class="dz-menu">
      <summary><strong>${esc(d.file)}</strong> <span aria-hidden="true">▾</span></summary>
      <div class="dz-menu-list">
        ${ds.set.map((x, i) => `<button class="link ${i === ds.cur ? 'sel' : ''}" data-open="${i}">${esc(x.file)}${dirty(x) ? ' ·' : ''}</button>`).join('')}
        <hr>
        <label class="link dz-file">Open a .panel.json… <input type="file" accept=".json,application/json" data-openfile hidden></label>
        <button class="link" data-new>New layout</button>
      </div>
    </details>
    <span class="chip blue">${panelOf(l)} · ${l.size[0]} × ${l.size[1]} · ${esc(l.kind)}</span>
    ${tileChip}
    <span class="grow"></span>
    <div class="seg dz-views" role="group" aria-label="View">
      <button class="${ds.view === 'A' ? 'on' : ''}" data-view="A">Edit</button>
      <button class="${ds.view === 'B' ? 'on' : ''}" data-view="B">All panels</button>
    </div>
    ${dirty() ? '<span class="chip warn"><span class="dot"></span>Unsaved</span>' : ''}
    <button class="primary" data-save>Save</button>
  </div>`;
}

function elementsCol() {
  const l = lay();
  return `<aside class="dz-els card">
    <h3 class="dz-h">Elements <span class="muted">· drawn top to bottom</span></h3>
    <ol class="dz-ellist">
      ${l.elements.map((e, i) => {
        const bad = problems().some(p => p.id === e.id || p.id?.startsWith(`${e.id}.`));
        const bind = Array.isArray(e.bind) ? e.bind.join(', ') : e.bind ?? (e.value !== undefined ? `"${e.value}"` : '');
        return `<li draggable="true" data-idx="${i}" class="${e.id === ds.sel ? 'sel' : ''} ${bad ? 'bad' : ''}">
          <button class="dz-elrow" data-sel="${esc(e.id)}"><span class="dz-type">${e.type}</span><strong>${esc(e.id)}</strong>
          <span class="muted tiny dz-bind">${esc(bind)}</span></button></li>`;
      }).join('')}
    </ol>
    <div><span class="label">Add</span><div class="chips dz-add">${L.TYPES.filter(t => t !== 'picture' || !l.elements.some(e => e.type === 'picture'))
      .map(t => `<button class="chip" data-add="${t}">+ ${t}</button>`).join('')}</div></div>
  </aside>`;
}

let _problems = null;
const problems = () => (_problems ??= L.layoutProblems(lay()));

function boundsChip() {
  const ps = L.layoutProblems(lay());
  const out = ps.filter(p => p.bounds), other = ps.filter(p => !p.bounds);
  const n = lay().elements.length;
  if (!ps.length) return `<span class="dz-bounds ok">Bounds: all ${n} inside</span>`;
  const msg = [...other, ...out].map(p => p.msg).join('\n');
  return `<span class="dz-bounds bad" title="${esc(msg)}">${out.length ? `Bounds: ${out.length} outside (${esc(out.map(p => p.id).join(', '))})` : ''}${out.length && other.length ? ' · ' : ''}${other.length ? `${other.length} error${other.length > 1 ? 's' : ''}: ${esc(other[0].msg)}` : ''}</span>`;
}

function foundChip() {
  const { all, missing } = bindingsFound(lay(), snap());
  const uniq = [...new Set(missing.map(m => m.path))];
  return uniq.length
    ? `<span class="dz-found bad" title="${esc(uniq.join(', '))}">Bindings: ${all.length - missing.length} of ${all.length} found · missing ${esc(uniq.slice(0, 3).join(', '))}${uniq.length > 3 ? '…' : ''}</span>`
    : `<span class="dz-found ok">Bindings: all ${all.length} found</span>`;
}

function selBox() {
  const el = selEl(), z = ds.zoom;
  if (!el || el.type === 'picture') return '<div class="dz-sel" hidden></div>';
  const [x, y, w, h] = L.boundsOf(el, lay().size);
  const handles = canResize(el) ? ['nw', 'ne', 'sw', 'se'].map(c => `<i class="dz-h-${c}" data-handle="${c}"></i>`).join('') : '';
  return `<div class="dz-sel" style="left:${x * z}px;top:${y * z}px;width:${w * z}px;height:${h * z}px">
    <span class="dz-tag">${el.type} · ${esc(el.id)} · ${x},${y}</span>${handles}</div>`;
}

function stage() {
  const l = lay(), z = ds.zoom;
  return `<div class="dz-centre">
    <div class="dz-stage" tabindex="0" aria-label="The panel: drag an element to move it, arrow keys nudge it">
      <div class="dz-bezel">
        <div class="dz-glass" style="width:${l.size[0] * z}px;height:${l.size[1] * z}px">
          <canvas data-panel="${ds.cur}" style="width:${l.size[0] * z}px;height:${l.size[1] * z}px"></canvas>
          <canvas class="dz-grid"></canvas>
          ${selBox()}
        </div>
      </div>
    </div>
    <div class="dz-under row">
      <label class="small">Zoom <select data-zoom>${ZOOMS.map(n => `<option value="${n}" ${n === z ? 'selected' : ''}>${n}×</option>`).join('')}</select></label>
      <button class="switch link" role="switch" aria-checked="${ds.grid}" data-grid><i></i>Pixel grid</button>
      <span class="grow"></span>
      ${boundsChip()}
      ${foundChip()}
    </div>
  </div>`;
}

function allPanels() {
  return `<div class="dz-all card dark">
    ${ds.set.map((d, i) => `<button class="dz-mini ${i === ds.cur ? 'sel' : ''}" data-pick="${i}">
      <span class="dz-bezel"><canvas data-panel="${i}" style="width:${d.lay.size[0] * 2}px;height:${d.lay.size[1] * 2}px"></canvas></span>
      <span class="tiny">${esc(d.file)}${dirty(d) ? ' · unsaved' : ''}</span></button>`).join('')}
  </div>`;
}

// ---- the properties column --------------------------------------------------------------

const num = (k, v, label = k, attrs = '') => `<label class="dz-f"><span>${label}</span><input type="number" data-num="${k}" value="${v ?? ''}" ${attrs}></label>`;
const txt = (k, v, label = k, attrs = '') => `<label class="dz-f"><span>${label}</span><input type="text" data-txt="${k}" value="${esc(v ?? '')}" ${attrs}></label>`;
const hexOf = (c) => { try { const h = L.rgbHex(c); return h === 'off' ? '000000' : h; } catch { return '000000'; } };

function swatch(path, c, placeholder = '#RRGGBB or a name') {
  return `<span class="dz-colour"><input type="color" data-colour="${esc(path)}" value="#${hexOf(c ?? 'black').toLowerCase()}" aria-label="Colour">
    <input type="text" class="dz-hex" data-colourtext="${esc(path)}" value="${esc(typeof c === 'string' ? c : '')}" placeholder="${esc(placeholder)}"></span>`;
}

function sampleOf(v) {
  const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v);
  return s.length > 22 ? `${s.slice(0, 21)}…` : s;
}

function bindField(el) {
  const multi = Array.isArray(el.bind);
  const bound = new Set(multi ? el.bind : [el.bind]);
  const fields = leaves(snap());
  return `<div class="dz-f wide"><span>bind</span>
    <input type="text" data-bind value="${esc(multi ? el.bind.join(', ') : el.bind ?? '')}" placeholder="agent.name (or a, b for a printf)" list="dz-fields">
    <datalist id="dz-fields">${fields.map(([p]) => `<option value="${esc(p)}">`).join('')}</datalist>
    <div class="dz-fields">${fields.map(([p, v]) => `<button class="${bound.has(p) ? 'on' : ''}" data-bindto="${esc(p)}"><span>${esc(p)}</span><span class="muted">${esc(sampleOf(v))}</span></button>`).join('')}</div>
  </div>`;
}

// A text's words come from one of: plain, a `format`, a printf `fmt`, a `label` map.
function formatField(el) {
  const mode = 'fmt' in el ? '%' : L.isRule(el.label) ? 'label' : el.format ?? '';
  return `<label class="dz-f"><span>format</span><select data-format>
      <option value="">plain</option>${L.FORMATS.map(f => `<option ${f === mode ? 'selected' : ''}>${f}</option>`).join('')}
      <option value="%" ${mode === '%' ? 'selected' : ''}>printf (fmt)</option>
      <option value="label" ${mode === 'label' ? 'selected' : ''}>label by value</option></select></label>
    ${mode === '%' ? txt('fmt', el.fmt, 'fmt', 'placeholder="%dk of %s"') : ''}`;
}

function colourEditor(el, key = 'colour') {
  const c = el[key];
  const kind = L.isRule(c) ? ('thresholds' in c ? 'thresholds' : 'map') : 'fixed';
  const tab = ds.ruleTab && ds.ruleTab.id === el.id && ds.ruleTab.key === key ? ds.ruleTab.tab : kind;
  const tabs = `<div class="seg tabs dz-tabs">${[['map', 'By value'], ['thresholds', 'By threshold'], ['fixed', 'Fixed']]
    .map(([k, n]) => `<button class="${tab === k ? 'on' : ''}" data-ruletab="${k}" data-key="${key}">${n}</button>`).join('')}</div>`;
  let body = '';
  if (tab === 'fixed') body = swatch(key, typeof c === 'string' ? c : 'white');
  else if (tab === 'map') {
    const rule = kind === 'map' ? c : { map: el.bind && !Array.isArray(el.bind) ? el.bind : '' };
    const labels = el.type === 'band' && L.isRule(el.label) ? el.label : null;
    const keys = Object.keys(rule).filter(k => k !== 'map' && k !== 'else' && k !== 'bind');
    const v = L.resolve(snap(), rule.map || el.bind);
    body = `${txt('rule.map', rule.map, 'field', `data-key="${key}" placeholder="(its own bind)"`)}
      <div class="dz-rules">${keys.map(k => `<div class="dz-rule ${String(v) === k ? 'now' : ''}">
        <input type="text" class="dz-key" data-rulekey="${esc(k)}" data-key="${key}" value="${esc(k)}" aria-label="Value">
        <span aria-hidden="true">→</span>${swatch(`${key}.${k}`, rule[k])}
        ${labels ? `<input type="text" class="dz-lab" data-label="${esc(k)}" value="${esc(labels[k] ?? '')}" placeholder="label" aria-label="Label">` : ''}
        <button class="link" data-ruledel="${esc(k)}" data-key="${key}" aria-label="Remove">×</button></div>`).join('')}
        <div class="dz-rule ${v !== undefined && !keys.includes(String(v)) ? 'now' : ''}"><span class="dz-key muted">else</span><span aria-hidden="true">→</span>${swatch(`${key}.else`, rule.else, 'nothing')}
        ${labels ? `<input type="text" class="dz-lab" data-label="else" value="${esc(labels.else ?? '')}" placeholder="label" aria-label="Label">` : ''}</div>
      </div>
      <button class="link" data-ruleadd data-key="${key}">+ a value</button>`;
  } else {
    const rule = kind === 'thresholds' ? c : { thresholds: [[0, '#00E040'], [60, 'yellow'], [80, 'red']] };
    const steps = rule.thresholds;
    const field = rule.bind ?? el.bind;
    const v = Number(L.resolve(snap(), Array.isArray(field) ? field[0] : field));
    const top = Math.max(el.max ?? 0, ...steps.map(s => s[0] * 1.25), 1);
    const pct = (x) => Math.max(0, Math.min(100, 100 * x / top));
    const grad = steps.map((s, i) => `#${hexOf(s[1])} ${pct(s[0])}% ${pct(steps[i + 1]?.[0] ?? top)}%`).join(', ');
    body = `<div class="dz-grad" style="background:linear-gradient(90deg, ${grad})">
        ${steps.map(s => `<i style="left:${pct(s[0])}%" title="${s[0]}"></i>`).join('')}
        ${Number.isFinite(v) ? `<b style="left:${pct(v)}%" title="now ${v}"></b>` : ''}</div>
      <div class="dz-rules">${steps.map((s, i) => `<div class="dz-rule ${Number.isFinite(v) && v >= s[0] && !(steps[i + 1] && v >= steps[i + 1][0]) ? 'now' : ''}">
        <span class="muted">from</span><input type="number" class="dz-key" data-stepfrom="${i}" data-key="${key}" value="${s[0]}" aria-label="From">
        <span aria-hidden="true">→</span>${swatch(`${key}.thresholds.${i}`, s[1])}
        <button class="link" data-stepdel="${i}" data-key="${key}" aria-label="Remove">×</button></div>`).join('')}</div>
      <button class="link" data-stepadd data-key="${key}">+ a step</button>`;
  }
  return `<div class="dz-f wide"><span>${key}</span>${tabs}<div class="dz-colourbody">${body}</div></div>`;
}

function propsCol() {
  const el = selEl(), l = lay();
  if (!el) return `<aside class="dz-props card"><h3 class="dz-h">Properties</h3><p class="muted small">Select an element on the panel or in the list.</p>
    <div class="dz-grid2">${txt('lay.name', l.name, 'layout name')}<label class="dz-f"><span>background</span>${swatch('lay.background', l.background ?? 'black')}</label></div></aside>`;
  const [x, y, w, h] = L.boundsOf(el, l.size);
  const t = el.type;
  const mine = problems().filter(p => p.id === el.id || (t === 'list' && el.row?.some(r => r.id === p.id)));
  const ax = Array.isArray(el.at) ? el.at[0] : x;
  const geo = t === 'picture' ? '' : `<div class="dz-grid4">
      ${num('x', t === 'text' ? ax : x, t === 'text' && el.align && el.align !== 'left' ? `x (${el.align === 'right' ? 'right edge' : 'centre'})` : 'x', 'data-geo="x"')}${num('y', y, 'y', 'data-geo="y"')}
      ${num('w', w, 'w', `data-geo="w" ${canResize(el) || t === 'list' ? '' : 'disabled'}`)}${num('h', h, 'h', `data-geo="h" ${canResize(el) ? '' : 'disabled'}`)}</div>`;
  const parts = [];
  if (t === 'line') parts.push(txt('points', el.points.map(p => p.join(',')).join(' '), 'points'));
  if (t === 'text' && !('bind' in el)) parts.push(txt('value', el.value, 'value'));
  if (['text', 'band', 'bar', 'cells', 'digits', 'list'].includes(t) && !(t === 'text' && 'value' in el && !('bind' in el))) parts.push(bindField(el));
  if (t === 'text') {
    parts.push(`<div class="dz-grid2">${formatField(el)}
      <label class="dz-f"><span>align</span><select data-align>${L.ALIGNS.map(a => `<option ${a === (el.align ?? 'left') ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      ${num('max', el.max, 'max chars')}${txt('prefix', el.prefix, 'prefix')}${txt('suffix', el.suffix, 'suffix')}</div>
      <div class="row"><label class="check small"><input type="checkbox" data-scroll ${el.scroll ? 'checked' : ''}> scroll when longer</label>
      <button class="link small" data-valuemode>${'bind' in el ? 'Fixed words instead' : 'Bind to a field instead'}</button></div>`);
  }
  if (t === 'band') parts.push(`${L.isRule(el.label) ? '' : txt('label', el.label, 'label')}
    <button class="link small" data-labelmap>${L.isRule(el.label) ? 'One fixed label' : 'Label by value'}</button>`);
  if (t === 'bar' || t === 'cells') parts.push(`<div class="dz-grid2">${num('max', el.max, 'max')}${t === 'cells' ? num('n', el.n, 'cells') + num('gap', el.gap, 'gap') : ''}</div>`);
  if (t === 'digits') parts.push(`<div class="dz-grid4">${el.digit.map((v, i) => num(`digit.${i}`, v, ['w', 'h', 'stroke', 'gap'][i])).join('')}</div>
    <div class="dz-grid2">${num('count', el.count, 'count')}${txt('suffix', el.suffix, 'suffix')}</div>`);
  if (t === 'list') parts.push(`<div class="dz-grid2">${num('rows', el.rows, 'rows')}${num('pitch', el.pitch, 'pitch')}
    ${txt('highlight.bind', el.highlight?.bind, 'highlight index field')}<label class="dz-f"><span>highlight</span>${swatch('highlight.colour', el.highlight?.colour ?? '#1C2A44')}</label></div>
    <p class="tiny muted">Its row (${el.row.length} element${el.row.length === 1 ? '' : 's'}: ${esc(el.row.map(r => r.id).join(', '))}) is edited in the file for now; paths in it are relative to an item.</p>`);
  if (t === 'picture') parts.push(`${num('slot', el.slot, 'slot')}<p class="tiny muted">A stored picture (§14.9) under the drawing. The preview shows a checker where it goes.</p>`);
  if (t !== 'picture' && t !== 'list') parts.push(colourEditor(el));
  if (t === 'text' && L.isRule(el.label)) parts.push(labelEditor(el));
  if (t === 'band') parts.push(`<label class="dz-f"><span>ink</span>${swatch('ink', typeof el.ink === 'string' ? el.ink : 'black')}</label>`);
  if (t === 'bar' || t === 'cells') parts.push(`<label class="dz-f"><span>off</span>${swatch('off', typeof el.off === 'string' ? el.off : l.background ?? 'black')}</label>`);
  if (t === 'text') parts.push(`<label class="dz-f"><span>paper</span>${swatch('paper', typeof el.paper === 'string' ? el.paper : l.background ?? 'black')}</label>`);
  return `<aside class="dz-props card">
    <h3 class="dz-h">Properties</h3>
    ${mine.map(p => `<p class="dz-err small">${esc(p.msg)}</p>`).join('')}
    <div class="dz-grid2">${txt('id', el.id, 'id')}<label class="dz-f"><span>type</span><input type="text" value="${t}" disabled></label></div>
    ${geo}
    ${parts.join('')}
    <div class="row"><button class="link" data-dup>Duplicate</button><button class="link dz-danger" data-del>Remove</button></div>
  </aside>`;
}

/** A text's label map on its own: value -> words. */
function labelEditor(el) {
  const r = el.label, keys = Object.keys(r).filter(k => k !== 'map' && k !== 'else');
  return `<div class="dz-f wide"><span>label</span>${txt('label.map', r.map, 'field', 'placeholder="(its own bind)"')}
    <div class="dz-rules">${keys.map(k => `<div class="dz-rule"><span class="dz-key">${esc(k)}</span><span aria-hidden="true">→</span>
      <input type="text" class="dz-lab" data-label="${esc(k)}" value="${esc(r[k])}" aria-label="Words for ${esc(k)}"></div>`).join('')}
      <div class="dz-rule"><span class="dz-key muted">else</span><span aria-hidden="true">→</span>
      <input type="text" class="dz-lab" data-label="else" value="${esc(r.else ?? '')}" placeholder="(nothing)" aria-label="Words otherwise"></div></div>
    <p class="tiny muted">Values come from the colour rule; add one there.</p></div>`;
}

function dataStrip() {
  const n = ds.snaps.length, s = snap();
  const field = stateField(lay());
  const values = field ? [...new Set(ds.snaps.map(x => L.resolve(x, field)).filter(v => v !== undefined).map(String))] : [];
  const nowV = field ? String(L.resolve(s, field)) : null;
  let line = '';
  try { line = JSON.stringify(s); } catch { line = ''; }
  return `<div class="dz-data card">
    <div class="row">
      <label class="small">Snapshots <select data-snapfile><option>${esc(ds.snapFile || '(none)')}</option></select></label>
      <label class="link dz-file small">Open a file… <input type="file" accept=".jsonl,.json,.ndjson" data-snapopen hidden></label>
      <span class="dz-step">
        <button data-prev aria-label="Previous snapshot" ${n ? '' : 'disabled'}>◀</button>
        <span class="small">snapshot ${n ? ds.si + 1 : 0} / ${n}</span>
        <button data-next aria-label="Next snapshot" ${n ? '' : 'disabled'}>▶</button>
        <button data-play ${n > 1 ? '' : 'disabled'}>${ds.timer ? 'Pause' : `Play · ${HZ} Hz`}</button>
      </span>
      ${values.length > 1 ? `<span class="chips"><span class="muted small">Jump to</span>${values.slice(0, 12).map(v =>
        `<button class="chip ${v === nowV ? 'blue' : ''}" data-jump="${esc(v)}">${esc(v)}</button>`).join('')}</span>` : ''}
    </div>
    <code class="dz-json" title="${esc(line)}">${esc(line)}</code>
  </div>`;
}

// ---- the screen ---------------------------------------------------------------------------

export function render(root) {
  if (!ds.set.length) {
    root.innerHTML = '<section class="designer"><p class="muted">Opening the layouts…</p></section>';
    loadDefaults();
    return;
  }
  _problems = null;
  if (!selEl()) ds.sel = lay().elements[0]?.id ?? null;
  track(cur());
  const nav = state.client && !PANEL ? extrasNav('designer') : '';
  root.innerHTML = `${nav}<section class="designer view-${ds.view}">
    ${ds.loadErr ? `<p class="notice small">${esc(ds.loadErr)}</p>` : ''}
    ${topBar()}
    ${ds.view === 'A' ? `<div class="dz-cols">${elementsCol()}${stage()}${propsCol()}</div>` : allPanels()}
    ${dataStrip()}
  </section>`;
  root.querySelectorAll('canvas[data-panel]').forEach(cv => paint(cv, ds.set[+cv.dataset.panel].lay, snap(), ds.step));
  paintGrid(root.querySelector('.dz-grid'), lay(), ds.zoom);
  const list = root.querySelector('.dz-fields'), on = list?.querySelector('.on');
  if (on) list.scrollTop = on.offsetTop - list.offsetTop - 28;      // the bound field in view, not the page moved
  wire(root.querySelector('.designer'));
}

export function leave() { stopPlay(); }

function stopPlay() { if (ds.timer) { clearInterval(ds.timer); ds.timer = null; } }

function goSnap(i) {
  const n = ds.snaps.length;
  if (!n) return;
  ds.si = ((i % n) + n) % n;
  ds.step++;
  stepped();
}

function download(name, text) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function save() {
  const d = cur(), text = fmtLayout(d.lay);
  const errs = L.layoutErrors(d.lay);
  try {
    if (window.showSaveFilePicker) {
      const h = d.handle ?? await window.showSaveFilePicker({ suggestedName: d.file, types: [{ description: 'Panel layout', accept: { 'application/json': ['.json'] } }] });
      const w = await h.createWritable(); await w.write(text); await w.close();
      d.handle = h; d.file = h.name;
    } else download(d.file, text);
    d.saved = text;
    setStatus(errs.length ? `Saved ${d.file}, but a script will refuse it: ${errs[0]}` : `Saved ${d.file}`, errs.length ? 'fault' : '');
  } catch (e) {
    if (e.name !== 'AbortError') setStatus(`Not saved: ${e.message}`, 'fault');
  }
  rerender();
}

function readFile(input, fn) {
  const f = input.files?.[0];
  if (!f) return;
  f.text().then(t => fn(f.name, t)).catch(e => { setStatus(`Could not read ${f.name}: ${e.message}`, 'fault'); rerender(); });
}

const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);

/** Set a dotted property path on an object, making objects on the way. */
function setPath(o, path, v) {
  const ks = path.split('.');
  if (ks.some(k => BAD_KEY.has(k))) return;
  let x = o;
  for (const k of ks.slice(0, -1)) {
    if (!Object.prototype.hasOwnProperty.call(x, k) || typeof x[k] !== 'object' || x[k] === null) x[k] = {};
    x = x[k];
  }
  if (v === undefined) delete x[ks[ks.length - 1]]; else x[ks[ks.length - 1]] = v;
}
const getPath = (o, path) => path.split('.').reduce((x, k) => (BAD_KEY.has(k) ? undefined : x?.[k]), o);

function setColour(path, value) {
  const el = selEl();
  if (path.startsWith('lay.')) {
    const k = path.slice(4);
    if (!BAD_KEY.has(k)) lay()[k] = value;
    return;
  }
  const [key, ...rest] = path.split('.');
  if (BAD_KEY.has(key)) return;
  if (!rest.length) { el[key] = value; return; }
  if (rest[0] === 'thresholds') { el[key].thresholds[+rest[1]][1] = value; return; }
  setPath(el, path, value);
}

function wire(root) {
  if (!root) return;
  const l = lay();

  root.onclick = (e) => {
    const b = e.target.closest('button, [data-pick]');
    if (!b) return;
    const d = b.dataset, el = selEl();
    if (d.sel !== undefined) { ds.sel = d.sel; ds.ruleTab = null; rerender(); }
    else if (d.add) addElement(d.add);
    else if (d.view) { ds.view = d.view; rerender(); }
    else if (d.pick !== undefined) { ds.cur = +d.pick; ds.view = 'A'; ds.sel = null; ds.sent = null; rerender(); push(); }
    else if (d.open !== undefined) { ds.cur = +d.open; ds.sel = null; ds.sent = null; rerender(); push(); }
    else if (b.hasAttribute('data-new')) {
      const n = blankLayout(); ds.set.push({ file: 'untitled.panel.json', lay: n, saved: '' }); ds.cur = ds.set.length - 1; ds.sel = null; rerender();
    }
    else if (b.hasAttribute('data-save')) save();
    else if (b.hasAttribute('data-grid')) { ds.grid = !ds.grid; rerender(); }
    else if (b.hasAttribute('data-prev')) goSnap(ds.si - 1);
    else if (b.hasAttribute('data-next')) goSnap(ds.si + 1);
    else if (b.hasAttribute('data-play')) {
      if (ds.timer) stopPlay(); else ds.timer = setInterval(() => goSnap(ds.si + 1), 1000 / HZ);
      const p = root.querySelector('[data-play]'); if (p) p.textContent = ds.timer ? 'Pause' : `Play · ${HZ} Hz`;
    }
    else if (d.jump !== undefined) {
      const f = stateField(l), n = ds.snaps.length;
      for (let k = 1; k <= n; k++) {
        const i = (ds.si + k) % n;
        if (String(L.resolve(ds.snaps[i], f)) === d.jump) { goSnap(i); break; }
      }
    }
    else if (b.classList.contains('dz-ontile')) {
      if (ds.tile != null) { ds.tile = null; ds.sent = null; }
      else { ds.tile = +(root.querySelector('.dz-tilepick')?.value ?? drawTiles(l)[0]?.addr); ds.sent = null; push(); }
      rerender();
    }
    else if (d.bindto !== undefined && el) { el.bind = d.bindto; changed(); }
    else if (d.ruletab && el) {
      const key = d.key, c = el[key];
      if (d.ruletab === 'fixed') el[key] = L.isRule(c) ? (c.else ?? Object.values(c).find(v => typeof v === 'string' && v.startsWith('#')) ?? 'white') : c;
      else if (d.ruletab === 'map' && !(L.isRule(c) && !('thresholds' in c)))
        el[key] = { map: '', else: typeof c === 'string' ? c : '#9A9A9A' };
      else if (d.ruletab === 'thresholds' && !(L.isRule(c) && 'thresholds' in c))
        el[key] = { thresholds: [[0, '#00E040'], [60, 'yellow'], [80, 'red']] };
      ds.ruleTab = null;
      changed();
    }
    else if (b.hasAttribute('data-ruleadd') && el) {
      const r = el[d.key];
      let k = 'value', n = 1;
      const s = String(L.resolve(snap(), r.map || el.bind) ?? '');
      if (s && !(s in r)) k = s; else { while (`${k}${n}` in r) n++; k = `${k}${n}`; }
      const { else: other, ...rest } = r;
      el[d.key] = { ...rest, [k]: '#FFFFFF', ...(other !== undefined ? { else: other } : {}) };
      if (L.isRule(el.label) && !(k in el.label)) {
        const { else: o2, ...r2 } = el.label;
        el.label = { ...r2, [k]: k.toUpperCase(), ...(o2 !== undefined ? { else: o2 } : {}) };
      }
      changed();
    }
    else if (d.ruledel !== undefined && el) { delete el[d.key][d.ruledel]; if (L.isRule(el.label)) delete el.label[d.ruledel]; changed(); }
    else if (b.hasAttribute('data-stepadd') && el) {
      const st = el[d.key].thresholds, last = st[st.length - 1];
      st.push([last ? last[0] + 10 : 0, last ? last[1] : 'white']); changed();
    }
    else if (d.stepdel !== undefined && el) { el[d.key].thresholds.splice(+d.stepdel, 1); changed(); }
    else if (b.hasAttribute('data-labelmap') && el) {
      if (L.isRule(el.label)) el.label = el.label.else ?? Object.values(el.label).find(v => typeof v === 'string') ?? '';
      else {
        el.label = { map: L.isRule(el.colour) && 'map' in el.colour ? el.colour.map : '' };
        if (L.isRule(el.colour) && 'map' in el.colour) for (const k of Object.keys(el.colour)) if (k !== 'map' && k !== 'else') el.label[k] = k.toUpperCase();
        else { const v = L.resolve(snap(), el.bind ?? ''); if (v !== undefined) el.label[String(v)] = String(v).toUpperCase(); }
      }
      changed();
    }
    else if (b.hasAttribute('data-valuemode') && el) {
      if ('bind' in el) { el.value = String(L.resolve(snap(), Array.isArray(el.bind) ? el.bind[0] : el.bind) ?? 'TEXT'); delete el.bind; delete el.fmt; }
      else { el.bind = fieldsForNew(l).str ?? 'value'; delete el.value; }
      changed();
    }
    else if (b.hasAttribute('data-dup') && el) {
      const c = structuredClone(el);
      let n = 2; while (l.elements.some(x => x.id === `${el.id}${n}`)) n++;
      c.id = `${el.id}${n}`; moveBy(c, 4, 4);
      l.elements.splice(l.elements.indexOf(el) + 1, 0, c); ds.sel = c.id; changed();
    }
    else if (b.hasAttribute('data-del') && el) removeSel();
  };

  root.onchange = (e) => {
    const i = e.target, d = i.dataset, el = selEl();
    if (d.openfile !== undefined) return readFile(i, (name, text) => {
      let n;
      try { n = JSON.parse(text); } catch (err) { setStatus(`${name} is not JSON: ${err.message}`, 'fault'); return rerender(); }
      const hard = L.layoutProblems(n).filter(p => !p.bounds);
      if (hard.length) { setStatus(`${name} is not a layout: ${hard[0].msg}`, 'fault'); return rerender(); }
      ds.set.push({ file: name, lay: n, saved: fmtLayout(n) }); ds.cur = ds.set.length - 1; ds.sel = null; ds.sent = null;
      setStatus(`Opened ${name}`); changed();
    });
    if (d.snapopen !== undefined) return readFile(i, (name, text) => {
      try { ds.snaps = parseSnapshots(text); ds.snapFile = name; ds.si = 0; setStatus(`${ds.snaps.length} snapshots from ${name}`); }
      catch (err) { setStatus(`${name}: not JSON lines: ${err.message}`, 'fault'); }
      changed();
    });
    if (d.feed !== undefined) return openFeed(i.value);
    if (d.zoom) { ds.zoom = +i.value; return rerender(); }
    if (i.classList.contains('dz-tilepick')) { ds.tile = ds.tile != null ? +i.value : null; ds.sent = null; return changed(); }
    if (d.colour) { setColour(d.colour, i.value.toUpperCase()); return changed(); }
    if (d.colourtext) {
      const v = i.value.trim();
      if (!v && d.colourtext.endsWith('.else') && el) { delete el[d.colourtext.split('.')[0]].else; return changed(); }
      try { L.rgbHex(v); } catch { setStatus(`Not a colour: ${v}`, 'fault'); return rerender(); }
      setColour(d.colourtext, v); return changed();
    }
    if (d.txt === 'lay.name') { lay().name = i.value; return changed(); }
    if (!el) return;
    if (d.geo) {
      const v = Math.round(+i.value);
      const [x, y, w, h] = L.boundsOf(el, l.size);
      if (d.geo === 'x') { if (el.type === 'text') el.at = [v, el.at[1]]; else moveBy(el, v - x, 0); }
      else if (d.geo === 'y') moveBy(el, 0, v - y);
      else if (d.geo === 'w') { if (canResize(el)) el.size = [Math.max(1, v), h]; else if (el.type === 'list') el.width = Math.max(1, v); }
      else if (d.geo === 'h' && canResize(el)) el.size = [w, Math.max(1, v)];
      return changed();
    }
    if (d.num) { setPath(el, d.num, i.value === '' ? undefined : +i.value); return changed(); }
    if (d.txt === 'id') {
      const v = i.value.trim();
      if (!v || l.elements.some(x => x !== el && x.id === v)) { setStatus(v ? `"${v}" is already an id` : 'An element needs an id', 'fault'); return rerender(); }
      el.id = v; ds.sel = v; return changed();
    }
    if (d.txt === 'points') {
      const pts = i.value.trim().split(/\s+/).map(p => p.split(',').map(Number));
      if (pts.length < 2 || pts.some(p => p.length !== 2 || p.some(n => !Number.isInteger(n)))) { setStatus('Points are x,y x,y …', 'fault'); return rerender(); }
      el.points = pts; return changed();
    }
    if (d.txt === 'rule.map') { el[d.key].map = i.value.trim(); return changed(); }
    if (d.txt === 'label.map') { el.label.map = i.value.trim(); return changed(); }
    if (d.txt === 'highlight.bind') {
      const v = i.value.trim();
      if (v) el.highlight = { bind: v, colour: el.highlight?.colour ?? '#1C2A44' }; else delete el.highlight;
      return changed();
    }
    if (d.txt) { setPath(el, d.txt, i.value === '' ? undefined : i.value); return changed(); }
    if (d.bind !== undefined) {
      const parts = i.value.split(',').map(s => s.trim()).filter(Boolean);
      el.bind = parts.length > 1 ? parts : parts[0] ?? '';
      if (el.bind === '') delete el.bind;
      return changed();
    }
    if (d.format !== undefined) {
      const v = i.value;
      delete el.format;
      if (v !== '%') delete el.fmt;
      if (v !== 'label' && L.isRule(el.label)) delete el.label;
      if (v === '%') el.fmt ??= Array.isArray(el.bind) ? el.bind.map(() => '%s').join(' ') : '%s';
      else if (v === 'label') {
        el.label = { map: '' };
        const c = el.colour;
        if (L.isRule(c) && 'map' in c) for (const k of Object.keys(c)) if (k !== 'map' && k !== 'else') el.label[k] = k.toUpperCase();
        const now = L.resolve(snap(), el.bind ?? '');
        if (now !== undefined && !(String(now) in el.label)) el.label[String(now)] = String(now).toUpperCase();
      } else if (v) el.format = v;
      return changed();
    }
    if (d.align !== undefined) { if (i.value === 'left') delete el.align; else el.align = i.value; return changed(); }
    if (d.scroll !== undefined) { if (i.checked) el.scroll = true; else delete el.scroll; return changed(); }
    if (d.rulekey !== undefined) {
      const r = el[d.key], k = i.value.trim();
      if (!k || k in r) return rerender();
      const rebuilt = {};
      for (const [a, b] of Object.entries(r)) rebuilt[a === d.rulekey ? k : a] = b;
      el[d.key] = rebuilt;
      if (L.isRule(el.label) && d.rulekey in el.label) { el.label[k] = el.label[d.rulekey]; delete el.label[d.rulekey]; }
      return changed();
    }
    if (d.label !== undefined) {
      if (!L.isRule(el.label)) el.label = { map: '' };
      if (d.label === 'else' && i.value === '') delete el.label.else; else el.label[d.label] = i.value;
      return changed();
    }
    if (d.stepfrom !== undefined) {
      el[d.key].thresholds[+d.stepfrom][0] = +i.value;
      el[d.key].thresholds.sort((a, b) => a[0] - b[0]);
      return changed();
    }
  };

  // drag to reorder the element list
  const list = root.querySelector('.dz-ellist');
  if (list) {
    let from = null;
    list.ondragstart = (e) => { from = +e.target.closest('li').dataset.idx; e.dataTransfer.effectAllowed = 'move'; };
    list.ondragover = (e) => { e.preventDefault(); };
    list.ondrop = (e) => {
      e.preventDefault();
      const li = e.target.closest('li');
      if (from == null || !li) return;
      const to = +li.dataset.idx;
      const [m] = l.elements.splice(from, 1);
      l.elements.splice(to, 0, m);
      from = null; changed();
    };
  }

  // drag on the stage to move, handles to resize
  const glass = root.querySelector('.dz-glass');
  if (glass) {
    glass.onpointerdown = (e) => {
      const z = ds.zoom, r = glass.getBoundingClientRect();
      const px = Math.floor((e.clientX - r.left) / z), py = Math.floor((e.clientY - r.top) / z);
      const handle = e.target.dataset?.handle;
      let el = handle ? selEl() : hitTest(l, px, py);
      if (!el) { if (ds.sel) { ds.sel = null; rerender(); } return; }
      if (el.id !== ds.sel) { ds.sel = el.id; ds.ruleTab = null; rerender(); }
      const g = root.isConnected ? root : document.querySelector('#screen .designer');
      const target = g.querySelector('.dz-glass');
      const orig = structuredClone(el);
      const x0 = e.clientX, y0 = e.clientY;
      let moved = false;
      target.setPointerCapture?.(e.pointerId);
      const move = (m) => {
        const dx = Math.round((m.clientX - x0) / z), dy = Math.round((m.clientY - y0) / z);
        if (!dx && !dy && !moved) return;
        moved = true;
        const now = selEl();
        if (handle) resizeFrom(now, orig, handle, dx, dy);
        else { Object.assign(now, structuredClone(orig)); moveBy(now, dx, dy); }
        dragged();
      };
      const up = () => {
        target.removeEventListener('pointermove', move);
        target.removeEventListener('pointerup', up);
        target.removeEventListener('pointercancel', up);
        if (moved) changed();
      };
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', up);
      target.addEventListener('pointercancel', up);
      e.preventDefault();
    };
  }
}

// Arrow keys nudge the selected element a pixel (ten with Shift), Delete or Backspace removes
// it, Cmd/Ctrl-Z undoes and Shift-Cmd/Ctrl-Z (or Ctrl-Y) redoes, unless a field has the keys.
document.addEventListener('keydown', (e) => {
  if (!document.querySelector('#screen .designer')) return;
  if (e.target.closest?.('input, select, textarea, [contenteditable]')) return;
  const mod = e.metaKey || e.ctrlKey, k0 = e.key.toLowerCase();
  if (mod && (k0 === 'z' || k0 === 'y')) {
    e.preventDefault();
    if (nudgeT) { clearTimeout(nudgeT); nudgeT = null; changed(); }   // a pending nudge is an edit of its own
    return undo(k0 === 'z' && !e.shiftKey);
  }
  if (ds.view !== 'A' || !selEl()) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) { e.preventDefault(); return removeSel(); }
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  const k = e.shiftKey ? 10 : 1;
  moveBy(selEl(), d[0] * k, d[1] * k);
  dragged();
  clearTimeout(nudgeT);
  nudgeT = setTimeout(() => { nudgeT = null; changed(); }, 250);
});
let nudgeT = null;
