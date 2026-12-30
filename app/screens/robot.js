// 2b · Robot gamepad, FTC (xinput, §8.5) or FRC (frc, §8.4). Every key
// already has a button from the start; this is where the few that matter get
// changed. The map keeps logical buttons 1-32 either way, so switching
// between FTC and FRC here changes how they are shown, not what is stored.
//
// A key may press several buttons at once (a combo, §9.7) and several keys
// may press one button (a group); both are shown where they happen. A knob
// is an axis under FRC, and under FTC counts on a trigger; either way it can
// press a button per click instead.
import { state, pushMap, setStatus, render as rerender, refreshTiles } from '../app.js';
import { inputTiles, keyBtns, withKeyButton, withKeyButtons, groupOf, withoutFromButton, FTC_COMBOS, boundCount, numberUnbound,
         colourOf, withColour, usedBtns, freeBtns, codeFor, PAD_BUTTONS, BTN_MAX, effectOf, pressOf, withEffect, withPress, tileTitle,
         ownLight, withOwnLight, knobOf, knobUse, axisTakenBy, triggerTakenBy, withKnobAxis, withFaderAxis, withFaderTrigger, midiTiles, withKnobTrigger, withKnobButtons, withKnobField, SCALES, SCALE_DEFAULT } from '../model.js';
import { slotOf } from '../../src/xpad.js';
import { sliderAt } from '../../src/slider.js';
import { tickSliders, sliderNow, sliderSettings, pushSlider, leaveSliders, sliderClick, sliderChange } from '../sliderui.js';
import { board, swatches, effects, pressChips, picked, esc } from '../ui.js';
import { seg7Cells, seg7Fit, seg7Svg } from '../../src/seg7.js';

export const live = true;

let comboMode = false;      // clicking a button adds it to the key, or takes it off, instead of replacing
const shown = new Map();    // seven-segment tile addr -> the text last shown from here, for its drawing

const DOCS_DRAWING = 'https://buttonboard.buildingblockrobotics.com/driver-station/drawing';
const segTiles = () => (state.tiles ?? []).filter(t => t.seg && t.cols).sort((a, b) => a.addr - b.addr);

// The seven-segment tiles under the keys: no buttons, but a panel shows numbers on them, so they are on the board too.
function displays(s) {
  const segs = segTiles();
  if (!segs.length) return '';
  return `<div class="displays">${segs.map(t => `
    <button class="segtile ${s?.disp === t.addr ? 'sel' : ''}" data-disp="${t.addr}" aria-label="${esc(tileTitle(state.map, t.addr))}, ${t.cols}-digit display">
      <span class="tiny">${esc(tileTitle(state.map, t.addr))} · ${t.cols}-digit display</span>
      <span class="segview">${seg7Svg(seg7Cells(shown.get(t.addr) ?? '', t.cols))}</span></button>`).join('')}</div>`;
}

function dispPanel(t) {
  return `
    <h2>${esc(tileTitle(state.map, t.addr))} · ${t.cols}-digit display</h2>
    <p class="muted small">It has no keys, so the Driver Station does not see it. It shows the numbers the board or your laptop send it.</p>
    <label class="field">Show on it now <span class="row"><input class="narrowin" id="segtry" maxlength="${t.cols * 2}" value="${esc(shown.get(t.addr) ?? '')}"
      placeholder="${'8.'.repeat(t.cols).slice(0, t.cols * 2)}" spellcheck="false"><button id="segshow">Show</button></span></label>
    <p class="muted small">A . lights the point of the digit before it. It stays until something else is shown, or the board is unplugged.</p>
    <h3>Keep a number on it</h3>
    <p class="small"><a href="#score">Keep score</a>: a count your keys add to, shown here and kept when you save.</p>
    <p class="small">Numbers from the robot, like the match clock, come from a script on the Driver Station laptop:
      <a href="${DOCS_DRAWING}" target="_blank" rel="noopener">driving the displays</a>.</p>`;
}

async function showDigits(root, addr) {
  const t = state.tiles.find(x => x.addr === addr);
  const text = (root.querySelector('#segtry')?.value ?? '').replace(/[^ -~]/g, '');
  try {
    await state.client.dispText(addr, 0, seg7Fit(text, t.cols));
    await state.client.dispShow(addr);
    shown.set(addr, text);
    setStatus(`${tileTitle(state.map, addr)} shows "${text.trim()}"`);
  } catch (err) { setStatus(`Not shown: ${err.message}`, 'fault'); }
  rerender();
}

export function enter() { comboMode = false; }
export const leave = leaveSliders;
export function onPress(k) { state.sel = k; rerender(); }

// Live knob positions without a rebuild.
export function tick(root) {
  tickSliders(root);
  for (const el of root.querySelectorAll('[data-pos]')) {
    const [a, i] = el.dataset.pos.split(',').map(Number);
    el.textContent = state.tiles.find(t => t.addr === a)?.encPos?.[i] ?? '–';
  }
}

// Where each of §8.5's buttons 1-16 sits on the drawn pad: x, y, w, h in px of a 500 x 250 box (drawn in
// percent, so the pad scales with the panel), and its shape.
const PAD = {
  15: [70, 6, 56, 30, 'r'], 5: [70, 42, 56, 28, 'r'], 16: [374, 6, 56, 30, 'r'], 6: [374, 42, 56, 28, 'r'],
  11: [80, 92, 40, 40, 'r'], 13: [36, 136, 40, 40, 'r'], 14: [124, 136, 40, 40, 'r'], 12: [80, 180, 40, 40, 'r'],
  7: [190, 110, 52, 30, 'p'], 8: [258, 110, 52, 30, 'p'], 9: [186, 170, 56, 34, 'p'], 10: [258, 170, 56, 34, 'p'],
  4: [382, 88, 42, 42, 'c'], 3: [338, 132, 42, 42, 'c'], 2: [426, 132, 42, 42, 'c'], 1: [382, 176, 42, 42, 'c'],
};
const PAD_LABEL = { 11: 'Up', 12: 'Down', 13: 'Left', 14: 'Right', 9: 'L3', 10: 'R3' };

function padView(mine, used) {
  return `<div class="pad" role="group" aria-label="Xbox pad">${PAD_BUTTONS.map(n => {
    const [x, y, w, h, s] = PAD[n];
    return `<button class="padbtn ${s} ${mine.includes(n) ? 'sel' : used.has(n) ? 'used' : ''}" data-btn="${n}"
      style="left:${x / 5}%;top:${y / 2.5}%;width:${w / 5}%;height:${h / 2.5}%" aria-label="${esc(slotOf(n))}" aria-pressed="${mine.includes(n)}">${PAD_LABEL[n] ?? slotOf(n)}</button>`;
  }).join('')}</div>`;
}

function numberView(mine, used) {
  return `<div class="numgrid">${Array.from({ length: BTN_MAX }, (_, i) => i + 1).map(n =>
    `<button class="${mine.includes(n) ? 'sel' : used.has(n) ? 'used' : ''}" data-btn="${n}" aria-pressed="${mine.includes(n)}">${n}</button>`).join('')}</div>`;
}

const nameOf = (ftc, n) => (ftc ? (PAD_LABEL[n] ?? slotOf(n)) : String(n));
const where = (a, k) => `key ${k + 1}${a ? ` on ${tileTitle(state.map, a)}` : ''}`;

function keyPanel(t, s, ftc, name) {
  const mine = keyBtns(state.map, s.addr, s.key);
  const used = usedBtns(state.map);
  const first = mine[0] ?? 0;
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const title = !mine.length ? 'No button' : mine.map(n => (ftc ? slotOf(n) : `Button ${n}`)).join(' + ');
  return `
    <span class="eyebrow">Key ${s.key + 1} on ${esc(tileTitle(state.map, t.addr))} ${mine.length > 1 ? 'presses together' : 'is'}</span>
    <h2>${esc(title)}</h2>
    <div class="row-between">
      <p class="muted small" style="flex:1 1 220px">${comboMode ? 'Combo: each button you click is added to this key, or taken off it. One press sends them all.'
        : ftc ? 'Click the button on the pad it should press.' : 'Pick its number. Grey ones belong to other keys: picking one makes this key a second way to press it.'}</p>
      <button class="chip ${comboMode ? 'blue' : ''}" id="combo" aria-pressed="${comboMode}">Combo</button>
    </div>
    ${ftc ? padView(mine, used) : numberView(mine, used)}
    ${ftc ? `<div class="chips">${FTC_COMBOS.map(c => `<button class="chip ${same(mine, c.btns) ? 'blue' : ''}" data-preset="${c.btns.join('+')}" title="${esc(c.note)}">${c.label}</button>`).join('')}
      <span class="muted small">Start + A or B is how the FTC Driver Station picks gamepad 1 or 2.</span></div>` : ''}
    ${ftc && mine.some(n => n > 16) ? `<p class="notice small">Button ${mine.find(n => n > 16)} drives a stick on an Xbox pad. Pick a button above, or keep it.</p>` : ''}
    <button class="link" data-btn="0">No button</button>
    ${mine.map(n => { const g = groupOf(state.map, n, s.addr, s.key); return g.length ? `
      <div class="group-note"><span class="small"><strong>${esc(nameOf(ftc, n))}</strong> is also pressed by</span>
        ${g.map(o => `<span class="chip">${esc(where(o.addr, o.key))}<button class="x" data-ungroup="${n},${o.addr},${o.key}" aria-label="Take ${esc(where(o.addr, o.key))} off ${esc(nameOf(ftc, n))}">×</button></span>`).join('')}
      </div>` : ''; }).join('')}
    ${(t.leds ?? 0) > s.key && first ? `<div class="stack tight"><span class="label">Key light${mine.length > 1 ? ` (${esc(nameOf(ftc, first))}'s)` : ''}</span>${swatches(colourOf(state.map, first))}
      ${colourOf(state.map, first) ? effects(effectOf(state.map, first), pressOf(state.map, first)) : pressChips(pressOf(state.map, first))}</div>`
    : (t.leds ?? 0) > s.key ? `<div class="stack tight"><span class="label">Key light, its own</span>
      <span class="muted small">With no button the key is an indicator: this colour stays lit, keycap or not.</span>
      ${swatches(ownLight(state.map, s.addr, s.key)?.rgb ?? '')}
      ${ownLight(state.map, s.addr, s.key)?.rgb ? effects(ownLight(state.map, s.addr, s.key).fx ?? 'solid') : ''}</div>` : ''}
    ${first ? `<div class="code"><span>In your robot code</span>${mine.flatMap(n => codeFor(name, n)).map(c => `<code>${esc(c)}</code>`).join('')}</div>` : ''}`;
}

function knobPanel(t, i, ftc) {
  const { addr } = t;
  const e = knobOf(state.map, addr, i) ?? {};
  const use = knobUse(state.map, addr, i, ftc ? 'ftc' : 'frc');
  const pick = (dir) => `<select data-dir="${dir}" aria-label="${dir === 'cw' ? 'Clockwise' : 'Anticlockwise'} presses">
      <option value="0">nothing</option>
      ${(ftc ? PAD_BUTTONS : Array.from({ length: BTN_MAX }, (_, n) => n + 1)).map(n =>
        `<option value="${n}" ${e[dir] === n ? 'selected' : ''}>${esc(ftc ? slotOf(n) : `Button ${n}`)}</option>`).join('')}</select>`;
  const uses = ftc ? [['trigger', 'Counts on a trigger'], ['buttons', 'A press per click'], ['none', 'Nothing']]
                   : [['axis', 'An axis'], ['buttons', 'A press per click'], ['none', 'Nothing']];
  return `
    <span class="eyebrow">Knob ${i + 1} on ${esc(tileTitle(state.map, addr))}</span>
    <h2>${use === 'axis' ? `Axis ${e.axis}` : use === 'trigger' ? `${e.trigger === 'rt' ? 'Right' : 'Left'} trigger` : use === 'buttons' ? 'Presses a button per click' : 'Does nothing'}</h2>
    <p class="muted small">Position now: <span class="mono" data-pos="${addr},${i}">${t.encPos?.[i] ?? '–'}</span></p>
    <div class="seg small-seg" role="radiogroup" aria-label="What turning it does">${uses.map(([id, l]) =>
      `<button role="radio" aria-checked="${use === id}" class="${use === id ? 'on' : ''}" data-use="${id}">${l}</button>`).join('')}</div>
    ${use === 'axis' ? `
      <div class="chips">${[1, 2, 3, 4].map(a => { const by = axisTakenBy(state.map, a, addr, i);
        return `<button class="chip ${e.axis === a ? 'blue' : ''}" data-axis="${a}" ${by ? 'disabled' : ''} title="${by ? `already ${esc(by)}` : `axis ${a}`}">Axis ${a}</button>`; }).join('')}</div>
      <p class="muted small">Four axes in all, shared with any sticks. Grey ones are taken.</p>
      <label class="field">How far a click moves it
        <select id="scale">${SCALES.map(([v, l]) => `<option value="${v}" ${(e.scale ?? SCALE_DEFAULT) === v ? 'selected' : ''}>${l}: ${Math.floor(32767 / v)} clicks to the end</option>`).join('')}</select></label>
      <div class="row">
        <button class="switch" role="switch" aria-checked="${!!e.invert}" id="invert"><i></i>Anticlockwise counts up</button>
        <button id="zero">Back to the middle</button>
      </div>
      <div class="code"><span>In your robot code</span><code>panel.getRawAxis(${e.axis - 1});   // −1.0 to 1.0</code></div>` : ''}
    ${use === 'trigger' ? `
      <div class="chips">${[['lt', 'Left trigger'], ['rt', 'Right trigger']].map(([v, l]) => { const by = triggerTakenBy(state.map, v, addr, i);
        return `<button class="chip ${e.trigger === v ? 'blue' : ''}" data-trigger="${v}" ${by ? 'disabled' : ''} title="${by ? `already ${esc(by)}` : l}">${l}</button>`; }).join('')}</div>
      <p class="muted small">Each click moves the trigger one step, so robot code can count turns. That trigger stops working as button ${e.trigger === 'rt' ? 'RT' : 'LT'}.</p>
      <div class="code"><span>In your robot code</span><code>knob.update(gamepad1.${e.trigger === 'rt' ? 'right' : 'left'}_trigger);   // TriggerKnob: the running count</code></div>` : ''}
    ${use === 'buttons' ? `
      <div class="dirs"><label class="field">Clockwise presses ${pick('cw')}</label><label class="field">Anticlockwise presses ${pick('ccw')}</label></div>
      <p class="muted small">A short press for each click: good for stepping through modes or presets.</p>` : ''}`;
}

const sliderUse = (addr, ftc) => { const s = sliderAt(state.map, addr); return ftc ? s?.trigger ?? null : s?.axis <= 4 ? s.axis : 0; };

function sliderPanel(t, ftc) {
  const { addr } = t, use = sliderUse(addr, ftc);
  const chip = (v, l, by, on) => `<button class="chip ${on ? 'blue' : ''}" data-slto="${v}" ${by ? 'disabled' : ''} title="${by ? `already ${esc(by)}` : l}">${l}</button>`;
  return `
    <span class="eyebrow">Slider on ${esc(tileTitle(state.map, addr))}</span>
    <h2>${!use ? 'Does nothing' : ftc ? `${use === 'rt' ? 'Right' : 'Left'} trigger` : `Axis ${use}`}</h2>
    <p class="muted small">Position now: ${sliderNow(t, ftc || !use ? 'percent' : 'axis')}</p>
    <div class="chips">${ftc ? [['lt', 'Left trigger'], ['rt', 'Right trigger']].map(([v, l]) => chip(v, l, triggerTakenBy(state.map, v, addr, 0), use === v)).join('')
      : [1, 2, 3, 4].map(a => chip(a, `Axis ${a}`, axisTakenBy(state.map, a, addr, 0), use === a)).join('')}
      ${use ? chip('', 'Nothing', '', false) : ''}</div>
    ${!use ? '' : ftc ? `
      <p class="muted small">The robot reads where the slider is. That trigger stops working as button ${use.toUpperCase()}. If the slider is unplugged it reads 0.</p>
      <div class="code"><span>In your robot code</span><code>gamepad1.${use === 'rt' ? 'right' : 'left'}_trigger   // 0.0 to 1.0</code></div>` : `
      <p class="muted small">If the slider is unplugged it reads 0, the middle.</p>
      <div class="code"><span>In your robot code</span><code>panel.getRawAxis(${use - 1});   // −1.0 to 1.0</code></div>`}
    ${use ? `<p class="notice small">The robot sees the slider's position from the moment it connects. Use it for a position or a limit, such as arm height or top speed, and do not drive a motor straight from it.</p>` : ''}
    ${sliderSettings(t)}`;
}

export function render(root, name) {
  const ftc = name === 'ftc';
  state.setup = name;
  const tiles = midiTiles(state.tiles);
  if (!state.sel) { const t = tiles.find(x => x.keys && !x.enc) ?? tiles[0]; state.sel = t ? (t.enc ? { addr: t.addr, knob: 0 } : t.axes === 1 ? { addr: t.addr, slider: 0 } : { addr: t.addr, key: 0 }) : null; }
  const s = state.sel;
  const t = tiles.find(x => x.addr === s?.addr);
  const { set, total } = boundCount(state.map, state.tiles);
  const label = (a, k) => { const b = keyBtns(state.map, a, k); return b.length ? b.map(n => nameOf(ftc, n)).join('+') : '?'; };
  const knobLabel = (a, i) => { const e = knobOf(state.map, a, i), u = knobUse(state.map, a, i, ftc ? 'ftc' : 'frc');
    return u === 'axis' ? `Axis ${e.axis}` : u === 'trigger' ? e.trigger.toUpperCase() : u === 'buttons' ? 'Clicks' : 'Knob'; };
  root.innerHTML = `
    <section class="intro row-between">
      <div>
        <h1>Your driver panel</h1>
        <p class="lead">Which competition? It decides what the Driver Station sees. Click a key, a knob or a display, or press a key on the panel.</p>
      </div>
      <div class="seg" role="radiogroup" aria-label="Competition">
        <a role="radio" aria-checked="${ftc}" class="${ftc ? 'on' : ''}" href="#ftc"><strong>FTC</strong><small>Shows up as an Xbox pad</small></a>
        <a role="radio" aria-checked="${!ftc}" class="${ftc ? '' : 'on'}" href="#frc"><strong>FRC</strong><small>Shows up as a joystick</small></a>
      </div>
    </section>
    <div class="progress card">
      <strong>${set} of ${total} keys have a button</strong>
      <span class="bar"><i style="width:${total ? (set / total) * 100 : 0}%"></i></span>
      ${set < total ? (freeBtns(state.map).length ? '<button id="number">Give the rest a button</button>'
        : `<span class="muted small">All ${BTN_MAX} button numbers are in use, so the rest share or go without.</span>`) : ''}
      <span class="row"><a href="#panel">Whole panel at once</a>${set < total ? '<a href="#teach">Teach by pressing</a>' : ''}</span>
    </div>
    <div class="split wide-panel">
      <section class="card stage" aria-label="Your board">
        ${board(tiles, { label, led: (a, k) => (keyBtns(state.map, a, k).length ? colourOf(state.map, keyBtns(state.map, a, k)[0]) : ownLight(state.map, a, k)?.rgb ?? ''), sel: s, knobLabel,
          sliderLabel: (a) => { const u = sliderUse(a, ftc); return !u ? 'Slider' : ftc ? u.toUpperCase() : `Axis ${u}`; } })}
        ${displays(s)}
      </section>
      <aside class="card panel">
        <a class="button primary big" href="#pictures">Next: pictures, score and scenes</a>
        ${s?.disp && segTiles().some(x => x.addr === s.disp) ? dispPanel(segTiles().find(x => x.addr === s.disp))
          : !t ? '<p class="muted">No keys or knobs to set.</p>' : s.slider != null ? sliderPanel(t, ftc) : s.knob != null ? knobPanel(t, s.knob, ftc) : keyPanel(t, s, ftc, name)}
      </aside>
    </div>
    <div class="foot">
      <a href="#choose">Back to setups</a>
      <a href="#save">Skip extras and save</a>
    </div>`;

  tick(root);
  root.onclick = async (e) => {
    if (sliderClick(e.target)) return;
    const el = e.target.closest('[data-key],[data-knob],[data-slider],[data-slto],[data-disp],#segshow,[data-btn],[data-preset],[data-ungroup],#combo,[data-rgb],[data-fx],[data-press],#number,[data-use],[data-axis],[data-trigger],#invert,#zero');
    if (!el || el.disabled) return;
    if (el.dataset.disp) { state.sel = { disp: +el.dataset.disp }; return rerender(); }
    if (el.id === 'segshow') return showDigits(root, s.disp);
    if (el.id === 'number') return pushMap(m => numberUnbound(m, state.tiles), 'Every key has a button now');
    const p = picked(el);
    if (p) { state.sel = p; return rerender(); }
    if (el.dataset.slto != null) {
      const v = el.dataset.slto;
      return pushSlider(s.addr, m => (ftc ? withFaderTrigger(m, s.addr, v || null) : withFaderAxis(m, s.addr, +v)),
        !v ? 'The slider does nothing' : ftc ? `The slider is the ${v === 'rt' ? 'right' : 'left'} trigger` : `The slider is axis ${v}`);
    }
    if (el.id === 'combo') { comboMode = !comboMode; return rerender(); }
    const k = s?.key != null ? s : null, kn = s?.knob != null ? s : null;
    const mine = k ? keyBtns(state.map, k.addr, k.key) : [];
    if (el.dataset.btn != null && k) {
      const n = +el.dataset.btn;
      if (comboMode && n) {
        const next = mine.includes(n) ? mine.filter(b => b !== n) : [...mine, n];
        return pushMap(m => withKeyButtons(m, k.addr, k.key, next), next.length ? `Key ${k.key + 1} presses ${next.map(b => nameOf(ftc, b)).join(' + ')}` : `Key ${k.key + 1} has no button`);
      }
      return pushMap(m => withKeyButton(m, k.addr, k.key, n), n ? `Key ${k.key + 1} is ${ftc ? slotOf(n) : `button ${n}`}` : `Key ${k.key + 1} has no button`);
    }
    if (el.dataset.preset && k) {
      const btns = el.dataset.preset.split('+').map(Number);
      return pushMap(m => withKeyButtons(m, k.addr, k.key, btns), `Key ${k.key + 1} presses ${btns.map(b => slotOf(b)).join(' + ')}`);
    }
    if (el.dataset.ungroup) {
      const [n, a, kk] = el.dataset.ungroup.split(',').map(Number);
      return pushMap(m => withoutFromButton(m, n, a, kk), `${where(a, kk)} no longer presses ${nameOf(ftc, n)}`);
    }
    const first = mine[0];
    if (el.dataset.rgb != null && first) return pushMap(m => withColour(m, first, el.dataset.rgb));
    if (el.dataset.fx && first) return pushMap(m => withEffect(m, first, el.dataset.fx));
    // no button: the key's own light (led.tile), for a key that is an indicator
    if (el.dataset.rgb != null && k) return pushMap(m => withOwnLight(m, k.addr, k.key, el.dataset.rgb));
    if (el.dataset.fx && k) return pushMap(m => withOwnLight(m, k.addr, k.key, '', el.dataset.fx));
    if (el.dataset.press && first) return pushMap(m => withPress(m, first, el.dataset.press === 'on' ? true : el.dataset.press === 'trail' ? 'trail' : false));
    if (!kn) return;
    const { addr, knob: i } = kn;
    if (el.dataset.use) {
      const u = el.dataset.use, cur = knobOf(state.map, addr, i) ?? {};
      if (u === 'none') return pushMap(m => withKnobButtons(withKnobTrigger(withKnobAxis(m, addr, i, 0), addr, i, null), addr, i, 0, 0), 'The knob does nothing');
      if (u === 'axis') {
        const a = [1, 2, 3, 4].find(x => !axisTakenBy(state.map, x, addr, i));
        if (!a) { setStatus('All four axes are taken: free one on another knob, slider or stick first', 'fault'); return rerender(); }
        return pushMap(m => withKnobAxis(m, addr, i, a), `The knob is axis ${a}`);
      }
      if (u === 'trigger') {
        const tr = ['rt', 'lt'].find(x => !triggerTakenBy(state.map, x, addr, i));
        if (!tr) { setStatus('Both triggers are in use: free one first', 'fault'); return rerender(); }
        return pushMap(m => withKnobTrigger(m, addr, i, tr), `The knob counts on ${tr === 'rt' ? 'the right' : 'the left'} trigger`);
      }
      // buttons: in this mode the axis or trigger must not win, so take it off
      const [cw, ccw] = cur.cw || cur.ccw ? [cur.cw ?? 0, cur.ccw ?? 0] : freeBtns(state.map, 2);
      return pushMap(m => withKnobButtons(ftc ? withKnobTrigger(m, addr, i, null) : withKnobAxis(m, addr, i, 0), addr, i, cw ?? 0, ccw ?? 0),
        'The knob presses a button per click');
    }
    if (el.dataset.axis) return pushMap(m => withKnobAxis(m, addr, i, +el.dataset.axis), `The knob is axis ${el.dataset.axis}`);
    if (el.dataset.trigger) return pushMap(m => withKnobTrigger(m, addr, i, el.dataset.trigger));
    if (el.id === 'invert') return pushMap(m => withKnobField(m, addr, i, 'invert', !(knobOf(m, addr, i)?.invert)));
    if (el.id === 'zero') {
      try { await state.client.encZero(knobOf(state.map, addr, i)?.axis); await refreshTiles({ rerender: false }); setStatus('Back to the middle'); }
      catch (err) { setStatus(`Not zeroed: ${err.message}`, 'fault'); }
      return rerender();
    }
  };
  root.onkeydown = (e) => { if (e.key === 'Enter' && e.target.id === 'segtry' && state.sel?.disp) showDigits(root, state.sel.disp); };
  root.onchange = (e) => {
    if (sliderChange(e.target)) return;
    const el = e.target, kn = state.sel?.knob != null ? state.sel : null;
    if (!kn) return;
    if (el.dataset.dir) {
      const cur = knobOf(state.map, kn.addr, kn.knob) ?? {}, v = +el.value;
      return pushMap(m => withKnobButtons(m, kn.addr, kn.knob, el.dataset.dir === 'cw' ? v : cur.cw ?? 0, el.dataset.dir === 'ccw' ? v : cur.ccw ?? 0));
    }
    if (el.id === 'scale') { const v = +el.value; return pushMap(m => withKnobField(m, kn.addr, kn.knob, 'scale', v === SCALE_DEFAULT ? null : v)); }
  };
}

