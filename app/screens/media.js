// 2a · Media pad (desk, PROTOCOL.md §8.9). Click a key or press it on the
// board, then pick what it sends from words, not codes.
import { state, pushMap, setStatus, render as rerender, go } from '../app.js';
import { inputTiles, btnOfKey, keyActionOf, withKeyAction, knobActions, withKnob, colourOf, withColour, ensureOwnButton, effectOf, pressOf, withEffect, withPress, tileTitle } from '../model.js';
import { MEDIA, MOUSE, actionText, chordOf, canonical } from '../../src/desk.js';
import { board, swatches, effects, pressChips, picked, esc } from '../ui.js';

export const live = true;

let tab = 'media', recording = false, stopRec = null;

export function leave() { stopRec?.(); }

const KNOB_TURNS = [['vol_up,vol_down', 'Volume'], ['scroll_up,scroll_down', 'Scroll'], ['bright_up,bright_down', 'Brightness'], ['next,prev', 'Next / previous track']];

const TRY = { play_pause: 'start or stop what is playing', next: 'skip to the next track', prev: 'go back a track', mute: 'go quiet',
  vol_up: 'get louder', vol_down: 'get quieter', stop: 'stop playing', bright_up: 'turn the screen brighter', bright_down: 'dim the screen',
  calc: 'open the calculator', browser: 'open the web browser' };

export function onPress(k) { state.sel = k; tab = tabOf(keyActionOf(state.map, k.addr, k.key)); rerender(); }

const tabOf = (a) => (MOUSE.some(([n]) => n === a) ? 'mouse' : a && !MEDIA.some(([n]) => n === a) ? 'shortcut' : 'media');

function keyPanel(t, k) {
  const a = keyActionOf(state.map, t.addr, k);
  const btn = btnOfKey(state.map, t.addr, k);
  const list = tab === 'mouse' ? MOUSE.map(([n, l]) => [n, l]) : MEDIA.map(([n, , l]) => [n, l]);
  return `
    <span class="eyebrow">Editing</span>
    <h2>${t.enc ? `Pressing the knob` : `Key ${k + 1}`} <small class="muted">${esc(tileTitle(state.map, t.addr))}</small></h2>
    <div class="seg tabs" role="tablist">
      ${[['media', 'Media'], ['shortcut', 'Shortcut'], ['mouse', 'Mouse']].map(([id, l]) =>
        `<button role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-tab="${id}">${l}</button>`).join('')}
    </div>
    ${tab === 'shortcut' ? `
      <div class="record">
        <button class="${recording ? 'primary' : ''} big" id="record">${recording ? 'Press the shortcut on your keyboard…' : 'Record a shortcut'}</button>
        <label class="field">Or type it <input id="chord" value="${esc(tabOf(a) === 'shortcut' ? a : '')}" placeholder="ctrl+shift+m" spellcheck="false"></label>
      </div>
      <p class="muted small">Keys are sent by where they sit on a keyboard, so the shortcut works the same on any layout.</p>`
    : `<div class="choices">${list.map(([n, l]) =>
        `<button class="choice ${a === n ? 'sel' : ''}" data-action="${n}">${esc(l)}</button>`).join('')}</div>`}
    <button class="link" data-action="">Make it do nothing</button>
    ${(t.leds ?? 0) > k ? `<div class="stack tight"><span class="label">Key light</span>${swatches(colourOf(state.map, btn))}
      ${colourOf(state.map, btn) ? effects(effectOf(state.map, btn), pressOf(state.map, btn)) : btn ? pressChips(pressOf(state.map, btn)) : ''}</div>` : ''}
    ${a ? `<p class="try">Try it now: press it and your computer should ${esc(TRY[a] ?? `get ${actionText(a)}`)}.</p>` : ''}`;
}

function knobPanel(t, i) {
  const [up, down] = knobActions(state.map, t.addr, i);
  const cur = `${up},${down}`;
  return `
    <span class="eyebrow">Editing</span>
    <h2>Turning knob ${i + 1} <small class="muted">${esc(tileTitle(state.map, t.addr))}</small></h2>
    <div class="choices">${KNOB_TURNS.map(([v, l]) => `<button class="choice ${cur === v ? 'sel' : ''}" data-turn="${v}">${l}</button>`).join('')}</div>
    <p class="muted small">${up || down ? `Clockwise sends ${esc(actionText(up))}, anticlockwise ${esc(actionText(down))}, once per click.` : 'Pick what a turn does.'}</p>
    <div class="dirs">
      <label class="field">Clockwise sends <input data-kturn="up" value="${esc(up)}" placeholder="ctrl+z" spellcheck="false"></label>
      <label class="field">Anticlockwise sends <input data-kturn="down" value="${esc(down)}" placeholder="ctrl+shift+z" spellcheck="false"></label>
    </div>
    <p class="muted small">Or your own: a shortcut, a media key such as <code>vol_up</code> or <code>next</code>, or a mouse action such as <code>scroll_up</code>, typed for each way.</p>
    ${(t.keys ?? 0) > i ? `<button class="button" data-key="${t.addr},${i}">What pressing it does: ${esc(actionText(keyActionOf(state.map, t.addr, i)))}</button>` : ''}`;
}

export function render(root) {
  const tiles = inputTiles(state.tiles);
  if (!state.sel && tiles.length) {
    const t = tiles.find(x => x.keys && !x.enc) ?? tiles[0];
    state.sel = t.enc ? { addr: t.addr, knob: 0 } : { addr: t.addr, key: 0 };
  }
  const t = tiles.find(x => x.addr === state.sel?.addr);
  root.innerHTML = `
    <section class="intro">
      <h1>Make your media pad</h1>
      <p class="lead">Click a key here, or just <strong>press it on the board</strong>. Changes work straight away, so you can try them.</p>
    </section>
    <div class="split">
      <section class="card stage" aria-label="Your board">
        ${board(tiles, {
          label: (a, k) => actionText(keyActionOf(state.map, a, k)).replace(/^nothing$/, ''),
          led: (a, k) => colourOf(state.map, btnOfKey(state.map, a, k)),
          knobLabel: (a, i) => { const [u] = knobActions(state.map, a, i); return u ? actionText(u).replace(/ up$/, '') : 'Knob'; },
          sel: state.sel })}
      </section>
      <aside class="card panel">
        <button class="primary big" id="next">Looks good, save it</button>
        ${!t ? '<p class="muted">Select a key.</p>' : state.sel.knob != null ? knobPanel(t, state.sel.knob) : keyPanel(t, state.sel.key)}
      </aside>
    </div>
    <div class="foot">
      <a href="#choose">Back to setups</a>
    </div>`;

  root.onclick = async (e) => {
    const el = e.target.closest('[data-key],[data-knob],[data-tab],[data-action],[data-turn],[data-rgb],[data-fx],[data-press],#record,#next');
    if (!el) return;
    const s = state.sel;
    if (el.id === 'next') return go('save');
    const p = picked(el);
    if (p) { state.sel = p; if (p.key != null) tab = tabOf(keyActionOf(state.map, p.addr, p.key)); return rerender(); }
    if (el.dataset.tab) { tab = el.dataset.tab; return rerender(); }
    if (el.id === 'record') return startRecording();
    if (el.dataset.action != null && s?.key != null)
      return pushMap(m => withKeyAction(m, s.addr, s.key, el.dataset.action),
        el.dataset.action ? `Key ${s.key + 1} sends ${actionText(el.dataset.action)}` : `Key ${s.key + 1} does nothing`);
    if (el.dataset.turn && s?.knob != null) {
      const [up, down] = el.dataset.turn.split(',');
      return pushMap(m => withKnob(m, s.addr, s.knob, up, down), `Turning the knob: ${KNOB_TURNS.find(([v]) => v === el.dataset.turn)[1]}`);
    }
    if (el.dataset.rgb != null && s?.key != null)
      return pushMap(m => { const [m2, b] = ensureOwnButton(m, s.addr, s.key); return withColour(m2, b, el.dataset.rgb); });
    const b = s?.key != null ? btnOfKey(state.map, s.addr, s.key) : 0;
    if (el.dataset.fx && b) return pushMap(m => withEffect(m, b, el.dataset.fx));
    if (el.dataset.press && b) return pushMap(m => withPress(m, b, el.dataset.press === 'on' ? true : el.dataset.press === 'trail' ? 'trail' : false));
  };
  for (const inp of root.querySelectorAll('[data-kturn]')) inp.onchange = () => {
    const s = state.sel;
    const [up, down] = [...root.querySelectorAll('[data-kturn]')].map(x => x.value.trim().toLowerCase());
    const cu = up ? canonical(up) : '', cd = down ? canonical(down) : '';
    const bad = cu === null ? up : cd === null ? down : null;
    if (bad !== null) { setStatus(`"${bad}" is not something the board can send. Try ctrl+z, vol_up or scroll_up.`, 'fault'); return rerender(); }
    pushMap(m => withKnob(m, s.addr, s.knob, cu, cd), `Turning the knob sends ${actionText(cu)} and ${actionText(cd)}`);
  };
  const chord = root.querySelector('#chord');
  if (chord) chord.onchange = () => {
    const c = canonical(chord.value.trim().toLowerCase());
    if (c === null) { setStatus(`"${chord.value}" is not a shortcut the board can send. Try ctrl+shift+m or f13.`, 'fault'); return rerender(); }
    const s = state.sel;
    pushMap(m => withKeyAction(m, s.addr, s.key, c), `Key ${s.key + 1} sends ${actionText(c)}`);
  };
}

// One shortcut from the computer's own keyboard. Esc on its own cancels.
function startRecording() {
  stopRec?.();
  recording = true; rerender();
  const onKey = (e) => {
    e.preventDefault();
    const c = chordOf(e);
    if (e.code === 'Escape' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) { stop(); return rerender(); }
    if (!c) return;          // a modifier on its own: wait for the key
    stop();
    const s = state.sel;
    pushMap(m => withKeyAction(m, s.addr, s.key, c), `Key ${s.key + 1} sends ${actionText(c)}`);
  };
  const stop = () => { recording = false; stopRec = null; window.removeEventListener('keydown', onKey, true); };
  stopRec = stop;
  window.addEventListener('keydown', onKey, true);
}
