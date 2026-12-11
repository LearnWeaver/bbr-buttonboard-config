// Extras · Pictures: the slots of a disp2 or screenkey1 (PROTOCOL.md §14.9).
// The slots are checked as the screen opens; adding a picture previews what
// the panel will actually draw, and storing it shows its progress. Pictures
// live on the tile, so none of this waits for Save.
import { state, setStatus, render as rerender } from '../app.js';
import { pictureTiles, isColourPanel, codesShowing, firstEmpty, slotWords } from '../extras.js';
import { encodeRgb565, paintRgb565, ditherTo1bpp, paint1bpp, attrByte, slotChunks, slotCrc } from '../../src/dispattr.js';
import { geom } from '../../src/tilegeom.js';
import { esc } from '../ui.js';
import { tileTitle } from '../model.js';
import { extrasNav } from './extrasnav.js';
import { thumbs, infoOf, isChecked, checkSlots as check } from './slotcache.js';

let addr = 0, sel = 0, mode = 'slot', busy = '';
let pic = null;               // the picture being added: {source, name, fit, fmt, words, ink, bg}
let checking = false;

export function enter() { mode = 'slot'; }

const tile = () => state.tiles.find(t => t.addr === addr);

async function checkSlots(t) {
  if (checking) return;
  checking = true;
  try {
    await check(t, (n) => { busy = `Checking the tile's pictures… ${n} of ${t.slots}`; if (n % 4 === 0) rerender(); });
  } catch (e) {
    setStatus(e.message === 'args' ? `Tile ${t.addr} cannot list its pictures: update its firmware from Your board's Firmware page` : `Checking pictures: ${e.message}`, 'fault');
  }
  busy = '';
  checking = false;
  rerender();
}

// ---- the picture being added -------------------------------------------------

/** A picture made from words: the panel's size, centred, as large as fits. */
function wordsCanvas(t, words, ink, bg) {
  const c = document.createElement('canvas');
  c.width = t.pxW; c.height = t.pxH;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = c.height * 0.6;
  do { g.font = `700 ${size}px system-ui, sans-serif`; size -= 2; } while (g.measureText(words).width > c.width * 0.9 && size > 8);
  g.fillText(words, c.width / 2, c.height / 2);
  return c;
}

function encode(t) {
  const source = pic.words != null ? wordsCanvas(t, pic.words || ' ', pic.ink, pic.bg) : pic.source;
  if (!source) return null;
  const contain = pic.fit === 'fit';
  if (pic.fmt === 'rgb565') return { fmt: 'rgb565', attr: 0, bytes: encodeRgb565(source, t.pxW, t.pxH, { contain, paper: 'black' }) };
  return { fmt: '1bpp', attr: attrByte({ ink: 'white', paper: 'black' }), bytes: ditherTo1bpp(source, t.pxW, t.pxH, { contain }) };
}

function paint(canvas, t, e) {
  if (!canvas || !e) return;
  if (e.fmt === 'rgb565') paintRgb565(canvas, e.bytes, t.pxW, t.pxH);
  else paint1bpp(canvas, e.bytes, t.pxW, t.pxH, e.attr);
}

// ---- views -----------------------------------------------------------------------

function slotGrid(t) {
  const m = infoOf(t.addr);
  return `<div class="slots">${Array.from({ length: t.slots }, (_, n) => {
    const i = m.get(n), th = thumbs.get(`${t.addr}:${n}`), codes = codesShowing(state.map, t.addr, n);
    return `<button class="slot ${n === sel && mode === 'slot' ? 'sel' : ''} ${i?.empty ? 'empty' : ''}" data-slot="${n}"
      aria-label="Slot ${n}, ${esc(slotWords(i))}">
      ${th ? `<img src="${th}" alt="">` : i && !i.empty ? `<span class="fmt">${i.fmt === 'rgb565' ? 'colour' : '2-col'}</span>` : ''}
      <span class="n">${n}</span>${codes.length ? `<span class="code">code ${codes.join(', ')}</span>` : ''}</button>`;
  }).join('')}</div>`;
}

function slotPanel(t) {
  const i = infoOf(t.addr).get(sel), th = thumbs.get(`${t.addr}:${sel}`), codes = codesShowing(state.map, t.addr, sel);
  if (!i || i.empty) return `
    <h2>Slot ${sel} is ${i ? 'empty' : 'not checked yet'}</h2>
    <p class="muted">Put a picture here for the robot to show.</p>
    <button class="primary big" data-add="${sel}">Add a picture to slot ${sel}</button>`;
  return `
    <h2>Slot ${sel}</h2>
    <div class="glass" style="aspect-ratio:${t.pxW}/${t.pxH}">${th ? `<img src="${th}" alt="The picture in slot ${sel}">`
      : '<span class="muted small">Not seen from this page yet. Edit a copy reads it back from the tile.</span>'}</div>
    <div class="facts2"><div><span class="muted small">Colours</span><strong>${i.fmt === 'rgb565' ? 'Full colour' : 'Two colours'}</strong></div>
      <div><span class="muted small">Size on the tile</span><strong>${slotWords(i).split(' · ')[1]}</strong></div></div>
    <p class="small">${codes.length ? `Shown by robot code ${codes.join(' and ')}.` : `No scene shows it yet: pick it in <a href="#scenes">Scenes</a>.`}</p>
    <div class="grid2">
      <button data-show="${sel}">Show on the tile now</button>
      <button data-add="${sel}">Replace</button>
      <button data-load="${sel}">Edit a copy</button>
      <button class="danger" data-erase="${sel}">Erase</button>
    </div>
    <p class="muted small">Edit a copy reads the picture back, so you don't need the original file. A full-colour picture takes a while to read; the progress shows above.</p>`;
}

function addPanel(t) {
  const colour = isColourPanel(t);
  return `
    <div class="row-between"><h2>New picture → slot ${sel}</h2><button class="link" id="cancel">Cancel</button></div>
    <div class="seg tabs" role="tablist">
      <button role="tab" aria-selected="${pic.words == null}" class="${pic.words == null ? 'on' : ''}" data-src="file">From a file</button>
      <button role="tab" aria-selected="${pic.words != null}" class="${pic.words != null ? 'on' : ''}" data-src="words">Make one from words</button>
    </div>
    ${pic.words == null ? `
      <label class="drop">${pic.source ? `<strong>${esc(pic.name)}</strong> <span class="muted small">${pic.source.width} × ${pic.source.height} · choose another</span>`
        : 'Choose an image, or drop one here'}<input type="file" id="file" accept="image/*" hidden></label>`
    : `<label class="field">Words <input id="words" value="${esc(pic.words)}" maxlength="12" spellcheck="false"></label>
       <div class="row small"><label>Letters <input type="color" id="ink" value="${pic.ink}"></label><label>Background <input type="color" id="bg" value="${pic.bg}"></label></div>`}
    <div>
      <span class="label">What the tile will draw</span>
      <canvas id="preview" class="glass pix" width="${t.pxW}" height="${t.pxH}" style="aspect-ratio:${t.pxW}/${t.pxH}"></canvas>
      <span class="muted small">${t.pxW} × ${t.pxH}, exactly as the panel shows it.</span>
    </div>
    <div class="seg tabs">
      <button class="${pic.fit === 'fit' ? 'on' : ''}" data-fit="fit">Fit, with bars</button>
      <button class="${pic.fit === 'stretch' ? 'on' : ''}" data-fit="stretch">Stretch to fill</button>
    </div>
    <div class="grid2">
      ${colour ? `<button class="choice ${pic.fmt === 'rgb565' ? 'sel' : ''}" data-fmt="rgb565"><span><strong>Full colour</strong><br><small>${(t.pxW * t.pxH * 2 / 1024).toFixed(0)} KB · a few seconds to store</small></span></button>` : ''}
      <button class="choice ${pic.fmt === '1bpp' ? 'sel' : ''}" data-fmt="1bpp"><span><strong>Two colours</strong><br><small>${(t.pxW * t.pxH / 8 / 1024).toFixed(1)} KB · under a second</small></span></button>
    </div>
    ${busy.startsWith('Storing') ? `<div class="store"><strong>${esc(busy)}</strong><span class="bar"><i id="storebar" style="width:0%"></i></span>
        <span class="muted small">The slot is cleared first and fills only once every byte has arrived and checks out. If the cable is pulled now, slot ${sel} is left empty, never half a picture.</span></div>`
      : `<button class="primary big" id="store" ${pic.source || pic.words ? '' : 'disabled'}>Store in slot ${sel}</button>`}`;
}

export function render(root) {
  const tiles = pictureTiles(state.tiles);
  if (!tiles.some(t => t.addr === addr)) addr = tiles[0]?.addr ?? 0;
  const t = tile();
  if (t && !isChecked(t) && !checking) checkSlots(t);
  const m = t ? infoOf(t.addr) : new Map();
  const used = [...m.values()].filter(i => !i.empty).length;
  root.innerHTML = extrasNav('pictures') + `
    <section class="intro row-between">
      <div><h1>Pictures on your display</h1>
        <p class="lead">${t ? `A ${esc(geom(t).name.toLowerCase())} keeps up to ${t.slots} pictures in its own memory, through power cuts. Stored pictures appear instantly when the robot asks for them.`
          : 'Plug in a disp2 colour display or a screen key to store pictures on it.'}</p></div>
      ${t ? `<button class="primary big" data-add="${Math.max(0, firstEmpty(m, t.slots))}" ${firstEmpty(m, t.slots) < 0 ? 'disabled' : ''}>Add a picture</button>` : ''}
      ${tiles.length > 1 ? `<label class="field">Display <select id="tile">${tiles.map(x => `<option value="${x.addr}" ${x.addr === addr ? 'selected' : ''}>${esc(tileTitle(state.map, x.addr))} · ${esc(geom(x).name)}</option>`).join('')}</select></label>` : ''}
    </section>
    ${t ? `
    <div class="split">
      <section class="card stage">
        <div class="row small"><strong>${esc(tileTitle(state.map, t.addr))} · ${esc(geom(t).name)}</strong><span class="muted">${used} of ${t.slots} slots used</span>
          <span class="bar"><i style="width:${(used / t.slots) * 100}%;background:var(--accent)"></i></span>
          <span class="muted" id="busy">${busy && !busy.startsWith('Storing') ? esc(busy) : m.size ? 'Checked with the tile' : ''}</span></div>
        ${slotGrid(t)}
        <span class="muted small">Pictures live on the tile: they are kept as soon as they are stored, with no Save.</span>
      </section>
      <aside class="card panel">
        <a class="button primary big" href="#score">Next: keep score</a>
        ${mode === 'add' ? addPanel(t) : slotPanel(t)}</aside>
    </div>` : ''}
    <div class="foot">
      <a href="#${state.setup === 'frc' ? 'frc' : 'ftc'}">Back to the buttons</a>
      ${t ? '' : '<a class="button primary big" href="#score">Next: keep score</a>'}
    </div>`;
  if (t && mode === 'add') paint(root.querySelector('#preview'), t, encode(t));

  root.onclick = async (e) => {
    const el = e.target.closest('[data-slot],[data-add],[data-show],[data-load],[data-erase],[data-src],[data-fit],[data-fmt],#cancel,#store');
    if (!el || !t) return;
    if (el.dataset.slot) { sel = +el.dataset.slot; mode = 'slot'; return rerender(); }
    if (el.dataset.add) {
      sel = +el.dataset.add; mode = 'add';
      pic = { source: null, name: '', fit: 'fit', fmt: isColourPanel(t) ? 'rgb565' : '1bpp', words: null, ink: '#ffffff', bg: '#1e7a46' };
      return rerender();
    }
    if (el.id === 'cancel') { mode = 'slot'; return rerender(); }
    if (el.dataset.src) { pic.words = el.dataset.src === 'words' ? (pic.words ?? 'INTAKE') : null; return rerender(); }
    if (el.dataset.fit) { pic.fit = el.dataset.fit; return rerender(); }
    if (el.dataset.fmt) { pic.fmt = el.dataset.fmt; return rerender(); }
    if (el.dataset.show) {
      try { await state.client.dispSlotShow(t.addr, sel); setStatus(`Tile ${t.addr} is showing slot ${sel}`); }
      catch (err) { setStatus(`Not shown: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.dataset.erase) {
      if (!confirm(`Erase the picture in slot ${sel}? It cannot be brought back${codesShowing(state.map, t.addr, sel).length ? ', and the robot codes that show it will show nothing' : ''}.`)) return;
      try { await state.client.dispSlotErase(t.addr, sel); infoOf(t.addr).set(sel, { empty: true }); thumbs.delete(`${t.addr}:${sel}`); setStatus(`Slot ${sel} is empty`); }
      catch (err) { setStatus(`Not erased: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.dataset.load) return loadCopy(t);
    if (el.id === 'store') return store(t, root);
  };
  root.onchange = async (e) => {
    const el = e.target;
    if (el.id === 'tile') { addr = +el.value; sel = 0; mode = 'slot'; return rerender(); }
    if (el.id === 'file' && el.files[0]) return useFile(el.files[0]);
    if (el.id === 'ink' || el.id === 'bg') { pic[el.id] = el.value; return rerender(); }
  };
  root.oninput = (e) => {
    if (e.target.id !== 'words') return;
    pic.words = e.target.value.toUpperCase();
    paint(root.querySelector('#preview'), t, encode(t));
  };
  root.ondragover = (e) => { if (mode === 'add') e.preventDefault(); };
  root.ondrop = (e) => {
    if (mode !== 'add') return;
    e.preventDefault();
    const f = [...(e.dataTransfer?.files ?? [])].find(x => x.type.startsWith('image/'));
    if (f) useFile(f);
  };
}

async function useFile(f) {
  try { pic.source = await createImageBitmap(f); pic.name = f.name; pic.words = null; }
  catch { setStatus(`${f.name} is not a picture this browser can open`, 'fault'); }
  rerender();
}

async function store(t, root) {
  const enc = encode(t);
  if (!enc) return;
  const slot = sel;
  busy = `Storing in slot ${slot}…`;
  rerender();
  const bar = () => document.querySelector('#storebar');
  infoOf(t.addr).set(slot, { empty: true });            // cleared at BEGIN, so say so until END passes
  thumbs.delete(`${t.addr}:${slot}`);
  try {
    await state.client.dispSlotStore(t.addr, slot, enc.fmt, enc.attr, slotChunks(enc.bytes), slotCrc(enc.bytes), (done, total) => {
      const b = bar();
      if (b && (done % 8 === 0 || done === total)) b.style.width = `${(100 * done / total).toFixed(0)}%`;
    });
    infoOf(t.addr).set(slot, { empty: false, fmt: enc.fmt, attr: enc.attr, len: enc.bytes.length });
    const c = document.createElement('canvas'); c.width = t.pxW; c.height = t.pxH;
    paint(c, t, enc);
    thumbs.set(`${t.addr}:${slot}`, c.toDataURL());
    setStatus(`Slot ${slot} holds ${pic.words != null ? `"${pic.words}"` : pic.name}`);
    mode = 'slot';
  } catch (err) {
    setStatus(['flash', 'crc'].includes(err.message) ? `The picture arrived damaged, so slot ${slot} was left empty. Try again.`
      : `Not stored: ${err.message}. Slot ${slot} stays empty until a store finishes.`, 'fault');
  }
  busy = '';
  rerender();
}

async function loadCopy(t) {
  const slot = sel;
  busy = `Reading slot ${slot} back…`;
  rerender();
  try {
    // reading is slower than storing (§14.9: 16 bytes a frame), so count it off
    const r = await state.client.dispSlotReadAll(t.addr, slot, (done, total) => {
      const el = document.querySelector('#busy');
      if (el && (done % 512 === 0 || done === total)) el.textContent = `Reading slot ${slot} back… ${Math.round(100 * done / total)} %`;
    });
    if (!r) { infoOf(t.addr).set(slot, { empty: true }); busy = ''; return rerender(); }
    const c = document.createElement('canvas'); c.width = t.pxW; c.height = t.pxH;
    if (r.fmt === 'rgb565') paintRgb565(c, r.bytes, t.pxW, t.pxH);
    else paint1bpp(c, r.bytes, t.pxW, t.pxH, attrByte({ ink: 'black', paper: 'white' }));
    thumbs.set(`${t.addr}:${slot}`, c.toDataURL());
    pic = { source: await createImageBitmap(c), name: `a copy of slot ${slot}`, fit: 'stretch', fmt: r.fmt, words: null, ink: '#ffffff', bg: '#1e7a46' };
    mode = 'add';
    setStatus(`Read slot ${slot} back. Change it, then store it in any slot`);
  } catch (err) { setStatus(`Not read: ${err.message}`, 'fault'); }
  busy = '';
  rerender();
}

