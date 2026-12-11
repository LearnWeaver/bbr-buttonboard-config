// Extras · Scenes (the map's rumble entries, PROTOCOL.md §8.8): one robot
// code, named for what the robot is doing, and what it does to the whole
// panel: a picture on one display, words on others, colours on keys. Names
// live in this browser, per board; the code is what the robot sends.
import { state, pushMap, setStatus, render as rerender } from '../app.js';
import { inputTiles, btnOfKey, colourOf, tileTitle } from '../model.js';
import { sceneCodes, countCodes, nextSceneCode, sceneOf, withScenePicture, withSceneText, withSceneLight, withoutScene,
         sceneConst, mapRoom, textPanels, pictureTiles, isColourPanel, isSegTile } from '../extras.js';
import { seg7Cells, seg7Svg } from '../../src/seg7.js';
import { geom } from '../../src/tilegeom.js';
import { cssOf, ATTR_INVERSE, ATTR_DOUBLE } from '../../src/dispattr.js';
import { board, picked, esc, swatches, effects, COLOURS, lineControls, lineFromControls } from '../ui.js';
import { extrasNav } from './extrasnav.js';
import { thumbs, infoOf, isChecked, isChecking, checkSlots } from './slotcache.js';

export const live = true;

let code = 0;               // the scene being edited
let previewing = false;     // the panel shows a scene put there from here

export function enter() { previewing = false; }
export function onPress(k) { state.sel = k; rerender(); }

// ---- names, kept in this browser per board ----------------------------------
const NAMES_KEY = () => `bb.next.scenes.${state.hello?.serial ?? 'board'}`;
function names() { try { return JSON.parse(localStorage.getItem(NAMES_KEY()) ?? '{}'); } catch { return {}; } }
function setName(c, name) {
  const n = names();
  if (name) n[c] = name; else delete n[c];
  try { localStorage.setItem(NAMES_KEY(), JSON.stringify(n)); } catch { /* private window: the name lasts this visit */ }
}
function nameOf(c) {
  const given = names()[c];
  if (given) return given;
  const s = sceneOf(state.map, c);
  const words = s.texts.flatMap(t => t.rows).find(r => r.trim());
  return words ? words.trim() : s.picture ? `Picture ${s.picture.slot}` : `Scene ${c}`;
}

// ---- what each part looks like ------------------------------------------------

function textPreview(rows, attrs) {
  const out = [];
  for (let r = 0; r < rows.length; r++) {
    if (r && (attrs[r - 1] ?? 0) & ATTR_DOUBLE) continue;     // a tall line covers the one under it
    const { ink, paper } = cssOf(attrs[r] ?? 0);
    out.push(`<span class="prow ${(attrs[r] ?? 0) & ATTR_DOUBLE ? 'tall' : ''}" style="color:${ink};background:${paper}">${esc(rows[r] || ' ')}</span>`);
  }
  return out.join('');
}

const keyTarget = (addr, key) => { const b = btnOfKey(state.map, addr, key); return b ? { btn: b } : { addr, led: key }; };
const usualColour = (addr, key) => colourOf(state.map, btnOfKey(state.map, addr, key)) || state.map?.led?.tile?.[addr]?.[key]?.rgb || '';
function lightOf(s, addr, key) {
  const t = keyTarget(addr, key);
  return s.lights.find(q => ('btn' in t ? q.btn === t.btn : q.addr === addr && q.led === key)) ?? null;
}
const shownColour = (s, addr, key) => { const q = lightOf(s, addr, key); return !q ? usualColour(addr, key) : q.rgb === 'off' ? '' : q.rgb === 'map' ? usualColour(addr, key) : q.rgb; };

// ---- views --------------------------------------------------------------------
function card(c) {
  const s = sceneOf(state.map, c);
  const th = s.picture && thumbs.get(`${s.picture.addr}:${s.picture.slot}`);
  const t = s.texts[0];
  return `<button class="card scene ${c === code ? 'sel' : ''}" data-code="${c}">
    <span class="mini">${th ? `<img src="${th}" alt="">` : t ? `<span class="minitext">${esc(t.rows.find(r => r.trim()) ?? '')}</span>`
      : s.picture ? `<span class="minitext">slot ${s.picture.slot}</span>` : '<span class="minitext muted">keys only</span>'}</span>
    <span class="dots">${s.lights.slice(0, 8).map(q => `<i style="background:#${q.rgb === 'off' ? '000' : q.rgb === 'map' ? 'ccc' : q.rgb}"></i>`).join('')}</span>
    <span class="row-between"><strong>${esc(nameOf(c))}</strong><span class="muted small">code ${c}</span></span>
  </button>`;
}

function displayCard(t, s) {
  const pic = s.picture && s.picture.addr === t.addr ? s.picture : null;
  const text = s.texts.find(x => x.addr === t.addr);
  const canPic = (t.slots ?? 0) > 0;
  const mode = pic ? 'picture' : text ? 'words' : 'nothing';
  const m = infoOf(t.addr);
  const filled = [...m.entries()].filter(([, i]) => !i.empty).map(([n]) => n).sort((a, b) => a - b);
  const rows = text ? [...text.rows] : [];
  const attrs = text ? [...text.attrs] : [];
  while (rows.length < t.rows) { rows.push(''); attrs.push(0); }
  const seg = isSegTile(t);
  return `
  <div class="card job">
    <div class="row-between"><strong>${esc(tileTitle(state.map, t.addr))} · ${esc(geom(t).name)}</strong>
      <div class="seg small-seg" role="radiogroup" aria-label="Tile ${t.addr} in this scene">
        <button role="radio" aria-checked="${mode === 'nothing'}" class="${mode === 'nothing' ? 'on' : ''}" data-dmode="${t.addr},nothing">Unchanged</button>
        ${canPic ? `<button role="radio" aria-checked="${mode === 'picture'}" class="${mode === 'picture' ? 'on' : ''}" data-dmode="${t.addr},picture">A picture</button>` : ''}
        <button role="radio" aria-checked="${mode === 'words'}" class="${mode === 'words' ? 'on' : ''}" data-dmode="${t.addr},words">Words</button>
      </div></div>
    ${mode === 'nothing' ? '<p class="muted small">This scene leaves the display as it is.</p>' : ''}
    ${mode === 'picture' ? `
      ${!isChecked(t) ? '<p class="muted small">Checking the pictures on this tile…</p>'
        : filled.length ? `<div class="slots pick">${filled.map(n => {
          const th = thumbs.get(`${t.addr}:${n}`);
          return `<button class="slot ${pic.slot === n ? 'sel' : ''}" data-pic="${t.addr},${n}" aria-label="Slot ${n}">
            ${th ? `<img src="${th}" alt="">` : `<span class="fmt">slot ${n}</span>`}<span class="n">${n}</span></button>`;
        }).join('')}</div>` : '<p class="notice small">This tile has no pictures yet.</p>'}
      <p class="muted small">One picture a scene. <a href="#pictures">Add or change pictures</a></p>` : ''}
    ${mode === 'words' ? `
      <div class="panelview">${seg ? `<span class="segview">${seg7Svg(seg7Cells(rows[0], t.cols, { inverse: !!((attrs[0] ?? 0) & ATTR_INVERSE) }))}</span>` : textPreview(rows, attrs)}</div>
      <div class="rows">${rows.map((r, i) => `<div class="rowline">
        <input class="rowedit ${seg ? 'digits' : ''}" data-trow="${t.addr},${i}" value="${esc(r)}" maxlength="${seg ? t.cols * 2 : t.cols}" spellcheck="false" aria-label="Line ${i + 1}">
        ${lineControls(attrs[i] ?? 0, isColourPanel(t), `${t.addr},${i}`, { canTall: !seg })}</div>`).join('')}</div>
      <p class="muted small">${seg ? `${t.cols} digits. Numbers and most letters draw, like AUTO, L1 or Hi; a . lights the point of the digit before it, and K, M, V, W, X and Z show as ≡.`
        : `${t.cols} letters a line. Lines left empty are blank when the scene shows.`}</p>` : ''}
  </div>`;
}

function keyPanel(s) {
  const k = state.sel;
  if (!k || k.key == null) return '<p class="muted small">Click a key, or press it on the panel, to colour it in this scene.</p>';
  const t = state.tiles.find(x => x.addr === k.addr);
  if (!t || (t.leds ?? 0) <= k.key) return `<p class="muted small">Key ${k.key + 1} on tile ${k.addr} has no light under it.</p>`;
  const q = lightOf(s, k.addr, k.key);
  const cur = !q ? 'keep' : q.rgb;
  // a scene colours a button (§8.8), so every key on it changes together
  const b = btnOfKey(state.map, k.addr, k.key);
  const mates = b ? (state.map.bind ?? []).filter(e => e.btn === b && !(e.addr === k.addr && e.key === k.key)) : [];
  return `
    <span class="label">Key ${k.key + 1} on ${esc(tileTitle(state.map, k.addr))} in this scene</span>
    ${mates.length ? `<p class="muted small">It shares its button with ${mates.map(e => `key ${e.key + 1}${e.addr !== k.addr ? ` on tile ${e.addr}` : ''}`).join(', ')}, so they change colour together.</p>` : ''}
    ${swatches(cur, { attr: 'light', offValue: 'off', extra: `<button class="swatch off ${cur === 'map' ? 'sel' : ''}" data-light="map" title="Back to its colour in your setup">Usual</button><button class="swatch off ${cur === 'keep' ? 'sel' : ''}" data-light="keep" title="This scene does not touch it">Unchanged</button>` })}
    <p class="muted small">${cur === 'map' ? 'This scene puts it back to its colour in your setup: the way to undo another scene.'
      : cur === 'keep' ? 'This scene leaves it as it is, even if another scene coloured it.' : ''}</p>
    ${q && q.rgb !== 'map' && q.rgb !== 'off' ? effects(q.fx) : ''}`;
}

function editor() {
  const s = sceneOf(state.map, code);
  const digits = state.tiles.filter(t => isSegTile(t) && t.cols && t.rows);
  const displays = [...new Map([...pictureTiles(state.tiles), ...textPanels(state.tiles), ...digits].map(t => [t.addr, t])).values()].sort((a, b) => a.addr - b.addr);
  const constName = sceneConst(nameOf(code), code);
  const tiles = inputTiles(state.tiles).filter(t => (t.leds ?? 0) > 0);
  return `
    <div class="split">
      <section class="stack">
        <div class="card job">
          <div class="row-between">
            <label class="field grow">Name<input id="name" value="${esc(nameOf(code))}" maxlength="24" placeholder="Intake"></label>
            <span class="row">
              <button id="show" class="${previewing ? 'primary' : ''}">${previewing ? 'Back to normal' : 'Show it on the panel now'}</button>
              <button class="danger" id="remove">Remove scene</button>
            </span>
          </div>
        </div>
        ${displays.length ? displays.map(t => displayCard(t, s)).join('') : '<p class="muted">No display tiles are plugged in, so this scene only colours keys.</p>'}
      </section>
      <aside class="panel stack">
        <a class="button primary big" href="#save">Looks good, save it</a>
        <div class="card stage">
          <span class="label">Key colours in this scene</span>
          ${tiles.length ? board(tiles, { label: () => '', led: (a, k) => shownColour(s, a, k), sel: state.sel }) : '<p class="muted small">No keys with lights are plugged in.</p>'}
          ${keyPanel(s)}
        </div>
        <div class="code"><span>In the OpMode</span><code>static final int ${esc(constName)} = ${code};</code><code>board.showLegend(${esc(constName)});</code></div>
      </aside>
    </div>`;
}

export function render(root) {
  const codes = sceneCodes(state.map);
  if (!codes.includes(code)) code = codes[0] ?? 0;
  const next = nextSceneCode(state.map);
  // start each tile's check once; it redraws this screen when it lands, and a redraw meanwhile starts nothing
  for (const t of pictureTiles(state.tiles)) if (!isChecked(t) && !isChecking(t.addr)) checkSlots(t).then(rerender, () => {});
  const room = mapRoom(state.map), counts = countCodes(state.map);
  root.innerHTML = extrasNav('scenes') + `
    <section class="intro row-between">
      <div><h1>Scenes the robot can switch to</h1>
        <p class="lead">Name what your robot is doing. Each scene is how the panel looks then: a picture, words on a display, a colour on any key. One line of robot code switches to it.</p></div>
    </section>
    <section class="strip" aria-label="Your scenes">
      ${codes.map(card).join('')}
      <button class="card scene new" id="new" ${next ? '' : 'disabled'}>+ New scene<small class="muted">${next ? `code ${next}` : 'all 15 codes are in use'}</small></button>
    </section>
    ${code ? editor() : '<p class="muted" style="margin-top:20px">No scenes yet. Make one for each thing the drivers need to see: intake, shooting, climbing.</p>'}
    <div class="row small muted" style="margin-top:16px">
      ${counts.length ? `<span>Code${counts.length > 1 ? 's' : ''} ${counts.join(', ')} ${counts.length > 1 ? 'are' : 'is'} Keep score's.</span>` : ''}
      <span>Map store ${Math.round(room * 100)} % full${room > 0.85 ? ': words are what fill it, shorten some' : ''}.</span>
    </div>
    <div class="foot">
      <a href="#score">Back to keep score</a>
      ${code ? '' : '<a class="button primary big" href="#save">Looks good, save it</a>'}
    </div>`;

  root.onclick = async (e) => {
    const el = e.target.closest('[data-code],#new,#remove,#show,[data-dmode],[data-pic],[data-key],[data-light],[data-fx]');
    if (!el) return;
    if (el.dataset.code) { code = +el.dataset.code; state.sel = null; return rerender(); }
    if (el.id === 'new') {
      const c = nextSceneCode(state.map);
      // a scene exists once it does something: start it writing its own name on the first display, or lighting the first key
      const d = textPanels(state.tiles)[0];
      const lit = inputTiles(state.tiles).find(t => (t.leds ?? 0) > 0);
      const name = `Scene ${c}`;
      setName(c, name);
      code = c;
      return pushMap(m => (d ? withSceneText(m, c, d.addr, [name.toUpperCase()], [ATTR_DOUBLE])
        : lit ? withSceneLight(m, c, keyTarget(lit.addr, 0), COLOURS[0][1]) : m), `Code ${c} is a new scene`);
    }
    if (el.id === 'remove') {
      if (!confirm(`Remove "${nameOf(code)}"? Code ${code} will do nothing until it is used again.`)) return;
      const c = code; setName(c, ''); code = 0;
      return pushMap(m => withoutScene(m, c), `Code ${c} does nothing now`);
    }
    if (el.id === 'show') return previewing ? stopPreview() : startPreview();
    if (el.dataset.dmode) {
      const [addr, mode] = el.dataset.dmode.split(','), a = +addr, s = sceneOf(state.map, code);
      if (mode === 'nothing') return pushMap(m => withSceneText(s.picture?.addr === a ? withScenePicture(m, code, a, null) : m, code, a, null));
      // digits take the name's first few letters, plain: they have no tall
      if (mode === 'words') { const seg = isSegTile(state.tiles.find(x => x.addr === a));
        return pushMap(m => withSceneText(m, code, a, [nameOf(code).toUpperCase().slice(0, seg ? state.tiles.find(x => x.addr === a).cols : 32)], [seg ? 0 : ATTR_DOUBLE])); }
      const first = [...infoOf(a).entries()].filter(([, i]) => !i.empty).map(([n]) => n).sort((x, y) => x - y)[0];
      if (first == null) { setStatus('This tile has no pictures yet: add one on Pictures first', 'fault'); return rerender(); }
      if (s.picture && s.picture.addr !== a && !confirm(`A scene shows one picture. Show this one instead of the picture on tile ${s.picture.addr}?`)) return;
      return pushMap(m => withScenePicture(m, code, a, first));
    }
    if (el.dataset.pic) { const [a, n] = el.dataset.pic.split(',').map(Number); return pushMap(m => withScenePicture(m, code, a, n), `Shows slot ${n}`); }
    const p = picked(el);
    if (p) { state.sel = p; return rerender(); }
    const k = state.sel;
    if (el.dataset.light && k?.key != null) {
      const v = el.dataset.light;
      return pushMap(m => withSceneLight(m, code, keyTarget(k.addr, k.key), v === 'keep' ? null : v, lightOf(sceneOf(m, code), k.addr, k.key)?.fx ?? 'solid'));
    }
    if (el.dataset.fx && k?.key != null) {
      const q = lightOf(sceneOf(state.map, code), k.addr, k.key);
      return pushMap(m => withSceneLight(m, code, keyTarget(k.addr, k.key), q.rgb, el.dataset.fx));
    }
  };
  root.onchange = (e) => {
    const el = e.target;
    if (el.id === 'name') { setName(code, el.value.trim()); setStatus('Name kept in this browser'); return rerender(); }
    const key = el.dataset.trow ?? el.dataset.lsmono ?? el.dataset.lsink ?? el.dataset.lspaper ?? el.dataset.lstall;
    if (key) {
      const a = +key.split(',')[0];
      const t = state.tiles.find(x => x.addr === a);
      const rows = [...root.querySelectorAll(`[data-trow^="${a},"]`)].map(i => i.value.replace(/[^ -~]/g, ''));
      const attrs = rows.map((_, i) => lineFromControls(root, `${a},${i}`));
      if (attrs.includes(null)) { setStatus('Black on black cannot be seen: pick another colour', 'fault'); return rerender(); }
      return pushMap(m => withSceneText(m, code, a, rows.slice(0, t.rows), attrs.slice(0, t.rows)));
    }
  };
}

// ---- trying a scene on the real panel ------------------------------------------
// The board has no command to fire a code, so this does what the code would:
// the picture, the words, the colours on the live LED layer. Back to normal
// clears the live layer, which otherwise hides the map's colours.
async function startPreview() {
  const s = sceneOf(state.map, code), c = state.client;
  try {
    if (s.picture) await c.dispSlotShow(s.picture.addr, s.picture.slot);
    for (const t of s.texts) {
      await c.dispClear(t.addr);
      for (let r = 0; r < t.rows.length; r++) if (t.rows[r]) await c.dispText(t.addr, r, t.rows[r], { attr: t.attrs[r] ?? 0 });
      await c.dispShow(t.addr);
    }
    for (const q of s.lights) {
      if (q.rgb === 'map') continue;
      const fx = q.fx && q.fx !== 'solid' ? ` ${q.fx}` : '';
      await c.send('btn' in q ? `led ${q.btn} ${q.rgb}${fx}` : `led tile ${q.addr} ${q.led} ${q.rgb}${fx}`);
    }
    previewing = true;
    setStatus(`The panel shows "${nameOf(code)}", as code ${code} would`);
  } catch (e) { setStatus(`Could not show it: ${e.message}`, 'fault'); }
  rerender();
}

async function stopPreview() {
  try {
    await state.client.ledReset();
    for (const t of sceneOf(state.map, code).texts) await state.client.dispClear(t.addr);
  } catch { /* a reconnect resets them anyway */ }
  previewing = false;
  setStatus('Back to normal');
  rerender();
}

