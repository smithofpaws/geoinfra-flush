// Os bytes do SWF: escritor de bits, tags de controle na ordem do original, definições (formas, morphs, sprites, botões) e a lista de exibição por
// quadro. Formato: especificação pública do SWF 10; o que o original grava para cada opção está. Sem DOM nem Node: a
// compressão (zlib) é de quem chama. Puro e imutável.

import type { Matrix } from './affine';
import { isIdentityTransform, type ColorTransform } from './colorEffect';
import { planData, swfBitmapPlan, type SwfBitmapData } from './bitmapCompression';
import type { BitmapItem, Doc } from './document';
import type { AdjustColorFilter, Filter } from './filters';
import { adjustColorMatrix } from './filterRaster';
import { splitAt, type Point, type Segment } from './geometry';
import type { RgbaImage } from './png';
import { mp3SeekOf } from './mp3/plan';
import { encodeSoundSteps, streamBlockSteps, type SwfSoundData } from './swfSound';
import { swfSoundSettingsOf, type SwfSoundFormat, type SwfStartSound, type SwfStreamHead } from './swfSoundPlan';
import type { PublishSettings } from './publish';
import {
  assignDepths,
  buildSwfMovie,
  clipDepths,
  slotKey,
  type SwfBitmapDef,
  type SwfButtonDef,
  type SwfDefinition,
  type SwfEditTextDef,
  type SwfFontDef,
  type SwfTextDef,
  type SwfFill,
  type SwfPaint,
  type SwfFrame,
  type SwfLine,
  type SwfMorphLine,
  type SwfMorphDef,
  type SwfMovie,
  type SwfPlacement,
  type SwfShapeDef,
  type SwfStyleGroup,
  swfMovieBitmaps,
} from './swfMovie';
import { swfColor } from './swfShape';
import { swfXmp } from './fileInfo';
import type { FontEnvironment } from './text/fonts';

/** Cabeçalho (assinatura, versão, FileLength = tamanho sem compressão) e o corpo (RECT, fps 8.8, quadros, tags). */
export interface SwfParts {
  readonly header: Uint8Array;
  readonly body: Uint8Array;
  readonly compress: boolean;
}

/** O XMP próprio do Flush (decisão 4): mínimo, sem nome de programa nem datas (o mesmo documento dá os mesmos bytes); com o File Info do documento. */
export { SWF_XMP } from './fileInfo';

// ---------- Bits ----------

const bitLen = (v: number): number => {
  let n = 0;
  for (let x = Math.abs(v); x > 0; x = Math.floor(x / 2)) n++;
  return n;
};
/** Bits de um inteiro com sinal (o mínimo que o representa, sem contar o 0 como zero bits). */
const sbits = (v: number): number => (v >= 0 ? bitLen(v) + 1 : bitLen(-v - 1) + 1);
const ubits = (v: number): number => bitLen(v);

/** Acima disto um corpo entra inteiro, como pedaço, em vez de byte a byte. */
const PIECE = 4096;

class BitWriter {
  bytes: number[] = [];
  /** Os pedaços já fechados, na ordem; `bytes` é o que vem depois do último. */
  readonly pieces: Uint8Array[] = [];
  private closed = 0;
  get length(): number {
    return this.closed + this.bytes.length;
  }
  private close(piece: Uint8Array): void {
    this.pieces.push(piece);
    this.closed += piece.length;
  }
  private cur = 0;
  private nb = 0;
  ub(n: number, v: number): void {
    for (let i = n - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | (Math.floor(v / 2 ** i) & 1);
      if (++this.nb === 8) {
        this.bytes.push(this.cur);
        this.cur = 0;
        this.nb = 0;
      }
    }
  }
  sb(n: number, v: number): void {
    this.ub(n, v < 0 ? v + 2 ** n : v);
  }
  align(): void {
    if (this.nb) {
      this.bytes.push(this.cur << (8 - this.nb));
      this.cur = 0;
      this.nb = 0;
    }
  }
  u8(v: number): void {
    this.align();
    this.bytes.push(v & 0xff);
  }
  u16(v: number): void {
    this.u8(v);
    this.bytes.push((v >> 8) & 0xff);
  }
  s16(v: number): void {
    this.u16(v < 0 ? v + 65536 : v);
  }
  u32(v: number): void {
    this.u16(v & 0xffff);
    this.bytes.push((v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }
  s32(v: number): void {
    this.u32(v < 0 ? v + 2 ** 32 : v);
  }
  f32(v: number): void {
    const b = new DataView(new ArrayBuffer(4));
    b.setFloat32(0, v, true);
    this.align();
    for (let i = 0; i < 4; i++) this.bytes.push(b.getUint8(i));
  }
  encU32(v: number): void {
    this.align();
    let x = v;
    do {
      let b = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) b |= 0x80;
      this.bytes.push(b);
    } while (x > 0);
  }
  string(s: string): void {
    this.align();
    for (const b of new TextEncoder().encode(s)) this.bytes.push(b);
    this.bytes.push(0);
  }
  raw(b: ArrayLike<number>): void {
    this.align();
    if (b instanceof Uint8Array && b.length > PIECE) {
      if (this.bytes.length) this.close(Uint8Array.from(this.bytes));
      this.bytes = [];
      this.close(b);
      return;
    }
    for (let i = 0; i < b.length; i++) this.bytes.push(b[i]!);
  }
  rect(x0: number, x1: number, y0: number, y1: number): void {
    this.align();
    const n = Math.max(1, sbits(x0), sbits(x1), sbits(y0), sbits(y1));
    this.ub(5, n);
    this.sb(n, x0);
    this.sb(n, x1);
    this.sb(n, y0);
    this.sb(n, y1);
    this.align();
  }
  /** Matriz em px → a–d em 16.16 e translação em twips. */
  matrix(m: Matrix, scaleTranslate = 20): void {
    this.align();
    const [a, d, b, c] = [Math.round(m.a * 65536), Math.round(m.d * 65536), Math.round(m.b * 65536), Math.round(m.c * 65536)];
    if (a !== 65536 || d !== 65536) {
      this.ub(1, 1);
      const n = Math.max(1, sbits(a), sbits(d));
      this.ub(5, n);
      this.sb(n, a);
      this.sb(n, d);
    } else this.ub(1, 0);
    if (b !== 0 || c !== 0) {
      this.ub(1, 1);
      const n = Math.max(1, sbits(b), sbits(c));
      this.ub(5, n);
      this.sb(n, b);
      this.sb(n, c);
    } else this.ub(1, 0);
    const [tx, ty] = [Math.round(m.tx * scaleTranslate), Math.round(m.ty * scaleTranslate)];
    const n = Math.max(1, sbits(tx), sbits(ty));
    this.ub(5, n);
    this.sb(n, tx);
    this.sb(n, ty);
    this.align();
  }
  cxform(t: ColorTransform): void {
    this.align();
    const hasMult = t.mult.some((m) => m !== 256);
    const hasAdd = t.add.some((a) => a !== 0);
    const values = [...(hasMult ? t.mult : []), ...(hasAdd ? t.add : [])];
    const n = values.length ? Math.max(1, ...values.map(sbits)) : 0;
    this.ub(1, hasAdd ? 1 : 0);
    this.ub(1, hasMult ? 1 : 0);
    this.ub(4, n);
    if (hasMult) t.mult.forEach((v) => this.sb(n, v));
    if (hasAdd) t.add.forEach((v) => this.sb(n, v));
    this.align();
  }
  color(text: string, alpha: boolean): void {
    const c = swfColor(text);
    this.u8(c.r);
    this.u8(c.g);
    this.u8(c.b);
    if (alpha) this.u8(c.a);
  }
}

const bytesOf = (w: BitWriter): Uint8Array => {
  w.align();
  if (!w.pieces.length) return Uint8Array.from(w.bytes);
  const out = new Uint8Array(w.length);
  let at = 0;
  for (const piece of w.pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  out.set(w.bytes, at);
  return out;
};

/** Uma tag: cabeçalho curto (comprimento < 63) ou longo. */
function tag(out: BitWriter, code: number, body: Uint8Array, long = false): void {
  out.align();
  if (body.length < 63 && !long) out.u16((code << 6) | body.length);
  else {
    out.u16((code << 6) | 0x3f);
    out.u32(body.length);
  }
  out.raw(body);
}

const TAG = {
  End: 0, ShowFrame: 1, DefineShape: 2, DefineShape2: 22, DefineShape3: 32, DefineShape4: 83, Protect: 24, PlaceObject2: 26, PlaceObject3: 70, RemoveObject2: 28,
  DefineButton2: 34, DefineSprite: 39, FrameLabel: 43, DefineMorphShape: 46, DefineMorphShape2: 84, SetBackgroundColor: 9, FileAttributes: 69, Metadata: 77,
  ScriptLimits: 65, DefineSceneAndFrameLabelData: 86,
  DefineSound: 14, StartSound: 15, DefineButtonSound: 17, SoundStreamHead: 18, SoundStreamBlock: 19, SoundStreamHead2: 45,
  DefineText: 11, DefineText2: 33, DefineEditText: 37, DefineFont2: 48, DefineFontAlignZones: 73, CSMTextSettings: 74, DefineFont3: 75, DefineFontName: 88,
  DefineBits: 6, JPEGTables: 8, DefineBitsLossless: 20, DefineBitsJPEG2: 21, DefineBitsJPEG3: 35, DefineBitsLossless2: 36,
} as const;

// ---------- Formas ----------

const tw = (px: number): number => Math.round(px * 20);

/** O id de cada personagem (chave da definição → id), para o preenchimento de bitmap achar o dele. */
type CharIds = ReadonlyMap<string, number>;

function fillStyle(w: BitWriter, f: SwfFill, version: number, ids?: CharIds): void {
  const alpha = version >= 3;
  if (f.kind === 'solid') {
    w.u8(0);
    w.color(f.color, alpha);
    return;
  }
  if (f.kind === 'bitmap') {
    // Bitmap recortado (clipped): 0x41 com Allow smoothing, 0x43 sem; repetido (o preenchimento de uma forma): 0x40 e 0x42. A matriz leva a, b, c, d × 20 (o bitmap em px → twips) e tx, ty em twips.
    w.u8((f.repeat ? 0x40 : 0x41) | (f.smoothing ? 0 : 2));
    w.u16(f.character === null ? 65535 : ids!.get(f.character)!);
    w.matrix({ a: f.matrix.a * 20, b: f.matrix.b * 20, c: f.matrix.c * 20, d: f.matrix.d * 20, tx: f.matrix.tx, ty: f.matrix.ty });
    return;
  }
  const g = f.gradient;
  const focal = g.kind === 'radial' && (g.focalPoint ?? 0) !== 0 && version >= 4;
  w.u8(g.kind === 'linear' ? 0x10 : focal ? 0x13 : 0x12);
  w.matrix(f.matrix);
  w.align();
  w.ub(2, g.overflow === 'extend' ? 0 : g.overflow === 'reflect' ? 1 : 2);
  w.ub(2, g.linearRGB ? 1 : 0);
  w.ub(4, g.stops.length);
  for (const s of g.stops) {
    w.u8(s.position);
    w.color(s.color, alpha);
  }
  // O original grava o foco 128 como 0,5 (128/256): o FIXED8 é truncado, não arredondado (swf-static2).
  if (focal) w.s16(Math.trunc(((g.focalPoint ?? 0) / 255) * 256));
}

const CAP = { round: 0, none: 1, square: 2 } as const;
const JOIN = { round: 0, bevel: 1, miter: 2 } as const;

function lineStyle(w: BitWriter, l: SwfLine, version: number, ids?: CharIds): void {
  w.u16(Math.max(1, tw(l.width)));
  if (version === 4) {
    const hasFill = l.paint.kind !== 'solid';
    w.ub(2, CAP[l.cap]);
    w.ub(2, JOIN[l.join]);
    w.ub(1, hasFill ? 1 : 0);
    w.ub(1, l.noHScale ? 1 : 0);
    w.ub(1, l.noVScale ? 1 : 0);
    w.ub(1, l.hinting ? 1 : 0);
    w.ub(5, 0);
    w.ub(1, 0);
    w.ub(2, CAP[l.cap]);
    if (l.join === 'miter') w.u16(Math.round(l.miter * 256));
    if (l.paint.kind !== 'solid') fillStyle(w, l.paint, 4, ids);
    else w.color(l.paint.color, true);
  } else {
    // Sem LINESTYLE2 (Player abaixo de 8) a linha não leva bitmap: vai em vermelho.
    const paint = l.paint.kind === 'solid' ? l.paint.color : l.paint.kind === 'gradient' ? l.paint.gradient.stops[0]!.color : '#ff0000';
    w.color(paint, version >= 3);
  }
}

function count(w: BitWriter, n: number, version: number): void {
  if (n >= 255 && version >= 2) {
    w.u8(0xff);
    w.u16(n);
  } else w.u8(n);
}

/** Corta o segmento que passa de ~30000 twips (o delta de uma aresta cabe em 17 bits). */
function splitLarge(s: Segment): Segment[] {
  const pts = [s.a, s.c, s.b];
  const span = Math.max(...pts.map((p) => Math.abs(p[0] - s.a[0]) * 20), ...pts.map((p) => Math.abs(p[1] - s.a[1]) * 20));
  if (span <= 30000) return [s];
  const [x, y] = splitAt(s, 0.5);
  return [...splitLarge(x), ...splitLarge(y)];
}

interface PathState {
  x: number;
  y: number;
  f0: number;
  f1: number;
  line: number;
}

/** Uma aresta: aresta reta ou curva a partir do ponto atual; devolve o novo ponto. Controle sobre a reta vira reta. */
function edgeRecord(w: BitWriter, st: PathState, s: Segment, forceCurve: boolean): void {
  const b: Point = [tw(s.b[0]), tw(s.b[1])];
  const c: Point = [tw(s.c[0]), tw(s.c[1])];
  const dx = b[0] - st.x, dy = b[1] - st.y;
  const cx = c[0] - st.x, cy = c[1] - st.y;
  const cross = cx * dy - cy * dx;
  const dot = cx * dx + cy * dy;
  const straight = !forceCurve && (s.line || (cross === 0 && dot >= 0 && dot <= dx * dx + dy * dy));
  if (straight) {
    if (dx === 0 && dy === 0) return;
    const n = Math.max(2, sbits(dx), sbits(dy));
    w.ub(1, 1);
    w.ub(1, 1);
    w.ub(4, n - 2);
    if (dx !== 0 && dy !== 0) {
      w.ub(1, 1);
      w.sb(n, dx);
      w.sb(n, dy);
    } else {
      w.ub(1, 0);
      w.ub(1, dx === 0 ? 1 : 0);
      w.sb(n, dx === 0 ? dy : dx);
    }
  } else {
    const ax = b[0] - c[0], ay = b[1] - c[1];
    const n = Math.max(2, sbits(cx), sbits(cy), sbits(ax), sbits(ay));
    w.ub(1, 1);
    w.ub(1, 0);
    w.ub(4, n - 2);
    w.sb(n, cx);
    w.sb(n, cy);
    w.sb(n, ax);
    w.sb(n, ay);
  }
  st.x = b[0];
  st.y = b[1];
}

function moveTo(w: BitWriter, st: PathState, p: Point, fillBits: number, lineBits: number, set: { f0?: number; f1?: number; line?: number }): void {
  const [x, y] = [tw(p[0]), tw(p[1])];
  const mv = x !== st.x || y !== st.y;
  const f0 = set.f0 !== undefined && set.f0 !== st.f0;
  const f1 = set.f1 !== undefined && set.f1 !== st.f1;
  const ln = set.line !== undefined && set.line !== st.line;
  if (!mv && !f0 && !f1 && !ln) return;
  w.ub(1, 0);
  w.ub(1, 0);
  w.ub(1, ln ? 1 : 0);
  w.ub(1, f1 ? 1 : 0);
  w.ub(1, f0 ? 1 : 0);
  w.ub(1, mv ? 1 : 0);
  if (mv) {
    const n = Math.max(1, sbits(x), sbits(y));
    w.ub(5, n);
    w.sb(n, x);
    w.sb(n, y);
    st.x = x;
    st.y = y;
  }
  if (f0) {
    w.ub(fillBits, set.f0!);
    st.f0 = set.f0!;
  }
  if (f1) {
    w.ub(fillBits, set.f1!);
    st.f1 = set.f1!;
  }
  if (ln) {
    w.ub(lineBits, set.line!);
    st.line = set.line!;
  }
}

const endShape = (w: BitWriter): void => {
  w.ub(1, 0);
  w.ub(5, 0);
  w.ub(1, 0);
  w.align();
};

function boundsOf(groups: readonly SwfStyleGroup[], withLines: boolean): [number, number, number, number] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const g of groups) {
    for (const e of g.edges) {
      const half = withLines && e.line ? tw(g.lines[e.line - 1]!.width) / 2 : 0;
      for (const p of [e.seg.a, e.seg.b, ...(e.seg.line ? [] : [e.seg.c])]) {
        x0 = Math.min(x0, tw(p[0]) - half);
        x1 = Math.max(x1, tw(p[0]) + half);
        y0 = Math.min(y0, tw(p[1]) - half);
        y1 = Math.max(y1, tw(p[1]) + half);
      }
    }
  }
  return Number.isFinite(x0) ? [Math.floor(x0), Math.ceil(x1), Math.floor(y0), Math.ceil(y1)] : [0, 0, 0, 0];
}

const hasAlpha = (f: SwfFill): boolean => (f.kind === 'bitmap' ? false : f.kind === 'solid' ? swfColor(f.color).a !== 255 : f.gradient.stops.some((s) => swfColor(s.color).a !== 255));

/** A versão do DefineShape (decisão 15): com traço, 4 (Player ≥ 8); alfa ou traço em Player < 8, 3; vários grupos, 2; senão 1. */
function shapeVersion(def: SwfShapeDef, player: number): number {
  const lines = def.groups.some((g) => g.lines.length > 0);
  if (lines && player >= 8) return 4;
  if (lines || def.groups.some((g) => g.fills.some(hasAlpha))) return 3;
  return def.groups.length > 1 || def.groups.some((g) => g.fills.length >= 255) ? 2 : 1;
}

function writeShapeBody(def: SwfShapeDef, id: number, version: number, ids: CharIds): Uint8Array {
  const w = new BitWriter();
  w.u16(id);
  const [x0, x1, y0, y1] = boundsOf(def.groups, true);
  w.rect(x0, x1, y0, y1);
  if (version === 4) {
    const e = boundsOf(def.groups, false);
    w.rect(e[0], e[1], e[2], e[3]);
    const lines = def.groups.flatMap((g) => g.lines);
    w.u8((lines.some((l) => l.noHScale || l.noVScale) ? 2 : 0) | (lines.some((l) => !(l.noHScale && l.noVScale)) ? 1 : 0));
  }
  const first = def.groups[0] ?? { fills: [], lines: [], edges: [] };
  const styles = (g: SwfStyleGroup): void => {
    count(w, g.fills.length, version);
    g.fills.forEach((f) => fillStyle(w, f, version, ids));
    count(w, g.lines.length, version);
    g.lines.forEach((l) => lineStyle(w, l, version, ids));
  };
  styles(first);
  let fillBits = ubits(first.fills.length), lineBits = ubits(first.lines.length);
  w.ub(4, fillBits);
  w.ub(4, lineBits);
  const st: PathState = { x: 0, y: 0, f0: 0, f1: 0, line: 0 };
  def.groups.forEach((g, gi) => {
    if (gi > 0) {
      // Como o original: um registro só que volta ao (0, 0), zera os três estilos (com as larguras de antes) e traz a tabela nova; o próximo registro usa as larguras novas.
      w.ub(1, 0);
      w.ub(1, 1);
      w.ub(4, 15);
      w.ub(5, 1);
      w.sb(1, 0);
      w.sb(1, 0);
      w.ub(fillBits, 0);
      w.ub(fillBits, 0);
      w.ub(lineBits, 0);
      w.align();
      styles(g);
      fillBits = ubits(g.fills.length);
      lineBits = ubits(g.lines.length);
      w.ub(4, fillBits);
      w.ub(4, lineBits);
      st.x = 0;
      st.y = 0;
      st.f0 = 0;
      st.f1 = 0;
      st.line = 0;
    }
    for (const e of g.edges) {
      for (const seg of splitLarge(e.seg)) {
        moveTo(w, st, seg.a, fillBits, lineBits, { f0: e.fill0, f1: e.fill1, line: e.line });
        edgeRecord(w, st, seg, false);
      }
    }
  });
  endShape(w);
  return bytesOf(w);
}

// ---------- Morph ----------

function morphFill(w: BitWriter, a: SwfPaint, b: SwfPaint): void {
  if (a.kind === 'solid' && b.kind === 'solid') {
    w.u8(0);
    w.color(a.color, true);
    w.color(b.color, true);
    return;
  }
  const ga = a.kind === 'gradient' ? a : (b as Extract<SwfPaint, { kind: 'gradient' }>);
  const gb = b.kind === 'gradient' ? b : ga;
  const g = ga.gradient;
  w.u8(g.kind === 'linear' ? 0x10 : 0x12);
  w.matrix(ga.matrix);
  w.matrix(gb.matrix);
  w.u8(((g.overflow === 'extend' ? 0 : g.overflow === 'reflect' ? 1 : 2) << 6) | ((g.linearRGB ? 1 : 0) << 4) | g.stops.length);
  g.stops.forEach((s, i) => {
    const e = gb.gradient.stops[Math.min(i, gb.gradient.stops.length - 1)]!;
    w.u8(s.position);
    w.color(s.color, true);
    w.u8(e.position);
    w.color(e.color, true);
  });
}

function morphLine(w: BitWriter, a: SwfMorphLine, b: SwfMorphLine, v2: boolean): void {
  w.u16(Math.max(1, tw(a.width)));
  w.u16(Math.max(1, tw(b.width)));
  if (v2) {
    const hasFill = a.paint.kind === 'gradient' || b.paint.kind === 'gradient';
    w.ub(2, CAP[a.cap]);
    w.ub(2, JOIN[a.join]);
    w.ub(1, hasFill ? 1 : 0);
    w.ub(1, a.noHScale ? 1 : 0);
    w.ub(1, a.noVScale ? 1 : 0);
    w.ub(1, a.hinting ? 1 : 0);
    w.ub(5, 0);
    w.ub(1, 0);
    w.ub(2, CAP[a.cap]);
    if (a.join === 'miter') w.u16(Math.round(a.miter * 256));
    if (hasFill) morphFill(w, a.paint, b.paint);
    else {
      w.color((a.paint as { color: string }).color, true);
      w.color((b.paint as { color: string }).color, true);
    }
  } else {
    w.color(a.paint.kind === 'solid' ? a.paint.color : a.paint.gradient.stops[0]!.color, true);
    w.color(b.paint.kind === 'solid' ? b.paint.color : b.paint.gradient.stops[0]!.color, true);
  }
}

function writeMorphBody(def: SwfMorphDef, id: number, v2: boolean): Uint8Array {
  const asGroups = (pick: 'start' | 'end'): SwfStyleGroup[] => [{ fills: [], lines: [], edges: def.paths.flatMap((p) => p[pick].map((seg) => ({ seg, fill0: 0, fill1: 0, line: 0 }))) }];
  const sb = boundsOf(asGroups('start'), false), eb = boundsOf(asGroups('end'), false);
  const w = new BitWriter();
  w.u16(id);
  w.rect(sb[0], sb[1], sb[2], sb[3]);
  w.rect(eb[0], eb[1], eb[2], eb[3]);
  if (v2) {
    w.rect(sb[0], sb[1], sb[2], sb[3]);
    w.rect(eb[0], eb[1], eb[2], eb[3]);
    const lines = def.paths.flatMap((p) => (p.line ? [p.line[0]] : []));
    w.u8((lines.some((l) => l.noHScale || l.noVScale) ? 2 : 0) | (lines.some((l) => !(l.noHScale && l.noVScale)) ? 1 : 0));
  }
  const fillPaths = def.paths.filter((p) => p.fill);
  const linePaths = def.paths.filter((p) => p.line);
  // Os estilos e a forma de partida vão num corpo à parte: o deslocamento até a forma de chegada é o tamanho dele.
  const head = new BitWriter();
  count(head, fillPaths.length, 2);
  fillPaths.forEach((p) => morphFill(head, p.fill![0], p.fill![1]));
  count(head, linePaths.length, 2);
  linePaths.forEach((p) => morphLine(head, p.line![0], p.line![1], v2));
  const fillBits = ubits(fillPaths.length), lineBits = ubits(linePaths.length);
  head.ub(4, fillBits);
  head.ub(4, lineBits);
  const tail = new BitWriter();
  tail.ub(4, 0);
  tail.ub(4, 0);
  const sst: PathState = { x: 0, y: 0, f0: 0, f1: 0, line: 0 };
  const est: PathState = { x: 0, y: 0, f0: 0, f1: 0, line: 0 };
  def.paths.forEach((p) => {
    const fi = p.fill ? fillPaths.indexOf(p) + 1 : 0;
    const li = p.line ? linePaths.indexOf(p) + 1 : 0;
    // Cada caminho recomeça (moveTo e estilo); a reta e a curva têm de ser do mesmo tipo nos dois lados.
    sst.f1 = -1;
    sst.line = -1;
    sst.x = sst.y = Infinity;
    est.x = est.y = Infinity;
    const first = p.start[0], efirst = p.end[0];
    if (!first || !efirst) return;
    // O preenchimento do morph vai no FillStyle0 (o laço no mesmo sentido do traço): é como o original grava, e com o FillStyle1 o player do original recusa o filme (swf-check).
    moveTo(head, sst, first.a, fillBits, lineBits, { f0: fi, f1: 0, line: li });
    moveTo(tail, est, efirst.a, 0, 0, {});
    p.start.forEach((s, i) => {
      const e = p.end[i]!;
      const curve = !s.line || !e.line;
      edgeRecord(head, sst, s, curve);
      edgeRecord(tail, est, e, curve);
    });
  });
  endShape(head);
  endShape(tail);
  const headBytes = bytesOf(head);
  w.u32(headBytes.length);
  w.raw(headBytes);
  w.raw(bytesOf(tail));
  return bytesOf(w);
}

// ---------- Filtros ----------

const fixed16 = (w: BitWriter, v: number): void => w.s32(Math.round(v * 65536));
/** O ângulo do filtro: o original trunca (45° = 51471/65536, não 51472; swf-filters). */
const angle16 = (w: BitWriter, deg: number): void => w.s32(Math.trunc(((deg * Math.PI) / 180) * 65536));
const fixed8 = (w: BitWriter, v: number): void => w.u16(Math.round(v * 256));
const PASSES = { low: 1, medium: 2, high: 3 } as const;

function writeFilter(w: BitWriter, f: Filter): void {
  const blur = (x: { blurX: number; blurY: number }): void => {
    fixed16(w, x.blurX);
    fixed16(w, x.blurY);
  };
  switch (f.name) {
    case 'dropShadow':
      w.u8(0);
      w.color(f.color, true);
      blur(f);
      angle16(w, f.angle);
      fixed16(w, f.distance);
      fixed8(w, f.strength / 100);
      w.u8((f.inner ? 128 : 0) | (f.knockout ? 64 : 0) | (f.hideObject ? 0 : 32) | PASSES[f.quality]);
      return;
    case 'blur':
      w.u8(1);
      blur(f);
      w.u8(PASSES[f.quality] << 3);
      return;
    case 'glow':
      w.u8(2);
      w.color(f.color, true);
      blur(f);
      fixed8(w, f.strength / 100);
      w.u8((f.inner ? 128 : 0) | (f.knockout ? 64 : 0) | 32 | PASSES[f.quality]);
      return;
    case 'bevel':
      w.u8(3);
      // O original grava o realce antes da sombra (o bisel padrão sai #ffffff, #000000; swf-filters), ao contrário do que a especificação pública descreve.
      w.color(f.highlightColor, true);
      w.color(f.shadowColor, true);
      blur(f);
      angle16(w, f.angle);
      fixed16(w, f.distance);
      fixed8(w, f.strength / 100);
      w.u8((f.type === 'inner' ? 128 : 0) | (f.knockout ? 64 : 0) | 32 | (f.type === 'full' ? 16 : 0) | PASSES[f.quality]);
      return;
    case 'gradientGlow':
    case 'gradientBevel':
      w.u8(f.name === 'gradientGlow' ? 4 : 7);
      w.u8(f.stops.length);
      f.stops.forEach((s) => w.color(s.color, true));
      f.stops.forEach((s) => w.u8(s.position));
      blur(f);
      angle16(w, f.angle);
      fixed16(w, f.distance);
      fixed8(w, f.strength / 100);
      w.u8((f.type === 'inner' ? 128 : 0) | (f.knockout ? 64 : 0) | 32 | (f.type === 'full' ? 16 : 0) | PASSES[f.quality]);
      return;
    case 'adjustColor':
      w.u8(6);
      for (const v of adjustColorMatrix(f as AdjustColorFilter)) w.f32(v);
      return;
  }
}

function writeFilters(w: BitWriter, filters: readonly Filter[]): void {
  w.u8(filters.length);
  filters.forEach((f) => writeFilter(w, f));
}

const BLEND_ID: Record<string, number> = { normal: 1, layer: 2, multiply: 3, screen: 4, lighten: 5, darken: 6, difference: 7, add: 8, subtract: 9, invert: 10, alpha: 11, erase: 12, overlay: 13, hardlight: 14 };

// ---------- Texto ----------

/** Float de 16 bits (meia precisão) das zonas de alinhamento. */
function toHalf(v: number): number {
  if (v === 0 || !Number.isFinite(v)) return 0;
  const sign = v < 0 ? 0x8000 : 0;
  const a = Math.abs(v);
  let e = Math.floor(Math.log2(a));
  if (e < -14) return sign | Math.round(a / 2 ** -24);
  let mant = Math.round((a / 2 ** e - 1) * 1024);
  if (mant === 1024) {
    mant = 0;
    e++;
  }
  return sign | ((e + 15) << 10) | mant;
}

const utf8z = (text: string): number[] => [...new TextEncoder().encode(text), 0];

/** O contorno de um glifo como SHAPE de fonte: 1 bit de preenchimento, F0 = 1 só no primeiro movimento. `div`: 1 na DefineFont3; 20 na DefineFont2 (1024 por em). */
function glyphShape(contours: readonly (readonly Segment[])[], div: number): Uint8Array {
  const w = new BitWriter();
  w.ub(4, 1);
  w.ub(4, 0);
  const st: PathState = { x: 0, y: 0, f0: 0, f1: 0, line: 0 };
  const px = (p: Point): Point => [p[0] / 20 / div, p[1] / 20 / div];
  for (const contour of contours) {
    const first = contour[0];
    if (!first) continue;
    moveTo(w, st, px(first.a), 1, 0, { f0: 1 });
    for (const seg of contour) {
      // O original mantém a reta de comprimento zero com que o contorno TrueType volta ao ponto inicial.
      if (seg.line && seg.a[0] === seg.b[0] && seg.a[1] === seg.b[1]) {
        w.ub(2, 3);
        w.ub(4, 0);
        w.ub(1, 1);
        w.sb(2, 0);
        w.sb(2, 0);
      } else edgeRecord(w, st, { a: px(seg.a), c: px(seg.c), b: px(seg.b), line: seg.line }, false);
    }
  }
  endShape(w);
  return bytesOf(w);
}

/** DefineFont3 (Player 8 em diante; DefineFont2 abaixo, a 1024 por em), com as zonas de alinhamento (8+) e o nome (9+). */
function writeFont(out: BitWriter, def: SwfFontDef, id: number, version: number): void {
  const v3 = version >= 8;
  const div = v3 ? 1 : 20;
  const shapes = def.glyphs.map((g) => glyphShape(g.contours, div));
  const n = shapes.length;
  const total = shapes.reduce((a, b) => a + b.length, 0);
  const wide = (n + 1) * 2 + total > 0xffff;
  const w = new BitWriter();
  w.u16(id);
  w.u8((def.layout ? 0x80 : 0) | (def.smallText ? 0x20 : 0) | (wide ? 0x08 : 0) | 0x04 | (def.italic ? 2 : 0) | (def.bold ? 1 : 0));
  w.u8(def.language);
  const name = utf8z(def.name);
  w.u8(name.length);
  w.raw(name);
  w.u16(n);
  let at = (n + 1) * (wide ? 4 : 2);
  for (const sh of shapes) {
    if (wide) w.u32(at);
    else w.u16(at);
    at += sh.length;
  }
  if (wide) w.u32(at);
  else w.u16(at);
  for (const sh of shapes) w.raw(sh);
  for (const g of def.glyphs) w.u16(g.code);
  if (def.layout) {
    w.u16(Math.round(def.layout.ascent / div));
    w.u16(Math.round(def.layout.descent / div));
    w.s16(Math.round(def.layout.leading / div));
    for (const g of def.glyphs) w.s16(Math.round(g.advance / div));
    // A caixa de cada glifo vai zerada (RECT com 0 bits), como o original grava.
    for (let i = 0; i < n; i++) {
      w.ub(5, 0);
      w.align();
    }
    w.u16(def.layout.kerning.length);
    for (const [l, r, v] of def.layout.kerning) {
      w.u16(l);
      w.u16(r);
      w.s16(Math.round(v / div));
    }
  }
  tag(out, v3 ? TAG.DefineFont3 : TAG.DefineFont2, bytesOf(w), true);
  if (v3) {
    const z = new BitWriter();
    z.u16(id);
    z.u8(1 << 6);
    for (const zone of def.zones) {
      z.u8(2);
      for (const axis of [zone.x, zone.y]) {
        z.u16(toHalf(axis?.[0] ?? 0));
        z.u16(toHalf(axis?.[1] ?? 0));
      }
      z.u8((zone.x ? 1 : 0) | (zone.y ? 2 : 0));
    }
    tag(out, TAG.DefineFontAlignZones, bytesOf(z), true);
  }
  if (version >= 9 && def.copyright) {
    const f = new BitWriter();
    f.u16(id);
    f.string(def.copyright.name);
    f.string(def.copyright.text);
    tag(out, TAG.DefineFontName, bytesOf(f), true);
  }
}

function csmTag(out: BitWriter, id: number, csm: NonNullable<SwfTextDef['csm']>): void {
  const w = new BitWriter();
  w.u16(id);
  w.u8((1 << 6) | (csm.gridFit << 3));
  w.f32(csm.thickness);
  w.f32(csm.sharpness);
  w.u8(0);
  tag(out, TAG.CSMTextSettings, bytesOf(w));
}

function writeText(out: BitWriter, def: SwfTextDef, id: number, fontOf: (key: string) => { id: number; index: (code: number) => number }, version: number): void {
  const w = new BitWriter();
  w.u16(id);
  w.rect(tw(def.bounds.minX), tw(def.bounds.maxX), tw(def.bounds.minY), tw(def.bounds.maxY));
  w.matrix(def.matrix);
  const entries = def.records.flatMap((r) => r.glyphs.map((g) => ({ i: fontOf(r.font).index(g.code), advance: g.advance })));
  const gb = Math.max(1, ...entries.map((e) => ubits(e.i)));
  const ab = Math.max(1, ...entries.map((e) => sbits(e.advance)));
  w.u8(gb);
  w.u8(ab);
  let prev: { font: string; height: number; color: string } | null = null;
  for (const rec of def.records) {
    for (let from = 0; from < Math.max(1, rec.glyphs.length); from += 255) {
      const chunk = rec.glyphs.slice(from, from + 255);
      const withFont = from === 0 && (!prev || prev.font !== rec.font || prev.height !== rec.height);
      const withColor = from === 0 && (!prev || prev.color !== rec.color);
      const hasX = from === 0 && rec.x !== undefined;
      const hasY = from === 0 && rec.y !== undefined;
      w.u8(0x80 | (withFont ? 8 : 0) | (withColor ? 4 : 0) | (hasY ? 2 : 0) | (hasX ? 1 : 0));
      if (withFont) w.u16(fontOf(rec.font).id);
      if (withColor) w.color(rec.color, def.alpha);
      if (hasX) w.s16(rec.x!);
      if (hasY) w.s16(rec.y!);
      if (withFont) w.u16(rec.height);
      w.u8(chunk.length);
      for (const g of chunk) {
        w.ub(gb, fontOf(rec.font).index(g.code));
        w.sb(ab, g.advance);
      }
      w.align();
    }
    prev = { font: rec.font, height: rec.height, color: rec.color };
  }
  w.u8(0);
  tag(out, def.alpha ? TAG.DefineText2 : TAG.DefineText, bytesOf(w), true);
  if (def.csm && version >= 8) csmTag(out, id, def.csm);
}

function writeEditText(out: BitWriter, def: SwfEditTextDef, id: number, fontId: number, version: number): void {
  const w = new BitWriter();
  w.u16(id);
  w.rect(tw(def.bounds.minX), tw(def.bounds.maxX), tw(def.bounds.minY), tw(def.bounds.maxY));
  w.u8(0x80 | (def.wordWrap ? 0x40 : 0) | (def.multiline ? 0x20 : 0) | (def.password ? 0x10 : 0) | (def.readOnly ? 8 : 0) | 4 | (def.maxLength !== undefined ? 2 : 0) | 1);
  w.u8(0x20 | (def.noSelect ? 0x10 : 0) | (def.border ? 8 : 0) | (def.wasStatic ? 4 : 0) | 2 | (def.useOutlines ? 1 : 0));
  w.u16(fontId);
  w.u16(def.height);
  w.color(def.color, true);
  if (def.maxLength !== undefined) w.u16(def.maxLength);
  w.u8(def.layout.align);
  w.u16(def.layout.leftMargin);
  w.u16(def.layout.rightMargin);
  w.u16(def.layout.indent);
  w.s16(def.layout.leading);
  w.string(def.variableName);
  w.string(def.html);
  tag(out, TAG.DefineEditText, bytesOf(w), true);
  if (def.csm && version >= 8) csmTag(out, id, def.csm);
}

// ---------- A lista de exibição ----------

interface Shown {
  readonly character: string;
  readonly matrix: string;
  readonly cxform: string;
  readonly ratio: number | undefined;
  readonly filters: string;
  readonly blend: string;
  readonly cache: boolean;
  readonly clipDepth: number | undefined;
  /** O nome da instância do campo de texto. */
  readonly name: string;
}

const sigOf = (p: SwfPlacement, clipDepth: number | undefined): Shown => ({
  character: p.character,
  matrix: JSON.stringify([p.matrix.a, p.matrix.b, p.matrix.c, p.matrix.d, Math.round(p.matrix.tx * 20), Math.round(p.matrix.ty * 20)].map((v, i) => (i < 4 ? Math.round(v * 65536) : v))),
  cxform: p.cxform && !isIdentityTransform(p.cxform) ? JSON.stringify(p.cxform) : '',
  ratio: p.ratio,
  filters: p.filters?.length ? JSON.stringify(p.filters) : '',
  blend: p.blend ?? '',
  cache: p.cache === true,
  clipDepth,
  name: p.name ?? '',
});

interface TimelineWriter {
  charIds: Map<string, number>;
  version: number;
}

function writePlace(out: BitWriter, depth: number, p: SwfPlacement, prev: Shown | undefined, now: Shown, clipDepth: number | undefined, tl: TimelineWriter, replace: boolean): void {
  const move = prev !== undefined;
  const hasCharacter = !move || replace;
  const hasMatrix = !move || replace || prev!.matrix !== now.matrix;
  const cxChanged = !move || replace || prev!.cxform !== now.cxform;
  const hasCx = cxChanged && (now.cxform !== '' || move);
  // Uma colocação nova em ratio 0 não grava o campo (o original grava assim o 1º quadro do morph; 0 é o valor de partida).
  const hasRatio = p.ratio !== undefined && (!move ? p.ratio !== 0 : replace || prev!.ratio !== now.ratio);
  const hasClip = clipDepth !== undefined && !move;
  const hasName = p.name !== undefined && hasCharacter;
  const filtersChanged = !move || prev!.filters !== now.filters;
  const hasFilters = filtersChanged && (now.filters !== '' || move);
  const blendChanged = !move || prev!.blend !== now.blend;
  const hasBlend = blendChanged && (now.blend !== '' || move);
  // O byte de cache (1 ligado, 0 desligado depois de uma colocação ligada) vai depois do blend, no mesmo PlaceObject3 dos filtros.
  const cacheChanged = !move || prev!.cache !== now.cache;
  const hasCache = cacheChanged && (now.cache || move);
  const v3 = tl.version >= 8 && (hasFilters || hasBlend || hasCache);
  const body = new BitWriter();
  const flags = (move ? 1 : 0) | (hasCharacter ? 2 : 0) | (hasMatrix ? 4 : 0) | (hasCx ? 8 : 0) | (hasRatio ? 16 : 0) | (hasName ? 32 : 0) | (hasClip ? 64 : 0);
  body.u8(flags);
  if (v3) body.u8((hasFilters ? 1 : 0) | (hasBlend ? 2 : 0) | (hasCache ? 4 : 0));
  body.u16(depth);
  if (hasCharacter) body.u16(tl.charIds.get(p.character)!);
  if (hasMatrix) body.matrix(p.matrix);
  if (hasCx) body.cxform(p.cxform ?? { mult: [256, 256, 256, 256], add: [0, 0, 0, 0] });
  if (hasRatio) body.u16(p.ratio!);
  if (hasName) body.string(p.name!);
  if (hasClip) body.u16(clipDepth!);
  if (v3) {
    if (hasFilters) writeFilters(body, p.filters ?? []);
    if (hasBlend) body.u8(p.blend ? (BLEND_ID[p.blend] ?? 1) : 1);
    if (hasCache) body.u8(now.cache ? 1 : 0);
  }
  tag(out, v3 ? TAG.PlaceObject3 : TAG.PlaceObject2, bytesOf(body));
}

/** As operações de um quadro contra o estado de antes: remove, põe e move só o que mudou; sprite, botão, morph e clip diferentes saem e entram de novo (decisão 18; o morph também, como o original faz ao trocar a forma de chegada: o ratio é do objeto e não passa para a forma nova). */
function frameOps(out: BitWriter, state: Map<number, Shown>, frame: SwfFrame, depths: ReadonlyMap<string, number>, clips: ReadonlyMap<string, number>, tl: TimelineWriter, kindOf: (character: string) => string, restartAt?: number): void {
  const target = new Map<number, { p: SwfPlacement; shown: Shown; clip: number | undefined }>();
  for (const p of frame.placements) {
    const key = slotKey(p.slot);
    const clip = p.clips ? clips.get(key) : undefined;
    target.set(depths.get(key)!, { p, shown: sigOf(p, clip), clip });
  }
  // Na virada de cena (restartAt = o quadro do filme) o sprite e o botão que continuam na mesma profundidade saem e entram de novo: é outra instância
  // (scp-mc, quadro 7), que recomeça do quadro 1 dela.
  const isLive = (character: string): boolean => kindOf(character) === 'sprite' || kindOf(character) === 'button';
  for (const depth of [...state.keys()].sort((a, b) => a - b)) {
    const prev = state.get(depth)!;
    const next = target.get(depth);
    const restart = next && (prev.clipDepth !== next.shown.clipDepth || (prev.character !== next.shown.character && (['sprite', 'button', 'morph'].includes(kindOf(prev.character)) || ['sprite', 'button', 'morph'].includes(kindOf(next.shown.character)))) || (restartAt !== undefined && isLive(prev.character) && isLive(next.shown.character)));
    if (!next || restart) {
      const w = new BitWriter();
      w.u16(depth);
      tag(out, TAG.RemoveObject2, bytesOf(w));
      state.delete(depth);
    }
  }
  for (const depth of [...target.keys()].sort((a, b) => a - b)) {
    const { p, shown, clip } = target.get(depth)!;
    const prev = state.get(depth);
    if (prev && JSON.stringify(prev) === JSON.stringify(shown)) continue;
    // O ratio da colocação nova de sprite ou botão na virada de cena é o quadro do filme; o estado guardado fica sem ele (os quadros seguintes não regravam).
    const placed = restartAt !== undefined && !prev && isLive(p.character) ? { ...p, ratio: restartAt } : p;
    writePlace(out, depth, placed, prev, shown, clip, tl, prev !== undefined && prev.character !== shown.character);
    state.set(depth, shown);
  }
}

// ---------- Som ----------

/** SOUNDINFO. */
function soundInfo(w: BitWriter, s: SwfStartSound): void {
  w.u8((s.stop ? 0x20 : 0) | (s.noMultiple ? 0x10 : 0) | (s.points ? 0x08 : 0) | (s.loops !== undefined ? 0x04 : 0) | (s.outPoint !== undefined ? 0x02 : 0) | (s.inPoint !== undefined ? 0x01 : 0));
  if (s.inPoint !== undefined) w.u32(s.inPoint);
  if (s.outPoint !== undefined) w.u32(s.outPoint);
  if (s.loops !== undefined) w.u16(s.loops);
  if (s.points) {
    w.u8(s.points.length);
    for (const p of s.points) {
      w.u32(p.at);
      w.u16(p.left);
      w.u16(p.right);
    }
  }
}

/** O byte de formato do SWF: 0 = PCM na ordem da máquina (o 8 bits), 1 = ADPCM, 2 = MP3, 3 = PCM little-endian; depois taxa, 16 bits e estéreo. */
function formatByte(f: SwfSoundFormat): number {
  const bits = f.kind === 'raw' ? f.bits : 16;
  const code = f.kind === 'adpcm' ? 1 : f.kind !== 'raw' ? 2 : bits === 8 ? 0 : 3;
  return (code << 4) | (f.rate << 2) | (bits === 16 ? 2 : 0) | (f.channels === 2 ? 1 : 0);
}

function streamHead(out: BitWriter, head: SwfStreamHead): void {
  const w = new BitWriter();
  const p = head.playback;
  w.u8((p.rate << 2) | (p.bits === 16 ? 2 : 0) | (p.channels === 2 ? 1 : 0));
  w.u8(head.format ? formatByte(head.format) : 0);
  w.u16(head.samples);
  const format = head.format;
  // Em MP3, a latência do codificador e do decodificador.
  if (format?.kind === 'mp3') w.u16(mp3SeekOf(format, format.quality, false));
  tag(out, format?.kind === 'adpcm' || format?.kind === 'mp3' ? TAG.SoundStreamHead : TAG.SoundStreamHead2, bytesOf(w));
}

// ---------- O arquivo ----------

/**
 * O SwfMovie com as opções da aba SWF: tags de controle na ordem do original, definições antes do primeiro uso, operações por quadro (remover, pôr, mover).
 * As mesmas partes do swfParts com um yield depois de cada quadro da raiz (definições, rótulo, operações e ShowFrame daquele quadro; os sprites são escritos dentro
 * do passo do quadro que os usa). O valor é quantos quadros da raiz já foram escritos. Puro.
 */
export function* swfPartsSteps(movie: SwfMovie, s: PublishSettings, bitmaps?: ReadonlyMap<string, SwfBitmapData>, sounds?: ReadonlyMap<string, SwfSoundData>): Generator<number, SwfParts, void> {
  const version = s.player;
  const body = new BitWriter();
  body.rect(0, tw(movie.width), 0, tw(movie.height));
  // O fps vai em ponto fixo 8.8 truncado, como o original (12.34 → 3159, 0.01 → 2.swf.swf).
  body.u16(Math.floor(movie.frameRate * 256 + 1e-9));
  body.u16(movie.frames.length);

  // Tags de controle: FileAttributes, Metadata, SetBackgroundColor, Protect, cenas, ScriptLimits.
  const as3 = s.script === 3 && version >= 9;
  const fa = new BitWriter();
  fa.u32((as3 ? 0x08 : 0) | (s.includeXmp ? 0x10 : 0) | (s.networkOnly ? 0x01 : 0) | (s.hardwareAcceleration === 1 ? 0x20 : s.hardwareAcceleration === 2 ? 0x40 : 0));
  tag(body, TAG.FileAttributes, bytesOf(fa));
  if (s.includeXmp) {
    const m = new BitWriter();
    m.string(swfXmp(movie.fileInfo));
    tag(body, TAG.Metadata, bytesOf(m), true);
  }
  const bg = new BitWriter();
  bg.color(movie.background, false);
  tag(body, TAG.SetBackgroundColor, bytesOf(bg));
  if (s.protect) tag(body, TAG.Protect, new Uint8Array(0));
  if (as3) {
    const sc = new BitWriter();
    sc.encU32(movie.scenes.length);
    movie.scenes.forEach((scene) => {
      sc.encU32(scene.start);
      sc.string(scene.name);
    });
    const labels = movie.frames.flatMap((f, i) => (f.label ? [{ frame: i, name: f.label.name }] : []));
    sc.encU32(labels.length);
    labels.forEach((l) => {
      sc.encU32(l.frame);
      sc.string(l.name);
    });
    tag(body, TAG.DefineSceneAndFrameLabelData, bytesOf(sc), true);
  }
  if (s.scriptTimeLimit !== 15) {
    const sl = new BitWriter();
    sl.u16(256);
    sl.u16(s.scriptTimeLimit);
    tag(body, TAG.ScriptLimits, bytesOf(sl));
  }

  const charIds = new Map<string, number>();
  const tl: TimelineWriter = { charIds, version };
  let nextId = 1;
  const kindOf = (key: string): string => movie.definitions.get(key)?.kind ?? 'shape';

  const depsOf = (def: SwfDefinition): string[] => {
    // Os bitmaps dos preenchimentos são definidos antes da forma.
    if (def.kind === 'shape') {
      const paints = def.groups.flatMap((g) => [...g.fills, ...g.lines.map((l) => l.paint)]);
      return paints.flatMap((f) => (f.kind === 'bitmap' && f.character !== null ? [f.character] : []));
    }
    if (def.kind === 'sprite') return def.frames.flatMap((f) => f.placements.map((p) => p.character));
    if (def.kind === 'button') return def.records.map((r) => r.character);
    // A fonte é definida antes do primeiro texto que a cita.
    if (def.kind === 'text') return [...new Set(def.records.map((r) => r.font))];
    if (def.kind === 'editText') return [def.font];
    return [];
  };

  /** O DefineBits (com um JPEGTables vazio antes do primeiro do arquivo), JPEG2, JPEG3 ou Lossless de um bitmap (os dados vêm do swfBitmapPlan). */
  let tablesWritten = false;
  const writeBitmap = (out: BitWriter, def: SwfBitmapDef, id: number): void => {
    const d = bitmaps?.get(def.mediaId);
    if (!d) throw new Error(`swfParts: faltam os dados do bitmap ${def.mediaId}`);
    const w = new BitWriter();
    w.u16(id);
    if (d.tag === 'DefineBits' || d.tag === 'DefineBitsJPEG2') w.raw(d.jpeg!);
    else if (d.tag === 'DefineBitsJPEG3') {
      w.u32(d.jpeg!.length);
      w.raw(d.jpeg!);
      w.raw(d.zlib!);
    } else {
      w.u8(5);
      w.u16(d.width);
      w.u16(d.height);
      w.raw(d.zlib!);
    }
    if (d.tag === 'DefineBits' && !tablesWritten) {
      tablesWritten = true;
      tag(out, TAG.JPEGTables, new Uint8Array(0), true);
    }
    tag(out, TAG[d.tag], bytesOf(w), true);
  };

  const soundIds = new Map<string, number>();
  /** O DefineSound, sempre na raiz, antes do primeiro uso. */
  const emitSound = (out: BitWriter, mediaId: string): void => {
    if (soundIds.has(mediaId)) return;
    const def = movie.sound!.defines.get(mediaId)!;
    const data = sounds?.get(mediaId);
    if (!data) throw new Error(`swfParts: faltam os dados do som ${mediaId}`);
    const id = nextId++;
    soundIds.set(mediaId, id);
    const w = new BitWriter();
    w.u16(id);
    w.u8(formatByte(def.format));
    w.u32(data.sampleCount);
    for (const piece of data.body) w.raw(piece);
    tag(out, TAG.DefineSound, bytesOf(w), true);
  };
  /** Os quadros da raiz já escritos: o que os passos de dentro de um sprite repetem, para o Cancel responder num Stream longo. */
  let rootDone = 0;

  const emitDefinition = function* (out: BitWriter, key: string): Generator<number, void, void> {
    if (charIds.has(key)) return;
    const def = movie.definitions.get(key)!;
    for (const d of depsOf(def)) yield* emitDefinition(out, d);
    // Os sons do sprite e do Button são definidos antes deles.
    const timeline = def.kind === 'sprite' ? movie.sound?.timelines.get(key) : undefined;
    if (timeline) for (const list of timeline.starts.values()) for (const start of list) emitSound(out, start.mediaId);
    const buttonSounds = def.kind === 'button' ? movie.sound?.buttons.get(key) : undefined;
    for (const start of buttonSounds ?? []) if (start) emitSound(out, start.mediaId);
    const id = nextId++;
    charIds.set(key, id);
    if (def.kind === 'bitmap') {
      writeBitmap(out, def, id);
    } else if (def.kind === 'shape') {
      const v = shapeVersion(def, version);
      tag(out, v === 4 ? TAG.DefineShape4 : v === 3 ? TAG.DefineShape3 : v === 2 ? TAG.DefineShape2 : TAG.DefineShape, writeShapeBody(def, id, v, charIds), true);
    } else if (def.kind === 'morph') {
      const v2 = version >= 8;
      tag(out, v2 ? TAG.DefineMorphShape2 : TAG.DefineMorphShape, writeMorphBody(def, id, v2), true);
    } else if (def.kind === 'sprite') {
      const sp = new BitWriter();
      sp.u16(id);
      sp.u16(def.frames.length);
      // O sprite é escrito inteiro dentro do passo do quadro da raiz que o usa.
      yield* writeTimeline(sp, def.frames, key);
      tag(out, TAG.DefineSprite, bytesOf(sp), true);
    } else if (def.kind === 'font') writeFont(out, def, id, version);
    else if (def.kind === 'text') {
      const fontOf = (fontKey: string): { id: number; index: (code: number) => number } => {
        const font = movie.definitions.get(fontKey) as SwfFontDef;
        const positions = new Map(font.glyphs.map((g, i) => [g.code, i] as const));
        return { id: charIds.get(fontKey)!, index: (code) => positions.get(code) ?? 0 };
      };
      writeText(out, def, id, fontOf, version);
    } else if (def.kind === 'editText') writeEditText(out, def, id, charIds.get(def.font)!, version);
    else {
      tag(out, TAG.DefineButton2, writeButtonBody(def, id), true);
      if (buttonSounds) {
        const w = new BitWriter();
        w.u16(id);
        for (const start of buttonSounds) {
          w.u16(start ? soundIds.get(start.mediaId)! : 0);
          if (start) soundInfo(w, start);
        }
        tag(out, TAG.DefineButtonSound, bytesOf(w));
      }
    }
  };

  const writeButtonBody = (def: SwfButtonDef, id: number): Uint8Array => {
    const w = new BitWriter();
    w.u16(id);
    w.u8(def.trackAsMenu ? 1 : 0);
    w.u16(0);
    const depths = new Map(def.records.map((r, i) => [slotKey(r.slot), i + 1]));
    const bits = { up: 1, over: 2, down: 4, hit: 8 } as const;
    for (const r of def.records) {
      const filters = version >= 8 && r.filters?.length;
      const blend = version >= 8 && r.blend;
      w.u8(r.states.reduce((a, st) => a | bits[st], 0) | (filters ? 16 : 0) | (blend ? 32 : 0));
      w.u16(charIds.get(r.character)!);
      w.u16(depths.get(slotKey(r.slot))!);
      w.matrix(r.matrix);
      w.cxform(r.cxform ?? { mult: [256, 256, 256, 256], add: [0, 0, 0, 0] });
      if (filters) writeFilters(w, r.filters!);
      if (blend) w.u8(BLEND_ID[r.blend!] ?? 1);
    }
    w.u8(0);
    return bytesOf(w);
  };

  /** `key`: '' na raiz (com as cenas e os rótulos), a chave da definição no sprite. */
  const writeTimeline = function* (out: BitWriter, frames: readonly SwfFrame[], key: string): Generator<number, void, void> {
    const isRoot = key === '';
    const sound = movie.sound?.timelines.get(key);
    const block = sound?.stream ? streamBlockSteps(sound.stream, movie.frameRate) : null;
    let encoded = 0;
    // No sprite o cabeçalho é a primeira tag; na raiz vem depois das tags de controle.
    if (sound?.head) streamHead(out, sound.head);
    const depths = assignDepths(frames);
    const clips = clipDepths(frames, depths);
    const state = new Map<number, Shown>();
    // Só a raiz tem cenas: o quadro de começo de cada uma depois da primeira.
    const sceneStarts = new Set(isRoot ? movie.scenes.slice(1).map((sc) => sc.start) : []);
    for (const [index, frame] of frames.entries()) {
      for (const p of frame.placements) yield* emitDefinition(out, p.character);
      if (isRoot && frame.label) {
        const l = new BitWriter();
        l.string(frame.label.name);
        if (frame.label.anchor) l.u8(1);
        tag(out, TAG.FrameLabel, bytesOf(l));
      }
      frameOps(out, state, frame, depths, clips, tl, kindOf, sceneStarts.has(index) ? index : undefined);
      for (const start of sound?.starts.get(index) ?? []) {
        emitSound(isRoot ? out : body, start.mediaId);
        const w = new BitWriter();
        w.u16(soundIds.get(start.mediaId)!);
        soundInfo(w, start);
        tag(out, TAG.StartSound, bytesOf(w));
      }
      let data: Uint8Array | null = null;
      // Um quadro longo em MP3 para no meio do bloco.
      for (const steps = block?.(index); steps; ) {
        const step = steps.next();
        if (step.done) {
          data = step.value;
          break;
        }
        yield rootDone;
      }
      if (data) tag(out, TAG.SoundStreamBlock, data);
      tag(out, TAG.ShowFrame, new Uint8Array(0));
      if (isRoot) yield (rootDone = index + 1);
      else if (data && sound!.stream!.format.kind !== 'mp3' && (encoded += sound!.head!.samples) >= 1 << 20) {
        encoded = 0;
        yield rootDone;
      }
    }
    tag(out, TAG.End, new Uint8Array(0));
  };

  yield* writeTimeline(body, movie.frames, '');
  const bodyBytes = bytesOf(body);
  const header = new Uint8Array(8);
  header.set([s.compress ? 0x43 : 0x46, 0x57, 0x53, version]);
  new DataView(header.buffer).setUint32(4, 8 + bodyBytes.length, true);
  return { header, body: bodyBytes, compress: s.compress };
}

/** As partes do arquivo: o dreno do swfPartsSteps (a mesma assinatura e as mesmas partes). */
export function swfParts(movie: SwfMovie, s: PublishSettings, bitmaps?: ReadonlyMap<string, SwfBitmapData>, sounds?: ReadonlyMap<string, SwfSoundData>): SwfParts {
  const steps = swfPartsSteps(movie, s, bitmaps, sounds);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Assinatura CWS + corpo comprimido (zlib), ou FWS + corpo. */
export function assembleSwf(parts: SwfParts, compressedBody: Uint8Array | null): Uint8Array {
  const body = parts.compress ? compressedBody : parts.body;
  if (!body) throw new Error('assembleSwf: o corpo comprimido é obrigatório com Compress movie');
  const out = new Uint8Array(8 + body.length);
  out.set(parts.header, 0);
  out.set(body, 8);
  return out;
}

/** Os dados de cada bitmap do filme, síncrono (testes, swf-check): swfBitmapPlan + deflate. `pixels` dá os de que o codificador parte (bitmapEncoderPixels, ou o JPEG decodificado). */
export function swfBitmapDataOf(
  doc: Doc,
  movie: SwfMovie,
  s: PublishSettings,
  pixels: (item: BitmapItem) => RgbaImage,
  deflate: (raw: Uint8Array) => Uint8Array,
): ReadonlyMap<string, SwfBitmapData> {
  const out = new Map<string, SwfBitmapData>();
  for (const id of swfMovieBitmaps(movie)) {
    const item = doc.media?.find((m): m is BitmapItem => m.kind === 'bitmap' && m.id === id);
    if (item) out.set(id, planData(swfBitmapPlan(item, s.jpegQuality, () => pixels(item)), deflate));
  }
  return out;
}

/** Os dados de cada DefineSound do filme, de uma vez (o par do swfBitmapDataOf). */
export function swfSoundDataOf(movie: SwfMovie): ReadonlyMap<string, SwfSoundData> {
  const out = new Map<string, SwfSoundData>();
  for (const [id, def] of movie.sound?.defines ?? []) {
    const steps = encodeSoundSteps(def);
    for (;;) {
      const step = steps.next();
      if (!step.done) continue;
      out.set(id, step.value);
      break;
    }
  }
  return out;
}

/** buildSwfMovie + swfParts + deflate (formato zlib) + assembleSwf: testes e o modo swf-check do main. O renderer usa swfBytes. `pixels` só é preciso com bitmaps no filme. */
export function encodeSwf(doc: Doc, s: PublishSettings, deflate: (raw: Uint8Array) => Uint8Array, pixels?: (item: BitmapItem) => RgbaImage, fonts?: FontEnvironment): Uint8Array {
  const movie = buildSwfMovie(doc, { includeHiddenLayers: s.includeHiddenLayers, player: s.player, script: s.script, sound: swfSoundSettingsOf(s), ...(fonts ? { fonts } : {}) });
  const bitmaps = swfMovieBitmaps(movie).length ? swfBitmapDataOf(doc, movie, s, pixels ?? (() => { throw new Error('encodeSwf: faltam os pixels dos bitmaps'); }), deflate) : undefined;
  const parts = swfParts(movie, s, bitmaps, swfSoundDataOf(movie));
  return assembleSwf(parts, parts.compress ? deflate(parts.body) : null);
}
