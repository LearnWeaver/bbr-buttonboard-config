// Firmware: the tiles updated over the bus from this site's own images
// (PROTOCOL.md §9.4), one at a time or every one that needs it; the main
// module by its own USB drive, since a browser cannot write to RPI-RP2.
// Every image is checked against the list before it is sent.
import { state, setStatus, render as rerender, refreshTiles, lastLeds, PANEL } from '../app.js';
import { tileFirmware, tileVersions, mainFirmware, mainVersions, tilesToUpdate, needsNewerMain, usbFirmware } from '../firmware.js';
import { tileTitle } from '../model.js';
import { geom } from '../../src/tilegeom.js';
import { crc16CcittFalse, hex16 } from '../../src/util.js';
import { esc } from '../ui.js';

export const live = false;      // no key poll: it would only queue behind a transfer

import { FW, manifestNow, manifestErr as listErr } from './fwlist.js';

let manifest = null, manifestErr = '';
let busy = null;            // {addr, done, total}: a tile being written
let queue = [];             // tiles still to do in an "update every tile" pass
let rebooted = false;
const open = new Set();     // tiles whose other versions are shown; 'main' for the main module's
let mainFiles = null;       // the main module versions whose file the site really has

export function enter() { rebooted = false; open.clear(); }

// The manifest names only the latest main module file; the others are found by name, and offered only if they are there.
async function findMainFiles() {
  mainFiles = [];
  for (const v of mainVersions(manifest)) {
    try { if ((await fetch(`${FW}${v.file}`, { method: 'HEAD', cache: 'no-cache' })).ok) mainFiles.push(v); } catch { /* not there */ }
  }
  rerender();
}

// Progress without a rebuild: a colour picture's worth of chunks would otherwise redraw the page each time.
function showProgress() {
  const bar = document.querySelector(`[data-fwbar="${busy?.addr}"]`), note = document.querySelector(`[data-fwnote="${busy?.addr}"]`);
  if (bar && busy.total) bar.style.width = `${Math.round(100 * busy.done / busy.total)}%`;
  if (note && busy.total) note.textContent = `${Math.round(100 * busy.done / busy.total)} % · the other tiles keep working`;
}

// `pick` is an image from tileVersions; without one, the newest.
async function flash(addr, pick = null) {
  const tile = state.tiles.find(t => t.addr === addr);
  if (!tile) return false;
  const f = pick ? { img: pick } : tileFirmware(tile, manifest, state.hello?.proto ?? 1, lastLeds(tile));
  if (!f.img) return false;
  busy = { addr, done: 0, total: 0 };
  rerender();
  let ok = false, failed = null;
  try {
    const r = await fetch(`${FW}${f.img.file}`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`the firmware file answered ${r.status}`);
    const image = new Uint8Array(await r.arrayBuffer());
    const crc = hex16(crc16CcittFalse(image));
    // a file that is not the one the list describes is never sent
    if (image.length !== f.img.size || crc !== String(f.img.crc16).toUpperCase())
      throw new Error('the downloaded firmware is damaged: reload the page and try again');
    const res = await state.client.flash(addr, image, crc, (done, total) => { busy.done = done; busy.total = total; showProgress(); });
    setStatus(`${tileTitle(state.map, addr)} checked and running ${res.fw}`);
    ok = true;
  } catch (err) {
    failed = err.message;
  }
  busy = null;
  try { await refreshTiles({ rerender: false }); } catch { /* port may have dropped mid-transfer */ }
  if (failed) {
    // a transfer that stops partway leaves the tile in its bootloader, not on what it had
    const stuck = state.tiles.find(t => t.addr === addr)?.state === 'boot';
    setStatus(stuck ? `${tileTitle(state.map, addr)} stopped partway and is waiting for firmware: check its cable, then Finish the update`
      : `${tileTitle(state.map, addr)} was not changed: ${failed}. It keeps running what it had.`, 'fault');
  }
  rerender();
  return ok;
}

async function updateAll() {
  queue = tilesToUpdate(state.tiles, manifest, state.hello?.proto ?? 1, lastLeds).map(t => t.addr);
  while (queue.length) {
    const addr = queue.shift();
    if (!(await flash(addr))) { queue = []; break; }      // stop at the first failure, rather than carry on past it
  }
  rerender();
}

const lightsWord = (n) => n ? `With ${n} light${n > 1 ? 's' : ''}` : 'No lights';

// A tile with its own USB socket: a file to copy across, not an update over the bus.
function usbCard(t, u) {
  return `
    <div class="list-row fwrow ${u.newer ? 'stale' : ''}">
      <div class="grow">
        <strong>${esc(tileTitle(state.map, t.addr))}</strong> <span class="muted small">${esc(geom(t).name)}</span>
        <div class="muted small">Running ${esc(t.fw)} · latest ${esc(u.img.fw)}</div>
        <div class="muted small">This tile updates over its own USB socket. Download the file, unplug the tile from everything, hold its BOOT button while you
          plug it into this computer, and drag the file onto the RPI-RP2 drive. Its scenes stay.</div>
      </div>
      <a class="button" href="${FW}${esc(u.img.file)}" download>${u.newer ? `Download ${esc(u.img.fw)}` : 'Download again'}</a>
    </div>`;
}

function tileCard(t) {
  const usb = t.state === 'online' ? usbFirmware(t, manifest, state.hello?.proto ?? 1) : null;
  if (usb) return usbCard(t, usb);
  const known = lastLeds(t);
  const f = tileFirmware(t, manifest, state.hello?.proto ?? 1, known);
  const stuck = t.state === 'boot';
  const running = busy?.addr === t.addr, waiting = queue.includes(t.addr);
  const word = { update: `Update to ${f.img?.fw}`, rescue: `Finish the update (${f.img?.fw})`, current: 'Up to date',
    none: 'No firmware for it here', away: t.state === 'lost' ? 'Lost: check its cable' : 'Not online' }[f.state];
  // a stuck tile reads 0 LEDs: name it by what it had, or the image it will get
  const name = geom(stuck ? { ...t, leds: known ?? f.img?.leds ?? 0 } : t).name;
  return `
    <div class="list-row fwrow ${['update', 'rescue', 'ask'].includes(f.state) ? 'stale' : ''}">
      <div class="grow">
        <strong>${esc(tileTitle(state.map, t.addr))}</strong> <span class="muted small">${esc(name)}</span>
        <div class="muted small">${stuck ? 'Stopped partway through an update: its keys and lights are off until it has firmware again'
          : `Running ${esc(t.fw)}`}${f.img ? ` · latest ${esc(f.img.fw)}` : ''}</div>
        ${f.state === 'ask' && !running ? `<div class="muted small">Does this tile have lights under its keys? It cannot say while it is stuck.</div>` : ''}
        ${running ? `<span class="bar"><i data-fwbar="${t.addr}" style="width:0%"></i></span><div class="muted small" data-fwnote="${t.addr}">Starting…</div>` : ''}
        ${f.img && t.state === 'online' && !running ? `<button class="link small" data-versions="${t.addr}" aria-expanded="${open.has(t.addr)}">${open.has(t.addr) ? 'Hide other versions' : 'Other versions'}</button>` : ''}
        ${open.has(t.addr) ? versionList(t) : ''}
      </div>
      ${running ? '<span class="chip warn">Updating…</span>' : waiting ? '<span class="chip">Waiting its turn</span>'
        : ['update', 'rescue'].includes(f.state) ? `<button class="primary" data-flash="${t.addr}" ${busy ? 'disabled' : ''}>${word}</button>`
        : f.state === 'ask' ? `<span class="chips">${f.choices.map(img => `<button data-rescue="${t.addr},${esc(img.file)}" ${busy ? 'disabled' : ''}>${lightsWord(img.leds ?? 0)}</button>`).join('')}</span>`
        : `<span class="chip ${f.state === 'current' ? 'ok' : ''}">${word}</span>`}
    </div>`;
}

// Every image this tile could run; the one it runs is marked, older ones carry a warning.
function versionList(t) {
  const proto = state.hello?.proto ?? 1;
  return `<div class="versions">${tileVersions(t, manifest, proto).map(({ img, rel }) => `
    <div class="version"><span><strong>${esc(img.fw)}</strong> <span class="muted small">${rel === 'same' ? 'what it runs now' : rel === 'older' ? 'older' : 'newer'}</span></span>
      <button data-install="${t.addr},${esc(img.fw)}" ${busy ? 'disabled' : ''}>${rel === 'same' ? 'Put it on again' : rel === 'older' ? 'Go back to it' : 'Install'}</button></div>`).join('')}
    <p class="muted small">Going back is for when a new version misbehaves. The tile keeps its place on the bus and the board keeps its setup;
      anything the older version lacks is off until you update again.</p></div>`;
}

function mainList() {
  if (mainFiles === null) { findMainFiles(); return '<p class="muted small">Looking for older versions…</p>'; }
  const h = state.hello;
  return `<div class="versions">${mainFiles.map(v => `
    <div class="version"><span><strong>${esc(v.fw)}</strong> <span class="muted small">${v.fw === h.fw ? 'what it runs now' : ''}</span></span>
      <a class="button" href="${FW}${esc(v.file)}" download>Download</a></div>`).join('')}
    <p class="muted small">Copy an older file onto RPI-RP2 the same way. An older main module may not know newer tiles: they show as unknown until you update it again.</p></div>`;
}

export function render(root) {
  manifest = manifestNow(); manifestErr = listErr();
  if (!manifest) { root.innerHTML = '<p class="muted">Loading the list of firmware…</p>'; return; }
  const h = state.hello, proto = h?.proto ?? 1;
  const tiles = [...state.tiles].filter(t => t.state !== 'cached').sort((a, b) => a.addr - b.addr);
  const todo = tilesToUpdate(tiles, manifest, proto, lastLeds);
  const mc = mainFirmware(h, manifest);
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Firmware</h1>
        <p class="lead">Tiles update through the main module and their cables, with nothing else to plug in. The firmware comes with this site${manifest?.generated ? `, built ${esc(manifest.generated.slice(0, 10))}` : ''}.</p></div>
      ${todo.length ? `<button class="primary big" id="all" ${busy ? 'disabled' : ''}>Update every tile (${todo.length})</button>` : ''}
    </section>
    ${manifestErr ? `<p class="notice">Could not load the list of firmware: ${esc(manifestErr)}</p>` : ''}
    ${mc?.newer ? `<p class="notice" style="margin-top:20px"><strong>Update the main module first.</strong> Tiles talk to the board through it, and a newer tile may need it.</p>` : ''}
    ${needsNewerMain(tiles) ? '<p class="notice" style="margin-top:12px">A tile shows as unknown: the main module is too old to recognise it. Updating the main module fixes that, not the tile.</p>' : ''}
    <div class="split">
      <section class="card list" aria-label="Tiles">
        <div class="list-head"><strong>Tiles</strong><span class="muted small">${todo.length ? `${todo.length} can be updated` : 'all up to date'}</span></div>
        ${tiles.map(tileCard).join('') || '<p class="muted" style="padding:16px 22px">No tiles on the bus.</p>'}
      </section>
      <aside class="card panel">
        <span class="eyebrow">The main module</span>
        <h2>${esc(h.fw)}${mc ? (mc.newer ? ` → ${esc(mc.img.fw)}` : ' · up to date') : ''}</h2>
        <ol class="fwsteps">
          <li><strong>Download the firmware.</strong> ${mc ? `<a class="button" href="${FW}${esc(mc.img.file)}" download>${esc(mc.img.file)}</a>` : '<span class="muted">No main module firmware is listed.</span>'}</li>
          <li><strong>Restart the board into update mode.</strong> It shows up as a drive called RPI-RP2, and this page loses it until the update is done.
            <button id="boot" ${busy ? 'disabled' : ''}>${rebooted ? 'Sent: look for RPI-RP2' : 'Restart into update mode'}</button></li>
          <li><strong>Drag the file onto RPI-RP2.</strong> The board restarts by itself when the copy finishes. Then connect again.</li>
        </ol>
        <p class="muted small">If the board does not restart into update mode, hold its BOOT button while plugging it in.</p>
        <button class="link small" data-versions="main" aria-expanded="${open.has('main')}">${open.has('main') ? 'Hide older versions' : 'Older versions'}</button>
        ${open.has('main') ? mainList() : ''}
      </aside>
    </div>
    ${PANEL ? '' : '<div class="foot"><a href="#board">Back to your board</a></div>'}`;
  if (busy) showProgress();

  root.onclick = async (e) => {
    const el = e.target.closest('[data-flash],#all,#boot,[data-versions],[data-install],[data-rescue]');
    if (!el || el.disabled || busy) return;
    if (el.dataset.versions) {
      const k = el.dataset.versions === 'main' ? 'main' : +el.dataset.versions;
      if (open.has(k)) open.delete(k); else open.add(k);
      return rerender();
    }
    if (el.dataset.install) {
      const [a, fw] = el.dataset.install.split(','), addr = +a;
      const t = state.tiles.find(x => x.addr === addr);
      if (!t) return;
      const v = tileVersions(t, manifest, state.hello?.proto ?? 1).find(x => x.img.fw === fw);
      if (!v) return;
      if (v.rel !== 'newer' && !confirm(`Put ${fw} on ${tileTitle(state.map, addr)}? It runs ${t.fw} now${v.rel === 'older' ? `, so this goes back a version: anything ${t.fw} added is off until you update again` : ''}.`)) return;
      return flash(addr, v.img);
    }
    if (el.dataset.rescue) {
      const [a, file] = el.dataset.rescue.split(','), addr = +a;
      const t = state.tiles.find(x => x.addr === addr);
      if (!t) return;
      const img = tileFirmware(t, manifest, state.hello?.proto ?? 1, lastLeds(t)).choices?.find(i => i.file === file);
      return img ? flash(addr, img) : undefined;
    }
    if (el.id === 'all') return updateAll();
    if (el.dataset.flash) return flash(+el.dataset.flash);
    if (el.id === 'boot') {
      if (!confirm('Restart the board into update mode? This page loses it until the new firmware is copied across.')) return;
      rebooted = true;
      state.client.boot().catch(() => {});      // the port goes away, so there may be no answer
      setStatus('Restarting into update mode: look for the RPI-RP2 drive');
      rerender();
    }
  };
}
