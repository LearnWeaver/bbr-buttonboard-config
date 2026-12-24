// 2e · MIDI controller (midi, PROTOCOL.md §8.10). Click a key or press it on
// the board, then pick the note, controller or program change it sends, or
// let the music program choose: Learn takes the next note or CC it sends.
// A knob sends a relative controller, a slider a controller's 0 to 127. Keys light when the program sends
// their note back, so a pad controller's lights work with no more setup.
import { state, pushMap, setStatus, render as rerender, go } from '../app.js';
import { midiTiles, freeCc, keysOf, btnOfKey, keyMidiOf, withKeyMidi, knobMidiOf, withKnobMidi, knobNotesOf, withKnobNotes, withNotesInOrder, parseMidi, formatMidi,
         colourOf, withColour, ensureOwnButton, tileTitle, MIDI_FIRST_NOTE } from '../model.js';
import { KINDS, midiText, noteName } from '../../src/midi.js';
import { sliderMidiOf, withSliderMidi } from '../../src/slider.js';
import { tickSliders, sliderNow, sliderSettings, pushSlider, leaveSliders, sliderClick, sliderChange } from '../sliderui.js';
import { board, swatches, picked, esc } from '../ui.js';

export const live = true;

let learning = null;        // {addr, key} or {addr, knob}: waiting for the program's next note or CC
let learnTimer = null;
let heard = null;           // the last message the program sent, in words, for "is it talking to the board?"
let unhook = null;

export function enter() { unhook = state.client?.on('midi', onMidi); }
export function leave() { unhook?.(); unhook = null; stopLearning(); leaveSliders(); }

export function onPress(k) { state.sel = k; rerender(); }

export const tick = tickSliders;

const short = (s) => {
  const a = parseMidi(s);
  if (!a || a.kind === 'none') return '';
  const ch = a.ch !== 1 ? ` ·${a.ch}` : '';
  return a.kind === 'note' ? `${noteName(a.num)}${ch}` : a.kind === 'cc' ? `CC ${a.num}${ch}` : `PC ${a.num}${ch}`;
};

// ---- learn ------------------------------------------------------------------------
function stopLearning() { clearTimeout(learnTimer); learnTimer = null; learning = null; }

function startLearning(target) {
  stopLearning();
  learning = target;
  learnTimer = setTimeout(() => { stopLearning(); setStatus('Nothing came from the computer. Is the program sending to the Button Board?', 'fault'); rerender(); }, 15000);
  rerender();
}

function onMidi(e) {
  const b = (e.data ?? '').match(/../g)?.map(h => parseInt(h, 16)) ?? [];
  const type = b[0] & 0xF0, ch = (b[0] & 0x0F) + 1;
  if (type !== 0x90 && type !== 0x80 && type !== 0xB0) return;           // notes and controllers only
  const msg = formatMidi({ kind: type === 0xB0 ? 'cc' : 'note', num: b[1], ch });
  heard = midiText(msg);
  if (!learning) return;
  const t = learning;
  stopLearning();
  if (t.knob != null) {
    if (type !== 0xB0) { setStatus('A knob sends a controller: move a control in the program, not a pad', 'fault'); return rerender(); }
    return pushMap(m => withKnobMidi(m, t.addr, t.knob, msg), `Turning knob ${t.knob + 1} sends ${midiText(msg)}`);
  }
  if (t.slider != null) {
    if (type !== 0xB0) { setStatus('A slider sends a controller: move a control in the program, not a pad', 'fault'); return rerender(); }
    return pushSlider(t.addr, m => withSliderMidi(m, t.addr, msg), `The slider sends ${midiText(msg)}`);
  }
  pushMap(m => withKeyMidi(m, t.addr, t.key, msg), `Key ${t.key + 1} sends ${midiText(msg)}`);
}

// ---- panels ------------------------------------------------------------------------
const chSelect = (ch, attr) => `<label class="field narrowf">Channel <select ${attr}>${Array.from({ length: 16 }, (_, i) =>
  `<option value="${i + 1}" ${ch === i + 1 ? 'selected' : ''}>${i + 1}${i === 9 ? ' (drums)' : ''}</option>`).join('')}</select></label>`;

function keyPanel(t, k) {
  const act = keyMidiOf(state.map, t.addr, k);
  const a = parseMidi(act) ?? { kind: 'none' };
  const btn = btnOfKey(state.map, t.addr, k);
  const isLearning = learning && learning.key === k && learning.addr === t.addr;
  return `
    <span class="eyebrow">Editing</span>
    <h2>${t.enc ? 'Pressing the knob' : `Key ${k + 1}`} <small class="muted">${esc(tileTitle(state.map, t.addr))}</small></h2>
    <p class="big-answer">${esc(midiText(act).replace(/^nothing$/, 'Sends nothing'))}</p>
    <div class="seg tabs" role="radiogroup" aria-label="What it sends">
      ${KINDS.map(([id, l]) => `<button role="radio" aria-checked="${a.kind === id}" class="${a.kind === id ? 'on' : ''}" data-kind="${id}">${l.replace(' (CC)', '')}</button>`).join('')}
    </div>
    ${a.kind === 'none' ? '<p class="muted small">Pick what it sends, or Learn it from your music program.</p>' : `
    <div class="row">
      <label class="field narrowf">${a.kind === 'note' ? 'Note' : a.kind === 'cc' ? 'Controller' : 'Program'}
        <input type="number" id="num" min="0" max="127" value="${a.num}"></label>
      ${a.kind === 'note' ? `<span class="notename">${noteName(a.num)}</span>` : ''}
      ${chSelect(a.ch, 'id="ch"')}
    </div>
    ${a.kind === 'note' ? `<div class="chips">${[-12, -1, 1, 12].map(d => `<button class="chip" data-step="${d}" ${a.num + d < 0 || a.num + d > 127 ? 'disabled' : ''}>${d > 0 ? '+' : '−'}${Math.abs(d) === 12 ? 'octave' : '1'}</button>`).join('')}</div>` : ''}
    <p class="muted small">${a.kind === 'note' ? 'Note on while held, note off when let go. Middle C is C4, 60.'
      : a.kind === 'cc' ? '127 while held, 0 when let go: a sustain pedal is 64.' : 'Sent once, when pressed. Programs use it to change sound or scene.'}</p>`}
    <div class="row">
      <button class="${isLearning ? 'primary' : ''}" data-learn="key">${isLearning ? 'Waiting: play a note or move a control in your program… (stop)' : 'Learn from your music program'}</button>
      ${act ? '<button class="link" data-kind="none">Make it send nothing</button>' : ''}
    </div>
    ${(t.leds ?? 0) > k ? `<div class="stack tight"><span class="label">Key light</span>${swatches(colourOf(state.map, btn))}
      <span class="muted small">${a.kind === 'pc' ? 'A program change has no light to send back.' : 'When your program sends this note or controller back, the key lights in this colour (white if none) and goes dark again on 0.'}</span></div>` : ''}`;
}

function knobPanel(t, i) {
  const act = knobMidiOf(state.map, t.addr, i);
  const a = parseMidi(act) ?? { kind: 'none' };
  const [cwN, ccwN] = knobNotesOf(state.map, t.addr, i).map(x => parseMidi(x) ?? { kind: 'none' });
  const notes = !act && (cwN.kind !== 'none' || ccwN.kind !== 'none');
  const mode = act ? 'cc' : notes ? 'notes' : 'none';
  const isLearning = learning && learning.knob === i && learning.addr === t.addr;
  return `
    <span class="eyebrow">Editing</span>
    <h2>Turning knob ${i + 1} <small class="muted">${esc(tileTitle(state.map, t.addr))}</small></h2>
    <p class="big-answer">${act ? esc(midiText(act)) : notes ? `${esc(midiText(formatMidi(cwN)))} one way, ${esc(midiText(formatMidi(ccwN)))} the other` : 'Sends nothing'}</p>
    <div class="seg small-seg" role="radiogroup" aria-label="What turning it sends">
      ${[['on', 'cc', 'A controller'], ['notes', 'notes', 'Two notes'], ['off', 'none', 'Nothing']].map(([v, id, l]) =>
        `<button role="radio" aria-checked="${mode === id}" class="${mode === id ? 'on' : ''}" data-kcc="${v}">${l}</button>`).join('')}
    </div>
    ${notes ? `<div class="row">
      <label class="field narrowf">Clockwise note <input type="number" id="kcw" min="0" max="127" value="${cwN.num ?? 60}"></label>
      <label class="field narrowf">Anticlockwise note <input type="number" id="kccw" min="0" max="127" value="${ccwN.num ?? 59}"></label>
      ${chSelect(cwN.ch ?? 1, 'id="knch"')}</div>
      <p class="muted small">Each click plays its note briefly: for stepping through presets, scenes or cue lists.</p>` : ''}
    ${act ? `<div class="row">
      <label class="field narrowf">Controller <input type="number" id="knum" min="0" max="127" value="${a.num}"></label>
      ${chSelect(a.ch, 'id="kch"')}</div>
      <p class="muted small">Relative: each click sends 65 clockwise and 63 anticlockwise (more for a quick turn).
        In your program pick <strong>Relative (64)</strong>, also called <em>Relative 2</em> or <em>binary offset</em>, so the knob never jumps.</p>` : ''}
    <button class="${isLearning ? 'primary' : ''}" data-learn="knob">${isLearning ? 'Waiting: move a control in your program… (stop)' : 'Learn from your music program'}</button>
    ${(t.keys ?? 0) > i ? `<button class="button" data-key="${t.addr},${i}">What pressing it sends: ${esc(midiText(keyMidiOf(state.map, t.addr, i)))}</button>` : ''}`;
}

function sliderPanel(t) {
  const act = sliderMidiOf(state.map, t.addr), a = parseMidi(act) ?? { kind: 'none' };
  const isLearning = learning && learning.slider === 0 && learning.addr === t.addr;
  return `
    <span class="eyebrow">Editing</span>
    <h2>Slider <small class="muted">${esc(tileTitle(state.map, t.addr))}</small></h2>
    <p class="big-answer">${act ? esc(midiText(act)) : 'Sends nothing'}</p>
    <div class="seg small-seg" role="radiogroup" aria-label="What moving it sends">
      ${[['on', 'A controller'], ['off', 'Nothing']].map(([v, l]) =>
        `<button role="radio" aria-checked="${!!act === (v === 'on')}" class="${!!act === (v === 'on') ? 'on' : ''}" data-scc="${v}">${l}</button>`).join('')}
    </div>
    ${act ? `<div class="row">
      <label class="field narrowf">Controller <input type="number" id="snum" min="0" max="127" value="${a.num}"></label>
      ${chSelect(a.ch, 'id="sch"')}</div>
      <p class="muted small">Sends its position, 0 to 127, as you move it. Volume is 7, but most programs let you pick any number and Learn it.
        It sends nothing until it is moved, so connecting the board never makes a level jump.</p>` : ''}
    <p>Now at ${sliderNow(t, 'midi')}</p>
    <button class="${isLearning ? 'primary' : ''}" data-learn="slider">${isLearning ? 'Waiting: move a control in your program… (stop)' : 'Learn from your music program'}</button>
    ${sliderSettings(t)}`;
}

export function render(root) {
  state.setup = 'midi';
  const tiles = midiTiles(state.tiles);
  if (!state.sel && tiles.length) {
    const t = tiles.find(x => x.keys && !x.enc) ?? tiles[0];
    state.sel = t.enc ? { addr: t.addr, knob: 0 } : t.axes === 1 ? { addr: t.addr, slider: 0 } : { addr: t.addr, key: 0 };
  }
  const t = tiles.find(x => x.addr === state.sel?.addr);
  const keys = keysOf(state.tiles).length;
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Make your MIDI controller</h1>
        <p class="lead">Click a key here, or <strong>press it on the board</strong>, then choose what it plays. Your music program sees the board as a MIDI device called Button Board.</p></div>
      <div class="stack tight lay">
        <span class="label">Every key, in order</span>
        <div class="row"><label class="field narrowf">From note <input type="number" id="from" min="0" max="127" value="${MIDI_FIRST_NOTE}"></label>
          <button id="lay">Lay out ${keys} notes</button></div>
      </div>
    </section>
    <div class="split">
      <section class="card stage" aria-label="Your board">
        ${board(tiles, {
          label: (a, k) => short(keyMidiOf(state.map, a, k)),
          led: (a, k) => colourOf(state.map, btnOfKey(state.map, a, k)),
          knobLabel: (a, i) => short(knobMidiOf(state.map, a, i)) || 'Knob',
          sliderLabel: (a) => short(sliderMidiOf(state.map, a)) || 'Slider',
          sel: state.sel })}
        <p class="muted small">${heard ? `Last from your program: ${esc(heard)}.` : 'Nothing from your program yet. When it sends notes to the Button Board, the keys with those notes light.'}</p>
      </section>
      <aside class="card panel">
        <button class="primary big" id="next">Looks good, save it</button>
        ${!t ? '<p class="muted">Select a key.</p>' : state.sel.slider != null ? sliderPanel(t) : state.sel.knob != null ? knobPanel(t, state.sel.knob) : keyPanel(t, state.sel.key)}
      </aside>
    </div>
    <div class="foot">
      <a href="#choose">Back to setups</a>
    </div>`;

  tick(root);
  root.onclick = async (e) => {
    if (sliderClick(e.target)) return;
    const el = e.target.closest('[data-key],[data-knob],[data-slider],[data-scc],[data-kind],[data-step],[data-learn],[data-kcc],[data-rgb],#lay,#next');
    if (!el || el.disabled) return;
    const s = state.sel;
    if (el.id === 'next') return go('save');
    if (el.id === 'lay') {
      const from = Math.max(0, Math.min(127, Math.round(+root.querySelector('#from').value) || 0));
      if (keysOf(state.tiles).some(({ addr, key }) => keyMidiOf(state.map, addr, key)) && !confirm(`Give every key a note from ${noteName(from)} (${from}) upward? What each key sends now is replaced.`)) return;
      return pushMap(m => withNotesInOrder(m, state.tiles, from), `Every key plays a note, from ${noteName(from)} up`);
    }
    const p = picked(el);
    if (p) { state.sel = p; stopLearning(); return rerender(); }
    if (el.dataset.learn) {
      if (learning) { stopLearning(); return rerender(); }
      return startLearning(el.dataset.learn === 'knob' ? { addr: s.addr, knob: s.knob } : el.dataset.learn === 'slider' ? { addr: s.addr, slider: 0 } : { addr: s.addr, key: s.key });
    }
    if (el.dataset.scc && s?.slider != null) {
      if (el.dataset.scc === 'off') return pushMap(m => withSliderMidi(m, s.addr, ''), 'The slider sends nothing');
      if (sliderMidiOf(state.map, s.addr)) return;
      const cc = `cc:${freeCc(state.map)}`;
      return pushSlider(s.addr, m => withSliderMidi(m, s.addr, cc), `The slider sends ${midiText(cc)}`);
    }
    if (el.dataset.kcc && s?.knob != null) {
      if (el.dataset.kcc === 'off') return pushMap(m => withKnobNotes(m, s.addr, s.knob, '', ''), `Turning knob ${s.knob + 1} sends nothing`);
      if (el.dataset.kcc === 'notes') {
        if (knobNotesOf(state.map, s.addr, s.knob).some(Boolean) && !knobMidiOf(state.map, s.addr, s.knob)) return;
        return pushMap(m => withKnobNotes(m, s.addr, s.knob, 'note:60', 'note:59'), `Turning knob ${s.knob + 1} plays notes 60 and 59`);
      }
      if (knobMidiOf(state.map, s.addr, s.knob)) return;
      const cc = freeCc(state.map);
      return pushMap(m => withKnobMidi(withKnobNotes(m, s.addr, s.knob, '', ''), s.addr, s.knob, `cc:${cc}`), `Turning knob ${s.knob + 1} sends CC ${cc}`);
    }
    if (s?.key == null) return;
    const cur = parseMidi(keyMidiOf(state.map, s.addr, s.key)) ?? { kind: 'none' };
    if (el.dataset.kind) {
      const kind = el.dataset.kind;
      if (kind === cur.kind) return;
      const v = kind === 'none' ? '' : formatMidi({ kind, num: cur.kind === 'none' ? (kind === 'note' ? 60 : kind === 'cc' ? 64 : 0) : cur.num, ch: cur.ch ?? 1 });
      return pushMap(m => withKeyMidi(m, s.addr, s.key, v), v ? `Key ${s.key + 1} sends ${midiText(v)}` : `Key ${s.key + 1} sends nothing`);
    }
    if (el.dataset.step) {
      const v = formatMidi({ ...cur, num: cur.num + +el.dataset.step });
      return pushMap(m => withKeyMidi(m, s.addr, s.key, v), `Key ${s.key + 1} sends ${midiText(v)}`);
    }
    if (el.dataset.rgb != null)
      return pushMap(m => { const [m2, b] = ensureOwnButton(m, s.addr, s.key); return withColour(m2, b, el.dataset.rgb); });
  };

  root.onchange = (e) => {
    if (sliderChange(e.target)) return;
    const el = e.target, s = state.sel;
    const n = (v) => Math.max(0, Math.min(127, Math.round(+v) || 0));
    if ((el.id === 'num' || el.id === 'ch') && s?.key != null) {
      const cur = parseMidi(keyMidiOf(state.map, s.addr, s.key));
      const v = formatMidi({ kind: cur.kind, num: n(root.querySelector('#num').value), ch: +root.querySelector('#ch').value });
      return pushMap(m => withKeyMidi(m, s.addr, s.key, v), `Key ${s.key + 1} sends ${midiText(v)}`);
    }
    if ((el.id === 'kcw' || el.id === 'kccw' || el.id === 'knch') && s?.knob != null) {
      const ch = +root.querySelector('#knch').value;
      const cw = formatMidi({ kind: 'note', num: n(root.querySelector('#kcw').value), ch });
      const ccw = formatMidi({ kind: 'note', num: n(root.querySelector('#kccw').value), ch });
      return pushMap(m => withKnobNotes(m, s.addr, s.knob, cw, ccw), `Turning knob ${s.knob + 1} plays ${midiText(cw)} and ${midiText(ccw)}`);
    }
    if ((el.id === 'snum' || el.id === 'sch') && s?.slider != null) {
      const v = formatMidi({ kind: 'cc', num: n(root.querySelector('#snum').value), ch: +root.querySelector('#sch').value });
      return pushSlider(s.addr, m => withSliderMidi(m, s.addr, v), `The slider sends ${midiText(v)}`);
    }
    if ((el.id === 'knum' || el.id === 'kch') && s?.knob != null) {
      const v = formatMidi({ kind: 'cc', num: n(root.querySelector('#knum').value), ch: +root.querySelector('#kch').value });
      return pushMap(m => withKnobMidi(m, s.addr, s.knob, v), `Turning knob ${s.knob + 1} sends ${midiText(v)}`);
    }
  };
}
