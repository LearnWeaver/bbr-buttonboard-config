// 2d · Joystick (PROTOCOL.md §17). What it drives decides the USB mode;
// then roll the stick round its edge to calibrate it, set the dead zone and
// flip a direction, watching the dot that the game will see.
//
// The board does the calibrating (`stick cal`, then `stick cal done`, which
// writes the map's `cal`); this page only shows how far each way the stick
// has gone, from the same 250 ms `tiles` poll everything else uses.
import { state, pushMap, setStatus, render as rerender, go, refreshMap } from '../app.js';
import { sticksOf, numberUnbound, stickStart, tileTitle } from '../model.js';
import { esc } from '../ui.js';
import { stickAt, stickOutput, withStickField, defaultDeadzone, calStart, calFeed, calProgress, calReady,
         STICK_AXIS_FULL, STICK_DEADZONE_MAX } from '../../src/stick.js';

export const live = true;

let cal = null;             // {addr, idx, c}: a calibration running on the board
let started = false;        // this visit has given axes to sticks without them: once, so a refusal cannot loop

export function enter() { started = false; }

const usb = () => (state.setup === 'stick-frc' ? 'frc' : 'sim');
const rawOf = (addr, idx) => (state.tiles.find(t => t.addr === addr)?.axisRaw ?? [32768, 32768, 32768, 32768]).slice(2 * idx, 2 * idx + 2);

// Leaving with a calibration running would leave the stick reading centred.
export async function leave() {
  if (!cal) return;
  cal = null;
  try { await state.client.stickCalCancel(); } catch { /* closing the port drops it too */ }
}

export function tick(root) {
  for (const { addr, idx } of sticksOf(state.tiles)) {
    const raw = rawOf(addr, idx);
    const out = stickOutput(raw, stickAt(state.map, addr, idx), usb());
    const dot = root.querySelector(`[data-dot="${addr},${idx}"]`), ghost = root.querySelector(`[data-raw="${addr},${idx}"]`);
    // X right and Y up are the stick's own sense (§17.3); the screen's y runs down
    if (dot) { dot.style.left = `${50 + 50 * out[0] / STICK_AXIS_FULL}%`; dot.style.top = `${50 - 50 * out[1] / STICK_AXIS_FULL}%`; }
    if (ghost) { ghost.style.left = `${(raw[0] / 65535) * 100}%`; ghost.style.top = `${100 - (raw[1] / 65535) * 100}%`; }
    const read = root.querySelector(`[data-read="${addr},${idx}"]`);
    if (read) read.textContent = `X ${(out[0] / STICK_AXIS_FULL).toFixed(2)} · Y ${(out[1] / STICK_AXIS_FULL).toFixed(2)}`;
    if (cal && cal.addr === addr && cal.idx === idx) {
      calFeed(cal.c, raw);
      const p = calProgress(cal.c);
      const card = root.querySelector(`[data-stick="${addr},${idx}"]`);
      if (card) {
        for (const [name, a, side] of [['left', 0, 'low'], ['right', 0, 'high'], ['down', 1, 'low'], ['up', 1, 'high']]) {
          const bar = card.querySelector(`[data-cal="${name}"]`);
          if (bar) bar.style.width = `${p[a][side] * 100}%`;
        }
        const ready = card.querySelector('[data-cal-ready]');
        if (ready) ready.textContent = calReady(cal.c) ? 'Far enough every way. Press Done.' : 'Keep going: push right to the edge.';
      }
    }
  }
}

function stickCard(addr, idx, first) {
  const s = stickAt(state.map, addr, idx) ?? {};
  const dz = s.deadzone ?? defaultDeadzone(usb());
  const running = cal && cal.addr === addr && cal.idx === idx;
  return `
    <div class="split" data-stick="${addr},${idx}">
      <section class="card stage">
        <div class="stickview">
          <span class="dz" style="width:${dz}%;height:${dz}%"></span>
          <span class="raw" data-raw="${addr},${idx}" title="where the stick really is"></span>
          <span class="dot" data-dot="${addr},${idx}" title="what the ${usb() === 'frc' ? 'Driver Station' : 'game'} sees"></span>
        </div>
        <p class="center small"><span data-read="${addr},${idx}">X 0.00 · Y 0.00</span></p>
        <p class="muted small center">Blue is what the ${usb() === 'frc' ? 'Driver Station' : 'game'} sees; grey is where the stick really is. The orange ring is the dead zone.</p>
      </section>
      <aside class="card panel">
        ${first ? '<button class="primary big" id="next">Looks good, save it</button>' : ''}
        <h2>${esc(tileTitle(state.map, addr))}${idx ? ` · stick ${idx + 1}` : ''}</h2>
        <div>
          <span class="label">Calibrate</span>
          ${running ? `
            <p class="small"><strong>Roll the stick slowly round its whole edge</strong>, two or three times.</p>
            ${['left', 'right', 'up', 'down'].map(n => `<div class="calrow"><span>${n[0].toUpperCase() + n.slice(1)}</span><span class="bar"><i data-cal="${n}" style="width:0%"></i></span></div>`).join('')}
            <p class="muted small" data-cal-ready>Keep going: push right to the edge.</p>
            <div class="row"><button class="primary" data-act="cal-done">Done</button><button data-act="cal-cancel">Cancel</button></div>`
          : `<p class="muted small">${s.cal ? 'Calibrated. Do it again if the dot does not reach the edge or drifts at rest.' : 'Not calibrated yet: the full range is assumed until it is.'}</p>
            <p class="small">Let go of the stick, then press Start: where it rests is taken as the middle.</p>
            <button data-act="cal-start" class="primary">${s.cal ? 'Calibrate again' : 'Start calibrating'}</button>`}
        </div>
        <label class="field">Dead zone · ${dz} %${s.deadzone == null ? ' (the usual)' : ''}
          <input type="range" data-dz min="0" max="${STICK_DEADZONE_MAX}" value="${dz}" style="accent-color:#C25E0C"></label>
        <p class="muted small">Small wobbles near the middle count as zero. Raise it if the robot creeps when nobody touches the stick.
          ${s.deadzone != null ? '<button class="link" data-act="dz-reset">Back to the usual</button>' : ''}</p>
        <div class="row">
          <button class="switch" role="switch" aria-checked="${!!s.invertX}" data-act="inv-x"><i></i>Flip left and right</button>
          <button class="switch" role="switch" aria-checked="${!!s.invertY}" data-act="inv-y"><i></i>Flip up and down</button>
        </div>
        <p class="muted small">${usb() === 'frc' ? 'At the Driver Station, pushing forward reads as negative Y. Flip up and down if your drive code expects positive.'
          : 'Push forward and check the blue dot goes up. If it goes down, flip up and down.'}</p>
        <p class="muted small">Axes ${s.x ?? '–'} and ${s.y ?? '–'}${usb() === 'frc' ? ` · in WPILib, <code>stick.getRawAxis(${(s.x ?? 1) - 1})</code> is left and right` : ''}.</p>
      </aside>
    </div>`;
}

export function render(root) {
  if (state.setup !== 'stick' && state.setup !== 'stick-frc') state.setup = 'stick';
  const frc = state.setup === 'stick-frc';
  const sticks = sticksOf(state.tiles);
  // a stick that has never had axes is given some here, so it does something before anyone asks
  if (!started && sticks.some(({ addr, idx }) => !stickAt(state.map, addr, idx)?.x)) { started = true; pushMap(m => stickStart(m, state.tiles)); return; }
  root.innerHTML = `
    <section class="intro row-between">
      <div>
        <h1>Your joystick</h1>
        <p class="lead">What will it drive? That decides what the computer sees. Then calibrate it and set how it feels.</p>
      </div>
      <div class="seg" role="radiogroup" aria-label="Used for">
        <button role="radio" aria-checked="${!frc}" class="${frc ? '' : 'on'}" data-use="stick"><strong>PC games</strong><small>A game controller</small></button>
        <button role="radio" aria-checked="${frc}" class="${frc ? 'on' : ''}" data-use="stick-frc"><strong>FRC robot</strong><small>For the Driver Station</small></button>
      </div>
    </section>
    ${sticks.length ? sticks.map(({ addr, idx }, i) => stickCard(addr, idx, i === 0)).join('')
      : '<p class="notice" style="margin-top:24px">No stick tile is plugged in. Plug a stick1 into the chain and it appears here.</p>'}
    <div class="foot">
      <a href="#choose">Back to setups</a>
      ${sticks.length ? '' : '<button class="primary big" id="next">Looks good, save it</button>'}
    </div>`;
  tick(root);

  const stickOf = (el) => {
    const card = el.closest('[data-stick]');
    if (!card) return null;
    const [addr, idx] = card.dataset.stick.split(',').map(Number);
    return { addr, idx, card };
  };
  root.onclick = async (e) => {
    const el = e.target.closest('[data-use],#next,[data-act]');
    if (!el) return;
    if (el.id === 'next') { await leave(); return go('save'); }
    if (el.dataset.use) {
      state.setup = el.dataset.use;
      // FRC numbers its buttons from the map; a sim numbers them itself
      if (state.setup === 'stick-frc') return pushMap(m => numberUnbound(m, state.tiles));
      return rerender();
    }
    const target = stickOf(el);
    if (!target) return;
    const { addr, idx } = target;
    const act = el.dataset.act;
    if (act === 'cal-start') {
      try {
        await state.client.stickCal(addr, idx);
        cal = { addr, idx, c: calStart(rawOf(addr, idx)) };
        setStatus('Calibrating: the board reports the stick centred until you press Done');
      } catch (err) { setStatus(`Could not start: ${err.message}`, 'fault'); }
      return rerender();
    }
    if (act === 'cal-cancel') { await leave(); setStatus('Calibration cancelled'); return rerender(); }
    if (act === 'cal-done') {
      cal = null;                       // the board ends it whatever it answers
      try { await state.client.stickCalDone(); await refreshMap(); setStatus('Calibrated'); }
      catch (err) {
        setStatus(err.message === 'range' ? `${(err.response?.axis ?? 'One way').toUpperCase()} did not go far enough. Try again, right to the edge.` : `Not calibrated: ${err.message}`, 'fault');
      }
      return rerender();
    }
    if (act === 'dz-reset') return pushMap(m => withStickField(m, addr, idx, 'deadzone', null), 'Dead zone back to the usual');
    if (act === 'inv-x' || act === 'inv-y') {
      const f = act === 'inv-x' ? 'invertX' : 'invertY';
      return pushMap(m => withStickField(m, addr, idx, f, !stickAt(m, addr, idx)?.[f]));
    }
  };
  root.onchange = (e) => {
    if (!e.target.hasAttribute('data-dz')) return;
    const target = stickOf(e.target);
    if (!target) return;
    pushMap(m => withStickField(m, target.addr, target.idx, 'deadzone', +e.target.value), `Dead zone ${e.target.value} %`);
  };
  root.oninput = (e) => {
    if (!e.target.hasAttribute('data-dz')) return;
    const ring = e.target.closest('[data-stick]')?.querySelector('.dz');
    if (ring) { ring.style.width = `${e.target.value}%`; ring.style.height = `${e.target.value}%`; }
  };
}
