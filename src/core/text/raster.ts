// O desenho do campo de texto, por modo de anti-alias, e a caixa do Dynamic e do Input. Um rasterizador só (o do core) desenha no
// app, no compare e nos testes. Os modos que o original desenha com o rasterizador dele (readability, Custom, animation, device) são a melhor
// aproximação; o Bitmap text (limiar no centro do pixel, avanços inteiros) e as linhas da caixa seguem a regra isolada no original.
import { applyMatrix, compose, IDENTITY, type Matrix } from '../affine';
import { parseColor } from '../color';
import { transformColor } from '../colorEffect';
import type { FrameElement } from '../document';
import { fadeColor } from '../editInPlace';
import type { Point } from '../geometry';
import type { RgbaImage } from '../png';
import type { Quad } from '../selection';
import { fieldBox, screenDrawMode, type TextDrawMode, type TextField, type TextRun } from './field';
import type { FontEnvironment } from './fonts';
import type { TextLayout } from './layout';
import type { FontFile, GlyphCommand } from './sfnt';

/** Cobertura por canal e tinta já multiplicada, em pixels de tela. Modos sem subpixel: os três canais iguais. */
export interface TextRaster {
  readonly x: number; // canto em pixels de tela (inteiro)
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly coverage: Uint8Array; // R, G, B: 0-255, 3 bytes por pixel (o alfa da cor já multiplicado)
  readonly ink: Uint8Array; // R, G, B da cor × cobertura, 3 bytes por pixel
}

const EMPTY: TextRaster = { x: 0, y: 0, width: 0, height: 0, coverage: new Uint8Array(0), ink: new Uint8Array(0) };
const SUB_Y = 8;
/** Os pesos do filtro entre subpixels (soma 1): leve para readability e Custom, o do ClearType (mais largo) para o texto do Windows. */
const LIGHT_FILTER = [0x10, 0x40, 0x70, 0x40, 0x10].map((v) => v / 256);
const DEVICE_FILTER = [0x08, 0x4d, 0x56, 0x4d, 0x08].map((v) => v / 256);
/** O negrito sintético alarga o contorno em 3% do tamanho; o itálico sintético inclina 0,2 (cerca de 11°). */
const SYNTHETIC_BOLD = 0.03;
const SYNTHETIC_SLANT = 0.2;
const MAX_PIXELS = 16_000_000;

type Poly = number[]; // x0, y0, x1, y1, ... fechado

/** Achata um contorno (em pixels de tela, y para baixo) em polígonos. */
function flatten(cmds: readonly GlyphCommand[], map: (x: number, y: number) => Point): Poly[] {
  const polys: Poly[] = [];
  let cur: Poly = [];
  let last: Point = [0, 0];
  const close = () => {
    if (cur.length >= 6) polys.push(cur);
    cur = [];
  };
  for (const c of cmds) {
    if (c[0] === 'M') {
      close();
      last = map(c[1], c[2]);
      cur.push(last[0], last[1]);
    } else if (c[0] === 'L') {
      last = map(c[1], c[2]);
      cur.push(last[0], last[1]);
    } else if (c[0] === 'Q') {
      const p1 = map(c[1], c[2]);
      const p2 = map(c[3], c[4]);
      const steps = 8;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        cur.push(u * u * last[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * last[1] + 2 * u * t * p1[1] + t * t * p2[1]);
      }
      last = p2;
    } else {
      const p1 = map(c[1], c[2]);
      const p2 = map(c[3], c[4]);
      const p3 = map(c[5], c[6]);
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        cur.push(u * u * u * last[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * last[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]);
      }
      last = p3;
    }
  }
  close();
  return polys;
}

/**
 * A cobertura de uns polígonos (regra do enrolamento não zero) numa caixa x0..x0+w, y0..y0+h: `subX` colunas por pixel (exatas na
 * horizontal) e `subY` linhas de amostra por pixel. Cada célula tem a fração coberta, de 0 a 1.
 */
function coverage(polys: readonly Poly[], x0: number, y0: number, w: number, h: number, subX: number, subY: number): Float32Array {
  const cols = w * subX;
  const out = new Float32Array(cols * h);
  const rows = h * subY;
  const crossings: number[][] = Array.from({ length: rows }, () => []);
  for (const poly of polys) {
    const n = poly.length / 2;
    for (let i = 0; i < n; i++) {
      const ax = poly[i * 2]!;
      const ay = poly[i * 2 + 1]!;
      const bx = poly[((i + 1) % n) * 2]!;
      const by = poly[((i + 1) % n) * 2 + 1]!;
      if (ay === by) continue;
      const dir = by > ay ? 1 : -1;
      const top = Math.min(ay, by) - y0;
      const bottom = Math.max(ay, by) - y0;
      const first = Math.max(0, Math.ceil(top * subY - 0.5));
      const last = Math.min(rows - 1, Math.ceil(bottom * subY - 0.5) - 1);
      for (let r = first; r <= last; r++) {
        const y = y0 + (r + 0.5) / subY;
        const t = (y - ay) / (by - ay);
        crossings[r]!.push(ax + t * (bx - ax) - x0, dir);
      }
    }
  }
  const weight = 1 / subY;
  for (let r = 0; r < rows; r++) {
    const list = crossings[r]!;
    if (list.length === 0) continue;
    const items: [number, number][] = [];
    for (let i = 0; i < list.length; i += 2) items.push([list[i]!, list[i + 1]!]);
    items.sort((a, b) => a[0] - b[0]);
    const rowBase = Math.floor(r / subY) * cols;
    let winding = 0;
    for (let i = 0; i < items.length - 1; i++) {
      winding += items[i]![1];
      if (winding === 0) continue;
      const xa = Math.max(0, items[i]![0]) * subX;
      const xb = Math.min(w, items[i + 1]![0]) * subX;
      if (xb <= xa) continue;
      let c = Math.floor(xa);
      const cEnd = Math.min(cols - 1, Math.floor(xb - 1e-9));
      for (; c <= cEnd; c++) out[rowBase + c]! += (Math.min(xb, c + 1) - Math.max(xa, c)) * weight;
    }
  }
  return out;
}

/** Custom: Thickness (−200 a 200) engrossa ou afina e Sharpness (−400 a 400) endurece a borda; o original faz isso no rasterizador dele (aproximação). */
function customCurve(thickness: number, sharpness: number): (v: number) => number {
  return (v) => {
    const thick = Math.max(0, Math.min(1, v * (1 + (thickness / 200) * 0.5)));
    return Math.max(0, Math.min(1, (thick - 0.5) * (1 + sharpness / 400) + 0.5));
  };
}

interface Group {
  readonly mode: TextDrawMode;
  /** readability ou Custom sem cor de subpixel (matriz de tela girada, espelhada ou muito inclinada): cobertura de área, canais iguais. */
  readonly gray: boolean;
  readonly color: string;
  readonly polys: Poly[];
}

/** A cor das letras com o Color Effect de fora e o esmaecido (field.recolor), só para desenhar. */
function paintColor(field: TextField, color: string): string {
  let c = color;
  if (field.recolor?.transform) c = transformColor(c, field.recolor.transform);
  if (field.recolor?.faded) c = fadeColor(c);
  return c;
}

function boundsOf(polys: readonly Poly[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i += 2) {
      minX = Math.min(minX, poly[i]!);
      maxX = Math.max(maxX, poly[i]!);
      minY = Math.min(minY, poly[i + 1]!);
      maxY = Math.max(maxY, poly[i + 1]!);
    }
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

/** Os polígonos das letras e dos sublinhados do campo, em pixels de tela: `m` leva os pixels do campo à tela. */
function groupsOf(field: TextField, layout: TextLayout, env: FontEnvironment, m: Matrix): Group[] {
  const groups = new Map<string, Group>();
  const groupOf = (run: TextRun | undefined, color: string, rotated = false): Group => {
    const screen = screenDrawMode(field, run ?? field.runs[0]!, m);
    // O Rotate do vertical põe a letra deitada na tela: sem cor de subpixel, como o texto girado (r-vertical).
    const { mode } = screen;
    const gray = screen.gray || (rotated && (mode === 'readability' || mode === 'custom'));
    const key = `${mode}|${gray}|${color}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { mode, gray, color, polys: [] }));
    return g;
  };
  for (const g of layout.glyphs) {
    const font = env.files.get(g.face);
    const run = field.runs[g.run] ?? field.runs[0]!;
    if (!font || g.glyph === 0 && font.outlineOf(0).length === 0) continue;
    const cmds = font.outlineOf(g.glyph);
    if (cmds.length === 0) continue;
    const k = g.size / font.metrics.unitsPerEm;
    const slant = g.syntheticItalic ? SYNTHETIC_SLANT : 0;
    const map = (fx: number, fy: number): Point => applyMatrix(m, [(g.x + fx * k + fy * k * slant) / 20, (g.y - fy * k) / 20]);
    const polys = flatten(cmds, map);
    const target = groupOf(run, paintColor(field, g.color), g.rotated).polys;
    target.push(...polys);
    if (g.syntheticBold) {
      // O negrito sintético: o mesmo contorno deslocado para o lado, somado.
      const dx = (g.size * SYNTHETIC_BOLD) / 20;
      for (const p of polys) target.push(p.map((v, i) => (i % 2 === 0 ? v + dx * Math.hypot(m.a, m.b) : v)));
    }
  }
  for (const u of layout.underlines) {
    const half = Math.max(u.thickness, 20) / 40;
    const y0 = (u.y - half * 20) / 20;
    const y1 = (u.y + half * 20) / 20;
    const quad = [applyMatrix(m, [u.x0 / 20, y0]), applyMatrix(m, [u.x1 / 20, y0]), applyMatrix(m, [u.x1 / 20, y1]), applyMatrix(m, [u.x0 / 20, y1])];
    groupOf(field.runs[u.run], paintColor(field, u.color)).polys.push(quad.flatMap((p) => [p[0], p[1]]));
  }
  return [...groups.values()];
}

/**
 * O raster de uma letra em Bitmap text no tamanho dado (o mesmo limiar que o campo desenha: cobertura no pixel ≥ 1/2, origem no canto da linha de
 * base): a caixa em pixels relativos à origem (x para a direita, y para baixo: negativo acima da linha de base) e os pixels ligados, por linha.
 */
export function glyphBitmap(font: FontFile, glyph: number, sizePx: number): { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly on: Uint8Array } {
  const k = sizePx / font.metrics.unitsPerEm;
  const polys = flatten(font.outlineOf(glyph), (fx, fy) => [fx * k, -fy * k]);
  const b = boundsOf(polys);
  if (!b) return { x: 0, y: 0, width: 0, height: 0, on: new Uint8Array(0) };
  const x = Math.floor(b.minX);
  const y = Math.floor(b.minY);
  const width = Math.ceil(b.maxX) - x;
  const height = Math.ceil(b.maxY) - y;
  const c = coverage(polys, x, y, width, height, 1, 1);
  const on = new Uint8Array(width * height);
  for (let i = 0; i < on.length; i++) on[i] = c[i]! >= 0.5 ? 1 : 0;
  return { x, y, width, height, on };
}

const clampByte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

/**
 * As letras e sublinhados do campo em pixels de tela. `device` = campo → tela (zoom, dpr) composto com a matriz do elemento, sem a
 * rolagem (quem desenha move a tela); `zoom` só para o Bitmap text, que é rasterizado a 100% no palco e ampliado sem filtro (zoom ≥ 1,
 * blocos alinhados à grade do palco) ou reduzido pela média (zoom < 1). A cor passa por field.recolor (Color Effect, esmaecido).
 */
export function rasterizeText(field: TextField, layout: TextLayout, env: FontEnvironment, device: Matrix, zoom: number): TextRaster {
  const bitmapMatrix: Matrix = { a: device.a / zoom, b: device.b / zoom, c: device.c / zoom, d: device.d / zoom, tx: device.tx / zoom, ty: device.ty / zoom };
  const bitmapGroups = groupsOf(field, layout, env, bitmapMatrix).filter((g) => g.mode === 'bitmap');
  const others = groupsOf(field, layout, env, device).filter((g) => g.mode !== 'bitmap');
  const all = [...others, ...bitmapGroups];
  if (all.length === 0) return EMPTY;
  const step = zoom < 1 ? Math.max(1, Math.round(1 / zoom)) : 1;

  // A caixa de saída em pixels de tela: a união dos polígonos de cada grupo (o Bitmap text no tamanho da tela, alinhado à grade do palco).
  let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  const merge = (b: { minX: number; minY: number; maxX: number; maxY: number }) => {
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  };
  for (const g of others) {
    const b = boundsOf(g.polys);
    if (b) merge({ minX: b.minX - 2, minY: b.minY - 2, maxX: b.maxX + 2, maxY: b.maxY + 2 });
  }
  const stageBox = boundsOf(bitmapGroups.flatMap((g) => g.polys));
  const bx0 = stageBox ? Math.floor(stageBox.minX / step) * step - step : 0;
  const by0 = stageBox ? Math.floor(stageBox.minY / step) * step - step : 0;
  const bx1 = stageBox ? Math.ceil(stageBox.maxX / step) * step + step : 0;
  const by1 = stageBox ? Math.ceil(stageBox.maxY / step) * step + step : 0;
  if (stageBox) merge({ minX: zoom >= 1 ? bx0 * zoom : bx0 * zoom, minY: by0 * zoom, maxX: bx1 * zoom, maxY: by1 * zoom });
  if (!box) return EMPTY;
  const { minX, minY, maxX, maxY } = box as { minX: number; minY: number; maxX: number; maxY: number };
  const x0 = Math.floor(minX);
  const y0 = Math.floor(minY);
  const width = Math.ceil(maxX) - x0;
  const height = Math.ceil(maxY) - y0;
  if (width <= 0 || height <= 0 || width * height > MAX_PIXELS) return EMPTY;

  const cov = new Uint8Array(width * height * 3);
  const ink = new Uint8Array(width * height * 3);
  const put = (i: number, c: number, color: readonly [number, number, number], a: number, cc: number) => {
    // Sobre o que já está: a nova cobertura soma como "por cima" e a tinta antiga segue por baixo dela.
    const old = cov[i * 3 + c]! / 255;
    const add = cc * a;
    ink[i * 3 + c] = clampByte(ink[i * 3 + c]! * (1 - add) + color[c]! * add);
    cov[i * 3 + c] = clampByte((old + add - old * add) * 255);
  };

  for (const g of all) {
    const rgba = parseColor(g.color) ?? { r: 0, g: 0, b: 0, a: 255 };
    const color: [number, number, number] = [rgba.r, rgba.g, rgba.b];
    const alpha = rgba.a / 255;
    if (g.mode === 'bitmap') {
      // 100% no palco, na grade de blocos; limiar no centro do pixel; depois ampliado sem filtro ou reduzido pela média.
      const w100 = bx1 - bx0;
      const h100 = by1 - by0;
      const c = coverage(g.polys, bx0, by0, w100, h100, 1, 1);
      const bits = new Float32Array(w100 * h100);
      for (let i = 0; i < bits.length; i++) bits[i] = c[i]! >= 0.5 ? 1 : 0;
      for (let sy = 0; sy < height; sy++) {
        for (let sx = 0; sx < width; sx++) {
          let v: number;
          if (zoom >= 1) {
            const ix = Math.floor((x0 + sx) / zoom) - bx0;
            const iy = Math.floor((y0 + sy) / zoom) - by0;
            v = ix >= 0 && iy >= 0 && ix < w100 && iy < h100 ? bits[iy * w100 + ix]! : 0;
          } else {
            let sum = 0;
            for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) {
              const ix = (x0 + sx) * step + dx - bx0;
              const iy = (y0 + sy) * step + dy - by0;
              if (ix >= 0 && iy >= 0 && ix < w100 && iy < h100) sum += bits[iy * w100 + ix]!;
            }
            v = sum / (step * step);
          }
          if (v > 0) for (let ch = 0; ch < 3; ch++) put(sy * width + sx, ch, color, alpha, v);
        }
      }
      continue;
    }
    const subpixel = !g.gray && (g.mode === 'readability' || g.mode === 'custom' || g.mode === 'device');
    const subX = subpixel ? 3 : 1;
    const raw = coverage(g.polys, x0, y0, width, height, subX, SUB_Y);
    const curve = g.mode === 'custom' ? customCurve(field.antiAliasThickness, field.antiAliasSharpness) : (v: number) => Math.min(1, v);
    const filter = g.mode === 'device' ? DEVICE_FILTER : LIGHT_FILTER;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!subpixel) {
          const v = curve(raw[i]!);
          if (v > 0) for (let ch = 0; ch < 3; ch++) put(i, ch, color, alpha, v);
          continue;
        }
        for (let ch = 0; ch < 3; ch++) {
          const center = x * 3 + ch;
          let sum = 0;
          for (let t = -2; t <= 2; t++) {
            const sc = center + t;
            if (sc >= 0 && sc < width * 3) sum += raw[y * width * 3 + sc]! * filter[t + 2]!;
          }
          const v = curve(sum);
          if (v > 0) put(i, ch, color, alpha, v);
        }
      }
    }
  }
  return { x: x0, y: y0, width, height, coverage: cov, ink };
}

/** dst_c = dst_c × (1 − cobertura_c) + tinta_c; nova imagem (os testes montam o palco; o canvas faz o mesmo em duas passadas). */
export function compositeText(under: RgbaImage, raster: TextRaster): RgbaImage {
  const out = new Uint8Array(under.data);
  for (let y = 0; y < raster.height; y++) {
    const dy = raster.y + y;
    if (dy < 0 || dy >= under.height) continue;
    for (let x = 0; x < raster.width; x++) {
      const dx = raster.x + x;
      if (dx < 0 || dx >= under.width) continue;
      const si = (y * raster.width + x) * 3;
      const cr = raster.coverage[si]!;
      const cg = raster.coverage[si + 1]!;
      const cb = raster.coverage[si + 2]!;
      if (cr === 0 && cg === 0 && cb === 0) continue;
      const di = (dy * under.width + dx) * 4;
      const a = out[di + 3]!;
      if (a === 255) {
        out[di] = clampByte(out[di]! * (1 - cr / 255) + raster.ink[si]!);
        out[di + 1] = clampByte(out[di + 1]! * (1 - cg / 255) + raster.ink[si + 1]!);
        out[di + 2] = clampByte(out[di + 2]! * (1 - cb / 255) + raster.ink[si + 2]!);
        continue;
      }
      // Fundo transparente: o subpixel vira cinza, a cobertura média é o alfa.
      const avg = (cr + cg + cb) / 3 / 255;
      const inkAvg = (raster.ink[si]! + raster.ink[si + 1]! + raster.ink[si + 2]!) / 3;
      const srcColor = avg > 0 ? inkAvg / avg : 0;
      const outA = a / 255 + (1 - a / 255) * avg;
      for (let ch = 0; ch < 3; ch++) {
        const dst = out[di + ch]!;
        out[di + ch] = clampByte(outA === 0 ? 0 : (dst * (a / 255) * (1 - avg) + srcColor * avg) / outA);
      }
      out[di + 3] = clampByte(outA * 255);
    }
  }
  return { width: under.width, height: under.height, data: out };
}

// ---- A caixa do Dynamic e do Input ----

/** A caixa do Dynamic/Input em pixels de tela: borda (fundo branco + linha preta) ou pontilhado (vãos transparentes, só autoria); null no Static. */
export interface TextFrame {
  readonly kind: 'border' | 'dotted';
  readonly quad: Quad;
}

export function textFrame(e: FrameElement, device: Matrix): TextFrame | null {
  const t = e.text;
  if (!t || t.textType === 'static') return null;
  const b = fieldBox(t);
  const m = compose(device, e.matrix ?? IDENTITY);
  const quad: Quad = [applyMatrix(m, [b.minX, b.minY]), applyMatrix(m, [b.maxX, b.minY]), applyMatrix(m, [b.maxX, b.maxY]), applyMatrix(m, [b.minX, b.maxY])];
  return { kind: t.border ? 'border' : 'dotted', quad };
}

const BLACK = [0, 0, 0, 255] as const;
const WHITE = [255, 255, 255, 255] as const;

/** Os pixels da caixa em pixels de tela: o retângulo branco do fundo (só a borda, alinhada aos eixos) e os pixels pretos das linhas. */
export interface FramePixels {
  /** Canto de cima à esquerda e de baixo à direita, inclusive. */
  readonly fill: readonly [x0: number, y0: number, x1: number, y1: number] | null;
  readonly black: readonly (readonly [number, number])[];
}

/** O deslocamento, em pixels de tela, do pixel (0, 0) da imagem até a origem do padrão do pontilhado: [0, 0] no app; a fase da captura no compare. */
export type DotPhase = readonly [ox: number, oy: number];

const dotBand = (t: number): boolean => {
  const k = ((t % 4) + 4) % 4;
  return k === 1 || k === 2;
};

/**
 * O pixel (x, y) de uma linha do pontilhado é preto: A(x + ox) = A(y + oy), com A(t) = "t mod 4 é 1 ou 2". Um xadrez de blocos 2 × 2 preso à
 * tela (r-dots): andar o campo muda quais pixels são linha, não a cor do pixel.
 */
export function dottedBlack(x: number, y: number, phase: DotPhase): boolean {
  return dotBand(x + phase[0]) === dotBand(y + phase[1]);
}

const isWhole = (v: number): boolean => Math.abs(v - Math.round(v)) < 1e-6;

/**
 * Os pixels da caixa: linhas de 1 pixel de tela em floor dos cantos do quadrilátero (zoom × esquerda/topo/direita/baixo); `border` pinta
 * todos os pixels das linhas e o fundo; `dotted` só os de `dottedBlack` e, com o canto de baixo à direita em pixels inteiros, não pinta esse
 * pixel (r-dots). Nenhum pixel repetido.
 */
export function framePixels(frame: TextFrame, phase: DotPhase = [0, 0]): FramePixels {
  const pts = frame.quad.map((p) => [Math.floor(p[0]), Math.floor(p[1])] as const);
  const axisAligned = pts[0]![1] === pts[1]![1] && pts[1]![0] === pts[2]![0] && pts[2]![1] === pts[3]![1] && pts[3]![0] === pts[0]![0];
  const corner = frame.quad[2]!;
  const skip = frame.kind === 'dotted' && isWhole(corner[0]) && isWhole(corner[1]) ? pts[2]! : null;
  const seen = new Set<string>();
  const black: [number, number][] = [];
  for (let s = 0; s < 4; s++) {
    const [ax, ay] = pts[s]!;
    const [bx, by] = pts[(s + 1) % 4]!;
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let i = 0; i <= n; i++) {
      const x = n === 0 ? ax : Math.round(ax + ((bx - ax) * i) / n);
      const y = n === 0 ? ay : Math.round(ay + ((by - ay) * i) / n);
      if (frame.kind === 'dotted' && !dottedBlack(x, y, phase)) continue;
      if (skip && x === skip[0] && y === skip[1]) continue;
      const key = `${x},${y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      black.push([x, y]);
    }
  }
  return { fill: frame.kind === 'border' && axisAligned ? [pts[0]![0], pts[0]![1], pts[2]![0], pts[2]![1]] : null, black };
}

/** Os pixels da caixa sobre a imagem; `dotted` só com authoring (o xadrez 2 × 2 de `dottedBlack`). */
export function drawTextFrame(under: RgbaImage, frame: TextFrame, authoring: boolean, phase: DotPhase = [0, 0]): RgbaImage {
  if (frame.kind === 'dotted' && !authoring) return under;
  const out = new Uint8Array(under.data);
  const set = (x: number, y: number, c: readonly number[]) => {
    if (x < 0 || y < 0 || x >= under.width || y >= under.height) return;
    const i = (y * under.width + x) * 4;
    out[i] = c[0]!;
    out[i + 1] = c[1]!;
    out[i + 2] = c[2]!;
    out[i + 3] = c[3]!;
  };
  const { fill, black } = framePixels(frame, phase);
  if (fill) for (let y = fill[1]; y <= fill[3]; y++) for (let x = fill[0]; x <= fill[2]; x++) set(x, y, WHITE);
  for (const [x, y] of black) set(x, y, BLACK);
  return { width: under.width, height: under.height, data: out };
}
