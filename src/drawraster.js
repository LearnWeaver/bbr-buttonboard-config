// The tile's own rasteriser on the host: what a drawing tile (PROTOCOL.md
// §14.10) puts on its glass for a list of DRAW primitives, as RGB565 pixels.
// A port of tools/buttonboard/draw.py's Framebuffer, which is itself
// firmware/core/draw.c's line rule and the tile's own glyphs, so the
// designer's preview (IMPLEMENTATION.md §119.7) shows what a disp2 shows.
//
// No DOM here: `Framebuffer` is a Uint16Array, and `toImageData` fills an
// ImageData-shaped object, so node can run it as it is.

export const GLYPH_W = 12;          // DRAW TEXT's glyphs: the colour font's cell
export const GLYPH_H = 16;

// firmware/core/dispfont.c: 5 x 7 glyphs, column major, bit 0 the top row,
// 0x20 first. DRAW TEXT doubles them into 12 x 16 cells (skfont.c). The same
// hex as draw.py's _FONT.
const FONT_HEX =
  '000000000000005F00000007000700147F147F14242A7F2A1223130864623649552250' +
  '0005030000001C2241000041221C0014083E081408083E080800503000000808080808' +
  '006060000020100804023E5149453E00427F400042615149462141454B311814127F10' +
  '27454545393C4A49493001710905033649494936064949291E00363600000056360000' +
  '0814224100141414141400412214080201510906324979413E7E1111117E7F49494936' +
  '3E414141227F4141221C7F494949417F090909013E4149497A7F0808087F00417F4100' +
  '2040413F017F081422417F404040407F020C027F7F0408107F3E4141413E7F09090906' +
  '3E4151215E7F09192946464949493101017F01013F4040403F1F2040201F3F4038403F' +
  '631408146307087008076151494543007F41410002040810200041417F000402010204' +
  '4040404040000102040020545454787F484444383844444420384444487F3854545418' +
  '087E0901020C5252523E7F0804047800447D40002040443D007F1028440000417F4000' +
  '7C041804787C0804047838444444387C14141408081414187C7C080404084854545420' +
  '043F4440203C4040207C1C2040201C3C4030403C44281028440C5050503C4464544C44' +
  '000836410000007F000000413608000804081008';
export const FONT = Uint8Array.from(FONT_HEX.match(/../g), (h) => parseInt(h, 16));

/** RGB565 back to [r, g, b], as draw.py's _rgb888 does for its PNG. */
export function rgb888(v) {
  const r = (v >> 11) & 0x1F, g = (v >> 5) & 0x3F, b = v & 0x1F;
  return [Math.floor(r * 255 / 31), Math.floor(g * 255 / 63), Math.floor(b * 255 / 31)];
}

export class Framebuffer {
  constructor(width, height) {
    this.width = width | 0;
    this.height = height | 0;
    this.px = new Uint16Array(this.width * this.height);
  }

  pixel(x, y) { return this.px[y * this.width + x]; }

  clear(colour = 0) { this.px.fill(colour); }

  fill(x, y, w, h, colour) {
    for (let yy = y; yy < y + h; yy++) this.px.fill(colour, yy * this.width + x, yy * this.width + x + w);
  }

  /** core/draw.c's line (§14.10): the major axis always counts upwards from
   *  the lower coordinate, the error term starts at half its length, so a
   *  segment is the same pixels from either end. */
  line(x0, y0, x1, y1, colour) {
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const steep = dy > dx;
    let a0, a1, b0, b1, da, db;
    if (steep) [a0, a1, b0, b1, da, db] = [y0, y1, x0, x1, dy, dx];
    else [a0, a1, b0, b1, da, db] = [x0, x1, y0, y1, dx, dy];
    if (a0 > a1) [a0, a1, b0, b1] = [a1, a0, b1, b0];
    const sb = b1 >= b0 ? 1 : -1;
    let err = da >> 1, b = b0;
    for (let a = a0; a <= a1; a++) {
      if (steep) this.px[a * this.width + b] = colour;
      else this.px[b * this.width + a] = colour;
      if (err < db) { err += da - db; b += sb; } else err -= db;
    }
  }

  poly(points, colour) {
    for (let i = 0; i + 1 < points.length; i++) this.line(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], colour);
  }

  /** Text in the 12 x 16 cell: each 5 x 7 glyph doubled, one row of paper
   *  above and below, each character a solid cell. */
  text(x, y, text, fg, bg) {
    for (let i = 0; i < text.length; i++) {
      const g = (text.charCodeAt(i) - 0x20) * 5;
      for (let py = 0; py < GLYPH_H; py++) {
        const row = py >= 1 && py <= 14 ? (py - 1) >> 1 : -1;
        const base = (y + py) * this.width + x + i * GLYPH_W;
        for (let px = 0; px < GLYPH_W; px++) {
          const col = px >> 1;
          const ink = row >= 0 && col < 5 && (FONT[g + col] >> row) & 1;
          this.px[base + px] = ink ? fg : bg;
        }
      }
    }
  }

  /**
   * Draw one item as buttonboard.draw.Layer keeps it (and web/src/layout.js
   * gives it): ['fill', x, y, w, h, c], ['poly', [[x, y], ...], c],
   * ['text', x, y, text, fg, bg]. An item off the glass is not drawn, not
   * wrapped, since the tile would refuse its frame (§14.10); false then.
   */
  draw(item) {
    const kind = item[0];
    if (kind === 'fill') {
      const [, x, y, w, h, c] = item;
      if (x < 0 || y < 0 || x + w > this.width || y + h > this.height) return false;
      this.fill(x, y, w, h, c);
    } else if (kind === 'poly') {
      const [, pts, c] = item;
      if (pts.some(([x, y]) => x < 0 || y < 0 || x >= this.width || y >= this.height)) return false;
      this.poly(pts, c);
    } else if (kind === 'text') {
      const [, x, y, s, fg, bg] = item;
      if (x < 0 || y < 0 || x + s.length * GLYPH_W > this.width || y + GLYPH_H > this.height) return false;
      this.text(x, y, s, fg, bg);
    } else return false;
    return true;
  }

  /** Into an ImageData (or anything with .data, width x height x 4). */
  toImageData(img) {
    const d = img.data;
    for (let i = 0; i < this.px.length; i++) {
      const [r, g, b] = rgb888(this.px[i]);
      d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
    }
    return img;
  }
}
