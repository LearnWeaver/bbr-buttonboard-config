// Extras · Keep score (the map's `count` section, PROTOCOL.md §18). Start
// from this season's game by pressing the key for each job, or from nothing.
// Then every part reads as a sentence with its values editable in place:
// the counters, what each key does to them, what lights at a value, what the
// displays show (each its own live preview), and what the robot's codes do.
import { state, pushMap, setStatus, render as rerender, go } from '../app.js';
import { inputTiles, tileTitle, barColourOf } from '../model.js';
import { GAMES, startGame, startEmpty, withoutCounting, jobsOf, withLightAt, withJobMoved, robotPart, rowChips,
         withNewCounter, withCounterField, withoutCounter, triggerHolder, withNewJob, withoutJob, withJobUndo, withJobStep, withJobStepAdded,
         withJobLight, withJobLightAdded, withNewView, withoutView, withViewBar, withCountCodeDoes, sceneCodes, nextSceneCode,
         COUNT_MAX_VARS, COUNT_MAX_ACTIONS, isColourPanel, countPanels, isSegTile, isBarTile } from '../extras.js';
import { previewView, templateProblem, withView, countCall, barValue } from '../../src/count.js';
import { seg7Cells, seg7Svg } from '../../src/seg7.js';
import { ledbarLit } from '../../src/ledbar.js';
import { cssOf } from '../../src/dispattr.js';
import { geom } from '../../src/tilegeom.js';
import { board, picked, esc, lineControls, lineFromControls } from '../ui.js';
import { extrasNav } from './extrasnav.js';

export const live = true;

let mode = null;            // 'choose' | 'assign' | 'edit'
let game = 'biobuzz', assigned = [], disp = 0, light = true;
let moving = null;          // the job whose key is being changed: {addr, key}
let adding = false;         // waiting for the key a new job goes on
let values = {};            // the board's counts, from `count`
let focusRow = null;        // {addr, r}: the row a chip goes into

// focusin bubbles where focus does not, and there is no onfocusin property to
// set per render: one listener for the page's life, by keyboard or mouse alike.
document.addEventListener('focusin', (e) => {
  const r = e.target.closest?.('[data-row]');
  if (r) { const [addr, row] = r.dataset.row.split(',').map(Number); focusRow = { addr, r: row }; }
});

export function enter() { mode = null; moving = null; adding = false; }

const keyName = (addr, key) => `${tileTitle(state.map, addr)} · key ${key + 1}`;
const tileOf = (addr) => state.tiles.find(t => t.addr === addr);
const hasLed = ({ addr, key }) => (tileOf(addr)?.leds ?? 0) > key;
const tipIndex = () => GAMES.biobuzz.jobs.indexOf('TIP');
const ftc = () => state.setup !== 'frc';
const vars = () => state.map?.count?.vars ?? [];
const nums = (s) => s.split(',').map(Number);

// ---- the board's live counts ----------------------------------------------
async function readCounts() {
  try { values = (await state.client.send('count')).count ?? {}; } catch { values = {}; }
}

export async function tick(root) {
  if (mode !== 'edit') return;
  await readCounts();
  for (const el of root.querySelectorAll('[data-val]')) el.textContent = values[el.dataset.val] ?? '–';
  for (const el of root.querySelectorAll('[data-preview]')) el.innerHTML = previewHtml(+el.dataset.preview);
}

export function onPress(k) {
  if (mode === 'assign') return assign(k);
  if (mode === 'edit' && moving) return moveTo(k);
  if (mode === 'edit' && adding) return addJob(k);
}

function assign(k) {
  const jobs = GAMES[game].jobs;
  if (assigned.length >= jobs.length || assigned.some(a => a.addr === k.addr && a.key === k.key)) return;
  assigned = [...assigned, k];
  rerender();
}

const hasJob = (k) => jobsOf(state.map).some(j => j.addr === k.addr && j.key === k.key);

async function moveTo(k) {
  const from = moving;
  moving = null;
  if (from.addr === k.addr && from.key === k.key) return rerender();
  if (hasJob(k)) { setStatus(`${keyName(k.addr, k.key)} already has a job. Pick a key without one.`, 'fault'); return rerender(); }
  await pushMap(m => withJobMoved(m, from, k), `The job moved to ${keyName(k.addr, k.key)}`);
}

async function addJob(k) {
  adding = false;
  if (hasJob(k)) { setStatus(`${keyName(k.addr, k.key)} already has a job: change it below.`, 'fault'); return rerender(); }
  await pushMap(m => withNewJob(m, k.addr, k.key), `${keyName(k.addr, k.key)} counts now`);
}

// ---- the display, as it will look ------------------------------------------
function previewHtml(addr) {
  const t = tileOf(addr), view = (state.map.count?.views ?? []).find(w => w.addr === addr);
  if (!t || !view) return '';
  // an LED bar: each lit LED in its own colour, or its zone colour if it has none (§14.12)
  if (isBarTile(t)) {
    const lit = view.bar ? ledbarLit(barValue(state.map.count, values, view), t.cols) : 0;
    return `<span class="ledbar">${Array.from({ length: t.cols }, (_, i) => `<i style="background:${i < lit ? barColourOf(state.map, addr, i, t.cols).css : '#23272E'}"></i>`).join('')}</span>`;
  }
  // digits: the same cells the tile lights, from shared/seg7.h's table; a bar is drawn in segment d
  if (isSegTile(t)) {
    const p = previewView(state.map.count, values, view, t.cols, 1);
    const cells = view.bar ? Array.from(p.text[0], ch => (ch === '█' ? 0x08 : 0)) : seg7Cells(p.text[0], t.cols, { inverse: !!(p.attrs[0] & 1) });
    return `<span class="segview">${seg7Svg(cells)}</span>`;
  }
  const p = previewView(state.map.count, values, view, t.cols, t.rows);
  return p.text.map((line, r) => {
    const { ink, paper } = cssOf(p.attrs[r]);
    return `<span class="prow ${p.attrs[r] & 2 ? 'tall' : ''}" style="color:${ink};background:${paper}">${esc(line)}</span>`;
  }).join('');
}

// ---- pieces of a sentence ------------------------------------------------------
const num = (n, attrs, min = 0, max = 255) => `<input type="number" class="inline" min="${min}" max="${max}" value="${n}" ${attrs}>`;
const varSelect = (cur, attrs, only = null) => `<select class="inline var" ${attrs}>${vars().filter(v => !only || only(v) || v.name === cur)
  .map(v => `<option value="${esc(v.name)}" ${v.name === cur ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>`;
const del = (attrs, what) => `<button class="x" ${attrs} aria-label="Remove ${esc(what)}">×</button>`;

// ---- screens ----------------------------------------------------------------
function chooser() {
  return `
    <section class="intro">
      <h1>Keep score</h1>
      <p class="lead">The board counts during the match, so drivers see where they stand without anyone doing sums. Start from this season's game, or from nothing; you can change everything after.</p>
    </section>
    <div class="cards">
      ${Object.entries(GAMES).map(([id, g]) => `
      <button class="card setup" data-game="${id}">
        <span class="setup-name">${esc(g.name)}</span>
        <span class="setup-blurb">${esc(g.blurb)}</span>
        <span class="setup-where">${g.jobs.length} keys: ${g.jobs.map(esc).join(', ')}</span>
      </button>`).join('')}
      <button class="card setup" id="empty">
        <span class="setup-name">Start from nothing</span>
        <span class="setup-blurb">One counter, then add your own: what each key does, what lights up, what the displays show, what the robot resets.</span>
        <span class="setup-where">Up to ${COUNT_MAX_VARS} counters</span>
      </button>
    </div>`;
}

function assigner() {
  const g = GAMES[game], tiles = inputTiles(state.tiles), panels = countPanels(state.tiles);
  const nextJob = g.jobs[assigned.length];
  const done = assigned.length >= (game === 'simple' ? 1 : g.jobs.length);
  const tip = game === 'biobuzz' ? assigned[tipIndex()] : null;
  const jobAt = (a, k) => { const i = assigned.findIndex(x => x.addr === a && x.key === k); return i < 0 ? '' : g.jobs[i]; };
  return `
    <section class="intro">
      <h1>${esc(g.name)}: which key does what?</h1>
      <p class="lead">${nextJob ? `Press the key for <strong>${esc(nextJob)}</strong> on the board, or click it here.` : 'Every job has a key.'}</p>
    </section>
    <div class="split">
      <section class="card stage">${board(tiles, { label: jobAt, sel: assigned[assigned.length - 1] ?? null })}</section>
      <aside class="card panel">
        <ol class="jobs">${g.jobs.map((j, i) => `<li class="${i === assigned.length ? 'now' : ''}">
          <strong>${esc(j)}</strong> <span class="muted">${assigned[i] ? esc(keyName(assigned[i].addr, assigned[i].key)) : i === assigned.length ? 'press it now' : ''}</span></li>`).join('')}</ol>
        <div class="row">
          ${assigned.length ? '<button id="undo-assign">Back one</button>' : ''}
          ${game === 'simple' && assigned.length === 1 ? '<button id="skip-undo">No undo key</button>' : ''}
        </div>
        <label class="field">Show it on
          <select id="disp">${panels.map(t => `<option value="${t.addr}" ${disp === t.addr ? 'selected' : ''}>${esc(tileTitle(state.map, t.addr))} · ${esc(geom(t).name)}</option>`).join('')}
            <option value="0" ${disp ? '' : 'selected'}>No display</option></select></label>
        ${isSegTile(tileOf(disp)) ? `<p class="muted small">The digits show ${game === 'biobuzz' ? 'the tips' : 'the score'}. Change it after.</p>`
          : isBarTile(tileOf(disp)) ? `<p class="muted small">The bar fills toward ${game === 'biobuzz' ? 'a tipped HIVE, from POLLEN and NECTAR' : 'nothing yet: give the score a goal after'}.</p>` : ''}
        ${tip && hasLed(tip) ? `<label class="check"><input type="checkbox" id="light" ${light ? 'checked' : ''}> Light the TIP key yellow from 4 tips and green from 7</label>` : ''}
        <button class="primary big" id="apply" ${done ? '' : 'disabled'}>Start counting</button>
      </aside>
    </div>
    <div class="foot"><button class="link" id="back-choose">Choose a different game</button></div>`;
}

function counterCard(v) {
  const n = v.name, max = v.max ?? 255;
  const trig = (tr, label) => { const by = triggerHolder(state.map, tr, n);
    return `<option value="${tr}" ${v.trigger === tr ? 'selected' : ''} ${by ? 'disabled' : ''}>${label}${by ? ` (${esc(by)} has it)` : ''}</option>`; };
  return `
    <div class="card job">
      <div class="row-between">
        <label class="field namef">Counter <input data-cname="${esc(n)}" value="${esc(n)}" maxlength="8" spellcheck="false" aria-label="Name of ${esc(n)}"></label>
        <span class="countnow"><b data-val="${esc(n)}">${values[n] ?? '–'}</b> now ${del(`data-cdel="${esc(n)}"`, `counter ${n}`)}</span>
      </div>
      <p class="sentence">It starts at ${num(v.init ?? 0, `data-cfield="${esc(n)},init"`, 0, max)} and stops at ${num(max, `data-cfield="${esc(n)},max"`, 1, 255)}.
        Its goal is ${`<input type="number" class="inline" min="1" max="${max}" value="${v.full ?? ''}" placeholder="none" data-cfield="${esc(n)},full">`},
        and a display shows it in steps of ${num(v.unit ?? 1, `data-cfield="${esc(n)},unit"`, 1, 255)}.</p>
      ${ftc() ? `<p class="sentence">The robot reads it on <select class="inline" data-trig="${esc(n)}"><option value="">no trigger</option>${trig('lt', 'the left trigger')}${trig('rt', 'the right trigger')}</select>.</p>` : ''}
      <p class="muted small">A name is up to 8 small letters, digits or _. The goal fills a display's bar and is what "left to goal" counts down to.</p>
    </div>`;
}

function jobCard(j) {
  const isMoving = moving && moving.addr === j.addr && moving.key === j.key;
  const usedVars = new Set(j.steps.map(s => s.var));
  const key = `${j.addr},${j.key}`;
  return `
    <div class="card job">
      <div class="row-between">
        <span class="keychip">${esc(keyName(j.addr, j.key))}</span>
        <span class="row">
          <button data-move="${key}" class="${isMoving ? 'primary' : ''}">${isMoving ? 'Press the new key…' : 'Use a different key'}</button>
          ${del(`data-jdel="${key}"`, `the job on ${keyName(j.addr, j.key)}`)}
        </span>
      </div>
      ${j.undo ? `<p class="sentence">When pressed, it takes back the last press, up to eight. <button class="link" data-undo="${key},0">Make it count instead</button></p>`
      : `<p class="sentence">When pressed, ${j.steps.map((s, i) => `${i ? 'and ' : ''}<select class="inline" data-sop="${key},${i}"><option value="add" ${s.op === 'add' ? 'selected' : ''}>add</option><option value="set" ${s.op === 'set' ? 'selected' : ''}>put</option></select>
          ${num(s.n, `data-sn="${key},${i}"`, s.op === 'add' ? -255 : 0, 255)} ${s.op === 'add' ? 'to' : 'in'} ${varSelect(s.var, `data-svar="${key},${i}"`, v => !usedVars.has(v.name))}${j.steps.length > 1 ? del(`data-sdel="${key},${i}"`, 'this step') : ''}`).join(', ')}.
        ${j.steps.length < Math.min(COUNT_MAX_ACTIONS, vars().length) ? `<button class="link" data-sadd="${key}">+ and also…</button>` : ''}</p>
        <p class="small"><button class="link" data-undo="${key},1">Make it an undo key instead</button> <span class="muted">· a negative number takes away</span></p>`}
      ${j.lights.map((q, i) => `<p class="sentence">It lights <input type="color" class="inline colour" value="#${(q.rgb === 'off' ? '000000' : q.rgb).toLowerCase()}" data-lrgb="${key},${i}" aria-label="Colour">
        from ${num(q.at, `data-lat="${key},${i}"`, 1, 255)} ${varSelect(q.var, `data-lvar="${key},${i}"`)}${del(`data-ldel="${key},${i}"`, 'this light')}</p>`).join('')}
      ${hasLed(j) ? `<button class="link" data-ladd="${key}">+ a light at a value</button>` : ''}
    </div>`;
}

function displayCard(w) {
  const t = tileOf(w.addr), chips = rowChips(state.map), goals = vars().filter(v => v.full);
  if (isBarTile(t)) return barCard(w, t, goals);
  const seg = isSegTile(t);
  return `
    <div class="card">
      <div class="row-between"><span class="label">The driver sees · ${esc(tileTitle(state.map, w.addr))}${t ? ` · ${esc(geom(t).name)}` : ''}</span>${del(`data-vdel="${w.addr}"`, 'this display')}</div>
      <div class="panelview" data-preview="${w.addr}">${previewHtml(w.addr)}</div>
      <div class="rows">${Array.from({ length: t?.rows ?? 4 }, (_, r) => `<div class="rowline">
        <input class="rowedit ${seg ? 'digits' : ''}" data-row="${w.addr},${r}" value="${esc(w.rows?.[r] ?? '')}" maxlength="64" spellcheck="false" aria-label="Line ${r + 1}"
          ${w.bar && (w.row ?? 0) === r ? 'disabled placeholder="the bar"' : ''}>
        ${w.rows?.[r] ? lineControls(w.attrs?.[r] ?? 0, isColourPanel(t), `${w.addr},${r}`, { canTall: !seg }) : ''}</div>`).join('')}</div>
      <div class="chips">${chips.map(ch => `<button class="chip blue" data-chip="${esc(ch.tok)}">${esc(ch.label)}</button>`).join('')}</div>
      <span class="muted small">${seg ? `${t.cols} digits: a number fits best. A . lights the point of the digit before it, and letters seven segments cannot draw show as ≡.`
        : 'Click a line, then a chip to put that count in it.'}</span>
      ${goals.length ? `<p class="sentence small">A bar fills toward the goal of <select class="inline" data-vbar="${w.addr}"><option value="">nothing</option>${goals.map(v =>
        `<option value="${esc(v.name)}" ${w.bar === v.name ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>${w.bar && !seg ? ` on line <select class="inline" data-vrow="${w.addr}">${Array.from({ length: t?.rows ?? 4 }, (_, r) =>
        `<option value="${r}" ${(w.row ?? 0) === r ? 'selected' : ''} ${w.rows?.[r] ? 'disabled' : ''}>${r + 1}</option>`).join('')}</select>` : ''}.</p>` : ''}
    </div>`;
}

// An LED bar has no words: it is a bar, filling toward a goal, in the LEDs' own colours.
function barCard(w, t, goals) {
  return `
    <div class="card">
      <div class="row-between"><span class="label">The driver sees · ${esc(tileTitle(state.map, w.addr))} · ${esc(geom(t).name)}</span>${del(`data-vdel="${w.addr}"`, 'this display')}</div>
      <div class="panelview" data-preview="${w.addr}">${previewHtml(w.addr)}</div>
      <p class="sentence">It fills toward the goal of <select class="inline" data-vbar="${w.addr}">${goals.map(v =>
        `<option value="${esc(v.name)}" ${w.bar === v.name ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>.</p>
      <p class="muted small">Each of the ${t.cols} LEDs is 1/${t.cols} of the goal. Until you colour them they are green to 60 %, yellow to 85 % and red above:
        <a href="#board">colour them on Your board</a>.</p>
    </div>`;
}

function robotCard() {
  const rp = robotPart(state.map), scenes = sceneCodes(state.map), next = nextSceneCode(state.map);
  return `
    <div class="card job">
      <strong>The robot</strong>
      ${rp.reads.map(r => `<p class="sentence">It reads <span class="var">${esc(r.var)}</span> on the ${r.trigger === 'rt' ? 'right' : 'left'} trigger.</p>`).join('')}
      ${rp.codes.map(cd => `<div class="codecard">
        <p class="sentence">Code ${cd.code}${scenes.includes(cd.code) ? ' (also a scene)' : ''}:
          <label class="check inline-check"><input type="checkbox" data-creset="${cd.code}" ${cd.reset ? 'checked' : ''}> puts every count back to the start</label>
          ${cd.sets.map((s, i) => `${cd.reset || i ? 'and ' : ''}sets ${varSelect(s.var, `data-csvar="${cd.code},${i}"`)} to ${num(s.n, `data-csn="${cd.code},${i}"`)}${del(`data-csdel="${cd.code},${i}"`, 'this')}`).join(', ')}
          <button class="link" data-csadd="${cd.code}">+ sets a counter</button>${del(`data-codedel="${cd.code}"`, `code ${cd.code}`)}</p>
        <code>${esc(countCall(cd.code))}</code>
      </div>`).join('')}
      ${!rp.reads.length && !rp.codes.length ? '<p class="muted small">The robot does nothing with these counts yet.</p>' : ''}
      ${next ? `<button class="link" id="add-code">+ a code that resets or sets counts (code ${next})</button>` : '<p class="muted small">All fifteen codes are in use.</p>'}
      <p class="muted small">Send these from <code>start()</code> with <code>sendCode</code>, so a second reset is not dropped as a repeat.</p>
    </div>`;
}

function editor() {
  const c = state.map.count, jobs = jobsOf(state.map);
  const views = c.views ?? [], tiles = inputTiles(state.tiles);
  const free = countPanels(state.tiles).filter(t => !views.some(w => w.addr === t.addr));
  const goal = vars().some(v => v.full);
  const jobLabel = (a, k) => { const j = jobs.find(x => x.addr === a && x.key === k); return !j ? '' : j.undo ? 'Undo' : j.steps.map(s => s.op === 'add' ? `${s.n < 0 ? '' : '+'}${s.n} ${s.var}` : `${s.var}=${s.n}`)[0]; };
  return `
    <section class="intro row-between">
      <div><h1>Keep score</h1>
        <p class="lead">Every rule is a sentence: change it where it stands. ${moving ? '<strong>Press the key the job should move to, or click it below.</strong>'
          : adding ? '<strong>Press the key that should count, or click it below.</strong>' : ''}</p></div>
      <button class="link" id="restart">Start again</button>
    </section>
    <p class="notice">Counts go back to the start whenever the board restarts or this setup changes, including every change on this page. Count a real match only after you have saved.</p>
    <div class="split">
      <section class="stack">
        <h3 class="section">Counters</h3>
        ${(c.vars ?? []).map(counterCard).join('')}
        ${(c.vars ?? []).length < COUNT_MAX_VARS ? '<button class="link" id="add-counter">+ Add a counter</button>' : ''}
        <h3 class="section">Keys</h3>
        ${moving || adding ? `<div class="card stage">${board(tiles, { label: jobLabel, sel: moving })}</div>` : ''}
        ${jobs.map(jobCard).join('') || '<p class="muted">No key counts yet.</p>'}
        <button class="${adding ? 'primary' : 'link'}" id="add-job">${adding ? 'Press a key… (click here to stop)' : '+ Give a key a job'}</button>
        <h3 class="section">The robot</h3>
        ${robotCard()}
      </section>
      <aside class="panel stack">
        <button class="primary big" id="next">Next: scenes</button>
        ${views.map(displayCard).join('')}
        ${free.map(t => `<button class="card dashed addview" data-vadd="${t.addr}" ${isBarTile(t) && !goal ? 'disabled' : ''}>+ ${isBarTile(t) ? 'Fill' : 'Show counts on'} ${esc(tileTitle(state.map, t.addr))} · ${esc(geom(t).name)}
          ${isBarTile(t) && !goal ? '<br><span class="muted small">A bar fills toward a goal: give a counter one first</span>' : ''}</button>`).join('')}
        <div class="card dark">
          <div class="row-between"><strong>Counts on the board now</strong><span class="livechip">Live</span></div>
          <div class="counts">${(c.vars ?? []).map(v => `
            <div><button data-dec="${esc(v.name)}" aria-label="One less ${esc(v.name)}">−</button>
              <span><b data-val="${esc(v.name)}">${values[v.name] ?? '–'}</b><small>${esc(v.name)}</small></span>
              <button data-inc="${esc(v.name)}" aria-label="One more ${esc(v.name)}">+</button></div>`).join('')}</div>
          <button id="reset" class="ghost">Back to the start, as at match start</button>
        </div>
      </aside>
    </div>`;
}

export function render(root) {
  if (mode === null) mode = state.map?.count ? 'edit' : 'choose';
  if (mode === 'edit' && !state.map?.count) mode = 'choose';
  root.innerHTML = extrasNav('score') + (mode === 'choose' ? chooser() : mode === 'assign' ? assigner() : editor()) + `
    <div class="foot">
      <a href="#pictures">Back to pictures</a>
      ${mode === 'choose' || mode === 'assign' ? '<button class="primary big" id="next">Next: scenes</button>' : ''}
    </div>`;
  if (mode === 'edit') readCounts().then(() => tick(root));

  root.onclick = async (e) => {
    const el = e.target.closest(`[data-game],#empty,[data-key],#undo-assign,#skip-undo,#apply,#back-choose,#restart,[data-move],[data-chip],[data-inc],[data-dec],#reset,#next,
      #add-counter,[data-cdel],#add-job,[data-jdel],[data-undo],[data-sadd],[data-sdel],[data-ladd],[data-ldel],[data-vadd],[data-vdel],#add-code,[data-codedel],[data-csadd],[data-csdel]`);
    if (!el || el.disabled) return;
    if (el.id === 'next') return go('scenes');
    if (el.dataset.game) {
      game = el.dataset.game; assigned = []; mode = 'assign';
      disp = countPanels(state.tiles)[0]?.addr ?? 0;
      return rerender();
    }
    if (el.id === 'empty') { await pushMap(startEmpty, 'One counter, called score: rename it, then give keys jobs'); mode = 'edit'; return rerender(); }
    if (el.id === 'back-choose') { mode = 'choose'; return rerender(); }
    if (el.id === 'undo-assign') { assigned = assigned.slice(0, -1); return rerender(); }
    if (el.id === 'skip-undo' || el.id === 'apply') return apply();
    if (el.id === 'restart') {
      if (!confirm('Start again? This removes every counter, key job, light, display line and code on this page.')) return;
      await pushMap(withoutCounting, 'Counting removed');
      mode = 'choose'; return rerender();
    }
    if (el.dataset.move) { moving = moving ? null : (() => { const [addr, key] = nums(el.dataset.move); return { addr, key }; })(); adding = false; return rerender(); }
    if (el.id === 'add-job') { adding = !adding; moving = null; return rerender(); }
    const p = picked(el);
    if (p && p.key != null) return mode === 'assign' ? assign(p) : moving ? moveTo(p) : adding ? addJob(p) : undefined;
    if (el.dataset.chip) {
      if (!focusRow) { setStatus('Click a line on the display first', 'fault'); return rerender(); }
      const inp = root.querySelector(`[data-row="${focusRow.addr},${focusRow.r}"]`);
      inp.value += el.dataset.chip;
      return saveRow(inp);
    }
    if (el.dataset.inc || el.dataset.dec) {
      const name = el.dataset.inc || el.dataset.dec, v = Math.max(0, (values[name] ?? 0) + (el.dataset.inc ? 1 : -1));
      try { await state.client.send(`count set ${name} ${v}`); } catch (err) { setStatus(`Not changed: ${err.message}`, 'fault'); }
      return tick(root);
    }
    if (el.id === 'reset') { try { await state.client.send('count reset'); } catch (err) { setStatus(`Not reset: ${err.message}`, 'fault'); } return tick(root); }
    // counters
    if (el.id === 'add-counter') return pushMap(m => withNewCounter(m)[0], 'A new counter: give it a name');
    if (el.dataset.cdel) {
      const n = el.dataset.cdel;
      if (vars().length === 1) { if (!confirm('Remove the last counter? Every key job, light, line and code goes with it.')) return; return pushMap(withoutCounting, 'Counting removed'); }
      if (!confirm(`Remove ${n}? The steps, lights, lines and codes that use it go with it.`)) return;
      return pushMap(m => withoutCounter(m, n), `${n} removed`);
    }
    // keys
    if (el.dataset.jdel) { const [a, k] = nums(el.dataset.jdel); return pushMap(m => withoutJob(m, a, k), `${keyName(a, k)} counts nothing now`); }
    if (el.dataset.undo) { const [a, k, u] = nums(el.dataset.undo); return pushMap(m => withJobUndo(m, a, k, !!u)); }
    if (el.dataset.sadd) { const [a, k] = nums(el.dataset.sadd); return pushMap(m => withJobStepAdded(m, a, k)); }
    if (el.dataset.sdel) { const [a, k, i] = nums(el.dataset.sdel); return pushMap(m => withJobStep(m, a, k, i, null)); }
    if (el.dataset.ladd) { const [a, k] = nums(el.dataset.ladd); return pushMap(m => withJobLightAdded(m, a, k)); }
    if (el.dataset.ldel) { const [a, k, i] = nums(el.dataset.ldel); return pushMap(m => withJobLight(m, a, k, i, null)); }
    // displays
    if (el.dataset.vadd) return pushMap(m => withNewView(m, +el.dataset.vadd, tileOf(+el.dataset.vadd)));
    if (el.dataset.vdel) return pushMap(m => withoutView(m, +el.dataset.vdel), 'That display shows no counts now');
    // codes
    if (el.id === 'add-code') { const c = nextSceneCode(state.map); return pushMap(m => withCountCodeDoes(m, c, true, []), `Code ${c} puts every count back to the start`); }
    const code = (attr) => robotPart(state.map).codes.find(x => x.code === nums(el.dataset[attr])[0]);
    if (el.dataset.codedel) { const c = +el.dataset.codedel; return pushMap(m => withCountCodeDoes(m, c, false, [])); }
    if (el.dataset.csadd) { const cd = code('csadd'), v = vars().find(x => !cd.sets.some(s => s.var === x.name)); if (!v) return;
      return pushMap(m => withCountCodeDoes(m, cd.code, cd.reset, [...cd.sets, { var: v.name, n: 0 }])); }
    if (el.dataset.csdel) { const cd = code('csdel'), i = nums(el.dataset.csdel)[1];
      return pushMap(m => withCountCodeDoes(m, cd.code, cd.reset, cd.sets.filter((_, j) => j !== i))); }
  };

  root.onchange = (e) => {
    const el = e.target, d = el.dataset;
    if (el.id === 'disp') { disp = +el.value; return rerender(); }
    if (el.id === 'light') { light = el.checked; return; }
    if (d.row) return saveRow(el);
    const look = d.lsmono ?? d.lsink ?? d.lspaper ?? d.lstall;
    if (look) {
      const [a, r] = nums(look), w = state.map.count.views.find(x => x.addr === a), attr = lineFromControls(root, look);
      if (attr == null) { setStatus('Black on black cannot be seen: pick another colour', 'fault'); return rerender(); }
      const attrs = (w.rows ?? []).map((_, i) => (i === r ? attr : w.attrs?.[i] ?? 0));
      return pushMap(m => withView(m, a, { ...w, attrs }));
    }
    const int = (lo, hi) => Math.max(lo, Math.min(hi, Math.round(+el.value)));
    const refused = (before, after, why) => { if (after === before) { setStatus(why, 'fault'); rerender(); return true; } return false; };
    if (d.cname) {
      const to = el.value.trim(), m2 = withCounterField(state.map, d.cname, 'name', to);
      if (refused(state.map, m2, `"${to}" cannot be a counter's name: up to 8 small letters, digits or _, starting with a letter, not taken`)) return;
      return pushMap(() => m2, `${d.cname} is ${to} now, everywhere it was used`);
    }
    if (d.cfield) {
      const [n, f] = d.cfield.split(','), v = el.value === '' ? null : int(f === 'init' ? 0 : 1, 255);
      const m2 = withCounterField(state.map, n, f, f === 'unit' && v === 1 ? null : f === 'max' && v === 255 ? null : v);
      if (refused(state.map, m2, `Not changed: a start and a goal must be within its stop`)) return;
      return pushMap(() => m2);
    }
    if (d.trig) return pushMap(m => withCounterField(m, d.trig, 'trigger', el.value || null));
    const step = (key) => { const [a, k, i] = nums(d[key]); const j = jobsOf(state.map).find(x => x.addr === a && x.key === k); return { a, k, i, s: j.steps[i] }; };
    if (d.sop) { const { a, k, i, s } = step('sop'); return pushMap(m => withJobStep(m, a, k, i, { ...s, op: el.value, n: el.value === 'set' ? Math.max(0, s.n) : s.n })); }
    if (d.sn) { const { a, k, i, s } = step('sn'); return pushMap(m => withJobStep(m, a, k, i, { ...s, n: int(s.op === 'add' ? -255 : 0, 255) })); }
    if (d.svar) { const { a, k, i, s } = step('svar'); return pushMap(m => withJobStep(m, a, k, i, { ...s, var: el.value })); }
    const lightAt = (key) => { const [a, k, i] = nums(d[key]); return { a, k, i, q: jobsOf(state.map).find(x => x.addr === a && x.key === k).lights[i] }; };
    if (d.lat) { const { a, k, i } = lightAt('lat'); return pushMap(m => withLightAt(m, a, k, i, int(1, 255))); }
    if (d.lvar) { const { a, k, i, q } = lightAt('lvar'); return pushMap(m => withJobLight(m, a, k, i, { ...q, var: el.value })); }
    if (d.lrgb) { const { a, k, i, q } = lightAt('lrgb'); return pushMap(m => withJobLight(m, a, k, i, { ...q, rgb: el.value.slice(1).toUpperCase() })); }
    if (d.vbar) { const a = +d.vbar, w = state.map.count.views.find(x => x.addr === a);
      const row = (tileOf(a) ? [...Array(tileOf(a).rows).keys()] : [0]).find(r => !w.rows?.[r]) ?? 0;
      const m2 = withViewBar(state.map, a, el.value || null, row);
      if (refused(state.map, m2, el.value ? 'No empty line for the bar: clear one first' : 'A display needs words or a bar')) return;
      return pushMap(() => m2); }
    if (d.vrow) { const a = +d.vrow, w = state.map.count.views.find(x => x.addr === a); return pushMap(m => withViewBar(m, a, w.bar, +el.value)); }
    const cd = (key) => robotPart(state.map).codes.find(x => x.code === nums(d[key])[0]);
    if (d.creset) { const c = cd('creset'); return pushMap(m => withCountCodeDoes(m, c.code, el.checked, c.sets)); }
    if (d.csvar) { const c = cd('csvar'), i = nums(d.csvar)[1]; return pushMap(m => withCountCodeDoes(m, c.code, c.reset, c.sets.map((s, j) => (j === i ? { ...s, var: el.value } : s)))); }
    if (d.csn) { const c = cd('csn'), i = nums(d.csn)[1]; return pushMap(m => withCountCodeDoes(m, c.code, c.reset, c.sets.map((s, j) => (j === i ? { ...s, n: int(0, 255) } : s)))); }
  };
}

function saveRow(inp) {
  const [addr, r] = inp.dataset.row.split(',').map(Number);
  const view = (state.map.count?.views ?? []).find(w => w.addr === addr);
  const problem = templateProblem(state.map.count?.vars, inp.value);
  if (problem) { setStatus(problem, 'fault'); return rerender(); }
  if (inp.value && view.bar && (view.row ?? 0) === r) {
    setStatus(`Line ${r + 1} holds the ${view.bar} bar, so it cannot have words too`, 'fault');
    return rerender();
  }
  const rows = [...(view.rows ?? [])];
  while (rows.length <= r) rows.push('');
  rows[r] = inp.value;
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  // map.c wants one style a line, exactly (§18.4): new lines are plain, gone ones take theirs with them
  const attrs = view.attrs ? rows.map((_, i) => view.attrs[i] ?? 0) : undefined;
  const next = { ...view, rows, ...(attrs ? { attrs } : {}) };
  if (!rows.length) { delete next.rows; delete next.attrs; }
  if (!next.rows && !next.bar) { setStatus('A display needs words or a bar: remove the display instead', 'fault'); return rerender(); }
  return pushMap(m => withView(m, addr, next), `Line ${r + 1} changed`);
}

async function apply() {
  const keys = assigned;
  const tip = game === 'biobuzz' ? keys[tipIndex()] : null;
  await pushMap(m => startGame(m, game, keys, disp, !!tip && hasLed(tip) && light, tileOf(disp)), `${GAMES[game].name} is counting`);
  mode = state.map?.count ? 'edit' : 'assign';
  rerender();
}

