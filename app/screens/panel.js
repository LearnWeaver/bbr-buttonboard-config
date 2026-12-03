// The whole panel at once, for a robot gamepad with more keys than it is
// worth setting one by one. Select keys by clicking them, dragging across
// them, pressing them on the panel, or a whole tile at a time; then number
// them in order, take their buttons away, or light them.
import { state, pushMap, setStatus, render as rerender } from '../app.js';
import { inputTiles, keysOf, keyBtns, unsetKeys, numberPlan, withNumbered, withoutButtons, withKeysColour, boundCount, colourOf, btnOfKey, tileTitle } from '../model.js';
import { slotOf } from '../../src/xpad.js';
import { board, swatches, esc } from '../ui.js';

export const live = true;

const sel = new Set();          // "addr,key"
let drag = null;                // {add}: a drag in progress, adding keys or taking them off
let flashTimer = null;

const id = (a, k) => `${a},${k}`;
const selected = () => [...sel].map(s => { const [addr, key] = s.split(',').map(Number); return { addr, key }; });
const setup = () => (state.setup === 'frc' ? 'frc' : 'ftc');
const btnName = (n) => (setup() === 'ftc' ? slotOf(n) : String(n));

export function enter() { sel.clear(); }
export function leave() { if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; state.client?.ledReset().catch(() => {}); } }

// A key pressed on the panel joins the selection, or leaves it: the quickest way to pick keys you can see but not find.
export function onPress(k) { const s = id(k.addr, k.key); if (sel.has(s)) sel.delete(s); else sel.add(s); rerender(); }

// Find a tile on the desk: its LEDs blink white for five seconds, on the live layer, then the map's colours come back.
async function flashTile(t) {
  try {
    for (let i = 0; i < t.leds; i++) await state.client.send(`led tile ${t.addr} ${i} FFFFFF blink`);
    setStatus(`${tileTitle(state.map, t.addr)} is blinking white on your panel`);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flashTimer = null; state.client.ledReset().catch(() => {}); }, 5000);
  } catch (e) { setStatus(`Could not flash it: ${e.message}`, 'fault'); }
  rerender();
}

function actions() {
  const keys = selected();
  if (!keys.length) return `
    <h2>Nothing selected</h2>
    <p class="muted">Click keys, drag across a run of them, press them on the panel, or pick a whole tile with its <strong>All</strong> button.
      Whatever you choose here then applies to every one.</p>`;
  const plan = numberPlan(state.map, state.tiles, keys, setup());
  const got = plan.filter(p => p.btn).map(p => btnName(p.btn));
  const short = plan.length - got.length;
  return `
    <div class="row-between"><h2>${keys.length} key${keys.length > 1 ? 's' : ''} selected</h2><button class="link" id="none">Deselect</button></div>
    <button class="choice sel" id="number"><span><strong>Number them in order</strong><br>
      <span class="plan">They become ${esc(got.length > 6 ? `${got.slice(0, 5).join(', ')} … ${got.at(-1)}` : got.join(', ') || 'nothing')}${short ? `; ${short} get none: the ${setup() === 'ftc' ? "pad's 16 buttons are" : '32 buttons are'} used up` : ''}</span></span></button>
    <button class="choice" id="clear">Take their buttons away</button>
    <div class="stack tight"><span class="label">Light them</span>${swatches('')}
      <span class="muted small">A light belongs to a button, so keys sharing one light together. Keys with no button stay as they are.</span></div>`;
}

export function render(root) {
  const tiles = inputTiles(state.tiles);
  const keys = keysOf(state.tiles);
  const { set, total } = boundCount(state.map, state.tiles);
  const unset = unsetKeys(state.map, state.tiles);
  const label = (a, k) => { const b = keyBtns(state.map, a, k); return b.length ? b.map(btnName).join('+') : '?'; };
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Your panel: ${keys.length} keys on ${tiles.length} tiles</h1>
        <p class="lead">${unset.length ? `Select keys to change them together. The ${unset.length} with a dashed orange edge have no button yet.` : 'Every key has a button. Select a few at once to change them together.'}</p></div>
      <span class="row"><a class="button" href="#teach">Teach it by pressing keys</a><a href="#${setup()}">One key at a time</a></span>
    </section>
    <div class="progress card">
      <strong>${set} of ${total} keys have a button</strong>
      <span class="bar"><i style="width:${total ? (set / total) * 100 : 0}%"></i></span>
      ${unset.length ? `<button id="pick-unset">Select the ${unset.length} not set</button>` : ''}
    </div>
    <div class="split">
      <section class="card stage panelboard" aria-label="Your panel">
        ${board(tiles, { label, led: (a, k) => colourOf(state.map, btnOfKey(state.map, a, k)),
          picked: (a, k) => sel.has(id(a, k)), mark: (a, k) => (btnOfKey(state.map, a, k) ? '' : 'unset'),
          extra: (t) => `<span class="row"><button class="tile-tool" data-all="${t.addr}" title="Select every key on this tile">All</button>
            <button class="tile-tool" data-flash="${t.addr}" ${t.leds ? '' : 'disabled title="No lights on this tile: press one of its keys instead"'} title="Blink this tile on your panel">Find</button></span>` })}
        <p class="muted small">Drag across keys to select a run. <strong>Find</strong> blinks a tile on the real panel for five seconds.</p>
      </section>
      <aside class="card panel">${actions()}</aside>
    </div>`;

  // Selecting is pointer-driven so a drag works; a keyboard's Enter arrives as a click with no pointer, and is taken there.
  root.onpointerdown = (e) => {
    const el = e.target.closest('[data-key]');
    if (!el) return;
    e.preventDefault();
    const s = el.dataset.key;
    drag = { add: !sel.has(s) };
    toggle(el, drag.add);
  };
  root.onpointerover = (e) => {
    if (!drag) return;
    const el = e.target.closest('[data-key]');
    if (el) toggle(el, drag.add);
  };
  const end = () => { if (drag) { drag = null; rerender(); } };
  root.onpointerup = end;
  root.onpointerleave = end;

  root.onclick = async (e) => {
    const el = e.target.closest('[data-key],[data-all],[data-flash],#pick-unset,#none,#number,#clear,[data-rgb]');
    if (!el || el.disabled) return;
    if (el.dataset.key) { if (e.detail === 0) { toggle(el, !sel.has(el.dataset.key)); rerender(); } return; }
    if (el.dataset.all) {
      const t = state.tiles.find(x => x.addr === +el.dataset.all);
      const all = Array.from({ length: t.keys }, (_, k) => id(t.addr, k));
      const on = !all.every(s => sel.has(s));
      for (const s of all) { if (on) sel.add(s); else sel.delete(s); }
      return rerender();
    }
    if (el.dataset.flash) return flashTile(state.tiles.find(x => x.addr === +el.dataset.flash));
    if (el.id === 'pick-unset') { sel.clear(); for (const k of unset) sel.add(id(k.addr, k.key)); return rerender(); }
    if (el.id === 'none') { sel.clear(); return rerender(); }
    const keysSel = selected();
    if (el.id === 'number') { const n = keysSel.length; sel.clear(); return pushMap(m => withNumbered(m, state.tiles, keysSel, setup()), `${n} keys numbered in order`); }
    if (el.id === 'clear') return pushMap(m => withoutButtons(m, keysSel), `${keysSel.length} keys have no button now`);
    if (el.dataset.rgb != null) {
      const [, skipped] = withKeysColour(state.map, keysSel, el.dataset.rgb);
      return pushMap(m => withKeysColour(m, keysSel, el.dataset.rgb)[0], skipped ? `Lit; ${skipped} key${skipped > 1 ? 's have' : ' has'} no button, so ${skipped > 1 ? 'they stay' : 'it stays'} as before` : 'Lit');
    }
  };
}

function toggle(el, on) {
  const s = el.dataset.key;
  if (on) sel.add(s); else sel.delete(s);
  el.classList.toggle('picked', on);
}
