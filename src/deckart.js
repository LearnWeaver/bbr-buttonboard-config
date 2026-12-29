// A touch deck's button as a picture (IMPLEMENTATION.md §143): the icon and the
// label drawn on a canvas, then deck.js's encoding. The setup app and the Info
// Panel app's settings page both draw with this. `icons` is decks/icons.json.
import * as D from './deck.js';

const SS = 8;                                 // drawn this much larger, then averaged down, as ds_deck.py does

/** One icon's shapes, `u` pixels to its unit, 32 units across. */
export function drawIcon(g, ops, x, y, u, paper) {
  const X = (v) => x + v * u, Y = (v) => y + v * u;
  g.lineJoin = g.lineCap = 'round';
  for (const [op, ...a] of ops) {
    const ink = op === 'ring' || op === 'arc' || a[a.length - 1] ? '#fff' : paper;
    g.fillStyle = g.strokeStyle = ink;
    g.beginPath();
    if (op === 'poly') { a[0].forEach(([p, q]) => g.lineTo(X(p), Y(q))); g.closePath(); g.fill(); }
    else if (op === 'line') { a[0].forEach(([p, q]) => g.lineTo(X(p), Y(q))); g.lineWidth = a[1] * u; g.stroke(); }
    else if (op === 'box') { g.roundRect(X(a[0]), Y(a[1]), (a[2] - a[0]) * u, (a[3] - a[1]) * u, a[4] * u); g.fill(); }
    else if (op === 'disc') { g.arc(X(a[0]), Y(a[1]), a[2] * u, 0, 7); g.fill(); }
    else if (op === 'ring') {                 // Pillow's outline is inside the ellipse
      const [cx, cy, r, w, squash] = a;
      g.lineWidth = w * u; g.ellipse(X(cx), Y(cy), (r * squash - w / 2) * u, (r - w / 2) * u, 0, 0, 7); g.stroke();
    } else if (op === 'arc') {
      const [cx, cy, r, s, e, w] = a;
      g.lineCap = 'butt'; g.lineWidth = w * u; g.arc(X(cx), Y(cy), (r - w / 2) * u, s * Math.PI / 180, e * Math.PI / 180); g.stroke(); g.lineCap = 'round';
    }
  }
}

/** The label on one line if it fits, else broken at a space into two, each cut to fit. */
function labelLines(g, text, room) {
  const w = (s) => g.measureText(s).width;
  const cut = (s) => { if (w(s) <= room) return s; let c = [...s]; while (c.length && w(`${c.join('')}..`) > room) c.pop(); return `${c.join('').trimEnd()}..`; };
  const words = text.split(/\s+/).filter(Boolean);
  if (w(text) <= room || words.length < 2) return [cut(text)];
  const parts = (k) => [words.slice(0, k).join(' '), words.slice(k).join(' ')];
  let best = 1;
  for (let k = 2; k < words.length; k++) if (Math.max(...parts(k).map(w)) < Math.max(...parts(best).map(w))) best = k;
  return parts(best).map(cut);
}

let big = null;
const masks = new Map();
/** The white part of a card: the icon and the label, 0 to 255 a pixel. */
export function drawMask(icons, b, dots, size = D.CELL) {
  const key = JSON.stringify([b.label, b.icon, dots, size]);
  if (masks.has(key)) return masks.get(key);
  const N = D.CELL * SS;
  big ??= Object.assign(document.createElement('canvas'), { width: N, height: N });
  const g = big.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
  if (dots) {
    const [n, at] = dots, pitch = Math.min(12, Math.floor(60 / n));
    g.fillStyle = '#fff';
    for (let i = 0; i < n; i++) { g.beginPath(); g.arc((40 + (i - (n - 1) / 2) * pitch) * SS, 28 * SS, (i === at ? 4 : 2) * SS, 0, 7); g.fill(); }
  }
  g.font = `bold ${12 * SS}px Arial, Helvetica, "DejaVu Sans", sans-serif`;
  g.textAlign = 'center';
  const lines = b.label ? labelLines(g, b.label, (D.CELL - 2 * D.INSET - 6) * SS) : [];
  const ops = icons[b.icon];
  if (ops) drawIcon(g, ops, 24 * SS, (!lines.length ? 24 : lines.length === 1 ? 14 : 9) * SS, SS, '#000');
  let y = lines.length === 1 ? 61 : 54;
  if (!ops && !dots) y = lines.length === 1 ? 40 : 33;
  g.fillStyle = '#fff';
  lines.forEach((l, i) => {
    const m = g.measureText(l);
    g.fillText(l, N / 2, (y + 14 * i) * SS + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
  });
  const px = g.getImageData(0, 0, N, N).data, out = new Uint8Array(size * size), S = N / size;
  for (let cy = 0; cy < size; cy++) for (let cx = 0; cx < size; cx++) {
    let sum = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) sum += px[((cy * S + j) * N + cx * S + i) * 4];
    out[cy * size + cx] = Math.round(sum / (S * S));
  }
  if (masks.size > 300) masks.clear();
  masks.set(key, out);
  return out;
}

const arts = new Map();
/** A button as the picture the screen keeps, at the glass's own resolution. */
export function drawArt(icons, b, dots) {
  if (b.image) return D.from64(b.image);
  const key = JSON.stringify([b.label, b.icon, b.colour, dots]);
  if (arts.size > 300) arts.clear();
  if (!arts.has(key)) arts.set(key, D.drawnArt(b.colour ?? D.DEFAULT_COLOUR, drawMask(icons, b, dots, D.FINE)));
  return arts.get(key);
}

/** A file as a button's picture: filled from the middle, cut to the button's shape. */
export async function pictureFrom(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('it is not a picture this browser can open'); });
  const N = D.FINE, c = Object.assign(document.createElement('canvas'), { width: N, height: N }), g = c.getContext('2d', { willReadFrequently: true });
  const room = N - 4 * D.INSET, k = Math.max(room / img.width, room / img.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (N - img.width * k) / 2, (N - img.height * k) / 2, img.width * k, img.height * k);
  return D.to64(D.pictureArt(g.getImageData(0, 0, N, N).data));
}
