// Os dados de forma do .fla no sentido de gravar: o inverso de shapeFromFla (Shape → FlaGeometry) e de readShapeData (FlaGeometry → bytes).
//, "Dados de forma". Sem fusão nem limpeza: a forma vai como está (o original a abre como o arquivo diz).
import { MISSING_BITMAP_FILL_COLOR } from '../../bitmapFill';
import type { CubicRun, Edge, Fill, Shape, Stroke } from '../../shape';
import { strokePaintOf, BITMAP_FILL_SAMPLE, paintKey, strokeCap, strokeJoin, strokeMiter } from '../../shape';
import { ROUGH_LISTS, type RoughKind } from '../../roughParams';
import type { Gradient } from '../../gradient';
import type { BitmapItem } from '../../document';
import type { FlaCubicRun, FlaEdge, FlaFill, FlaGradient, FlaMatrix, FlaGeometry, FlaStroke, FlaStrokeStyle, FlaTwips, FlaUnits } from '../elements';
import { type ArchiveWriter, FlaWriteError } from './archiveWriter';

/** 1/256 twip por px: a unidade das arestas do arquivo. */
const UNITS_PER_PX = 5120;
const unit = (px: number): number => Math.round(px * UNITS_PER_PX);
const twip = (px: number): number => Math.round(px * 20);
const MAX_STYLES = 0x7fff;

/** O gradiente do modelo como o arquivo o guarda: a, b, c, d como estão (o ArchiveWriter os leva a 1/65536) e tx, ty em twips. */
function flaGradientOf(g: Gradient): FlaGradient {
  const m = g.matrix;
  return {
    kind: g.kind,
    matrix: [m.a, m.b, m.c, m.d, twip(m.tx), twip(m.ty)] as FlaMatrix,
    stops: g.stops.map((s) => ({ position: s.position, color: s.color })),
    focalPoint: g.focalPoint ?? 0,
    linearRGB: g.linearRGB,
    overflow: g.overflow,
  };
}

/** O bitmap da Library que um preenchimento cita: o `n` do item no arquivo e o Allow smoothing dele (o original grava o bit de suavização do tipo pelo item, ao salvar). */
export interface FlaBitmapRef {
  readonly n: number;
  readonly smoothing: boolean;
  /** A caixa natural do bitmap (BitmapItem.natural); a instância desfaz a escala que a importação pôs na matriz. */
  readonly natural?: BitmapItem['natural'];
}
export type FlaBitmapRefs = ReadonlyMap<string, FlaBitmapRef>;

/**
 * O preenchimento como o arquivo o guarda: sólido, gradiente (com a cor sólida lembrada na frente), bitmap (a..d × 20 a 1/65536 e tx, ty em twips, como a matriz do
 * gradiente) ou, sem item de bitmap para citar, o vermelho do item ausente.
 */
function flaFillOf(f: Fill, bitmaps: FlaBitmapRefs | undefined): FlaFill {
  if (f.bitmap) {
    const ref = bitmaps?.get(f.bitmap.mediaId);
    if (!ref) return { color: MISSING_BITMAP_FILL_COLOR, gradient: null };
    const m = f.bitmap.matrix;
    const matrix: FlaMatrix = [m.a * 20, m.b * 20, m.c * 20, m.d * 20, twip(m.tx), twip(m.ty)];
    return { color: BITMAP_FILL_SAMPLE, gradient: null, bitmap: { media: ref.n, matrix, clipped: f.bitmap.clipped === true, ...(ref.smoothing ? {} : { unsmoothed: true as const }) } };
  }
  if (f.gradient) return { color: f.solid ?? f.color, gradient: flaGradientOf(f.gradient) };
  return { color: f.color, gradient: null };
}

/** Preenchimentos iguais no arquivo dividem o índice: o de bitmap se distingue pelo item (e o bit de suavização dele), pela matriz e pela repetição; sem item, é o vermelho. */
function fillKey(f: Fill, bitmaps: FlaBitmapRefs | undefined): string {
  if (f.bitmap) {
    const ref = bitmaps?.get(f.bitmap.mediaId);
    return ref ? `${paintKey(f)}|${ref.n}|${ref.smoothing ? 's' : 'u'}` : `m:${MISSING_BITMAP_FILL_COLOR}`;
  }
  return `${paintKey(f)}|${f.gradient ? (f.solid ?? f.color) : ''}`;
}

function strokeKey(s: Stroke, bitmaps: FlaBitmapRefs | undefined): string {
  const paint = s.bitmap ? fillKey(strokePaintOf(s), bitmaps) : s.gradient ? paintKey({ color: s.color, gradient: s.gradient }) : s.color;
  return [paint, s.thickness, strokeCap(s), strokeJoin(s), strokeMiter(s), JSON.stringify(s.pattern ?? null), s.sharpCorners ? 1 : 0, s.scale ?? 'normal', s.hinting ? 1 : 0].join('|');
}

const pickIndex = (kind: RoughKind, field: string, id: string): number => {
  const items = ROUGH_LISTS[kind].find((l) => l.field === field)?.items ?? [];
  return Math.max(0, items.findIndex((i) => i.id === id));
};

/** O padrão e Sharp corners do traço do modelo no formato do arquivo (os mesmos campos que o leitor devolve). */
function flaStyleOf(s: Stroke): FlaStrokeStyle {
  const p = s.pattern;
  let pattern: FlaStrokeStyle['pattern'] = { kind: 'solid' };
  if (p) {
    if (p.kind === 'dashed') pattern = { kind: 'dashed', dash: twip(p.dash), gap: twip(p.gap) };
    // O original guarda só 12 bits do espaçamento (Dot spacing de 300 px volta como 95,2 px, f-dotted): o arquivo e o leitor veem o mesmo.
    else if (p.kind === 'dotted') pattern = { kind: 'dotted', space: twip(p.space) & 0xfff };
    else pattern = p;
  }
  return { pattern, sharpCorners: s.sharpCorners === true, hinting: s.hinting === true, scale: s.scale ?? 'normal', cap: strokeCap(s), join: strokeJoin(s), miter: strokeMiter(s) };
}

function flaStrokeOf(s: Stroke, bitmaps: FlaBitmapRefs | undefined): FlaStroke {
  const thickness = twip(s.thickness);
  if (thickness < 0 || thickness > 0xffff) throw new FlaWriteError(`Espessura de traço ${s.thickness} fora do que o arquivo guarda.`);
  // O traço de bitmap leva o mesmo registro do preenchimento; a cor da frente, que a leitura não usa, é o vermelho que o original põe.
  const color = s.bitmap ? MISSING_BITMAP_FILL_COLOR : s.color;
  return { color, thickness, style: flaStyleOf(s), fill: s.bitmap ? flaFillOf(strokePaintOf(s), bitmaps) : s.gradient ? { color, gradient: flaGradientOf(s.gradient) } : { color, gradient: null } };
}

const onTwipGrid = (u: FlaUnits | null): boolean => u === null || (u[0] % 256 === 0 && u[1] % 256 === 0);

/** A aresta cabe na cadeia de um trecho cúbico: pontas e controle em twips inteiros (a cadeia guarda twips). */
export const edgeFitsRun = (e: FlaEdge): boolean => onTwipGrid(e.from) && onTwipGrid(e.to) && onTwipGrid(e.control);

const twipsOf = (u: FlaUnits): FlaTwips => [u[0] / 256, u[1] / 256];
const twipsPx = (p: readonly [number, number]): FlaTwips => [twip(p[0]), twip(p[1])];

/**
 * Os trechos cúbicos refeitos das arestas que dividem o mesmo `run` (identidade do objeto): a cadeia sai contígua a partir de cubic[0] (ou da primeira aresta
 * do trecho); o que não encadeia vira outro trecho com a mesma cúbica. Aresta fora da grade de twips não entra (o arquivo só guarda twips na cadeia).
 */
function cubicRunsOf(edges: readonly Edge[], flaEdges: readonly FlaEdge[]): FlaCubicRun[] {
  const groups = new Map<CubicRun, number[]>();
  edges.forEach((e, i) => {
    if (!e.run || !edgeFitsRun(flaEdges[i]!)) return;
    const list = groups.get(e.run);
    if (list) list.push(i);
    else groups.set(e.run, [i]);
  });
  const out: FlaCubicRun[] = [];
  for (const [run, indices] of groups) {
    const cubic: FlaCubicRun['cubic'] = [twipsPx(run.cubic[0]), twipsPx(run.cubic[1]), twipsPx(run.cubic[2]), twipsPx(run.cubic[3])];
    const freeStart = run.free?.start ? twipsPx(run.free.start) : null;
    const freeEnd = run.free?.end ? twipsPx(run.free.end) : null;
    const remaining = new Set(indices);
    const startKey = `${cubic[0][0] * 256},${cubic[0][1] * 256}`;
    const key = (u: FlaUnits): string => `${u[0]},${u[1]}`;
    while (remaining.size > 0) {
      const ordered = [...remaining];
      const first = ordered.find((i) => key(flaEdges[i]!.from) === startKey) ?? ordered[0]!;
      const chain: { point: FlaTwips; control: boolean }[] = [{ point: twipsOf(flaEdges[first]!.from), control: false }];
      let current = first;
      for (;;) {
        remaining.delete(current);
        const e = flaEdges[current]!;
        if (e.control) chain.push({ point: twipsOf(e.control), control: true });
        chain.push({ point: twipsOf(e.to), control: false });
        const next = [...remaining].find((i) => key(flaEdges[i]!.from) === key(e.to));
        if (next === undefined) break;
        current = next;
      }
      out.push({ cubic, chain, freeStart, freeEnd });
    }
  }
  return out;
}

/**
 * O inverso de shapeFromFla: preenchimentos e traços deduplicados (por igualdade estrutural, na ordem da 1ª aparição), arestas na ordem do Shape em 1/256 twip
 * (round(px × 5120)) e os trechos cúbicos. Preenchimento de bitmap cujo item está em `bitmaps` vira o registro 0x40..0x43; sem item vira sólido MISSING_BITMAP_FILL_COLOR (o que o original e o leitor mostram com o item ausente).
 */
export function flaGeometryOf(shape: Shape, bitmaps?: FlaBitmapRefs): FlaGeometry {
  // Os traços iguais de objetos diferentes (o que o arquivo lido tinha separado) ficam separados: o original desenha cada um por si, e juntá-los muda o antialiasing onde os
  // segmentos se sobrepõem (282 px no eixo de um gráfico do acervo). Só se passar do limite de estilos é que juntam por igualdade (formas desenhadas, um objeto por aresta).
  try {
    return geometryOf(shape, bitmaps, true);
  } catch (e) {
    if (e instanceof FlaWriteError) return geometryOf(shape, bitmaps, false);
    throw e;
  }
}

function geometryOf(shape: Shape, bitmaps: FlaBitmapRefs | undefined, byObject: boolean): FlaGeometry {
  const fillIndex = new Map<string, number>();
  const fills: FlaFill[] = [];
  const strokeIndex = new Map<string, number>();
  const strokeObjects = new Map<Stroke, number>();
  const strokes: FlaStroke[] = [];
  const fillAt = (f: Fill | null): number => {
    if (!f) return 0;
    const key = fillKey(f, bitmaps);
    let i = fillIndex.get(key);
    if (i === undefined) {
      fills.push(flaFillOf(f, bitmaps));
      fillIndex.set(key, (i = fills.length));
    }
    return i;
  };
  const strokeAt = (s: Stroke | null): number => {
    if (!s) return 0;
    if (byObject) {
      let n = strokeObjects.get(s);
      if (n === undefined) {
        strokes.push(flaStrokeOf(s, bitmaps));
        strokeObjects.set(s, (n = strokes.length));
      }
      return n;
    }
    const key = strokeKey(s, bitmaps);
    let i = strokeIndex.get(key);
    if (i === undefined) {
      strokes.push(flaStrokeOf(s, bitmaps));
      strokeIndex.set(key, (i = strokes.length));
    }
    return i;
  };
  const edges: FlaEdge[] = shape.edges.map((e) => {
    const [left, right, stroke] = [fillAt(e.left), fillAt(e.right), strokeAt(e.stroke)];
    const from: FlaUnits = [unit(e.seg.a[0]), unit(e.seg.a[1])];
    const to: FlaUnits = [unit(e.seg.b[0]), unit(e.seg.b[1])];
    return { from, control: e.seg.line ? null : [unit(e.seg.c[0]), unit(e.seg.c[1])], to, stroke, left, right };
  });
  if (fills.length > MAX_STYLES || strokes.length > MAX_STYLES) throw new FlaWriteError('Estilos de preenchimento ou de traço demais para uma forma.');
  return { edgeCount: edges.length, fills, strokes, edges, cubicRuns: cubicRunsOf(shape.edges, edges) };
}

// ---- Bytes ----

function writeGradient(w: ArchiveWriter, g: FlaGradient): void {
  w.matrix(g.matrix);
  w.u8(g.stops.length);
  w.i32(g.focalPoint);
  w.u32((g.linearRGB ? 1 : 0) | (['extend', 'reflect', 'repeat'].indexOf(g.overflow) << 2));
  for (const s of g.stops) {
    w.u8(s.position);
    w.color(s.color);
  }
}

function writeFill(w: ArchiveWriter, f: FlaFill): void {
  w.color(f.color);
  if (f.bitmap) {
    w.u16(0x40 | (f.bitmap.clipped ? 1 : 0) | (f.bitmap.unsmoothed ? 2 : 0));
    w.matrix(f.bitmap.matrix);
    w.u16(f.bitmap.media);
  } else if (f.gradient) {
    w.u16(f.gradient.kind === 'linear' ? 0x10 : 0x12);
    writeGradient(w, f.gradient);
  } else w.u16(0);
}

/** Os 10 bytes de estilo do traço (tabela): Dash 1, W, Hinting, Scale, Cap, Join e o Miter em 8.8. */
function writeStrokeStyle(w: ArchiveWriter, s: FlaStrokeStyle): void {
  const p = s.pattern;
  const two = (v: number, shift: number): number => (v & 3) << shift;
  let dash1 = 0;
  let wbits = 0;
  switch (p.kind) {
    case 'solid':
      break;
    case 'dashed':
      dash1 = p.dash;
      wbits = p.gap & 0x7fff;
      break;
    case 'dotted':
      wbits = 2 | ((p.space & 0x1fff) << 3);
      break;
    case 'ragged':
      wbits = 3 | (pickIndex('ragged', 'pattern', p.pattern) << 3) | two(pickIndex('ragged', 'waveHeight', p.waveHeight), 6) | two(pickIndex('ragged', 'waveLength', p.waveLength), 8);
      break;
    case 'stipple':
      wbits = 4 | two(pickIndex('stipple', 'dotSize', p.dotSize), 3) | two(pickIndex('stipple', 'variation', p.variation), 5) | two(pickIndex('stipple', 'density', p.density), 7);
      break;
    case 'hatched':
      wbits =
        5 |
        two(pickIndex('hatched', 'hatchThickness', p.hatchThickness), 3) |
        two(pickIndex('hatched', 'space', p.space), 5) |
        two(pickIndex('hatched', 'rotate', p.rotate), 7) |
        two(pickIndex('hatched', 'jiggle', p.jiggle), 9) |
        two(pickIndex('hatched', 'curve', p.curve), 11) |
        two(pickIndex('hatched', 'length', p.length), 13);
      break;
  }
  if (s.sharpCorners) wbits |= 0x8000;
  w.u16(Math.min(0xffff, Math.max(0, dash1)));
  w.u16(wbits);
  w.u8(s.hinting ? 1 : 0);
  w.u8((['normal', 'horizontal', 'vertical', 'none'] as const).indexOf(s.scale));
  w.u8((['none', 'round', 'square'] as const).indexOf(s.cap));
  w.u8((['miter', 'round', 'bevel'] as const).indexOf(s.join));
  w.u16(Math.min(0xffff, Math.round(s.miter * 256)));
}

/** Uma coordenada relativa: código 1 (int16 × 2) quando cabe, senão 2 (int32 × 2). */
const pointCode = (dx: number, dy: number): 1 | 2 => (dx >= -0x8000 && dx <= 0x7fff && dy >= -0x8000 && dy <= 0x7fff ? 1 : 2);

function writePoint(w: ArchiveWriter, code: 1 | 2, dx: number, dy: number): void {
  if (code === 1) {
    w.i16(dx);
    w.i16(dy);
  } else {
    w.i32(dx);
    w.i32(dy);
  }
}

function writeEdges(w: ArchiveWriter, data: FlaGeometry): void {
  let cur: FlaUnits = [0, 0];
  let styles: readonly [number, number, number] | null = null;
  data.edges.forEach((e, i) => {
    const next: readonly [number, number, number] = [e.stroke, e.left, e.right];
    const sameStyles = i > 0 && styles !== null && styles[0] === next[0] && styles[1] === next[1] && styles[2] === next[2];
    const moveDelta: FlaUnits = [e.from[0] - cur[0], e.from[1] - cur[1]];
    const hasMove = moveDelta[0] !== 0 || moveDelta[1] !== 0;
    const moveCode = hasMove ? pointCode(moveDelta[0], moveDelta[1]) : 0;
    const control = e.control ? ([e.control[0] - e.from[0], e.control[1] - e.from[1]] as const) : null;
    const controlCode = control ? pointCode(control[0], control[1]) : 0;
    const end = [e.to[0] - e.from[0], e.to[1] - e.from[1]] as const;
    const endCode = pointCode(end[0], end[1]);
    const wide = next.some((v) => v > 255);
    const styleCode = sameStyles ? 0 : wide ? 1 : 3;
    w.u8(moveCode | (controlCode << 2) | (endCode << 4) | (styleCode << 6));
    if (styleCode === 3) next.forEach((v) => w.u8(v));
    else if (styleCode === 1) next.forEach((v) => w.u16(v));
    if (moveCode) writePoint(w, moveCode, moveDelta[0], moveDelta[1]);
    if (controlCode && control) writePoint(w, controlCode, control[0], control[1]);
    writePoint(w, endCode, end[0], end[1]);
    if (!control) w.u8(0); // reta: um byte a mais
    styles = next;
    cur = e.to;
  });
}

function writeTwips(w: ArchiveWriter, p: FlaTwips): void {
  w.i32(p[0]);
  w.i32(p[1]);
}

function writeCubicRuns(w: ArchiveWriter, runs: readonly FlaCubicRun[]): void {
  w.u8(0);
  w.u32(runs.length);
  for (const r of runs) {
    r.cubic.forEach((p) => writeTwips(w, p));
    if (r.chain.length > 255) throw new FlaWriteError(`Trecho cúbico com ${r.chain.length} pontos (o arquivo aceita 255).`);
    w.u8(r.chain.length);
    for (const c of r.chain) {
      writeTwips(w, c.point);
      w.u16(c.control ? 1 : 0);
    }
    w.u8((r.freeStart ? 1 : 0) | (r.freeEnd ? 2 : 0));
    if (r.freeStart) writeTwips(w, r.freeStart);
    if (r.freeEnd) writeTwips(w, r.freeEnd);
  }
}

/**
 * O inverso de readShapeData: u8 05, contagem, preenchimentos (0x00, 0x10, 0x12 com matriz), traços (espessura em twips, os 10 bytes de estilo e o preenchimento),
 * arestas (código de estilo 3 com índices < 256, senão 1; coordenadas código 1 quando cabe em int16, senão 2; reta com o byte extra 0), u8 0 e os trechos cúbicos.
 */
export function writeShapeData(w: ArchiveWriter, data: FlaGeometry): void {
  w.u8(0x05);
  w.u32(data.edges.length);
  w.u16(data.fills.length);
  for (const f of data.fills) writeFill(w, f);
  w.u16(data.strokes.length);
  for (const s of data.strokes) {
    w.color(s.color);
    w.u16(s.thickness);
    writeStrokeStyle(w, s.style);
    writeFill(w, s.fill);
  }
  writeEdges(w, data);
  writeCubicRuns(w, data.cubicRuns);
}
