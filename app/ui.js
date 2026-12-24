// Pieces every screen draws: escaping, the board drawn as it is plugged in,
// colour swatches. Plain strings, as web/src's screens build them.
import { state } from './app.js';
import { tileTitle } from './model.js';
import { lineLook, lineAttr, INK_NAMES } from './extras.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Key colours as an RGB LED shows them: full-strength hues, since a WS2812 renders a muted screen colour as a dim, tinted
// one; the brightness cap does the dimming (§8.7). Anything else is the picker.
export const COLOURS = [
  ['Red', 'FF0000'], ['Orange', 'FF4000'], ['Amber', 'FFA000'], ['Yellow', 'FFFF00'],
  ['Lime', '80FF00'], ['Green', '00FF00'], ['Spring green', '00FF80'], ['Cyan', '00FFFF'],
  ['Sky blue', '0080FF'], ['Blue', '0000FF'], ['Violet', '8000FF'], ['Magenta', 'FF00FF'],
  ['Pink', 'FF0060'], ['White', 'FFFFFF'], ['Warm white', 'FFB060'], ['Dim white', '303030'],
];
export const EFFECTS = [['solid', 'Steady'], ['blink', 'Blink'], ['fast', 'Fast blink'], ['breathe', 'Breathe']];

/**
 * A row of colour buttons carrying `attr` (data-rgb by default), a picker for
 * any other colour, and Off. `cur` is six hex digits, '' for off. `extra` goes
 * first (Scenes' "Usual"); Off carries `offValue`. The picker's input carries
 * data-pick-as, which app.js turns into a click carrying the chosen colour, so
 * a screen handles a picked colour exactly as a swatch.
 */
export function swatches(cur, { attr = 'rgb', offValue = '', extra = '', offLabel = 'Off', noOff = false } = {}) {
  const c = (cur ?? '').toUpperCase();
  const custom = /^[0-9A-F]{6}$/.test(c) && !COLOURS.some(([, h]) => h === c);
  const offSel = offValue === '' ? !c : c === offValue.toUpperCase();
  return `<div class="swatches">
    ${extra}
    ${COLOURS.map(([n, h]) => `<button class="swatch ${c === h ? 'sel' : ''}" data-${attr}="${h}" style="background:#${h}" aria-label="${n}" title="${n}"></button>`).join('')}
    <label class="swatch pick ${custom ? 'sel' : ''}" title="Any colour" ${custom ? `style="background:#${c}"` : ''}>
      <input type="color" data-pick-as="${attr}" value="#${custom ? c.toLowerCase() : 'ffffff'}" aria-label="Any colour"></label>
    ${noOff ? '' : `<button class="swatch off ${offSel ? 'sel' : ''}" data-${attr}="${offValue}" aria-label="${offLabel}">${offLabel}</button>`}
  </div>`;
}

/** Effect chips (data-fx) and, for a key's own light, the flash while it is held (data-press). */
export function effects(fx, press) {
  return `<div class="chips">${EFFECTS.map(([id, l]) => `<button class="chip ${fx === id ? 'blue' : ''}" data-fx="${id}" aria-pressed="${fx === id}">${l}</button>`).join('')}</div>
    ${press === undefined ? '' : pressChips(press)}`;
}

/** The flash while a key is held (data-press): on, off or the colour trail. Alone, for a key with no colour. */
export const pressChips = (press) => `<div class="chips">
      <button class="chip ${press === true ? 'blue' : ''}" data-press="${press === true ? 'off' : 'on'}" aria-pressed="${press === true}">Flash when pressed</button>
      <button class="chip ${press === 'trail' ? 'blue' : ''}" data-press="${press === 'trail' ? 'off' : 'trail'}" aria-pressed="${press === 'trail'}">Colour trail</button></div>`;

/**
 * The input tiles as they sit, each key a button carrying data-key="addr,key"
 * and each knob data-knob="addr,idx". `label(addr, key)` is the text on a key,
 * `led(addr, key)` its colour, `sel` the selection ({addr, key} or {addr, knob}).
 * For many keys at once: `picked(addr, key)` marks a key chosen, `mark(addr,
 * key)` adds a class of the screen's, and `extra(tile)` goes beside the title.
 */
export function board(tiles, { label, led = () => '', sel = null, knobLabel = () => '', sliderLabel = () => '', title = (addr) => tileTitle(state.map, addr),
                               picked: isPicked = () => false, extra = () => '', mark = () => '' }) {
  if (!tiles.length) return '<p class="muted">No tiles with keys are plugged in. Plug one into the chain and it shows up here.</p>';
  return `<div class="board">${tiles.map(t => `
    <div class="tile">
      <div class="tile-head"><button class="tile-name" data-rename="${t.addr}" title="Click to name this tile">${esc(title(t.addr))} · ${esc(t.geom.name)}<span class="pen" aria-hidden="true">✎</span></button>${extra(t)}</div>
      ${(t.enc ?? 0) ? `<div class="knobs">${Array.from({ length: t.enc }, (_, i) => `
        <button class="knob ${sel && sel.addr === t.addr && sel.knob === i ? 'sel' : ''}" data-knob="${t.addr},${i}"
          aria-label="Knob ${i + 1} on tile ${t.addr}">${esc(knobLabel(t.addr, i))}</button>`).join('')}</div>` : ''}
      ${t.axes === 1 ? `<button class="fader ${sel && sel.addr === t.addr && sel.slider === 0 ? 'sel' : ''}" data-slider="${t.addr},0" aria-label="Slider on tile ${t.addr}">
        <span class="track" data-fader="${t.addr}"><i></i></span><span class="key-label">${esc(sliderLabel(t.addr))}</span></button>` : ''}
      ${(t.keys ?? 0) && !(t.enc ?? 0) ? `<div class="keys ${t.geom.shape}" style="grid-template-columns:repeat(${t.geom.cols},minmax(0,1fr))">
        ${Array.from({ length: t.keys }, (_, k) => {
          const cell = t.geom.cells?.[k];
          const pos = cell ? `grid-row:${cell[0]};grid-column:${cell[1]};` : '';
          const c = led(t.addr, k);
          return `<button class="key ${sel && sel.addr === t.addr && sel.key === k ? 'sel' : ''} ${isPicked(t.addr, k) ? 'picked' : ''} ${mark(t.addr, k)}" data-key="${t.addr},${k}"
            style="${pos}${c ? `--led:#${c};` : ''}" aria-label="Key ${k + 1} on tile ${t.addr}">
            <span class="led"></span><span class="key-label">${esc(label(t.addr, k))}</span></button>`;
        }).join('')}
      </div>` : ''}
      ${(t.keys ?? 0) && (t.enc ?? 0) ? `<p class="tiny muted">${Array.from({ length: t.keys }, (_, k) =>
        `Pressing knob ${k + 1}: <button class="link ${sel && sel.addr === t.addr && sel.key === k ? 'sel' : ''}" data-key="${t.addr},${k}">${esc(label(t.addr, k)) || 'nothing'}</button>`).join(' · ')}</p>` : ''}
    </div>`).join('')}</div>`;
}

/** The key, knob or slider a click landed on, as a selection, or null. */
export function picked(el) {
  if (el.dataset.key) { const [addr, key] = el.dataset.key.split(',').map(Number); return { addr, key }; }
  if (el.dataset.knob) { const [addr, knob] = el.dataset.knob.split(',').map(Number); return { addr, knob }; }
  if (el.dataset.slider) { const [addr, slider] = el.dataset.slider.split(',').map(Number); return { addr, slider }; }
  return null;
}

// ---- a display line's look -----------------------------------------------------
const cap = (w) => w[0].toUpperCase() + w.slice(1);

/**
 * Controls for one line's look, keyed by `key` (any string the screen can
 * find again): on a colour panel a letter colour, a background colour and
 * Tall; on a mono one Normal or Inverted, and Tall.
 */
export function lineControls(attr, colour, key, { canTall = true } = {}) {
  const l = lineLook(attr);
  // seven-segment digits ignore double height (§14.11), so they are not offered it
  const tall = !canTall ? '' : `<label class="talls"><input type="checkbox" data-lstall="${key}" ${l.tall ? 'checked' : ''}> Tall</label>`;
  if (!colour) return `<span class="lineui"><select data-lsmono="${key}" aria-label="Look">
    <option value="normal" ${l.ink === 'black' ? '' : 'selected'}>Normal</option><option value="inverse" ${l.ink === 'black' ? 'selected' : ''}>Inverted</option></select>${tall}</span>`;
  const pick = (which, cur) => `<select data-ls${which}="${key}" aria-label="${which === 'ink' ? 'Letters' : 'Background'}">${INK_NAMES.map(n =>
    `<option value="${n}" ${cur === n ? 'selected' : ''}>${cap(n)}</option>`).join('')}</select>`;
  return `<span class="lineui">${pick('ink', l.ink)} on ${pick('paper', l.paper)}${tall}</span>`;
}

/** The ATTR the controls for `key` under `root` say, or null for black on black. */
export function lineFromControls(root, key) {
  const q = (a) => root.querySelector(`[data-ls${a}="${key}"]`);
  const tall = !!q('tall')?.checked;
  if (q('mono')) return lineAttr(q('mono').value === 'inverse' ? { ink: 'black', paper: 'white', tall } : { tall });
  return lineAttr({ ink: q('ink')?.value ?? 'white', paper: q('paper')?.value ?? 'black', tall });
}
