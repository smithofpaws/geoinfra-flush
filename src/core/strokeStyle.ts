// Estilos de traço: o tracejado e o pontilhado ao longo de um caminho, o Scale numa instância, o encaixe das retas
// na grade de pixels (Hinting) e a janela Stroke Style. Regras como o original
//. Código puro: tudo aqui é só desenho, nada vai para a grade de twips.

import { applyMatrix, type Matrix } from './affine';
import { curveSeg, lineSeg, segmentLength, subSegment, tAtLength, type Point, type Segment } from './geometry';
import type { PlacedFrame } from './group';
import type { StrokeChain } from './strokePaint';
import { clampThickness, shownThickness, STROKE_THICKNESS_LIMITS, type PaintChange, type StrokeSettings } from './repaint';
import { ROUGH_DEFAULTS, type HatchedParams, type RaggedParams, type StippleParams } from './roughParams';
import { HAIRLINE_THICKNESS, isRoughPattern, withStrokeStyle, type Edge, type Shape, type Stroke, type StrokePattern, type StrokeScale, type StrokeStyleItem } from './shape';
import { NUMBER_ALERT, numberRangeAlert } from './fieldAlerts';

/** Um traço do Dashed: trechos seguidos (atravessa cantos) e as arestas da forma de onde saiu cada trecho. */
export interface DashMark {
  readonly segs: readonly Segment[];
  readonly edges: readonly number[];
}
/** Um ponto do Dotted: o centro e a aresta de onde saiu. */
export interface DotMark {
  readonly center: Point;
  readonly edge: number;
}
export interface StrokeMarks {
  readonly dashes: readonly DashMark[];
  readonly dots: readonly DotMark[];
}
const NO_MARKS: StrokeMarks = { dashes: [], dots: [] };
/** Teto de marcas por cadeia: espaço 0 com espessura minúscula não trava o desenho. */
const MAX_MARKS = 20000;

const mapSeg = (s: Segment, m: Matrix): Segment => ({ a: applyMatrix(m, s.a), c: applyMatrix(m, s.c), b: applyMatrix(m, s.b), line: s.line });

/** Uma cadeia vista como a lista de arestas com o comprimento de cada uma, no espaço em que o padrão é medido. */
interface Measured {
  readonly segs: readonly Segment[];
  readonly locals: readonly Segment[];
  readonly lens: readonly number[];
  readonly starts: readonly number[];
  readonly total: number;
}
function measure(segs: readonly Segment[], toLocal?: Matrix): Measured {
  const locals = toLocal ? segs.map((s) => mapSeg(s, toLocal)) : segs;
  const lens = locals.map((s) => segmentLength(s));
  const starts: number[] = [];
  let at = 0;
  for (const l of lens) {
    starts.push(at);
    at += l;
  }
  return { segs, locals, lens, starts, total: at };
}

/** O trecho [from, to] (comprimento desde o começo da cadeia) da aresta i, ou null se a aresta não o toca. */
function pieceOf(m: Measured, i: number, from: number, to: number): Segment | null {
  const start = m.starts[i]!;
  const len = m.lens[i]!;
  const l0 = Math.max(from - start, 0);
  const l1 = Math.min(to - start, len);
  if (l1 - l0 <= 1e-9) return null;
  if (l0 <= 0 && l1 >= len) return m.segs[i]!;
  return subSegment(m.segs[i]!, tAtLength(m.locals[i]!, l0), tAtLength(m.locals[i]!, l1));
}

/** Em que aresta (e em que parâmetro dela) cai a posição `at` da cadeia. */
function locate(m: Measured, at: number): { edge: number; t: number } {
  let i = m.segs.length - 1;
  for (let k = 0; k < m.segs.length; k++) {
    if (at <= m.starts[k]! + m.lens[k]! + 1e-9) {
      i = k;
      break;
    }
  }
  return { edge: i, t: tAtLength(m.locals[i]!, Math.max(0, Math.min(at - m.starts[i]!, m.lens[i]!))) };
}

function marksOf(segs: readonly Segment[], edgeIndex: readonly number[], stroke: Stroke, toLocal?: Matrix): StrokeMarks {
  const pattern = stroke.pattern;
  if (!pattern || isRoughPattern(pattern) || segs.length === 0) return NO_MARKS;
  const m = measure(segs, toLocal);
  const dashes: DashMark[] = [];
  const dots: DotMark[] = [];
  if (pattern.kind === 'dashed') {
    // Ancorado no fim da cadeia e andando para trás: traço, vão, traço... o que cai antes do começo é cortado.
    const period = pattern.dash + pattern.gap;
    if (!(pattern.dash > 0) || !(period > 0)) return NO_MARKS;
    for (let k = 0, end = m.total; end > 1e-9 && k < MAX_MARKS; k++, end = m.total - k * period) {
      const start = Math.max(end - pattern.dash, 0);
      const pieces: Segment[] = [];
      const edges: number[] = [];
      for (let i = 0; i < segs.length; i++) {
        if (m.starts[i]! + m.lens[i]! < start - 1e-9 || m.starts[i]! > end + 1e-9) continue;
        const piece = pieceOf(m, i, start, end);
        if (piece) {
          pieces.push(piece);
          edges.push(edgeIndex[i]!);
        }
      }
      if (pieces.length) dashes.push({ segs: pieces, edges });
    }
  } else {
    const period = stroke.thickness + pattern.space;
    const step = period > 1e-6 ? period : 1e-6;
    for (let k = 0, at = m.total; at > 1e-9 && k < MAX_MARKS; k++, at = m.total - k * step) {
      const { edge, t } = locate(m, Math.max(at, 0));
      const seg = segs[edge]!;
      const u = 1 - t;
      const center: Point = [u * u * seg.a[0] + 2 * u * t * seg.c[0] + t * t * seg.b[0], u * u * seg.a[1] + 2 * u * t * seg.c[1] + t * t * seg.b[1]];
      dots.push({ center, edge: edgeIndex[edge]! });
    }
  }
  return { dashes, dots };
}

/**
 * O tracejado ou o pontilhado de um caminho. Padrão ancorado no fim da cadeia e andando para trás: Dashed = trechos de
 * `dash` separados por `gap`, o de antes do começo cortado; Dotted = centros no fim e a cada `thickness + space`, só os que
 * caem dentro. `sharpCorners`: cada aresta é uma cadeia sozinha (ancorada no próprio fim). `toLocal`: leva as arestas para as
 * coordenadas em que o padrão é medido (a inversa da matriz do elemento; ausente = as próprias); os trechos e os centros saem
 * nas coordenadas de `chain`. Os índices de `DashMark.edges`/`DotMark.edge` são os de `chain.indices`. Sem padrão: vazio.
 * Nada vai para a grade de twips.
 */
export function strokeMarks(chain: StrokeChain, stroke: Stroke, toLocal?: Matrix): StrokeMarks {
  if (!stroke.pattern || isRoughPattern(stroke.pattern)) return NO_MARKS;
  if (!stroke.sharpCorners) {
    return marksOf(
      chain.edges.map((e) => e.seg),
      chain.indices,
      stroke,
      toLocal,
    );
  }
  const dashes: DashMark[] = [];
  const dots: DotMark[] = [];
  chain.edges.forEach((e, i) => {
    const one = marksOf([e.seg], [chain.indices[i]!], stroke, toLocal);
    dashes.push(...one.dashes);
    dots.push(...one.dots);
  });
  return { dashes, dots };
}

/** Fator da espessura de um traço numa instância de matriz m: None 1; Normal √((a²+b²+c²+d²)/2); Horizontal a + c; Vertical b + d (com sinal). */
export function strokeScaleFactor(scale: StrokeScale, m: Matrix): number {
  switch (scale) {
    case 'none':
      return 1;
    case 'normal':
      return Math.sqrt((m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d) / 2);
    case 'horizontal':
      return m.a + m.c;
    case 'vertical':
      return m.b + m.d;
  }
}

/**
 * A espessura de desenho (unidades da forma posta): a do traço, vezes strokeScaleFactor só quando `frame` está numa instância
 *. Sem o mínimo de 1 pixel.
 */
export function drawnThickness(stroke: Stroke, frame: PlacedFrame | undefined): number {
  if (!frame?.inInstance) return stroke.thickness;
  return stroke.thickness * Math.abs(strokeScaleFactor(stroke.scale ?? 'normal', frame.matrix));
}

/**
 * Como uma reta (ou um trecho reto de tracejado) vai para a grade de pixels. `drawnPx` = largura em pixels do dispositivo.
 * Hinting: largura arredondada com o meio para baixo (1,5 vira 1, o único meio medido), no mínimo 1, e sempre encaixa. Sem
 * Hinting: largura max(1, drawnPx); encaixa quando ela é inteira e ≤ 3; senão fica o deslocamento de meio pixel de antes.
 * `butt`: tracejado de largura 1 (sem pontas redondas: o traço de 6 ocupa 6 pixels) e reta de 1 px com Hinting (sem ponta
 * redonda e com os dois extremos encaixados por snapCoord, o que a leva meio pixel adiante).
 */
export interface StraightRaster {
  readonly widthPx: number;
  readonly snap: boolean;
  readonly butt: boolean;
}
export function straightRaster(drawnPx: number, hinting: boolean, dashed: boolean): StraightRaster {
  if (hinting) {
    const widthPx = Math.max(1, Math.ceil(drawnPx - 0.5));
    return { widthPx, snap: true, butt: widthPx === 1 };
  }
  const widthPx = Math.max(1, drawnPx);
  const whole = Number.isInteger(widthPx) && widthPx <= 3;
  return { widthPx, snap: whole, butt: dashed && widthPx === 1 };
}

/** Coordenada encaixada (unidades do palco): largura ímpar → centro do pixel que contém c (floor + ½); par → borda mais próxima (round). */
export function snapCoord(c: number, widthPx: number, pixel: number): number {
  const px = c / pixel;
  return (widthPx % 2 === 1 ? Math.floor(px) + 0.5 : Math.round(px)) * pixel;
}

/** O Hairline tem sempre 1 pixel de tela; um Solid fino, espessura × zoom, no mínimo 1 pixel. */
export const isHairline = (s: Stroke): boolean => !s.pattern && s.thickness === HAIRLINE_THICKNESS;

// ---- Listas e janela Stroke Style ----

/** A lista Style do Properties, na ordem do original; `enabled` false = visível e inerte (hoje todos funcionam). */
export const STROKE_STYLE_LIST: readonly { readonly item: StrokeStyleItem; readonly label: string; readonly enabled: boolean }[] = [
  { item: 'hairline', label: 'Hairline', enabled: true },
  { item: 'solid', label: 'Solid', enabled: true },
  { item: 'dashed', label: 'Dashed', enabled: true },
  { item: 'dotted', label: 'Dotted', enabled: true },
  { item: 'ragged', label: 'Ragged', enabled: true },
  { item: 'stippled', label: 'Stippled', enabled: true },
  { item: 'hatched', label: 'Hatched', enabled: true },
];

/** A lista Type da janela (sem Hairline; "Stipple" sem o "d", como no original). */
export const STROKE_DIALOG_TYPES: readonly { readonly type: 'solid' | 'dashed' | 'dotted' | 'ragged' | 'stipple' | 'hatched'; readonly label: string; readonly enabled: boolean }[] = [
  { type: 'solid', label: 'Solid', enabled: true },
  { type: 'dashed', label: 'Dashed', enabled: true },
  { type: 'dotted', label: 'Dotted', enabled: true },
  { type: 'ragged', label: 'Ragged', enabled: true },
  { type: 'stipple', label: 'Stipple', enabled: true },
  { type: 'hatched', label: 'Hatched', enabled: true },
];

export const STROKE_SCALE_LIST: readonly { readonly scale: StrokeScale; readonly label: string }[] = [
  { scale: 'normal', label: 'Normal' },
  { scale: 'horizontal', label: 'Horizontal' },
  { scale: 'vertical', label: 'Vertical' },
  { scale: 'none', label: 'None' },
];

/** O que o Properties habilita para o estilo mostrado: com Dashed, Dotted, Ragged, Stippled e Hatched, Scale, Hinting, Cap e Join não. */
export function strokeStyleControls(item: StrokeStyleItem): { scale: boolean; hinting: boolean; capJoin: boolean } {
  const patterned = item !== 'hairline' && item !== 'solid';
  return { scale: !patterned, hinting: !patterned, capJoin: !patterned };
}

/** Os campos da janela Stroke Style como texto (o que se vê). */
export interface StrokeDialogFields {
  type: 'solid' | 'dashed' | 'dotted' | 'ragged' | 'stipple' | 'hatched';
  thickness: string;
  dash: string;
  gap: string;
  dotSpace: string;
  /** As escolhas das listas de cada estilo (a janela guarda as três enquanto se troca o Type). */
  ragged: RaggedParams;
  stipple: StippleParams;
  hatched: HatchedParams;
  sharpCorners: boolean;
  zoom4x: boolean;
}
export interface StrokeDialogOpen {
  readonly fields: StrokeDialogFields;
  readonly base: Stroke;
}

/**
 * Abre no traço mostrado (`shown`: o do Properties, ou toolbarStroke sem seleção): Type do padrão (Hairline vira Solid),
 * Thickness com duas casas por shownThickness (Hairline "0.10"), Dash/Dot spacing do próprio traço ou, se ele não é daquele
 * tipo, da memória da barra; Zoom 4x desligado. os parâmetros de Ragged, Stipple e Hatched, igual: os do traço mostrado quando é
 * daquele estilo, senão os da memória (sem ela, os de fábrica).
 */
export function openStrokeDialog(
  shown: Stroke,
  memory: Pick<StrokeSettings, 'dash' | 'dotSpace'> & Partial<Pick<StrokeSettings, 'ragged' | 'stipple' | 'hatched'>>,
): StrokeDialogOpen {
  const p = shown.pattern;
  const dash = p?.kind === 'dashed' ? { dash: p.dash, gap: p.gap } : memory.dash;
  const space = p?.kind === 'dotted' ? p.space : memory.dotSpace;
  const ragged: RaggedParams = p?.kind === 'ragged' ? { pattern: p.pattern, waveHeight: p.waveHeight, waveLength: p.waveLength } : memory.ragged ?? ROUGH_DEFAULTS.ragged;
  const stipple: StippleParams = p?.kind === 'stipple' ? { dotSize: p.dotSize, variation: p.variation, density: p.density } : memory.stipple ?? ROUGH_DEFAULTS.stipple;
  const hatched: HatchedParams =
    p?.kind === 'hatched'
      ? { hatchThickness: p.hatchThickness, space: p.space, jiggle: p.jiggle, rotate: p.rotate, curve: p.curve, length: p.length }
      : memory.hatched ?? ROUGH_DEFAULTS.hatched;
  return {
    base: shown,
    fields: {
      type: p?.kind ?? 'solid',
      thickness: shownThickness(shown.thickness).toFixed(2),
      dash: String(dash.dash),
      gap: String(dash.gap),
      dotSpace: String(space),
      ragged,
      stipple,
      hatched,
      sharpCorners: !!shown.sharpCorners,
      zoom4x: false,
    },
  };
}

export const STROKE_DIALOG_ALERTS = {
  number: NUMBER_ALERT,
  dash: numberRangeAlert('0.25', '300'),
  dotSpace: numberRangeAlert('0', '300'),
  thickness: 'Choose a line thickness greater than zero and less than or equal to 200 points.',
} as const;

/** O texto como número (vírgula vale ponto); null se não é número. */
function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * O OK: a mudança `strokeDialog`, ou o texto do aviso (a janela continua aberta). Confere Thickness, depois Dash e vão (ou Dot
 * spacing), só os campos do tipo escolhido. Thickness sem editar (texto igual ao de abrir) = `base.thickness`; editada:
 * (0; 0,1) vira o Hairline, [0,1; 200] passa por clampThickness (duas casas).
 */
export function confirmStrokeDialog(fields: StrokeDialogFields, open: StrokeDialogOpen): Extract<PaintChange, { kind: 'strokeDialog' }> | { alert: string } {
  let thickness: number;
  if (fields.thickness === open.fields.thickness) thickness = open.base.thickness;
  else {
    const n = parseNumber(fields.thickness);
    if (n === null) return { alert: STROKE_DIALOG_ALERTS.number };
    if (!(n > 0) || n > 200) return { alert: STROKE_DIALOG_ALERTS.thickness };
    thickness = n < STROKE_THICKNESS_LIMITS.min ? HAIRLINE_THICKNESS : clampThickness(n);
  }
  let pattern: StrokePattern | null = null;
  if (fields.type === 'dashed') {
    const dash = parseNumber(fields.dash);
    const gap = parseNumber(fields.gap);
    if (dash === null || gap === null) return { alert: STROKE_DIALOG_ALERTS.number };
    if (dash < 0.25 || dash > 300 || gap < 0.25 || gap > 300) return { alert: STROKE_DIALOG_ALERTS.dash };
    pattern = { kind: 'dashed', dash, gap };
  } else if (fields.type === 'dotted') {
    const space = parseNumber(fields.dotSpace);
    if (space === null) return { alert: STROKE_DIALOG_ALERTS.number };
    if (space < 0 || space > 300) return { alert: STROKE_DIALOG_ALERTS.dotSpace };
    pattern = { kind: 'dotted', space };
  } else if (fields.type === 'ragged') pattern = { kind: 'ragged', ...fields.ragged };
  else if (fields.type === 'stipple') pattern = { kind: 'stipple', ...fields.stipple };
  else if (fields.type === 'hatched') pattern = { kind: 'hatched', ...fields.hatched };
  return { kind: 'strokeDialog', pattern, thickness, sharpCorners: fields.sharpCorners };
}

/** O traço da prévia: o do OK quando tudo é válido; senão `last` (a prévia fica no último válido). */
export function strokeDialogPreview(fields: StrokeDialogFields, open: StrokeDialogOpen, last: Stroke): Stroke {
  const change = confirmStrokeDialog(fields, open);
  if ('alert' in change) return last;
  return withStrokeStyle({ ...open.base, thickness: change.thickness }, { pattern: change.pattern, sharpCorners: change.sharpCorners });
}

/** O caminho fixo da prévia (desenho próprio: reta, canto agudo e curva), em coordenadas da caixa de prévia 150×64; Zoom 4x = escala 4 no centro. */
export const STROKE_PREVIEW_PATH: Shape = (() => {
  const stroke: Stroke = { color: '#000000', thickness: 1 };
  const edge = (seg: Segment): Edge => ({ seg, left: null, right: null, stroke });
  return { edges: [edge(lineSeg([10, 46], [56, 46])), edge(lineSeg([56, 46], [82, 14])), edge(curveSeg([82, 14], [112, 14], [140, 40]))] };
})();
