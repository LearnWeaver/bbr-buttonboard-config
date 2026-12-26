// Lighting (the map's `dmx` section, PROTOCOL.md §20.7): click a key or press
// it on the board, then pick the scene it plays. The scenes are made in Button
// Board Lighting and kept on the DMX tile, which is asked for their names, so
// nobody handles a scene number. Beside the setups, not one of them: a media
// pad or a robot panel can run lights as well.
import { state, pushMap, setStatus, render as rerender, go } from '../app.js';
import { inputTiles, btnOfKey, colourOf, tileTitle, ownLight, withOwnLight, withColour, ensureOwnButton, withoutButtons } from '../model.js';
import { dmxTiles, lightJob, lightKeys, lightText, withLightJob, withFader, readScenes, DMX_MAX_KEYS, FOG_HOLD } from '../../src/dmx.js';
import { faderTiles } from '../../src/slider.js';
import { board, swatches, picked, esc } from '../ui.js';

export const live = true;

let tileAddr = null;            // the DMX tile shown
let kind = null;                // the kind of job being picked for the selected key, before it has a scene
const scenesOf = new Map();     // DMX tile uid -> its scenes, 'reading' or 'failed'

export function enter() { scenesOf.clear(); kind = null; }        // they may have been saved again since
export function onPress(k) { state.sel = k; kind = null; rerender(); }

const KINDS = [['go', 'Play a scene'], ['next', 'Next step'], ['back', 'Step back'], ['blackout', 'Blackout'], ['release', 'Freeze'], ['hold', 'Hold for fog'], ['none', 'Nothing']];
const ABOUT = {
  next: 'Goes to the scene\'s next step. If the scene is not playing, it starts it.',
  back: 'Goes back one step, and waits there.',
  blackout: 'One press turns the lights off, the next brings them back.',
  release: 'Stops moving scenes and fades where they are.',
  hold: 'Fog comes out while the key is held. It stops when you let go, or after 30 seconds. Press again for more. Do not leave a fog machine unattended.',
};
const NO_FOG = 'The show on the DMX tile has no fog in it. Add your fog machine in Button Board Lighting and press Save to tile there. If you have done that, update the main module.';
const SCENE_KINDS = ['go', 'next', 'back'];

/** The scenes on DMX tile `t`, asked for the first time: a list, 'reading' or 'failed'. The Touch screen page uses it too. */
export function scenesOn(t) { load(t); return t && scenesOf.get(t.uid); }
export const forgetScenes = () => scenesOf.clear();

function load(t) {
  if (!t || scenesOf.has(t.uid)) return;
  scenesOf.set(t.uid, 'reading');
  readScenes(state.client, t.addr).then(s => scenesOf.set(t.uid, s), () => scenesOf.set(t.uid, 'failed'))
    .then(() => {
      const typing = location.hash === '#deck' && document.activeElement?.matches('input');    // it would lose its place
      if (['#lighting', '#deck'].includes(location.hash) && !typing) rerender();
    });
}

/** A scene's name, for lines about it here and on the Save screen; the number until the tile has been read. */
export function sceneName(tile, n) {
  const t = dmxTiles(state.tiles).find(x => !tile || x.addr === tile), s = t && scenesOf.get(t.uid);
  return Array.isArray(s) ? s.find(x => x.n === n)?.name ?? '' : `Scene ${n}`;
}
export const jobWords = (job) => lightText(job, (n) => sceneName(job.tile, n));

function keyPanel(t, k, dmx, scenes) {
  const job = lightJob(state.map, t.addr, k), btn = btnOfKey(state.map, t.addr, k);
  const on = kind ?? job?.op ?? 'none';
  const list = on === 'go' ? scenes : scenes.filter(s => s.cues > 1);
  const rgb = btn ? colourOf(state.map, btn) : ownLight(state.map, t.addr, k)?.rgb ?? '';
  return `
    <span class="eyebrow">Editing</span>
    <h2>${t.enc ? 'Pressing the knob' : `Key ${k + 1}`} <small class="muted">${esc(tileTitle(state.map, t.addr))}</small></h2>
    <p class="big-answer">${esc(jobWords(job) || 'Does nothing to the lights')}</p>
    ${!job && lightKeys(state.map) >= DMX_MAX_KEYS ? `<p class="notice small">All ${DMX_MAX_KEYS} lighting keys are in use. Set one to Nothing first.</p>` : `
    <div class="chips" role="radiogroup" aria-label="What it does to the lights">
      ${KINDS.map(([id, l]) => `<button class="chip ${on === id ? 'blue' : ''}" role="radio" aria-checked="${on === id}" data-kind="${id}">${l}</button>`).join('')}
    </div>
    ${on === 'hold' && !scenes.fog ? `<p class="notice small">${NO_FOG}</p>` : ABOUT[on] ? `<p class="muted small">${ABOUT[on]}</p>` : ''}
    ${!SCENE_KINDS.includes(on) ? '' : list.length ? `
    <div class="scenepick" role="radiogroup" aria-label="Scene">
      ${list.map(s => `<button class="choice ${job?.op === on && job.n === s.n && (job.tile ?? dmx.addr) === dmx.addr ? 'sel' : ''}" role="radio" aria-checked="${job?.op === on && job.n === s.n}" data-scene="${s.n}">
        <strong>${esc(s.name)}</strong>${s.cues > 1 ? `<small class="muted">${s.cues} steps${s.loop ? ', repeats' : ''}</small>` : ''}</button>`).join('')}
    </div>` : `<p class="muted small">${scenes.length ? 'None of the scenes on the tile has more than one step.' : 'There are no scenes to choose yet.'}</p>`}`}
    ${job?.op === 'go' && sceneName(job.tile, job.n) ? '<button data-try>Play it now</button>' : ''}
    ${(t.leds ?? 0) > k ? `<div class="stack tight"><span class="label">Key light</span>${swatches(rgb)}</div>` : ''}
    ${job && btn ? `<p class="muted small">This key also still does its job in ${esc(state.setup ? 'your setup' : 'the setup')} (button ${btn}). <button class="link" data-lightonly>Make it only do lighting</button></p>` : ''}`;
}

export function render(root) {
  const tiles = inputTiles(state.tiles), dts = dmxTiles(state.tiles), faders = faderTiles(state.tiles);
  const dmx = dts.find(t => t.addr === tileAddr) ?? dts[0];
  tileAddr = dmx?.addr ?? null;
  load(dmx);
  const read = dmx && scenesOf.get(dmx.uid), scenes = Array.isArray(read) ? read : [];
  if (!state.sel && tiles.length) {
    const t = tiles.find(x => x.keys && !x.enc) ?? tiles.find(x => x.keys);
    if (t) state.sel = { addr: t.addr, key: 0 };
  }
  const t = tiles.find(x => x.addr === state.sel?.addr);
  const level = state.map?.dmx?.level;
  const about = !dmx ? 'No DMX tile is plugged in. Plug one into the chain and its scenes show up here.'
    : read === 'reading' ? 'Reading the scenes on the tile…'
    : read === 'failed' ? 'The DMX tile did not answer. Check its cable, then read it again.'
    : !scenes.length ? 'There are no scenes on the DMX tile yet. Make some in Button Board Lighting and press Save to tile there.' : '';
  root.innerHTML = `
    <section class="intro">
      <h1>Run your lights</h1>
      <p class="lead">Click a key here, or <strong>press it on the board</strong>, then choose what it does to the lights. It works at once, so press it to try it.</p>
    </section>
    ${about ? `<p class="notice" style="margin-bottom:20px">${about}</p>` : ''}
    <div class="split">
      <section class="card stage" aria-label="Your board">
        ${board(tiles, { label: (a, k) => jobWords(lightJob(state.map, a, k)),
          led: (a, k) => { const b = btnOfKey(state.map, a, k); return b ? colourOf(state.map, b) : ownLight(state.map, a, k)?.rgb ?? ''; },
          sel: state.sel?.key != null ? state.sel : null })}
        <div class="row">
          ${dts.length > 1 ? `<label class="field">DMX tile <select id="tile">${dts.map(x => `<option value="${x.addr}" ${x === dmx ? 'selected' : ''}>${esc(tileTitle(state.map, x.addr))}</option>`).join('')}</select></label>` : ''}
          ${faders.length || level ? `<label class="field">Brightness slider <select id="fader">
            <option value="0">None, always full</option>
            ${faders.map(x => `<option value="${x.addr}" ${level?.addr === x.addr ? 'selected' : ''}>${esc(tileTitle(state.map, x.addr))}</option>`).join('')}
            ${level && !faders.some(x => x.addr === level.addr) ? `<option value="${level.addr}" selected>${esc(tileTitle(state.map, level.addr))}</option>` : ''}</select></label>` : ''}
          ${dmx && read !== 'reading' ? '<button class="link" id="reread">Read the scenes again</button>' : ''}
        </div>
        <p class="muted small">${lightKeys(state.map)} of ${DMX_MAX_KEYS} lighting keys used.</p>
      </section>
      <aside class="card panel">
        <button class="primary big" id="next">Looks good, save it</button>
        ${!t || state.sel.key == null ? '<p class="muted">Select a key.</p>' : !dmx && !lightJob(state.map, t.addr, state.sel.key) ? '<p class="muted">Plug in the DMX tile to choose scenes.</p>'
          : keyPanel(t, state.sel.key, dmx ?? {}, scenes)}
      </aside>
    </div>`;

  root.onclick = async (e) => {
    const el = e.target.closest('[data-key],[data-kind],[data-scene],[data-rgb],[data-try],[data-lightonly],#next,#reread');
    if (!el || el.disabled) return;
    if (el.id === 'next') return go('save');
    if (el.id === 'reread') { scenesOf.clear(); return rerender(); }
    const p = picked(el);
    if (p) { state.sel = p; kind = null; return rerender(); }
    const { addr, key } = state.sel, name = `Key ${key + 1}`;
    const set = (job) => { kind = null; return pushMap(m => withLightJob(m, addr, key, job, tileAddr), job ? `${name}: ${jobWords({ ...job, tile: tileAddr })}` : `${name} does nothing to the lights`); };
    if (el.dataset.kind) {
      const k = el.dataset.kind;
      if (k === 'none') return lightJob(state.map, addr, key) ? set(null) : (kind = null, rerender());
      if (SCENE_KINDS.includes(k)) { kind = k; return rerender(); }
      if (k === 'hold') {
        const t = dmxTiles(state.tiles).find(x => x.addr === tileAddr);
        if (!(t && scenesOf.get(t.uid)?.fog)) { kind = k; return rerender(); }      // say why not
        return set({ op: k, n: FOG_HOLD });
      }
      return set({ op: k });
    }
    if (el.dataset.scene != null) return set({ op: kind ?? lightJob(state.map, addr, key).op, n: +el.dataset.scene });
    if (el.dataset.lightonly != null) return pushMap(m => {
      const rgb = colourOf(m, btnOfKey(m, addr, key)), m2 = withoutButtons(m, [{ addr, key }]);
      return rgb ? withOwnLight(m2, addr, key, rgb) : m2;
    }, `${name} only does lighting now`);
    if (el.dataset.try != null) {
      const job = lightJob(state.map, addr, key);
      try { await state.client.dmxGo(job.tile ?? 'all', job.n, job.cue); setStatus(`Playing ${jobWords(job)}`); }
      catch (err) { setStatus(`Not played: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.dataset.rgb != null) return pushMap(m => {
      if (!btnOfKey(m, addr, key)) return withOwnLight(m, addr, key, el.dataset.rgb);
      const [m2, b] = ensureOwnButton(m, addr, key);
      return withColour(m2, b, el.dataset.rgb);
    });
  };
  root.onchange = (e) => {
    if (e.target.id === 'tile') { tileAddr = +e.target.value; return rerender(); }
    if (e.target.id === 'fader') {
      const a = +e.target.value;
      return pushMap(m => withFader(m, a, tileAddr), a ? `${tileTitle(state.map, a)} is the brightness of your lights` : 'No slider changes the brightness');
    }
  };
}
