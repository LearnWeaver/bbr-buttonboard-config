// Teach mode: the keys with no button, one at a time, by pressing them. The
// next one blinks orange on the real panel; press it (or click it here) and
// choose: the next free button, the same as another key (press that one), or
// leave it off. Hands stay on the panel; the screen follows.
import { state, pushMap, setStatus, render as rerender } from '../app.js';
import { inputTiles, keyBtns, unsetKeys, numberPlan, withKeyButtons, btnOfKey, colourOf, tileTitle } from '../model.js';
import { slotOf } from '../../src/xpad.js';
import { board, esc } from '../ui.js';

export const live = true;

let queue = [];             // the keys to teach, fixed when the visit starts
let at = 0;                 // the one being taught
let step = 'wait';          // 'wait' for its press, 'choose' what it does, 'copy' waiting for the key to copy
const results = [];         // what each taught key got, for the summary

const setup = () => (state.setup === 'frc' ? 'frc' : 'ftc');
const btnName = (n) => (setup() === 'ftc' ? slotOf(n) : `button ${n}`);
const same = (a, b) => a && b && a.addr === b.addr && a.key === b.key;

export function enter() { queue = unsetKeys(state.map, state.tiles); at = 0; step = 'wait'; results.length = 0; light(); }
export function leave() { state.client?.ledReset().catch(() => {}); }

// The key being taught blinks orange on the panel, on the live layer; the rest keep the map's colours.
async function light() {
  try {
    await state.client.ledReset();
    const k = queue[at], t = k && state.tiles.find(x => x.addr === k.addr);
    if (t && (t.leds ?? 0) > k.key) await state.client.send(`led tile ${k.addr} ${k.key} FF6000 blink`);
  } catch { /* the drawing still shows it */ }
}

export function onPress(k) {
  const cur = queue[at];
  if (!cur) return;
  if (step === 'copy') {
    const btns = keyBtns(state.map, k.addr, k.key);
    if (!btns.length) { setStatus('That key has no button to copy: press one that has', 'fault'); return rerender(); }
    return give(btns, `the same as key ${k.key + 1} on ${tileTitle(state.map, k.addr)}`);
  }
  if (same(k, cur)) { step = 'choose'; return rerender(); }
  // another key without a button: teach that one now instead
  const i = queue.findIndex(q => same(q, k));
  if (i > at) { queue.splice(i, 1); queue.splice(at, 0, k); step = 'choose'; light(); return rerender(); }
}

async function give(btns, how) {
  const k = queue[at];
  if (btns.length) await pushMap(m => withKeyButtons(m, k.addr, k.key, btns));
  results.push({ ...k, btns, how });
  at += 1; step = 'wait';
  await light();
  rerender();
}

export function render(root) {
  if (!queue.length && !results.length) queue = unsetKeys(state.map, state.tiles);
  const tiles = inputTiles(state.tiles);
  const cur = queue[at];
  const next = cur ? numberPlan(state.map, state.tiles, [cur], setup())[0].btn : 0;
  const taught = new Set(results.map(r => `${r.addr},${r.key}`));
  const label = (a, k) => { const b = keyBtns(state.map, a, k); return b.length ? b.map(n => (setup() === 'ftc' ? slotOf(n) : n)).join('+') : '?'; };
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Teach it by pressing keys</h1>
        <p class="lead">Only the keys with no button are in the queue. The one to press blinks orange on your panel.</p></div>
      <a class="button" href="#panel">Stop and see the whole panel</a>
    </section>
    <div class="progress card">
      <strong>${Math.min(at, queue.length)} of ${queue.length} taught</strong>
      <span class="dots7">${queue.map((_, i) => `<i class="${i < at ? 'done' : i === at ? 'now' : ''}"></i>`).join('')}</span>
    </div>
    ${!cur ? `
    <section class="card narrow center" style="margin-top:24px">
      <h2>${queue.length ? 'Every key in the queue is done' : 'Every key already has a button'}</h2>
      ${results.length ? `<p class="lead">${results.filter(r => r.btns.length).length} given a button, ${results.filter(r => !r.btns.length).length} left off.</p>` : ''}
      <div class="row"><a class="button" href="#panel">Check them on the whole panel</a><a class="button primary" href="#pictures">Next: pictures, score and scenes</a></div>
    </section>` : `
    <div class="split">
      <section class="card prompt">
        <span class="eyebrow muted">Key ${at + 1} of ${queue.length}</span>
        <h2>${step === 'wait' ? `Press key ${cur.key + 1} on ${esc(tileTitle(state.map, cur.addr))}` : step === 'copy' ? 'Now press the key to copy' : `Got it: key ${cur.key + 1} on ${esc(tileTitle(state.map, cur.addr))}`}</h2>
        <p class="muted">${step === 'wait' ? 'It is blinking orange. Pressed another key with no button? That one is taught instead.'
          : step === 'copy' ? 'This key will press the same button, or the same combo, as the next key you press.' : 'Choose what it does.'}</p>
        <div class="panelboard">${board(tiles, { label, led: (a, k) => colourOf(state.map, btnOfKey(state.map, a, k)),
          mark: (a, k) => (same({ addr: a, key: k }, cur) ? 'now' : taught.has(`${a},${k}`) ? 'taught' : btnOfKey(state.map, a, k) ? '' : 'unset') })}</div>
        <span class="muted small">On the demo board, click the key here instead of pressing it.</span>
      </section>
      <aside class="card panel">
        <h2>What should it do?</h2>
        ${step === 'wait' ? '<p class="muted">Press the orange key first.</p>' : `
        <button class="choice sel" id="next-free" ${next ? '' : 'disabled'}><span><strong>${next ? esc(btnName(next)) : 'No buttons left'}</strong><br>
          <small>${next ? 'The next free one' : `All of the ${setup() === 'ftc' ? "pad's" : ''} buttons are in use`}</small></span></button>
        <button class="choice ${step === 'copy' ? 'sel' : ''}" id="copy"><span><strong>The same as another key</strong><br><small>Press that key next</small></span></button>
        <button class="choice" id="skip">Leave it off for now</button>`}
      </aside>
    </div>`}`;

  root.onclick = (e) => {
    const el = e.target.closest('[data-key],#next-free,#copy,#skip');
    if (!el || el.disabled || !cur) return;
    if (el.dataset.key) { const [addr, key] = el.dataset.key.split(',').map(Number); return onPress({ addr, key }); }
    if (el.id === 'next-free') return give([next], btnName(next));
    if (el.id === 'copy') { step = step === 'copy' ? 'choose' : 'copy'; return rerender(); }
    if (el.id === 'skip') return give([], 'left off');
  };
}
