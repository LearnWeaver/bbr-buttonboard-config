// Your board: what is plugged in and how it is doing, and the settings that
// belong to the board rather than to a setup: tile names, debounce, screens
// fitted upside down, the LED power budget, the status light, the map as a
// file, a sounder's volume, a gauge's brightness.
import { state, pushMap, setStatus, render as rerender, refreshTiles, refreshMap } from '../app.js';
import { tileTitle, barColourOf, withBarColour, rotatable, isUpsideDown, withUpsideDown, debounceOf, withDebounce, hasDebounce, defaultDebounce, hasPressScreen, pressInverts, withPressInvert, pressColourOf, withPressColour } from '../model.js';
import { geom } from '../../src/tilegeom.js';
import { tileUses } from '../../src/forget.js';
import { heartbeatOn, withHeartbeat } from '../../src/heartbeat.js';
import { tuneLine, volumeOf, withVolume } from '../../src/sound.js';
import { seg7Fit } from '../../src/seg7.js';
import { mapFileText, mapFileName, mapFromFileText } from '../../src/mapfile.js';
import { esc, swatches } from '../ui.js';
import { updateNotice } from './fwlist.js';

export const live = true;

let stats = null;

const USB_WORDS = { desk: 'a keyboard and mouse (media pad)', xinput: 'an Xbox pad (FTC)', frc: 'an FRC joystick', sim: 'a game controller (sim)', midi: 'a MIDI device' };

export async function enter() { stats = null; }

// Health ticks without a rebuild: online or lost, and the error counts.
export function tick(root) {
  for (const t of state.tiles) {
    const el = root.querySelector(`[data-health="${t.addr}"]`);
    if (el) el.innerHTML = health(t);
  }
}

function health(t) {
  if (t.state === 'cached') return '<span class="muted">Not plugged in</span> · the board keeps its address and settings for when it comes back';
  if (t.state === 'lost') return '<span class="bad">Lost</span> · its keys read released. Check its cable.';
  const errs = (t.crcErr ?? 0) + (t.missed ?? 0);
  return `<span class="good">Online</span>${errs ? ` · ${t.crcErr} checksum errors, ${t.missed} missed replies since power-up${errs > 10 ? ': if this keeps climbing, check the cable' : ''}` : ''}`;
}

// A tile with no keys to set up still has its own controls: a sounder's volume, a gauge's brightness.
// Brightness and the tests go straight to the tile and are not kept: the map has no field for them.
const TRY_TUNES = ['beep', 'ok', 'warn', 'error', 'alarm'];
const barSel = new Map();       // addr -> the bar LEDs picked to colour
const bright = new Map();       // addr -> the brightness sent this visit, so a redraw keeps the slider where it was
function tileTools(t) {
  if (t.sound) {
    const vol = volumeOf(state.map, t.addr);
    return `<div class="tiletools">
      <label class="field grow"><span>Volume <span class="muted" data-volnum="${t.addr}">${vol ? `${Math.round(vol / 2.55)} %` : 'silent'}</span></span>
        <input type="range" min="0" max="255" value="${vol}" data-vol="${t.addr}"></label>
      <span class="chips">${TRY_TUNES.map(n => `<button class="chip" data-tune="${t.addr},${n}">${n === 'alarm' ? 'Alarm (until stopped)' : n}</button>`).join('')}
        <button class="chip" data-tune="${t.addr},stop">Stop</button></span>
      <p class="muted small">The volume is kept with the setup and sent whenever the tile joins. Robot code plays its own sounds; these are to hear it.</p>
    </div>`;
  }
  if (!(t.seg || t.ledbar)) return '';
  return `${t.ledbar ? barColours(t) : ''}${t.state !== 'online' ? '' : `<div class="tiletools">
      <label class="field grow">Brightness <input type="range" min="0" max="255" value="${bright.get(t.addr) ?? 255}" data-bright="${t.addr}"></label>
      ${t.seg ? `<label class="field">Try it <span class="row"><input class="narrowin" maxlength="${t.cols * 2}" data-segtry="${t.addr}" placeholder="${'8.'.repeat(t.cols).slice(0, t.cols * 2)}" spellcheck="false">
        <button data-segshow="${t.addr}">Show</button></span></label>`
      : `<label class="field grow">Try it <input type="range" min="0" max="255" value="0" data-bartry="${t.addr}"></label>`}
      <p class="muted small">Brightness goes straight to the tile and is not kept with the setup.${t.ledbar ? ' Uncoloured, the bar is green, then yellow, then red.' : ''}
        A count shown here takes the ${t.seg ? 'digits' : 'bar'} back at the next press: set what it shows in <a href="#score">Keep score</a>.</p>
    </div>`}`;
}

// The bar's colours are its LEDs' own (led.tile, §13), kept with the setup: pick some, then a colour.
// None picked colours the lot. Usual puts them back to green, yellow and red by position.
function barColours(t) {
  const sel = barSel.get(t.addr) ?? new Set();
  const own = Array.from({ length: t.leds }, (_, i) => barColourOf(state.map, t.addr, i, t.leds));
  return `<div class="tiletools">
      <div class="grow">
        <span class="label">Its colours</span>
        <div class="barpick" role="group" aria-label="The bar's LEDs">${own.map((c, i) =>
          `<button class="${sel.has(i) ? 'sel' : ''} ${c.own ? 'own' : ''}" style="background:${c.css}" data-barled="${t.addr},${i}" aria-pressed="${sel.has(i)}" title="LED ${i + 1}${c.own ? '' : ', its usual colour'}"></button>`).join('')}</div>
        <span class="muted small">${sel.size ? `${sel.size} picked: a colour below colours them. <button class="link small" data-barnone="${t.addr}">Pick none</button>`
          : 'Click LEDs, or drag across a run, to colour only those. With none picked a colour goes on them all.'}</span>
      </div>
      ${swatches('', { attr: 'barrgb', offValue: 'usual', offLabel: 'Usual' })}
    </div>`;
}

// A tile that has gone, and a new one of its kind on the bus with nothing set up: the board's
// replace (§9.2) puts the new one in the old one's place, settings and all.
const replacements = (t) => (t.state === 'cached' || t.state === 'lost')
  ? state.tiles.filter(x => x.state === 'online' && x.type === t.type
      && x.addr !== t.addr && !tileUses(state.map, x.addr).length)
  : [];

function tileRow(t) {
  const g = geom(t);
  return `
    <div class="list-row tilerow">
      <div class="grow">
        <button class="tile-title" data-rename="${t.addr}" title="Click to name this tile">${esc(tileTitle(state.map, t.addr))}<span class="pen" aria-hidden="true">✎</span></button>
        <div class="muted small">${esc(g.name)} · address ${t.addr} · firmware ${esc(t.fw)}</div>
        <div class="small" data-health="${t.addr}">${health(t)}</div>
        ${replacements(t).map(x => `<div class="small replace-offer">A ${esc(geom(x).name)} with nothing set up is on the bus at address ${x.addr}.
          <button class="link small" data-replace="${t.addr},${x.addr}">It replaces this one</button></div>`).join('')}
      </div>
      ${hasDebounce(t) ? `<label class="field narrowf">Debounce, ms
        <input type="number" min="1" max="255" value="${debounceOf(state.map, t)}" data-debounce="${t.addr}" title="The usual is ${defaultDebounce(t.type)} ms"></label>` : ''}
      ${hasPressScreen(t) ? `<button class="switch" role="switch" aria-checked="${pressInverts(state.map, t.addr)}" data-pressinv="${t.addr}"><i></i>Screen flips while pressed</button>` : ''}
      ${t.state === 'cached' ? '' : `<button class="switch" role="switch" aria-checked="${heartbeatOn(state.map, t.addr)}" data-heartbeat="${t.addr}" title="The small light that blinks while the tile runs. Needs tile firmware 0.3.1 or newer."><i></i>Green light blinks</button>`}
      ${rotatable(t) ? `<div class="seg small-seg" role="radiogroup" aria-label="How the screen is fitted">
        <button role="radio" aria-checked="${!isUpsideDown(state.map, t.addr)}" class="${isUpsideDown(state.map, t.addr) ? '' : 'on'}" data-rotate="${t.addr},0">Right way up</button>
        <button role="radio" aria-checked="${isUpsideDown(state.map, t.addr)}" class="${isUpsideDown(state.map, t.addr) ? 'on' : ''}" data-rotate="${t.addr},1">Upside down</button>
      </div>` : ''}
      ${t.state === 'cached' ? `<button data-forget="${t.addr}" title="For a tile that is not coming back">Forget this tile</button>` : tileTools(t)}
    </div>`;
}

export function render(root) {
  if (!stats) state.client.stats().then(s => { stats = s; rerender(); }, () => { stats = {}; rerender(); });
  const h = state.hello, p = stats?.power;
  const tiles = [...state.tiles].sort((a, b) => a.addr - b.addr);
  const lost = tiles.filter(t => t.state === 'lost');
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Your board</h1>
        <p class="lead">What is plugged in, how it is doing, and the settings that belong to the board whatever it is set up as.</p></div>
      <span class="row">
        <button id="rescan">Find tiles again</button>
        <button class="primary" id="save" ${state.dirty ? '' : 'disabled'}>${state.dirty ? 'Save to the board' : 'Saved'}</button>
      </span>
    </section>
    ${updateNotice()}
    ${lost.length ? `<p class="notice" style="margin-top:20px"><strong>${lost.map(t => esc(tileTitle(state.map, t.addr))).join(', ')} ${lost.length === 1 ? 'is' : 'are'} lost.</strong> Its keys read released until it is back.</p>` : ''}
    <div class="split">
      <section class="card list" aria-label="Tiles">
        <div class="list-head"><strong>Tiles</strong><span class="muted small">${tiles.length} on the chain, in the order they are plugged in</span></div>
        ${tiles.map(tileRow).join('') || '<p class="muted" style="padding:16px 22px">No tiles found. Check the bus cable, then Find tiles again.</p>'}
      </section>
      <aside class="panel stack">
        <div class="card">
          <span class="label">The main module</span>
          <table class="facts">
            <tr><th>Firmware</th><td>${esc(h.fw)}</td></tr>
            <tr><th>Serial</th><td class="mono">${esc(h.serial)}</td></tr>
            <tr><th>Shows up as</th><td>${esc(USB_WORDS[h.usb] ?? h.usb)}${h.usbSaved && h.usbSaved !== h.usb ? `, then ${esc(USB_WORDS[h.usbSaved] ?? h.usbSaved)} after a replug` : ''}</td></tr>
          </table>
          <div class="row"><a class="button" href="#firmware">Firmware for the tiles and main module</a>
            <a class="button" href="#check">Check every key and cable</a></div>
        </div>
        <div class="card">
          <span class="label">Key lights</span>
          ${p ? `
          <label class="field">Power budget, mA
            <span class="row"><input type="number" id="budget" min="100" max="4000" step="50" value="${p.budget}"><button id="setbudget">Apply</button></span></label>
          <p class="muted small">Every LED white at once would draw ${p.worst} mA. The board caps their brightness at ${Math.round(p.brightness / 2.55)} % to stay inside the budget.
            Raise it only if the USB port and cable really supply that much.</p>` : '<p class="muted small">Reading the power figures…</p>'}
          <span class="label">The flash while a key is held</span>
          ${swatches(pressColourOf(state.map), { attr: 'pressrgb', noOff: true })}
          <p class="muted small">The colour every key flashes while it is pressed, over its own colour. Keys flash only where Flash when pressed is on.</p>
          ${'pixel' in h ? `<label class="check"><input type="checkbox" id="pixel" ${h.pixel ? 'checked' : ''}> Flash the main module's light on every press</label>
          <p class="muted small">A quick check that presses arrive, with no Driver Station needed.</p>` : ''}
        </div>
        <div class="card">
          <span class="label">The whole setup as a file</span>
          <div class="row"><button id="export">Download it</button><button id="import">Load one…</button>
            <input type="file" id="import-file" accept=".json,application/json" hidden></div>
          <p class="muted small">For a spare board, or to keep a copy. Loading one replaces everything; it waits for Save like any change.</p>
        </div>
      </aside>
    </div>`;

  root.onclick = async (e) => {
    const el = e.target.closest('#rescan,#save,[data-rotate],[data-pressinv],#setbudget,#export,#import,[data-tune],[data-segshow],[data-barled],[data-barnone],[data-barrgb],[data-forget],[data-heartbeat],[data-pressrgb],[data-replace]');
    if (!el) return;
    if (el.dataset.forget) {
      const addr = +el.dataset.forget, name = tileTitle(state.map, addr), uses = tileUses(state.map, addr);
      if (!confirm(`Forget ${name}? The board stops keeping address ${addr} for it${uses.length ? `, and drops ${uses.join(', ')}` : ''}. `
        + `A tile plugged in later may take the address and starts with nothing.${uses.length ? ' Save afterwards to make it stick.' : ''}`)) return;
      try {
        await state.client.forget(addr);
        await refreshTiles({ rerender: false }); await refreshMap();
        // the cache entry the board writes by itself within 2 s (§8.2); only a changed setup waits for Save
        setStatus(state.dirty ? `${name} is forgotten. Save to the board so its settings stay gone` : `${name} is forgotten`);
      } catch (err) {
        setStatus(err.message === 'unknown' ? 'Forgetting a tile needs main module firmware 0.5.0 or newer'
          : err.message === 'tile' ? `${name} is on the bus again, so it cannot be forgotten` : `Not forgotten: ${err.message}`, 'fault');
      }
      return rerender();
    }
    if (el.dataset.barled) { if (e.detail === 0) toggleLed(el, null); return; }      // a pointer already took it; Enter arrives here
    if (el.dataset.barnone) { barSel.delete(+el.dataset.barnone); return rerender(); }
    if (el.dataset.barrgb != null) {
      const bar = el.closest('.tilerow')?.querySelector('[data-barled]'), addr = +bar.dataset.barled.split(',')[0];
      const t = state.tiles.find(x => x.addr === addr), sel = barSel.get(addr);
      const leds = sel?.size ? [...sel].sort((a, b) => a - b) : Array.from({ length: t.leds }, (_, i) => i);
      const usual = el.dataset.barrgb === 'usual';
      barSel.delete(addr);
      return pushMap(m => withBarColour(m, addr, leds, usual ? null : el.dataset.barrgb),
        `${leds.length === t.leds ? 'The whole bar' : `${leds.length} LED${leds.length > 1 ? 's' : ''}`} ${usual ? 'back to the usual colours' : 'coloured'}`);
    }
    if (el.dataset.tune) {
      const [a, n] = el.dataset.tune.split(','), addr = +a;
      try { await state.client.send(n === 'stop' ? `sound ${addr} stop` : tuneLine(addr, n)); setStatus(n === 'stop' ? `${tileTitle(state.map, addr)} is quiet` : `Played ${n} on ${tileTitle(state.map, addr)}`); }
      catch (err) { setStatus(`Not played: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.dataset.segshow) {
      const addr = +el.dataset.segshow, t = state.tiles.find(x => x.addr === addr);
      const text = root.querySelector(`[data-segtry="${addr}"]`).value.replace(/[^ -~]/g, '');
      try { await state.client.dispText(addr, 0, seg7Fit(text, t.cols)); await state.client.dispShow(addr); setStatus(`${tileTitle(state.map, addr)} shows "${text.trim()}"`); }
      catch (err) { setStatus(`Not shown: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.id === 'save') {
      try { await state.client.save(); await refreshMap(); setStatus('Saved'); } catch (err) { setStatus(`Save failed: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.id === 'rescan') {
      el.disabled = true;
      try {
        await state.client.rescan();
        await new Promise(r => setTimeout(r, 1000));
        await refreshTiles({ rerender: false });
        setStatus(`Found ${state.tiles.filter(t => t.state === 'online').length} tiles`);
      } catch (err) { setStatus(err.message === 'unknown' ? 'Finding tiles again needs newer main module firmware' : `Not done: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.dataset.replace) {
      const [o, n] = el.dataset.replace.split(',').map(Number), name = tileTitle(state.map, o);
      if (!confirm(`Put the tile at address ${n} in ${name}'s place? It takes address ${o} and everything set up for it. `
        + `The old tile is kept at address ${n}, to forget if it is not coming back.`)) return;
      try {
        await state.client.replace(o, n);
        await refreshTiles({ rerender: false }); await refreshMap();
        setStatus(`The new tile is ${name} now, at address ${o}, with its setup. Save to the board to keep it`);
      } catch (err) {
        setStatus(err.message === 'unknown' ? 'Replacing a tile needs newer main module firmware' : `Not replaced: ${err.message}`, 'fault');
      }
      return rerender();
    }
    if (el.dataset.pressrgb) {
      const rgb = el.dataset.pressrgb;
      return pushMap(m => withPressColour(m, rgb), rgb.toUpperCase() === 'FFFFFF' ? 'Keys flash white when pressed' : `Keys flash #${rgb.toUpperCase()} when pressed`);
    }
    if (el.dataset.heartbeat) {
      const a = +el.dataset.heartbeat, on = !heartbeatOn(state.map, a);
      return pushMap(m => withHeartbeat(m, a, on), on ? `${tileTitle(state.map, a)}'s green light blinks while it runs` : `${tileTitle(state.map, a)}'s green light stays dark`);
    }
    if (el.dataset.pressinv) {
      const a = +el.dataset.pressinv, on = !pressInverts(state.map, a);
      return pushMap(m => withPressInvert(m, a, on), on ? `${tileTitle(state.map, a)}'s screen flips to a negative while its key is held` : `${tileTitle(state.map, a)}'s screen stays as it is when pressed`);
    }
    if (el.dataset.rotate) {
      const [a, on] = el.dataset.rotate.split(',').map(Number);
      return pushMap(m => withUpsideDown(m, a, !!on), on ? `${tileTitle(state.map, a)} is upside down` : `${tileTitle(state.map, a)} is the right way up`);
    }
    if (el.id === 'setbudget') {
      const mA = +root.querySelector('#budget').value;
      try { await state.client.powerBudget(mA); stats = null; setStatus(`Power budget ${mA} mA`); } catch (err) { setStatus(`Not set: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.id === 'export') {
      await refreshMap();
      const url = URL.createObjectURL(new Blob([mapFileText(state.map)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: mapFileName(state.map) });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      return;
    }
    if (el.id === 'import') root.querySelector('#import-file').click();
  };
  // picking bar LEDs by pointer, so a drag across them picks a run
  let drag = null;
  root.onpointerdown = (e) => {
    const el = e.target.closest('[data-barled]');
    if (!el) return;
    e.preventDefault();
    const [addr, i] = el.dataset.barled.split(',').map(Number);
    drag = { add: el.getAttribute('aria-pressed') !== 'true', addr, from: i };
    toggleLed(el, drag.add);
  };
  // every LED from where the drag began to where it is now, so a quick drag misses none
  root.onpointerover = (e) => {
    const el = drag && e.target.closest('[data-barled]');
    if (!el) return;
    const [addr, i] = el.dataset.barled.split(',').map(Number);
    if (addr !== drag.addr) return;
    for (let j = Math.min(i, drag.from); j <= Math.max(i, drag.from); j++) toggleLed(root.querySelector(`[data-barled="${addr},${j}"]`), drag.add);
  };
  root.onpointerup = () => { if (drag) { drag = null; rerender(); } };

  // the sliders act as they move, without a rebuild that would drop them mid-drag
  root.oninput = (e) => {
    const el = e.target;
    if (el.dataset.vol) { const v = +el.value, n = root.querySelector(`[data-volnum="${el.dataset.vol}"]`); if (n) n.textContent = v ? `${Math.round(v / 2.55)} %` : 'silent'; }
    if (el.dataset.bright) bright.set(+el.dataset.bright, +el.value);
    if (el.dataset.bright) state.client.dispContrast(+el.dataset.bright, +el.value).catch(() => {});
    if (el.dataset.bartry) { const a = +el.dataset.bartry, t = state.tiles.find(x => x.addr === a);
      state.client.dispBar(a, 0, 0, t.cols, +el.value).then(() => state.client.dispShow(a)).catch(() => {}); }
  };
  root.onchange = async (e) => {
    const el = e.target;
    if (el.dataset.vol) { const a = +el.dataset.vol, v = +el.value; return pushMap(m => withVolume(m, a, v), `${tileTitle(state.map, a)}'s volume ${v ? `${Math.round(v / 2.55)} %` : 'off'}`); }
    if (el.dataset.bright || el.dataset.bartry) return;
    if (el.dataset.debounce) {
      const t = state.tiles.find(x => x.addr === +el.dataset.debounce), v = Math.round(+el.value);
      if (!(v >= 1 && v <= 255)) { setStatus('Debounce is 1 to 255 ms', 'fault'); return rerender(); }
      return pushMap(m => withDebounce(m, t, v), `${tileTitle(state.map, t.addr)}: debounce ${v} ms`);
    }
    if (el.id === 'pixel') {
      try { await state.client.pixel(el.checked); state.hello = await state.client.hello(); } catch (err) { setStatus(`Not changed: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (el.id === 'import-file' && el.files[0]) {
      const f = el.files[0];
      try {
        const m = mapFromFileText(await f.text());
        if (state.dirty && !confirm('The board has changes that are not saved. Loading a file replaces the whole setup. Go on?')) return;
        await state.client.mapSet(m);
        await refreshMap();
        setStatus(`Loaded ${f.name}. Save to keep it`);
      } catch (err) { setStatus(`Not loaded: ${err.message}`, 'fault'); }
      rerender();
    }
  };
}

function toggleLed(el, on) {
  const [addr, i] = el.dataset.barled.split(',').map(Number);
  const sel = barSel.get(addr) ?? new Set();
  if (on ?? !sel.has(i)) sel.add(i); else sel.delete(i);
  barSel.set(addr, sel);
  el.classList.toggle('sel', sel.has(i));
  el.setAttribute('aria-pressed', sel.has(i));
  if (on === null) rerender();
}
