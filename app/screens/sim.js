// 2c · Sim rig (sim, PROTOCOL.md §8.11). The numbering is the firmware's,
// tile by tile, so what is left to set is which keys latch, which four make
// the hat, and whether a knob is two buttons or an axis. The screen shows the
// numbers and lights the one a press sends.
import { state, pushMap, go, setStatus, refreshTiles, render as rerender } from '../app.js';
import { simRows, withToggle, withHatDir, HAT_DIRS, hatOf, isHatTile, withTileHat, hatPressed, tileTitle,
         withKnobAxis, withKnobField, withFaderAxis, axisTakenBy, SIM_AXIS_NAMES, SIM_AXIS_LIST, SCALES, SCALE_DEFAULT } from '../model.js';
import { SIM_BUTTONS } from '../../src/sim.js';
import { faderTiles, sliderAt } from '../../src/slider.js';
import { tickSliders, sliderNow, sliderSettings, pushSlider, leaveSliders, sliderClick, sliderChange } from '../sliderui.js';
import { esc } from '../ui.js';

export const live = true;
export const leave = leaveSliders;

const ARROW = { up: '↑', right: '→', down: '↓', left: '←' };
const axisName = (a) => `Axis ${a} · ${SIM_AXIS_NAMES[a - 1]}`;

// Patch the lamps, the hat and the knob positions rather than rebuild: a 250 ms re-render would fight clicks.
export function tick(root) {
  tickSliders(root);
  const lit = new Set();
  for (const r of simRows(state.map, state.tiles)) {
    const t = state.tiles.find(x => x.addr === r.addr);
    for (const k of r.keys) if (k.btn && !k.hat && t?.pressed?.includes(k.key)) lit.add(k.btn);
  }
  for (const el of root.querySelectorAll('[data-lamp]')) el.classList.toggle('on', lit.has(+el.dataset.lamp));
  const hat = hatPressed(state.map, state.tiles);
  for (const el of root.querySelectorAll('[data-hatdir]')) el.classList.toggle('on', hat.has(el.dataset.hatdir));
  for (const el of root.querySelectorAll('[data-pos]')) {
    const [a, i] = el.dataset.pos.split(',').map(Number);
    el.textContent = state.tiles.find(x => x.addr === a)?.encPos?.[i] ?? '–';
  }
}

function keyRow(r, k) {
  const hat = hatOf(state.map);
  const note = !k.btn ? `Past button ${SIM_BUTTONS}: sends nothing`
    : k.hat ? `Hat ${k.hat}: the game sees a direction, not button ${k.btn}. With a neighbour it makes a diagonal.`
    : k.toggle ? 'Press once for on, again for off. For lights, wipers, ignition.' : 'On while you hold it down.';
  return `
    <div class="list-row">
      <span class="num ${k.hat ? 'hatnum' : ''}">${k.hat ? ARROW[k.hat] : k.btn || '–'}</span>
      <span class="grow"><strong>${r.knobs.length ? `Pressing knob ${k.key + 1}` : `Key ${k.key + 1}`}</strong><br>
        <span class="muted small">${note}</span></span>
      ${k.btn ? `
      <label class="hatpick">
        <select data-hat="${k.btn}" aria-label="Hat direction for button ${k.btn}">
          <option value="" ${!k.hat ? 'selected' : ''}>Not on the hat</option>
          ${HAT_DIRS.map((d, i) => `<option value="${d}" ${k.hat === d ? 'selected' : ''}>Hat ${d}${hat[i] && hat[i] !== k.btn ? ` (now button ${hat[i]})` : ''}</option>`).join('')}
        </select></label>
      ${k.hat ? '' : `<button class="switch" role="switch" aria-checked="${k.toggle}" data-toggle="${k.btn}"><i></i>Toggle</button>`}` : ''}
    </div>`;
}

function knobRow(r, k) {
  const id = `${r.addr},${k.idx}`;
  return `
    <div class="list-row knobrow">
      <span class="num">${k.axis ? `A${k.axis}` : k.cw || '–'}</span>
      <span class="grow"><strong>Turning knob ${k.idx + 1}</strong><br>
        <span class="muted small">${k.axis ? `Moves ${esc(axisName(k.axis))}: the game reads where it is, like a throttle or a trim wheel. Position now <span class="mono" data-pos="${id}">–</span>.`
          : k.cw ? `Buttons ${k.cw} (clockwise) and ${k.ccw}, a click per step. Games bind them as two buttons.`
          : `Past button ${SIM_BUTTONS}: its turns press nothing.`}</span></span>
      <div class="seg small-seg" role="radiogroup" aria-label="What turning it does">
        <button role="radio" aria-checked="${!k.axis}" class="${!k.axis ? 'on' : ''}" data-kuse="${id},buttons">Two buttons</button>
        <button role="radio" aria-checked="${!!k.axis}" class="${k.axis ? 'on' : ''}" data-kuse="${id},axis">An axis</button>
      </div>
      ${k.axis ? `
      <div class="knobaxis">
        <div class="chips">${SIM_AXIS_LIST.map(a => { const by = axisTakenBy(state.map, a, r.addr, k.idx);
          return `<button class="chip ${k.axis === a ? 'blue' : ''}" data-kaxis="${id},${a}" ${by ? 'disabled' : ''} title="${by ? `already ${esc(by)}` : esc(axisName(a))}">${a} · ${SIM_AXIS_NAMES[a - 1]}</button>`; }).join('')}</div>
        <div class="row">
          <label class="field">How far a click moves it
            <select data-kscale="${id}">${SCALES.map(([v, l]) => `<option value="${v}" ${k.scale === v ? 'selected' : ''}>${l}: ${Math.floor(32767 / v)} clicks to the end</option>`).join('')}</select></label>
          <button class="switch" role="switch" aria-checked="${k.invert}" data-kinv="${id}"><i></i>Anticlockwise counts up</button>
          <button data-kzero="${k.axis}">Back to the middle</button>
        </div>
        <p class="muted small">Eight axes in all, shared with any sticks. Grey ones are taken. Its two buttons stay numbered but are never pressed, so nothing after them moves.</p>
      </div>` : ''}
    </div>`;
}

function sliderRow(t) {
  const a = sliderAt(state.map, t.addr)?.axis ?? 0;
  return `
    <div class="list-row knobrow">
      <span class="num">${a ? `A${a}` : '–'}</span>
      <span class="grow"><strong>Moving the slider</strong><br>
        <span class="muted small">${a ? `Moves ${esc(axisName(a))}, for a throttle, flaps or trim. Now at ${sliderNow(t, 'percent')}.` : 'Does nothing until it has an axis.'}</span>
        <span class="track lone" data-fader="${t.addr}"><i></i></span></span>
      <div class="knobaxis">
        <div class="chips">${SIM_AXIS_LIST.map(x => { const by = axisTakenBy(state.map, x, t.addr, 0);
          return `<button class="chip ${a === x ? 'blue' : ''}" data-slaxis="${t.addr},${x}" ${by ? 'disabled' : ''} title="${by ? `already ${esc(by)}` : esc(axisName(x))}">${x} · ${SIM_AXIS_NAMES[x - 1]}</button>`; }).join('')}
          ${a ? `<button class="chip" data-slaxis="${t.addr},0">None</button>` : ''}</div>
        ${sliderSettings(t)}
        <p class="muted small">The game sees where the slider is as soon as it starts. Unplugged, it reads as the low end, so a throttle goes to idle.</p>
      </div>
    </div>`;
}

function hatCard() {
  const hat = hatOf(state.map);
  const wasd = state.tiles.filter(isHatTile);
  const cell = (d) => { const b = hat[HAT_DIRS.indexOf(d)];
    return `<span data-hatdir="${d}" class="${b ? 'mine' : ''}" title="${b ? `button ${b}` : 'no key'}">${ARROW[d]}<small>${b || '–'}</small></span>`; };
  return `
    <div class="card dark">
      <div class="row-between"><strong>The hat</strong><span class="livechip">Live</span></div>
      <div class="hatpad"><i></i>${cell('up')}<i></i>${cell('left')}<i class="mid"></i>${cell('right')}<i></i>${cell('down')}<i></i></div>
      <span class="small">${hat.some(Boolean) ? 'Flight sims look around with it. Two neighbours together make a diagonal.'
        : 'Give four keys a direction to make one, for looking around in a flight sim.'}</span>
      ${wasd.map(t => `<button class="button" data-wasd="${t.addr}">Make ${esc(tileTitle(state.map, t.addr))} the hat</button>`).join('')}
      ${hat.some(Boolean) ? '<button class="link small" id="nohat">No hat</button>' : ''}
    </div>`;
}

export function render(root) {
  state.setup = 'sim';
  const rows = simRows(state.map, state.tiles), faders = faderTiles(state.tiles);
  const last = Math.max(0, ...rows.flatMap(r => [...r.keys.map(k => k.btn), ...r.knobs.flatMap(k => [k.cw, k.ccw])]));
  const shown = Math.min(SIM_BUTTONS, Math.max(32, Math.ceil(last / 8) * 8));
  const onHat = new Set(hatOf(state.map).filter(Boolean));
  root.innerHTML = `
    <section class="intro">
      <h1>Your rig is already numbered</h1>
      <p class="lead">Every key and knob is a button, in the order the tiles are plugged in. Bind them in your sim as they are, or make a few into toggles, a hat or an axis.</p>
    </section>
    <div class="split">
      <section class="card list" aria-label="Buttons">
        ${rows.length ? rows.map(r => `
          <div class="list-head"><strong>${esc(tileTitle(state.map, r.addr))} · ${esc(r.name)}</strong>
            <span class="muted small">${r.keys.length ? `buttons ${r.keys[0].btn || '–'} to ${r.keys[r.keys.length - 1].btn || '–'}` : ''}</span></div>
          ${r.keys.map(k => keyRow(r, k)).join('')}
          ${r.knobs.map(k => knobRow(r, k)).join('')}`).join('')
        : faders.length ? '' : '<p class="muted">No tiles with keys are plugged in.</p>'}
        ${faders.map(t => `<div class="list-head"><strong>${esc(tileTitle(state.map, t.addr))} · Slider</strong></div>${sliderRow(t)}`).join('')}
      </section>
      <aside class="panel stack">
        <button class="primary big" id="next">Looks good, save it</button>
        <div class="card dark">
          <div class="row-between"><strong>What the game sees</strong><span class="livechip">Live</span></div>
          <div class="lamps">${Array.from({ length: shown }, (_, i) => `<span data-lamp="${i + 1}" class="${onHat.has(i + 1) ? 'hat' : i + 1 <= last ? 'mine' : ''}">${i + 1}</span>`).join('')}</div>
          <span class="small">Press a key on the rig: its number lights here. Keys on the hat light the hat instead.</span>
        </div>
        ${hatCard()}
        <div class="card dashed">
          <strong>Adding tiles later</strong>
          <p class="muted small">Plug one in at the end of the chain and its keys carry on from button ${last + 1}. Nothing you have bound in the sim moves.</p>
        </div>
      </aside>
    </div>
    <div class="foot">
      <a href="#choose">Back to setups</a>
    </div>`;
  tick(root);

  root.onclick = async (e) => {
    if (sliderClick(e.target)) return;
    const el = e.target.closest('[data-toggle],[data-slaxis],[data-kuse],[data-kaxis],[data-kinv],[data-kzero],[data-wasd],#nohat,#next');
    if (!el || el.disabled) return;
    if (el.id === 'next') return go('save');
    if (el.dataset.slaxis) {
      const [a, x] = el.dataset.slaxis.split(',').map(Number);
      return pushSlider(a, m => withFaderAxis(m, a, x), x ? `The slider is ${axisName(x)}` : 'The slider does nothing');
    }
    if (el.dataset.toggle) {
      const b = +el.dataset.toggle, on = el.getAttribute('aria-checked') !== 'true';
      return pushMap(m => withToggle(m, b, on), `Button ${b} ${on ? 'is a toggle' : 'is held'}`);
    }
    if (el.dataset.wasd) return pushMap(m => withTileHat(m, state.tiles, +el.dataset.wasd), `${tileTitle(state.map, +el.dataset.wasd)} is the hat`);
    if (el.id === 'nohat') return pushMap(m => hatOf(m).reduce((n, b) => (b ? withHatDir(n, b, null) : n), m), 'No hat: those keys are buttons again');
    if (el.dataset.kzero) {
      try { await state.client.encZero(+el.dataset.kzero); await refreshTiles({ rerender: false }); setStatus('Back to the middle'); }
      catch (err) { setStatus(`Not zeroed: ${err.message}`, 'fault'); }
      return rerender();
    }
    const [addr, idx, arg] = (el.dataset.kuse ?? el.dataset.kaxis ?? el.dataset.kinv).split(',');
    const a = +addr, i = +idx;
    if (el.dataset.kuse) {
      if (arg === 'buttons') return pushMap(m => withKnobAxis(m, a, i, 0), 'The knob is two buttons');
      const free = SIM_AXIS_LIST.find(x => !axisTakenBy(state.map, x, a, i));
      if (!free) { setStatus('All eight axes are taken: free one on another knob or stick first', 'fault'); return rerender(); }
      return pushMap(m => withKnobAxis(m, a, i, free), `The knob is ${axisName(free)}`);
    }
    if (el.dataset.kaxis) return pushMap(m => withKnobAxis(m, a, i, +arg), `The knob is ${axisName(+arg)}`);
    if (el.dataset.kinv) return pushMap(m => withKnobField(m, a, i, 'invert', el.getAttribute('aria-checked') !== 'true'));
  };
  root.onchange = (e) => {
    const el = e.target;
    if (sliderChange(el)) return;
    if (el.dataset.hat) {
      const b = +el.dataset.hat, d = el.value || null;
      return pushMap(m => withHatDir(m, b, d), d ? `Button ${b} is hat ${d}` : `Button ${b} is a button again`);
    }
    if (el.dataset.kscale) {
      const [a, i] = el.dataset.kscale.split(',').map(Number), v = +el.value;
      return pushMap(m => withKnobField(m, a, i, 'scale', v === SCALE_DEFAULT ? null : v));
    }
  };
}
