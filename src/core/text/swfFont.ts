// As fontes do filme (DefineFont3). Uma por (família, negrito, itálico) com a união dos glifos de todos os campos do filme, em ordem
// crescente de código e sem repetir; Bitmap text à parte (<família>_<tamanho>pt_st, smallText); fonte de dispositivo sem glifos. Os contornos
// são os da fonte em 20480 unidades por em, y para baixo (TrueType: o ponto da fonte × 20480 / unidades por em, arredondado uma vez). Puro.
//.
import { cubicToSegments } from '../cubic';
import type { Point, Segment } from '../geometry';
import type { SwfAlignZone, SwfFontDef, SwfGlyph } from '../swfMovie';
import { isCjk, faceKey, type FontEnvironment } from './fonts';
import { glyphBitmap } from './raster';
import type { FontFile, GlyphCommand } from './sfnt';
import type { SwfFontUse } from './swfText';

/** As unidades por em da DefineFont3. */
export const SWF_EM = 20480;

const line = (a: Point, b: Point): Segment => ({ a, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, line: true });
const same = (a: Point, b: Point): boolean => a[0] === b[0] && a[1] === b[1];

/** O contorno de um glifo TrueType ou CFF em unidades da DefineFont3 (escala SWF_EM / unitsPerEm, y para baixo, inteiros). CFF: cúbicas em quadráticas por cubic.ts. */
export function swfGlyphOf(font: FontFile, glyph: number, code: number): SwfGlyph {
  const s = SWF_EM / font.metrics.unitsPerEm;
  // O ponto da fonte (o meio implícito de duas quadráticas vem com .5) arredonda para a unidade da fonte antes da escala, meio para cima: 790,5 vira 791 (7910), como o original grava.
  const pt = (x: number, y: number): Point => [Math.round(Math.round(x) * s) || 0, Math.round(Math.round(-y) * s) || 0];
  const contours: Segment[][] = [];
  let cur: Segment[] = [];
  let start: Point = [0, 0];
  let last: Point = [0, 0];
  const close = (): void => {
    // O contorno sempre fecha com uma reta de volta ao ponto inicial (de comprimento zero quando a última curva já chega lá), como o original grava.
    const tail = cur[cur.length - 1];
    if (tail && !(tail.line && same(tail.b, start))) cur.push(line(last, start));
    if (cur.length) contours.push(cur);
    cur = [];
  };
  for (const c of font.outlineOf(glyph) as readonly GlyphCommand[]) {
    if (c[0] === 'M') {
      close();
      start = last = pt(c[1], c[2]);
    } else if (c[0] === 'L') {
      const b = pt(c[1], c[2]);
      cur.push(line(last, b));
      last = b;
    } else if (c[0] === 'Q') {
      const ctrl = pt(c[1], c[2]);
      const b = pt(c[3], c[4]);
      cur.push({ a: last, c: ctrl, b, line: false });
      last = b;
    } else {
      // A cúbica do CFF vira quadráticas: em 1/20 de unidade a grade do twip de cubic.ts é a unidade inteira da DefineFont3.
      const p1 = pt(c[1], c[2]);
      const p2 = pt(c[3], c[4]);
      const b = pt(c[5], c[6]);
      const small = (p: Point): Point => [p[0] / 20, p[1] / 20];
      for (const seg of cubicToSegments([small(last), small(p1), small(p2), small(b)], { tolerance: 0.1 })) {
        cur.push({ a: [seg.a[0] * 20, seg.a[1] * 20], c: [seg.c[0] * 20, seg.c[1] * 20], b: [seg.b[0] * 20, seg.b[1] * 20], line: seg.line });
      }
      last = b;
    }
  }
  close();
  return { code, contours, advance: 0 };
}

/**
 * Bitmap text: os pixels de `glyphBitmap` traçados como laços de quadrados (SWF_EM / tamanho unidades por pixel); o avanço é de pixel inteiro. O original junta
 * os pixels em polígonos que se tocam; aqui cada região é um laço só (os buracos giram ao contrário), o que desenha o mesmo.
 */
export function bitmapGlyphOf(font: FontFile, glyph: number, code: number, sizePx: number): SwfGlyph {
  const bm = glyphBitmap(font, glyph, sizePx);
  const unit = Math.round(SWF_EM / sizePx);
  const on = (cx: number, cy: number): boolean => cx >= 0 && cy >= 0 && cx < bm.width && cy < bm.height && bm.on[cy * bm.width + cx] === 1;
  type Edge = { readonly a: readonly [number, number]; readonly b: readonly [number, number] };
  const edges: Edge[] = [];
  for (let cy = 0; cy < bm.height; cy++) {
    for (let cx = 0; cx < bm.width; cx++) {
      if (!on(cx, cy)) continue;
      // Sentido horário na tela (y para baixo): o interior fica à direita de cada aresta.
      if (!on(cx, cy - 1)) edges.push({ a: [cx, cy], b: [cx + 1, cy] });
      if (!on(cx + 1, cy)) edges.push({ a: [cx + 1, cy], b: [cx + 1, cy + 1] });
      if (!on(cx, cy + 1)) edges.push({ a: [cx + 1, cy + 1], b: [cx, cy + 1] });
      if (!on(cx - 1, cy)) edges.push({ a: [cx, cy + 1], b: [cx, cy] });
    }
  }
  const from = new Map<string, Edge[]>();
  for (const e of edges) {
    const key = `${e.a[0]},${e.a[1]}`;
    from.set(key, [...(from.get(key) ?? []), e]);
  }
  const used = new Set<Edge>();
  const contours: Segment[][] = [];
  for (const first of edges) {
    if (used.has(first)) continue;
    const loop: Edge[] = [];
    let e: Edge | undefined = first;
    while (e && !used.has(e)) {
      used.add(e);
      loop.push(e);
      const options: Edge[] = (from.get(`${e.b[0]},${e.b[1]}`) ?? []).filter((o) => !used.has(o));
      // Num vértice onde dois pixels só se tocam na diagonal, a curva à direita separa os laços.
      const dir: [number, number] = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
      const turn = (o: Edge): number => dir[0] * (o.b[1] - o.a[1]) - dir[1] * (o.b[0] - o.a[0]);
      e = options.sort((p, q) => turn(q) - turn(p))[0];
    }
    // Junta os trechos retos seguidos.
    const pts = loop.map((x) => x.a);
    const keep = pts.filter((p, i) => {
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      const next = pts[(i + 1) % pts.length]!;
      return (p[0] - prev[0]) * (next[1] - p[1]) - (p[1] - prev[1]) * (next[0] - p[0]) !== 0;
    });
    const abs = keep.map((p): Point => [(bm.x + p[0]) * unit, (bm.y + p[1]) * unit]);
    contours.push(abs.map((a, i) => line(a, abs[(i + 1) % abs.length]!)));
  }
  const advancePx = Math.round((font.advanceOf(glyph) * sizePx) / font.metrics.unitsPerEm);
  return { code, contours, advance: advancePx * unit };
}

/**
 * As zonas de alinhamento do glifo. A regra do original (uma largura de haste e uma altura por glifo, a mesma em qualquer tamanho e modo) não foi isolada:
 * o valor que quase todo glifo da Arial leva é o da letra comum, e o glifo sem contorno vai sem zona (máscaras desligadas).
 */
export function fontAlignZones(font: FontFile, glyph: number): SwfAlignZone {
  if (font.outlineOf(glyph).length === 0) return { x: null, y: null };
  return { x: [0.397216796875, 0], y: [0, 3.43359375] };
}

/** Meio para cima na grade de 20 unidades, como o original arredonda os avanços e os ajustes de kerning do layout. */
const roundTo20 = (units: number): number => Math.sign(units) * Math.round(Math.abs(units) / 20) * 20;

/** Código → glifo da fonte (o menor código de cada glifo) ao contrário: os pares da tabela kern falam em glifos. */
const reverseCmap = new WeakMap<FontFile, ReadonlyMap<number, number>>();
function codeOfGlyph(font: FontFile): ReadonlyMap<number, number> {
  let map = reverseCmap.get(font);
  if (!map) {
    const m = new Map<number, number>();
    for (let code = 1; code <= 0xffff; code++) {
      const g = font.glyphOf(code);
      if (g !== 0 && !m.has(g)) m.set(g, code);
    }
    reverseCmap.set(font, (map = m));
  }
  return map;
}

/** O layout de uma fonte que um DefineEditText desenha por contornos: ascent e descent da hhea, entrelinha e a tabela kern inteira (por código, ordenada pelo lado direito). */
function layoutOf(font: FontFile): NonNullable<SwfFontDef['layout']> {
  const s = SWF_EM / font.metrics.unitsPerEm;
  const codes = codeOfGlyph(font);
  const kerning: [number, number, number][] = [];
  for (const [l, r, v] of font.kerningPairs()) {
    const lc = codes.get(l);
    const rc = codes.get(r);
    if (lc !== undefined && rc !== undefined) kerning.push([lc, rc, roundTo20(v * s)]);
  }
  kerning.sort((p, q) => p[1] - q[1] || p[0] - q[0]);
  // A entrelinha da fonte não foi isolada (Arial 2400, Times 2220, Tahoma 4260, Georgia 2800): fica a soma da hhea que passa do em.
  const total = font.metrics.ascender - font.metrics.descender + font.metrics.lineGap;
  return { ascent: roundTo20(font.metrics.ascender * s), descent: roundTo20(-font.metrics.descender * s), leading: roundTo20(Math.max(0, total - font.metrics.unitsPerEm) * s), kerning };
}

/** As fontes do filme: a união dos usos por chave, os glifos em ordem crescente, layout só com editOutlines, zonas e copyright. Pura. */
export function swfFontsOf(uses: readonly SwfFontUse[], env: FontEnvironment): ReadonlyMap<string, SwfFontDef> {
  const merged = new Map<string, { use: SwfFontUse; codes: Set<number>; editOutlines: boolean }>();
  for (const u of uses) {
    const hit = merged.get(u.key);
    if (hit) {
      u.codes.forEach((c) => hit.codes.add(c));
      hit.editOutlines ||= u.editOutlines;
    } else merged.set(u.key, { use: u, codes: new Set(u.codes), editOutlines: u.editOutlines });
  }
  const out = new Map<string, SwfFontDef>();
  for (const [key, { use, codes, editOutlines }] of merged) {
    const font = use.face ? env.files.get(faceKey(use.face)) : undefined;
    const sorted = font ? [...codes].sort((a, b) => a - b) : [];
    const glyphs = font
      ? sorted.map((code) => {
          const g = font.glyphOf(code);
          const base = use.bitmapSize !== null ? bitmapGlyphOf(font, g, code, use.bitmapSize) : swfGlyphOf(font, g, code);
          // A letra que a fonte não tem é o .notdef (glifo 0).
          if (use.bitmapSize !== null || !editOutlines) return base;
          return { ...base, advance: roundTo20((font.advanceOf(g) * SWF_EM) / font.metrics.unitsPerEm) };
        })
      : [];
    const cjk = sorted.some(isCjk);
    out.set(key, {
      kind: 'font',
      name: use.name,
      bold: use.bold,
      italic: use.italic,
      smallText: use.bitmapSize !== null,
      language: 1,
      glyphs,
      layout: font && editOutlines ? layoutOf(font) : null,
      zones: font ? glyphs.map((g) => fontAlignZones(font, font.glyphOf(g.code))) : [],
      copyright: font && glyphs.length ? { name: (cjk ? use.face!.localFamily : undefined) ?? use.face!.fullName ?? use.face!.family, text: font.copyright } : null,
    });
  }
  return out;
}
