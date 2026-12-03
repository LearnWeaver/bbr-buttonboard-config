// Check your board: is every key and cable working, and what is the board
// saying. Four parts, each answering one question:
// - every key: press each one, and it is ticked off as it arrives;
// - the cables: each tile's checksum errors and missed replies since
//   power-up (§4's counters, from `tiles`), which point to a bad lead;
// - the button test (§9.10): the board presses buttons by itself, so the
//   Driver Station or a game can be checked with no hands on the panel;
// - the messages: the config channel's traffic, to copy into a bug report.
import { state, setStatus, render as rerender } from '../app.js';
import { inputTiles, tileTitle } from '../model.js';
import { geom } from '../../src/tilegeom.js';
import { XINPUT_SLOTS } from '../../src/xpad.js';
import { board, esc } from '../ui.js';

export const live = true;

let seen = new Set();       // "addr,key" pressed since the visit began; "addr,k<idx>" for a knob turned
let start = new Map();      // addr -> encPos when the visit began, to see a knob turn
let stats = null;
let test = 'off', held = 0;
let unlog = null;

const usb = () => state.hello?.usb;
const testable = () => !['desk', 'midi'].includes(usb());
const btnName = (n) => (usb() === 'xinput' ? XINPUT_SLOTS[n - 1] ?? `button ${n}` : `button ${n}`);

export function enter() {
  seen = new Set();
  start = new Map(state.tiles.map(t => [t.addr, [...(t.encPos ?? [])]]));
  stats = null; held = 0;
  unlog = state.client?.on('log', () => showLog());
}

// A running test must not outlive the page that started it: a button left held would reach the robot.
export function leave() {
  unlog?.(); unlog = null;
  if (test !== 'off') state.client?.test('off').catch(() => {});
  test = 'off'; held = 0;
}

// ---- every key ------------------------------------------------------------------
function keyCount() {
  // a lost tile's presses cannot arrive, so it is not counted against the panel
  const tiles = inputTiles(state.tiles).filter(t => t.state !== 'lost');
  const on = new Set(tiles.map(t => t.addr));
  return { total: tiles.reduce((n, t) => n + (t.keys ?? 0) + (t.enc ?? 0), 0), got: [...seen].filter(k => on.has(+k.split(',')[0])).length };
}

export function tick(root) {
  for (const t of state.tiles) {
    for (const k of t.pressed ?? []) seen.add(`${t.addr},${k}`);
    (t.encPos ?? []).forEach((p, i) => { if (p !== (start.get(t.addr)?.[i] ?? p)) seen.add(`${t.addr},k${i}`); });
  }
  for (const el of root.querySelectorAll('[data-key]')) {
    const [a, k] = el.dataset.key.split(',').map(Number);
    el.classList.toggle('down', !!state.tiles.find(t => t.addr === a)?.pressed?.includes(k));
    el.classList.toggle('taught', seen.has(`${a},${k}`));
  }
  for (const el of root.querySelectorAll('[data-knob]')) {
    const [a, i] = el.dataset.knob.split(',');
    el.classList.toggle('seen', seen.has(`${a},k${i}`));
  }
  const { total, got } = keyCount();
  const c = root.querySelector('#keycount');
  if (c) c.textContent = got >= total ? `All ${total} work` : `${got} of ${total} pressed`;
  const bar = root.querySelector('#keybar');
  if (bar) bar.style.width = `${total ? (100 * got) / total : 0}%`;
  for (const t of state.tiles) {
    const el = root.querySelector(`[data-wire="${t.addr}"]`);
    if (!el) continue;
    el.innerHTML = el.querySelector('th').outerHTML + wireCells(t);
    el.classList.toggle('lost', t.state === 'lost');
  }
}

// ---- the cables -----------------------------------------------------------------
const wireCells = (t) => `
  <td>${t.state === 'lost' ? '<span class="bad">Lost</span>' : t.state === 'online' ? '<span class="good">Online</span>' : esc(t.state)}</td>
  <td class="mono">${t.crcErr ?? 0}</td><td class="mono">${t.missed ?? 0}</td>
  <td class="mono">${t.lastSeen == null ? '–' : `${t.lastSeen} ms ago`}</td>`;

function wires() {
  const tiles = [...state.tiles].filter(t => t.state !== 'cached').sort((a, b) => a.addr - b.addr);
  const bad = tiles.filter(t => t.state === 'lost' || (t.crcErr ?? 0) + (t.missed ?? 0) > 10);
  return `
    <div class="card">
      <div class="row-between"><h2>The cables</h2><span class="livechip">Live</span></div>
      <p class="muted small">Counted since the board powered up. A few errors when a tile is plugged in are normal;
        a count that keeps climbing on one tile is its cable, or the one before it in the chain.</p>
      <div class="tablewrap"><table class="wire">
        <thead><tr><th>Tile</th><th>State</th><th>Checksum errors</th><th>Missed replies</th><th>Last heard</th></tr></thead>
        <tbody>${tiles.map(t => `<tr data-wire="${t.addr}" class="${t.state === 'lost' ? 'lost' : ''}"><th>${esc(tileTitle(state.map, t.addr))}<br><span class="muted small">${esc(geom(t).name)} · address ${t.addr}</span></th>${wireCells(t)}</tr>`).join('')}</tbody>
      </table></div>
      ${bad.length ? `<p class="notice small"><strong>Check the cable to ${bad.map(t => esc(tileTitle(state.map, t.addr))).join(', ')}.</strong> Reseat it at both ends; if the count still climbs, swap the lead.</p>` : ''}
      <p class="mono muted small">${stats ? `Up ${fmtUp(stats.uptime)} · every tile asked every ${(stats.pollCycleUs / 1000).toFixed(1)} ms` : 'Reading the board’s figures…'}</p>
    </div>`;
}
const fmtUp = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);

// ---- the button test --------------------------------------------------------------
function testCard() {
  if (!testable()) return `
    <div class="card">
      <h2>The button test</h2>
      <p class="muted small">Not as a ${usb() === 'desk' ? 'media pad: every button is a key on this computer, so pressing them all would press Ctrl, Alt, the media keys and the rest at once'
        : 'MIDI device: every button is a note, so pressing them all would play every note at once'}. The board refuses it. Press the keys instead: they tick off above.</p>
    </div>`;
  return `
    <div class="card">
      <div class="row-between"><h2>The button test</h2><span class="chip ${test === 'off' ? '' : 'warn'}">${test === 'off' ? 'Off' : test === 'hold' ? `Holding ${esc(btnName(held))}` : test === 'walk' ? 'Walking' : 'All on'}</span></div>
      <p class="muted small">The board presses its buttons by itself, ignoring the keys, so you can watch what arrives
        ${usb() === 'sim' ? 'in the game' : 'at the Driver Station'} and prove the robot code reads the number you think it does.
        Leave this page open beside it: the board talks to both at once.</p>
      <div class="row">
        <button class="primary" data-test="walk">Walk 1 to 32</button>
        <label class="field narrowf">Step, ms <input type="number" id="ms" min="50" max="5000" step="50" value="250"></label>
        <button data-test="all">All on</button>
        <button data-test="off" ${test === 'off' ? 'disabled' : ''}>Stop</button>
      </div>
      <div class="holdgrid">${Array.from({ length: 32 }, (_, i) => i + 1).map(n =>
        `<button class="${test === 'all' || held === n ? 'on' : ''}" data-hold="${n}" title="Hold ${esc(btnName(n))}">${n}</button>`).join('')}</div>
      <p class="muted small">Click a number to hold that one button; click it again to let go. The test stops when you leave this page or disconnect, and is never saved.</p>
    </div>`;
}

async function runTest(mode, arg, words) {
  try { const r = await state.client.test(mode, arg); test = r.test ?? mode; setStatus(words); }
  catch (e) { test = 'off'; held = 0; setStatus(`The test did not start: ${e.message === 'busy' ? 'the board is waiting for a key to bind' : e.message}`, 'fault'); }
  rerender();
}

// ---- the messages ---------------------------------------------------------------
// The screen asks for `tiles` four times a second (and Keep score for `count`); that polling
// would bury everything else, so it is left out. The rest is kept whole for copying,
// and long replies are cut on screen only.
const POLL = /^(> (tiles|count)$|< \{"ok":true,"(tiles|count)":)/;
const logLines = () => (state.client?.log ?? []).filter(l => !POLL.test(l)).slice(-200);
const logText = () => logLines().join('\n');
const shortText = () => logLines().map(l => (l.length > 240 ? `${l.slice(0, 240)} …` : l)).join('\n') || 'Nothing yet but the regular check on the tiles.';
function showLog() {
  const el = document.querySelector('#msglog');
  if (!el) return;
  const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  el.textContent = shortText();
  if (atEnd) el.scrollTop = el.scrollHeight;
}

export function render(root) {
  if (!stats) state.client.stats().then(s => { stats = s; test = s.test ?? test; rerender(); }, () => { stats = {}; });
  const tiles = inputTiles(state.tiles);
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Check your board</h1>
        <p class="lead">Press every key, see which cable is failing, make the board press its own buttons, and read what it has been saying.</p></div>
      <a class="button" href="#board">Back to your board</a>
    </section>
    <div class="split">
      <section class="stack">
        <div class="card">
          <div class="row-between"><h2>Every key</h2><span class="row"><strong id="keycount"></strong><button class="link" id="again">Start again</button></span></div>
          <div class="progress slim"><span class="bar"><i id="keybar" style="width:0%"></i></span></div>
          <p class="muted small">Press each key and turn each knob once. A key goes green when it arrives; one that stays dark after a firm press is a switch or a solder joint.</p>
          ${['frc', 'sim', 'xinput'].includes(usb()) ? `<p class="small gamelink">Rather play? <a href="game.html" target="_blank" rel="noopener">Tile Runner</a> is a quick game that reads the board as a gamepad, the way ${usb() === 'sim' ? 'a game' : 'the Driver Station'} does: every key you can steer with works. It opens in a new tab.</p>` : ''}
          <div class="panelboard checkkeys">${board(tiles, { label: (a, k) => String(k + 1), knobLabel: (a, i) => `Turn ${i + 1}` })}</div>
        </div>
        ${wires()}
      </section>
      <aside class="panel stack">
        ${testCard()}
        <div class="card">
          <div class="row-between"><h2>Messages</h2><button class="link" id="copylog">Copy</button></div>
          <p class="muted small">What this page and the board have said to each other, newest last, leaving out the regular check on the tiles. <code>&gt;</code> is this page, <code>&lt;</code> the board. Copy it into a bug report.</p>
          <pre class="msglog" id="msglog"></pre>
        </div>
      </aside>
    </div>`;
  tick(root);
  showLog();
  const log = root.querySelector('#msglog');
  log.scrollTop = log.scrollHeight;

  root.onclick = async (e) => {
    const el = e.target.closest('#again,#copylog,[data-test],[data-hold]');
    if (!el || el.disabled) return;
    if (el.id === 'again') {
      seen = new Set(); start = new Map(state.tiles.map(t => [t.addr, [...(t.encPos ?? [])]]));
      return tick(root);
    }
    if (el.id === 'copylog') {
      try { await navigator.clipboard.writeText(logText()); setStatus('Messages copied'); } catch { setStatus('Could not copy: select the text and copy it instead', 'fault'); }
      return rerender();
    }
    if (el.dataset.test === 'walk') { const ms = Math.max(50, Math.min(5000, Math.round(+root.querySelector('#ms').value) || 250)); held = 0; return runTest('walk', ms, `Walking buttons 1 to 32, ${ms} ms each`); }
    if (el.dataset.test === 'all') { held = 0; return runTest('all', null, 'All 32 buttons pressed'); }
    if (el.dataset.test === 'off') { held = 0; return runTest('off', null, 'Test stopped'); }
    if (el.dataset.hold) {
      const n = +el.dataset.hold;
      if (held === n) { held = 0; return runTest('off', null, 'Test stopped'); }
      held = n; return runTest('hold', n, `Holding ${btnName(n)}`);
    }
  };
}
