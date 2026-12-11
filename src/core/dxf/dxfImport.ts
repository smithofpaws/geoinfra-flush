// A leitura de um DXF como desenho: o quadro das extensões do cabeçalho vira 288 px no lado maior, o eixo Y passa a apontar para baixo, as curvas viram quadráticas, os traços (linhas,
// arcos, círculos, polilinhas e, além do original, elipses e splines) se fundem numa só forma como um desenho à mão, os HATCH sólidos e os SOLID viram regiões preenchidas por baixo dos
// traços e cada TEXT e MTEXT vira um rascunho de campo (os trechos já decodificados, o alinhamento, o giro e a caixa; a fonte, as medidas e a matriz são do dxfTextPlacement, que precisa das
// fontes). Só as extensões dão a escala e o traço é sempre sólido e fino (ou da largura do arquivo). O que não é desenhado vira nota para o Output. Puro: nunca lança e não muta nada.
import { applyMatrix, compose, IDENTITY, type Matrix } from '../affine';
import { curveSeg, hullBox, intersect, lineSeg, quantize, samePoint, TWIP, type Point, type Segment } from '../geometry';
import { layeredRegionsOfLoops, splitSelfCrossings, type LoopLayer } from '../planar';
import { STROKE_THICKNESS_LIMITS } from '../repaint';
import { emptyShape, HAIRLINE_THICKNESS, mergeShapes, type Edge, type Fill, type Shape, type Stroke } from '../shape';
import { dxfPaint } from './dxfColors';
import { ellipseSegments, ocsMatrix, splineCurve, splineSegments } from './dxfCurves';
import {
  DXF_ENTITY_LIMIT,
  DXF_FONT_NAME_LIMIT,
  DXF_SEGMENT_LIMIT,
  DXF_SPLINE_MAX_DEGREE,
  DXF_TEXT_CHARACTER_LIMIT,
  dxfHeaderEncoding,
  parseDxf,
  type DxfEntity,
  type DxfExtents,
  type DxfFailure,
  type DxfHatchEdge,
  type DxfNote,
  type DxfTextStyle,
  type DxfVertex,
} from './dxfParse';
import { mtextRuns, styleFontRef, textRuns, type DxfFontRef, type DxfTextFormat } from './dxfText';

export { DXF_ENTITY_LIMIT, DXF_FONT_NAME_LIMIT, DXF_SEGMENT_LIMIT, DXF_TEXT_CHARACTER_LIMIT };
export type { DxfFailure, DxfNote };

/** Arquivo maior que isto é recusado antes de decodificar. */
export const DXF_MAX_BYTES = 32 * 1024 * 1024;
/** O lado maior do quadro das extensões, em px. */
export const DXF_DRAWING_SIZE = 288;
/** Pares de segmentos cujas caixas se tocam, contados antes da fusão com saída antecipada; acima → `crossings`. */
export const DXF_CROSSING_LIMIT = 100_000;
/** Ponto (âncora, controle, inserção de texto) fora de ±isto em px do símbolo → `coordinates`. */
export const DXF_COORD_LIMIT = 100_000;
/**
 * Segmentos de contorno de preenchimento (HATCH e SOLID) depois das curvas, no arquivo todo; o que não cabe não entra (nota `fillBudget`) e o que vem depois ainda pode entrar. A região
 * de preenchimento corta e compara todos os contornos entre si, então o custo cresce com o quadrado dos segmentos. O pior caso medido (quadrados aninhados num HATCH só, onde cada
 * pedaço da região testa todos os laços) leva 5,8 s com 4000 segmentos, 2,4 a 2,8 s com 3000 e 1,3 a 1,9 s com 2000; o teto de leitura é 3 s.
 */
export const DXF_FILL_SEGMENT_LIMIT = 2_000;
/**
 * Pontos de corte (um segmento cruza o outro por dentro) entre um contorno de preenchimento e qualquer outro segmento, ou entre contornos; acima → `crossings`. Cada traço que cruza um
 * preenchimento corta o contorno e o traço, e a fusão de uma forma preenchida com seus cortes cresce bem mais que a de traços soltos (14 400 cruzamentos levaram 27 s, 1 600 levaram 0,3 s).
 */
export const DXF_FILL_CROSSING_LIMIT = 2_500;
/** Pares de caixas que se tocam com ao menos um contorno de preenchimento, contados antes de calcular os cortes de verdade (que custam uma interseção por par); acima → `crossings`. */
export const DXF_FILL_BOX_PAIR_LIMIT = 20_000;
/** (Segmentos dos contornos + 2 × os cortes entre eles) × (laços e camadas): o trabalho da região de preenchimento, que testa cada pedaço contra todos os laços. Acima → `crossings`. */
export const DXF_FILL_WORK_LIMIT = 1_000_000;

/** Um trecho de um texto posto: o texto já decodificado, a fonte pedida, a altura de maiúscula em px do símbolo e a cor. */
export interface DxfPlacedRun {
  readonly characters: string;
  readonly font: DxfFontRef;
  /** Altura de maiúscula em px do símbolo (h · s). */
  readonly cap: number;
  readonly color: string;
  readonly underline: boolean;
  readonly overline: boolean;
  readonly strike: boolean;
}
/** Um TEXT ou MTEXT pronto para virar campo; a medida, a fonte e a matriz são do dxfTextPlacement (precisam das fontes). */
export interface DxfText {
  readonly entity: 'TEXT' | 'MTEXT';
  readonly runs: readonly DxfPlacedRun[];
  /** O ponto do alinhamento, em px do símbolo (com o OCS no TEXT). */
  readonly anchor: Point;
  readonly halign: 'left' | 'center' | 'right';
  /** TEXT: a tabela do alinhamento; MTEXT: a linha do anexo no bloco. */
  readonly valign: 'baseline' | 'bottom' | 'middle' | 'top' | 'xmiddle';
  /** Graus anti-horários no desenho (TEXT: `50` ou o do Fit e do Aligned; MTEXT: a direção). */
  readonly rotation: number;
  /** TEXT: o `41` (> 0 e finito, senão 1); MTEXT: o do STYLE. */
  readonly widthFactor: number;
  /** Graus (TEXT: `51`; MTEXT: o do STYLE). */
  readonly oblique: number;
  readonly mirrorX: boolean;
  readonly mirrorY: boolean;
  /** TEXT 72 = 5 (Fit, `uniform` falso) e 3 (Aligned): o comprimento entre os dois pontos em px; null nos outros. */
  readonly fit: { readonly length: number; readonly uniform: boolean } | null;
  /** MTEXT: a largura da caixa em px (0 = cresce). TEXT: 0. */
  readonly boxWidth: number;
  /** MTEXT: o fator do `44`; TEXT: 0 (o da ferramenta Text). */
  readonly lineSpacing: number;
  /** A parte linear do OCS no símbolo: IDENTITY, o espelho (TEXT em x, MTEXT em y) ou a projeção da extrusão inclinada. */
  readonly frame: Matrix;
}
export interface DxfDrawing {
  /** false = sem extensões válidas: nada desenhado (shape vazia, texts []). */
  readonly extents: boolean;
  /** Os preenchimentos e os traços fundidos, nas coordenadas do símbolo (canto de cima à esquerda do quadro das extensões no ponto de registro). */
  readonly shape: Shape;
  readonly texts: readonly DxfText[];
  /** O que a leitura e a conversão não desenharam (tipos não lidos, definições inválidas, contornos ilegíveis, preenchimentos além do teto), somado por tipo, na ordem da primeira aparição. */
  readonly notes: readonly DxfNote[];
}
export type DxfRead = { readonly ok: true; readonly drawing: DxfDrawing } | { readonly ok: false; readonly failure: DxfFailure };

/** Arredonda para baixo na grade de vigésimos (o tamanho do texto e a espessura do original). */
export const floor20 = (v: number): number => Math.floor(v * 20 + 1e-9) / 20;

const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
/** Cada pedaço de curva abrange no máximo isto (45°). */
const STEP = 45 * DEG;

/** As frases das recusas, em inglês e sem o nome do original. */
export function dxfFailureText(failure: DxfFailure): string {
  switch (failure.kind) {
    case 'notDxf':
      return 'The file is not a DXF in text format.';
    case 'size':
      return 'The file is larger than 32 MB.';
    case 'entities':
      return `The drawing has more than ${DXF_ENTITY_LIMIT} entities.`;
    case 'segments':
      return `The drawing has more than ${DXF_SEGMENT_LIMIT} line and curve segments.`;
    case 'crossings':
      return 'The drawing has too many crossing lines to merge.';
    case 'coordinates':
      return 'The drawing has points too far from its extents.';
    case 'characters':
      return `The drawing has more than ${DXF_TEXT_CHARACTER_LIMIT} text characters.`;
  }
}

/** A frase de uma nota (inglês, sem o rótulo do arquivo): o que não foi desenhado e por quê. */
export function dxfNoteText(note: DxfNote): string {
  const n = note.count;
  const entity = n === 1 ? 'entity' : 'entities';
  switch (note.kind) {
    case 'unread':
      return note.type === 'other' ? `${n} ${entity} of other types not imported.` : `${n} ${note.type} ${entity} not imported.`;
    case 'hatchPattern':
      return `${n} HATCH ${entity} with a pattern not filled.`;
    case 'hatchGradient':
      return `${n} HATCH ${entity} with a gradient not filled.`;
    case 'hatchBoundary':
      return `${n} HATCH ${entity} with an unreadable boundary not imported.`;
    case 'invalid':
      return `${n} ${note.type} ${entity} with an invalid definition not imported.`;
    case 'degree':
      return `${n} SPLINE ${entity} of degree above ${DXF_SPLINE_MAX_DEGREE} not imported.`;
    case 'mesh':
      return `${n} POLYLINE ${n === 1 ? 'mesh' : 'meshes'} not imported.`;
    case 'fillBudget':
      return `${n} ${n === 1 ? 'fill' : 'fills'} beyond ${DXF_FILL_SEGMENT_LIMIT} boundary segments not imported.`;
    case 'insert':
      return `${n} INSERT ${entity} (block references) not drawn.${note.stopped ? ' The entities after the first block reference were not read.' : ''}`;
    case 'insertMissing':
      return `${n} INSERT ${entity} referring to a missing block not imported.`;
    case 'missingFont':
      return `${n} ${note.type} ${entity} use fonts that are not installed (drawn with the font mapping).`;
    case 'textCode':
      return `${n} MTEXT ${entity} with the ${note.type} code shown as plain text.`;
    case 'textVertical':
      return `${n} ${note.type} ${entity} with vertical text imported as horizontal text.`;
    case 'textColumns':
      return `${n} MTEXT ${entity} with columns imported as one column.`;
    case 'text3d':
      return `${n} ${note.type} ${entity} with a 3D orientation imported flat.`;
    case 'textBackground':
      return `${n} MTEXT ${entity} imported without the background fill or frame.`;
    case 'textField':
      return `${n} FIELD ${n === 1 ? 'object' : 'objects'} not evaluated: the text shows the value stored in the file.`;
    case 'textRange':
      return `${n} ${note.type} ${entity} too large or too far to place not imported.`;
  }
}

/** Quantos pares examinados na varredura (x sobrepostos) valem um par de caixas que se tocam. */
const PAIR_WORK_PER_CROSSING = 200;

/**
 * Quantos pares de segmentos (caixa do casco) se tocam, contando só os que `counted` aceita (todos sem ele); com `cuts`, só os pares que de fato se cortam (a interseção cai por dentro de
 * um dos dois: as pontas que se encostam não contam). Passou de `limit`, o número devolvido é maior que `limit` e a conta pára. Varredura em x com a lista dos segmentos que ainda alcançam o
 * da vez. O que a fusão paga é essa mesma conta de caixas (mais a interseção de cada par que toca), então a recusa vem antes do trabalho caro. Os pares que só se sobrepõem em x (linhas
 * longas empilhadas, que não se tocam mas custam à fusão) pesam como `PAIR_WORK_PER_CROSSING` do limite: passou disso, também conta como além (`capWork` falso desliga essa conta).
 */
function touchingPairs(segs: readonly Segment[], limit: number, counted?: (a: number, b: number) => boolean, cuts = false, capWork = true): number {
  const n = segs.length;
  const boxes = segs.map(hullBox);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => boxes[a]!.minX - boxes[b]!.minX);
  const active: number[] = [];
  let count = 0;
  let work = 0;
  const inside = (t: number): boolean => t > 1e-9 && t < 1 - 1e-9;
  for (const i of order) {
    const p = boxes[i]!;
    let kept = 0;
    for (let k = 0; k < active.length; k++) {
      const j = active[k]!;
      const q = boxes[j]!;
      if (q.maxX < p.minX) continue;
      active[kept++] = j;
      if (capWork && ++work > limit * PAIR_WORK_PER_CROSSING) return Infinity;
      if (q.maxY < p.minY || p.maxY < q.minY) continue;
      if (counted && !counted(i, j)) continue;
      if (cuts) {
        for (const hit of intersect(segs[i]!, segs[j]!)) if (inside(hit.t1) || inside(hit.t2)) count++;
        if (count > limit) return count;
      } else if (++count > limit) return count;
    }
    active.length = kept;
    active.push(i);
  }
  return count;
}

/** Os pares de segmentos (caixa do casco) que se tocam passam de `limit`? Para no primeiro par além do limite. */
export function crossingPairsExceed(segs: readonly Segment[], limit: number): boolean {
  return touchingPairs(segs, limit) > limit;
}

interface Ctx {
  readonly extents: DxfExtents;
  readonly s: number;
  /** O desenho (Y para cima) no símbolo: a escala, o eixo Y invertido e o canto das extensões na origem. */
  readonly draw: Matrix;
  /** Algum ponto saiu de ±DXF_COORD_LIMIT. */
  bad: boolean;
}

const outOfRange = (v: number): boolean => !(Math.abs(v) <= DXF_COORD_LIMIT);

/** Um ponto (Y para cima) no símbolo, na grade de twips; `ocs` leva do sistema da entidade ao mundo antes (a identidade para as que já estão nele). */
function toSymbol(ctx: Ctx, x: number, y: number, ocs: Matrix = IDENTITY): Point {
  const [wx, wy] = ocs === IDENTITY ? [x, y] : applyMatrix(ocs, [x, y]);
  const px = (wx - ctx.extents.minX) * ctx.s;
  const py = (ctx.extents.maxY - wy) * ctx.s;
  if (outOfRange(px) || outOfRange(py)) ctx.bad = true;
  return quantize([px, py]);
}

/** Os pontos de uma curva já pronta (em px do símbolo) também têm de caber em ±DXF_COORD_LIMIT. */
function checkRange(ctx: Ctx, segs: readonly Segment[]): void {
  for (const s of segs) {
    if (outOfRange(s.a[0]) || outOfRange(s.a[1]) || outOfRange(s.b[0]) || outOfRange(s.b[1]) || outOfRange(s.c[0]) || outOfRange(s.c[1])) ctx.bad = true;
  }
}

/**
 * O arco de centro (cx, cy) e raio r de `from` (rad) com varredura `sweep` (rad, com sinal, anti-horário no sistema da entidade) em `ceil(|sweep| / 45° − 1e-9)` quadráticas iguais, o
 * controle de cada uma no cruzamento das tangentes das pontas. `start`/`end` forçam as pontas exatas (o bulge acaba no vértice do arquivo). A transformação do sistema da entidade
 * (`ocs`) vai antes do `toSymbol`: a quadrática é invariante por transformação afim, então o espelho e a projeção levam o controle certo.
 */
function arcSegments(ctx: Ctx, cx: number, cy: number, r: number, from: number, sweep: number, ocs: Matrix, start?: Point, end?: Point): Segment[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / STEP - 1e-9));
  const step = sweep / n;
  const reach = r / Math.cos(Math.abs(step) / 2);
  const anchor = (k: number): Point => {
    if (k === 0 && start) return start;
    if (k === n && end) return end;
    const a = from + k * step;
    return toSymbol(ctx, cx + r * Math.cos(a), cy + r * Math.sin(a), ocs);
  };
  const out: Segment[] = [];
  let a = anchor(0);
  for (let k = 0; k < n; k++) {
    const mid = from + (k + 0.5) * step;
    const c = toSymbol(ctx, cx + reach * Math.cos(mid), cy + reach * Math.sin(mid), ocs);
    const b = anchor(k + 1);
    out.push(curveSeg(a, c, b));
    a = b;
  }
  return out;
}

/** Um trecho de polilinha de `p` a `q` com bulge: reta, ou o arco de varredura `4·atan(|bulge|)` (anti-horário no sistema da entidade com o bulge positivo). */
function bulgeSegments(ctx: Ctx, p: DxfVertex, q: DxfVertex, ocs: Matrix): Segment[] {
  const a = toSymbol(ctx, p.x, p.y, ocs);
  const b = toSymbol(ctx, q.x, q.y, ocs);
  if (p.bulge === 0 || (p.x === q.x && p.y === q.y)) return [lineSeg(a, b)];
  const theta = 4 * Math.atan(Math.abs(p.bulge));
  const sign = p.bulge > 0 ? 1 : -1;
  const [dx, dy] = [q.x - p.x, q.y - p.y];
  const chord = Math.hypot(dx, dy);
  const r = chord / (2 * Math.sin(theta / 2));
  // O centro fica na mediatriz, à esquerda da corda para o arco anti-horário de menos de meia volta.
  const d = chord / 2 / Math.tan(theta / 2);
  const [nx, ny] = [-dy / chord, dx / chord];
  const cx = (p.x + q.x) / 2 + sign * nx * d;
  const cy = (p.y + q.y) / 2 + sign * ny * d;
  const from = Math.atan2(p.y - cy, p.x - cx);
  return arcSegments(ctx, cx, cy, r, from, sign * theta, ocs, a, b);
}

/** A varredura de `from` a `to` (graus) no sentido anti-horário; os dois iguais são a volta inteira. */
function sweepDegrees(from: number, to: number): number {
  const sweep = (((to - from) % 360) + 360) % 360;
  return sweep === 0 ? 360 : sweep;
}

const isRatio = (r: number): boolean => r > 0 && r <= 1;
const isNull = (v: Point): boolean => v[0] === 0 && v[1] === 0;

/** Os segmentos de um traço e a espessura; `null` = estourou o orçamento de segmentos do arquivo. */
type Stroked = { readonly segs: Segment[]; readonly thickness: number } | null;

/** A espessura da polilinha: a largura inicial vale no caminho todo; a final e as de cada vértice não contam. */
const widthThickness = (ctx: Ctx, width: number): number => (width > 0 ? Math.max(HAIRLINE_THICKNESS, Math.min(STROKE_THICKNESS_LIMITS.max, floor20(width * ctx.s))) : HAIRLINE_THICKNESS);

/** Notas da conversão: uma por ocorrência, somadas com as da leitura no fim. */
type Notes = DxfNote[];

/** Os segmentos da entidade de traço e a espessura. */
function strokesOf(ctx: Ctx, e: Exclude<DxfEntity, { kind: 'text' | 'mtext' | 'hatch' | 'solid' }>, budget: number, notes: Notes): Stroked {
  const segs: Segment[] = [];
  let thickness = HAIRLINE_THICKNESS;
  const invalid = (type: string): Stroked => {
    notes.push({ kind: 'invalid', type, count: 1 });
    return { segs, thickness };
  };
  const polyline = (v: readonly DxfVertex[], closed: boolean, ocs: Matrix): void => {
    for (let i = 0; i + 1 < v.length; i++) segs.push(...bulgeSegments(ctx, v[i]!, v[i + 1]!, ocs));
    if (closed && v.length >= 2) segs.push(...bulgeSegments(ctx, v[v.length - 1]!, v[0]!, ocs));
  };
  switch (e.kind) {
    case 'line':
      segs.push(lineSeg(toSymbol(ctx, e.a[0], e.a[1]), toSymbol(ctx, e.b[0], e.b[1])));
      break;
    case 'circle':
      if (e.radius > 0) segs.push(...arcSegments(ctx, e.center[0], e.center[1], e.radius, 0, TAU, IDENTITY));
      break;
    case 'arc':
      // De `50` a `51`, anti-horário, passando por 0° quando preciso; os dois iguais são a volta inteira.
      if (e.radius > 0) segs.push(...arcSegments(ctx, e.center[0], e.center[1], e.radius, e.start * DEG, sweepDegrees(e.start, e.end) * DEG, IDENTITY));
      break;
    case 'polyline':
      polyline(e.vertices, e.closed, IDENTITY);
      thickness = widthThickness(ctx, e.width);
      break;
    case 'lwpolyline': {
      const ocs = ocsMatrix(e.normal, e.elevation);
      if (!ocs) return invalid('LWPOLYLINE');
      polyline(e.vertices, e.closed, ocs);
      thickness = widthThickness(ctx, e.width);
      break;
    }
    case 'ellipse': {
      const n = e.normal ?? [0, 0, 1];
      const len = Math.hypot(n[0], n[1], n[2]);
      if (!isRatio(e.ratio) || isNull(e.major) || !(len > 0) || !Number.isFinite(len)) return invalid('ELLIPSE');
      // O eixo menor é a razão vezes (extrusão × eixo maior), visto de cima: com a extrusão (0, 0, −1) ele troca de lado e a varredura vai pelo outro sentido.
      const minor: Point = [(-e.ratio * (n[2] / len) * e.major[1]) + 0, e.ratio * (n[2] / len) * e.major[0]];
      // O fim antes do início passa por 0; |varredura| de uma volta ou mais, ou os dois iguais, é a volta inteira.
      let sweep = e.end - e.start;
      if (Math.abs(sweep) >= TAU - 1e-9) sweep = TAU;
      else {
        sweep = ((sweep % TAU) + TAU) % TAU;
        if (sweep === 0) sweep = TAU;
      }
      const list = ellipseSegments(ctx.draw, e.center, e.major, minor, e.start, sweep, budget - segs.length);
      if (!list) return null;
      segs.push(...list);
      break;
    }
    case 'spline': {
      const check = splineCurve(e.spline);
      if (!check.ok) {
        if (check.reason === 'degree') {
          notes.push({ kind: 'degree', type: 'SPLINE', count: 1 });
          return { segs, thickness };
        }
        return invalid('SPLINE');
      }
      const list = splineSegments(ctx.draw, check.curve, budget - segs.length);
      if (!list) return null;
      segs.push(...list);
      break;
    }
  }
  checkRange(ctx, segs);
  return { segs, thickness };
}

// ---- Textos ----

/** A altura de maiúscula padrão do desenho sem altura nenhuma (o padrão métrico). */
const DEFAULT_TEXT_HEIGHT = 2.5;
/** O que a conversão de texto sabe do arquivo além da entidade. */
interface TextEnv {
  readonly styles: ReadonlyMap<string, DxfTextStyle>;
  readonly textSize: number | null;
  readonly codepage: string;
  /** A referência de fonte de cada estilo, feita uma vez: os textos do mesmo estilo dividem o mesmo objeto (a comparação de formato dos trechos para na identidade). */
  readonly fonts: Map<DxfTextStyle | undefined, DxfFontRef>;
}

/** O estilo pelo nome (sem diferenciar maiúsculas); o ausente ou desconhecido é o STANDARD; sem tabela, undefined (a fonte `txt`). */
function textStyleOf(env: TextEnv, name: string): DxfTextStyle | undefined {
  return env.styles.get(name.trim().toUpperCase()) ?? env.styles.get('STANDARD');
}

/** A fonte do estilo, a mesma referência a cada chamada com o mesmo estilo. */
function textFontOf(env: TextEnv, style: DxfTextStyle | undefined): DxfFontRef {
  let hit = env.fonts.get(style);
  if (!hit) env.fonts.set(style, (hit = styleFontRef(style)));
  return hit;
}

/** A altura de maiúscula em unidades do desenho: a da entidade; sendo 0, a fixa do estilo; sendo 0, a `$TEXTSIZE`; senão 2,5. */
function textHeightOf(height: number, style: DxfTextStyle | undefined, env: TextEnv): number {
  if (height > 0 && Number.isFinite(height)) return height;
  if (style && style.height > 0) return style.height;
  return env.textSize ?? DEFAULT_TEXT_HEIGHT;
}

const NORMAL_EPS = 1e-9;
/** A extrusão aponta para fora do eixo Z (a vista de cima a deixa chata). */
const isInclined = (n: readonly [number, number, number]): boolean => {
  const len = Math.hypot(n[0], n[1], n[2]);
  return Math.abs(n[0] / len) > NORMAL_EPS || Math.abs(n[1] / len) > NORMAL_EPS;
};

const hasVisible = (runs: readonly { readonly characters: string }[]): boolean => runs.some((r) => r.characters.trim() !== '');

/** Os trechos do arquivo como trechos postos (a altura em px do símbolo). */
const placedRuns = (ctx: Ctx, runs: readonly { readonly characters: string; readonly font: DxfFontRef; readonly height: number; readonly color: string; readonly underline: boolean; readonly overline: boolean; readonly strike: boolean }[]): DxfPlacedRun[] =>
  runs.map((r) => ({ characters: r.characters, font: r.font, cap: r.height * ctx.s, color: r.color, underline: r.underline, overline: r.overline, strike: r.strike }));

/** O TEXT como rascunho de campo (alinhamento, Fit e Aligned, giro, largura, inclinação, espelho e a extrusão); null = não entra (vazio ou extrusão nula). */
function convertText(ctx: Ctx, e: Extract<DxfEntity, { kind: 'text' }>, env: TextEnv, notes: Notes): DxfText | null {
  const style = textStyleOf(env, e.style);
  const base: DxfTextFormat = { font: textFontOf(env, style), height: textHeightOf(e.height, style, env), color: dxfPaint(e), underline: false, overline: false, strike: false };
  const runs = textRuns(e.text, base, env.codepage);
  if (!hasVisible(runs)) return null;
  const projected = ocsMatrix(e.normal, 0);
  if (!projected) {
    notes.push({ kind: 'invalid', type: 'TEXT', count: 1 });
    return null;
  }
  // Uma extrusão deitada no plano XY (o texto de pé, de lado para a vista de cima) projeta numa reta: o texto entra plano, na orientação do desenho, em vez de sumir.
  const ocs = Math.abs(projected.a * projected.d - projected.b * projected.c) < NORMAL_EPS ? IDENTITY : projected;
  if (style?.vertical) notes.push({ kind: 'textVertical', type: 'TEXT', count: 1 });
  if (e.normal && isInclined(e.normal)) notes.push({ kind: 'text3d', type: 'TEXT', count: 1 });

  const mode = Number.isInteger(e.halign) && e.halign >= 0 && e.halign <= 5 ? e.halign : 0;
  const vertical = Number.isInteger(e.valign) && e.valign >= 0 && e.valign <= 3 ? e.valign : 0;
  const second: Point = e.align ?? e.insert;
  let at: Point = e.insert;
  let halign: DxfText['halign'] = 'left';
  let valign: DxfText['valign'] = 'baseline';
  let rotation = e.rotation;
  let fit: DxfText['fit'] = null;
  if (mode === 3 || mode === 5) {
    // Aligned (3) e Fit (5): o texto cobre o segmento entre os dois pontos, centrado nele e girado pelo vetor.
    at = [(e.insert[0] + second[0]) / 2, (e.insert[1] + second[1]) / 2];
    halign = 'center';
    const [dx, dy] = [second[0] - e.insert[0], second[1] - e.insert[1]];
    const length = Math.hypot(dx, dy) * ctx.s;
    if (length > 0 && Number.isFinite(length)) {
      rotation = (Math.atan2(dy, dx) * 180) / Math.PI;
      fit = { length, uniform: mode === 3 };
    }
  } else if (mode === 4) {
    at = second;
    halign = 'center';
    valign = 'xmiddle';
  } else if (mode !== 0 || vertical !== 0) {
    at = second;
    halign = mode === 1 ? 'center' : mode === 2 ? 'right' : 'left';
    valign = vertical === 1 ? 'bottom' : vertical === 2 ? 'middle' : vertical === 3 ? 'top' : 'baseline';
  }
  // A parte linear do OCS no símbolo (o eixo y do símbolo aponta para baixo).
  const flat = ocs === IDENTITY || (ocs.a === 1 && ocs.b === 0 && ocs.c === 0 && ocs.d === 1);
  return {
    entity: 'TEXT',
    runs: placedRuns(ctx, runs),
    anchor: toSymbol(ctx, at[0], at[1], ocs),
    halign,
    valign,
    rotation,
    widthFactor: e.widthFactor > 0 && Number.isFinite(e.widthFactor) ? e.widthFactor : 1,
    oblique: e.oblique,
    mirrorX: (e.flags & 2) !== 0,
    mirrorY: (e.flags & 4) !== 0,
    fit,
    boxWidth: 0,
    lineSpacing: 0,
    frame: flat ? IDENTITY : { a: ocs.a, b: 0 - ocs.b, c: 0 - ocs.c, d: ocs.d, tx: 0, ty: 0 },
  };
}

/** O MTEXT como rascunho de campo (os códigos de formato, a caixa, o anexo, a direção e a entrelinha); null = não entra (nada visível ou extrusão nula). */
function convertMtext(ctx: Ctx, e: Extract<DxfEntity, { kind: 'mtext' }>, env: TextEnv, notes: Notes): DxfText | null {
  const style = textStyleOf(env, e.style);
  const base: DxfTextFormat = { font: textFontOf(env, style), height: textHeightOf(e.height, style, env), color: dxfPaint(e), underline: false, overline: false, strike: false };
  const parsed = mtextRuns(e.text, base, env.codepage, (aci) => dxfPaint({ color: aci, ...(e.transparency !== undefined ? { transparency: e.transparency } : {}) }));
  if (!hasVisible(parsed.runs)) return null;
  // A extrusão no MTEXT só espelha o texto em y quando é o eixo Z invertido (a ezdxf); inclinada fica plana com a nota.
  let frame: Matrix = IDENTITY;
  if (e.normal) {
    const len = Math.hypot(e.normal[0], e.normal[1], e.normal[2]);
    if (!Number.isFinite(len) || len === 0) {
      notes.push({ kind: 'invalid', type: 'MTEXT', count: 1 });
      return null;
    }
    if (isInclined(e.normal)) notes.push({ kind: 'text3d', type: 'MTEXT', count: 1 });
    else if (e.normal[2] < 0) frame = { a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 0 };
  }
  for (const code of parsed.codes) notes.push({ kind: 'textCode', type: code, count: 1 });
  if (e.columns || parsed.columns) notes.push({ kind: 'textColumns', type: 'MTEXT', count: 1 });
  if (e.background) notes.push({ kind: 'textBackground', type: 'MTEXT', count: 1 });
  if (e.drawingDirection === 3 || style?.vertical) notes.push({ kind: 'textVertical', type: 'MTEXT', count: 1 });

  const attach = Number.isInteger(e.attachment) && e.attachment >= 1 && e.attachment <= 9 ? e.attachment : 1;
  const direction = e.direction && !isNull(e.direction) ? (Math.atan2(e.direction[1], e.direction[0]) * 180) / Math.PI : e.rotation;
  const box = e.width * ctx.s;
  return {
    entity: 'MTEXT',
    runs: placedRuns(ctx, parsed.runs),
    anchor: toSymbol(ctx, e.insert[0], e.insert[1]),
    halign: (['left', 'center', 'right'] as const)[(attach - 1) % 3]!,
    valign: (['top', 'middle', 'bottom'] as const)[Math.floor((attach - 1) / 3)]!,
    rotation: direction,
    widthFactor: style?.widthFactor ?? 1,
    oblique: style?.oblique ?? 0,
    mirrorX: false,
    mirrorY: false,
    fit: null,
    boxWidth: e.width > 0 && Number.isFinite(box) && box <= 2 * DXF_COORD_LIMIT ? box : 0,
    lineSpacing: e.lineSpacing > 0 && Number.isFinite(e.lineSpacing) ? e.lineSpacing : 1,
    frame,
  };
}

// ---- Preenchimentos ----

/** Dois pontos a até um twip um do outro (as arestas de um contorno que se encostam). */
const touches = (p: Point, q: Point): boolean => Math.abs(p[0] - q[0]) <= TWIP + 1e-9 && Math.abs(p[1] - q[1]) <= TWIP + 1e-9;

const degenerate = (s: Segment): boolean => s.a[0] === s.b[0] && s.a[1] === s.b[1];

/** O pedaço andando ao contrário. */
const reversedPiece = (piece: readonly Segment[]): Segment[] => piece.map((s) => (s.line ? lineSeg(s.b, s.a) : curveSeg(s.b, s.c, s.a))).reverse();

/** O mesmo pedaço começando exatamente em `p` (a ponta que encostava a até um twip fica onde o pedaço anterior acabou). */
function startedAt(piece: readonly Segment[], p: Point): Segment[] {
  const [first, ...rest] = piece;
  if (!first || samePoint(first.a, p)) return [...piece];
  return [first.line ? lineSeg(p, first.b) : curveSeg(p, first.c, first.b), ...rest];
}

/**
 * Os pedaços de um contorno de arestas (um por aresta, na ordem do arquivo) encadeados num laço fechado: o que começa a até um twip de onde o anterior acabou segue, o que encosta
 * pelo fim anda ao contrário, o buraco entre dois vira uma reta e o fim volta ao começo (por reta se estiver além de um twip). Menos de dois segmentos: sem área, null.
 */
function chainLoop(pieces: readonly (readonly Segment[])[]): Segment[] | null {
  const loop: Segment[] = [];
  for (const raw of pieces) {
    const piece = raw.filter((s) => !degenerate(s));
    if (piece.length === 0) continue;
    let next = piece;
    if (loop.length > 0) {
      const end = loop[loop.length - 1]!.b;
      if (touches(end, piece[0]!.a)) next = startedAt(piece, end);
      else if (touches(end, piece[piece.length - 1]!.b)) next = startedAt(reversedPiece(piece), end);
      else loop.push(lineSeg(end, piece[0]!.a));
    }
    loop.push(...next);
  }
  if (loop.length > 0) {
    const last = loop[loop.length - 1]!;
    const start = loop[0]!.a;
    if (!samePoint(last.b, start)) {
      if (touches(last.b, start)) loop[loop.length - 1] = last.line ? lineSeg(last.a, start) : curveSeg(last.a, last.c, start);
      else loop.push(lineSeg(last.b, start));
    }
  }
  const clean = loop.filter((s) => !degenerate(s));
  return clean.length >= 2 ? clean : null;
}

/** Uma aresta do contorno do HATCH em segmentos; `bad` = a aresta não se lê, `budget` = passou dos segmentos que restam. */
function hatchEdgePiece(ctx: Ctx, ocs: Matrix, m: Matrix, e: DxfHatchEdge, budget: number): Segment[] | 'bad' | 'budget' {
  switch (e.kind) {
    case 'line':
      return [lineSeg(toSymbol(ctx, e.a[0], e.a[1], ocs), toSymbol(ctx, e.b[0], e.b[1], ocs))];
    case 'arc': {
      if (!(e.radius > 0)) return 'bad';
      // No sentido horário os ângulos gravados são os espelhados (360 − ângulo) e trocados de lugar; o conjunto de pontos é o do arco anti-horário entre eles.
      const [from, to] = e.ccw ? [e.start, e.end] : [360 - e.end, 360 - e.start];
      return arcSegments(ctx, e.center[0], e.center[1], e.radius, from * DEG, sweepDegrees(from, to) * DEG, ocs);
    }
    case 'ellipse': {
      if (!isRatio(e.ratio) || isNull(e.major)) return 'bad';
      const [from, to] = e.ccw ? [e.start, e.end] : [360 - e.end, 360 - e.start];
      // Os ângulos da aresta são os do ponto visto do centro; o parâmetro da elipse é o que anda o arco.
      const param = (deg: number): number => Math.atan2(Math.sin(deg * DEG) / e.ratio, Math.cos(deg * DEG));
      const full = Math.abs(to - from) >= 360 - 1e-9 || from === to;
      let sweep = TAU;
      if (!full) {
        sweep = (((param(to) - param(from)) % TAU) + TAU) % TAU;
        if (sweep === 0) sweep = TAU;
      }
      const minor: Point = [-e.ratio * e.major[1] + 0, e.ratio * e.major[0]];
      return ellipseSegments(m, e.center, e.major, minor, param(from), sweep, budget) ?? 'budget';
    }
    case 'spline': {
      const check = splineCurve(e.spline);
      if (!check.ok) return 'bad';
      return splineSegments(m, check.curve, budget) ?? 'budget';
    }
  }
}

/** Os laços do contorno de um HATCH no símbolo; `bad` = contorno ilegível, `budget` = passou dos segmentos que restam. */
function hatchLoops(ctx: Ctx, e: Extract<DxfEntity, { kind: 'hatch' }>, ocs: Matrix, budget: number): Segment[][] | 'bad' | 'budget' {
  const m = compose(ctx.draw, ocs);
  const loops: Segment[][] = [];
  let used = 0;
  for (const loop of e.loops) {
    let ring: Segment[] | null;
    if (loop.kind === 'polyline') {
      const v = loop.vertices;
      const segs: Segment[] = [];
      for (let i = 0; i + 1 < v.length; i++) {
        segs.push(...bulgeSegments(ctx, v[i]!, v[i + 1]!, ocs));
        if (used + segs.length > budget) return 'budget';
      }
      // Fechado (73): o bulge do último vértice fecha; senão a reta do fim ao começo.
      if (v.length >= 2) {
        const [last, first] = [v[v.length - 1]!, v[0]!];
        segs.push(...(loop.closed ? bulgeSegments(ctx, last, first, ocs) : [lineSeg(toSymbol(ctx, last.x, last.y, ocs), toSymbol(ctx, first.x, first.y, ocs))]));
      }
      const clean = segs.filter((s) => !degenerate(s));
      ring = clean.length >= 2 ? clean : null;
    } else {
      const pieces: Segment[][] = [];
      let count = 0;
      for (const edge of loop.edges) {
        const piece = hatchEdgePiece(ctx, ocs, m, edge, budget - used - count);
        if (piece === 'bad' || piece === 'budget') return piece;
        count += piece.length;
        if (used + count > budget) return 'budget';
        pieces.push(piece);
      }
      ring = chainLoop(pieces);
    }
    if (!ring) continue;
    used += ring.length;
    if (used > budget) return 'budget';
    checkRange(ctx, ring);
    loops.push(ring);
  }
  return loops;
}

/** Um laço contém o ponto quando o número de voltas dele é ímpar; o estilo (`75`) decide pela quantidade `d` de laços que contêm: normal d ímpar, outer d = 1, ignore d ≥ 1. */
function hatchInside(style: 0 | 1 | 2): (windings: readonly number[]) => boolean {
  return (windings) => {
    let d = 0;
    for (const w of windings) if (Math.abs(Math.round(w)) % 2 === 1) d++;
    return style === 0 ? d % 2 === 1 : style === 1 ? d === 1 : d >= 1;
  };
}

/** Soma uma nota na lista pela chave (tipo da nota e da entidade), mantendo a ordem da primeira aparição. */
export function mergeDxfNotes(lists: readonly (readonly DxfNote[])[]): DxfNote[] {
  const out: DxfNote[] = [];
  const at = new Map<string, number>();
  for (const note of lists.flat()) {
    const key = `${note.kind}|${note.type}`;
    const i = at.get(key);
    if (i === undefined) {
      at.set(key, out.length);
      out.push(note);
      continue;
    }
    const was = out[i]!;
    out[i] = was.kind === 'insert' && note.kind === 'insert' ? { ...was, count: was.count + note.count, stopped: was.stopped || note.stopped } : ({ ...was, count: was.count + note.count } as DxfNote);
  }
  return out;
}

/** As linhas do Output de uma leitura que deu certo: uma por nota e, por último, a das extensões inválidas ou "Nothing to draw." quando for o caso. */
export function dxfOutputLines(label: string, drawing: DxfDrawing): string[] {
  const lines = drawing.notes.map((n) => `${label}: ${dxfNoteText(n)}`);
  if (!drawing.extents) lines.push(`${label}: Nothing was placed: the header has no usable drawing extents ($EXTMIN and $EXTMAX).`);
  else if (drawing.shape.edges.length === 0 && drawing.texts.length === 0) lines.push(`${label}: Nothing to draw.`);
  return lines;
}

/** O texto de um DXF como desenho. Ver o cabeçalho do arquivo. */
export function readDxf(text: string): DxfRead {
  const parsed = parseDxf(text);
  if (!parsed.ok) return parsed;
  const { extents, entities, notes: readNotes, styles, textSize, codepage } = parsed.parsed;
  const textEnv: TextEnv = { styles, textSize, codepage, fonts: new Map() };
  if (!extents) return { ok: true, drawing: { extents: false, shape: emptyShape(), texts: [], notes: readNotes } };
  const s = DXF_DRAWING_SIZE / Math.max(extents.maxX - extents.minX, extents.maxY - extents.minY);
  const ctx: Ctx = { extents, s, draw: { a: s, b: 0, c: 0, d: -s, tx: -extents.minX * s, ty: extents.maxY * s }, bad: false };

  const edges: Edge[] = [];
  const segs: Segment[] = [];
  const texts: DxfText[] = [];
  const layers: LoopLayer[] = [];
  const fillSegs: Segment[] = [];
  const notes: Notes = [];
  for (const e of entities) {
    if (e.kind === 'text' || e.kind === 'mtext') {
      const placed = e.kind === 'text' ? convertText(ctx, e, textEnv, notes) : convertMtext(ctx, e, textEnv, notes);
      if (placed) texts.push(placed);
      continue;
    }
    if (e.kind === 'hatch' || e.kind === 'solid') {
      const type = e.kind === 'hatch' ? 'HATCH' : 'SOLID';
      const ocs = ocsMatrix(e.normal, e.elevation);
      if (!ocs) {
        notes.push({ kind: 'invalid', type, count: 1 });
        continue;
      }
      const left = DXF_FILL_SEGMENT_LIMIT - fillSegs.length;
      let loops: Segment[][] | 'bad' | 'budget';
      if (e.kind === 'hatch') loops = hatchLoops(ctx, e, ocs, left);
      else {
        // Os cantos na ordem do formato (1, 2, 4, 3); sem o quarto, o terceiro vale por ele e o laço é um triângulo.
        const points = [0, 1, 3, 2].map((i) => toSymbol(ctx, e.corners[i]![0], e.corners[i]![1], ocs));
        const ring = points.map((p, i) => lineSeg(p, points[(i + 1) % 4]!)).filter((seg) => !degenerate(seg));
        loops = ring.length < 2 ? [] : ring.length > left ? 'budget' : [ring];
      }
      if (loops === 'bad') notes.push({ kind: 'hatchBoundary', type: 'HATCH', count: 1 });
      else if (loops === 'budget') notes.push({ kind: 'fillBudget', type: 'FILL', count: 1 });
      else if (loops.length > 0) {
        const fill: Fill = { color: dxfPaint(e) };
        layers.push({ groups: loops.map((l) => [l]), inside: e.kind === 'hatch' ? hatchInside(e.style) : (w) => w[0] !== 0, fill });
        for (const l of loops) fillSegs.push(...l);
      }
      continue;
    }
    const stroked = strokesOf(ctx, e, DXF_SEGMENT_LIMIT - segs.length, notes);
    if (!stroked) return { ok: false, failure: { kind: 'segments' } };
    const stroke: Stroke = { color: dxfPaint(e), thickness: stroked.thickness };
    for (const seg of stroked.segs) {
      // Segmento de comprimento zero (depois da grade de twips) não desenha.
      if (degenerate(seg)) continue;
      segs.push(seg);
      edges.push({ seg, left: null, right: null, stroke });
      if (segs.length > DXF_SEGMENT_LIMIT) return { ok: false, failure: { kind: 'segments' } };
    }
  }
  if (ctx.bad) return { ok: false, failure: { kind: 'coordinates' } };
  const all = [...segs, ...fillSegs];
  if (crossingPairsExceed(all, DXF_CROSSING_LIMIT)) return { ok: false, failure: { kind: 'crossings' } };
  if (fillSegs.length > 0) {
    // Os traços que cruzam os preenchimentos e os preenchimentos que se cruzam custam muito mais que traços soltos: limites à parte, antes da região e da fusão.
    const strokeCount = segs.length;
    const withFill = (a: number, b: number): boolean => a >= strokeCount || b >= strokeCount;
    if (touchingPairs(all, DXF_FILL_BOX_PAIR_LIMIT, withFill) > DXF_FILL_BOX_PAIR_LIMIT) return { ok: false, failure: { kind: 'crossings' } };
    if (touchingPairs(all, DXF_FILL_CROSSING_LIMIT, withFill, true, false) > DXF_FILL_CROSSING_LIMIT) return { ok: false, failure: { kind: 'crossings' } };
    const groups = layers.reduce((n, l) => n + l.groups.length, 0);
    if ((fillSegs.length + 2 * touchingPairs(fillSegs, DXF_FILL_CROSSING_LIMIT, undefined, true, false)) * groups > DXF_FILL_WORK_LIMIT) return { ok: false, failure: { kind: 'crossings' } };
  }
  // Os preenchimentos por baixo (a região de todos juntos, a de depois por cima) e os traços por cima, cortados nos cruzamentos e fundidos como o desenho à mão: o mesmo traço duas vezes vira um.
  const region = layers.length === 0 ? emptyShape() : layeredRegionsOfLoops(layers);
  const shape = edges.length === 0 && layers.length > 0 ? region : mergeShapes(region, edges.length === 0 ? emptyShape() : splitSelfCrossings({ edges }));
  return { ok: true, drawing: { extents: true, shape, texts, notes: mergeDxfNotes([readNotes, notes]) } };
}

/** O que o arquivo diz de si: um BOM de UTF-8 no começo é tirado e o texto sai na codificação do cabeçalho (ver `dxfHeaderEncoding`). */
function decodeDxf(bytes: Uint8Array): string {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = bom ? bytes.subarray(3) : bytes;
  const latin = new TextDecoder('windows-1252').decode(body);
  const label = dxfHeaderEncoding(latin);
  if (label === 'windows-1252') return latin;
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return latin;
  }
}

/** O teto de bytes (antes de decodificar), a codificação do arquivo e `readDxf`. */
export function readDxfBytes(bytes: Uint8Array): DxfRead {
  if (bytes.length > DXF_MAX_BYTES) return { ok: false, failure: { kind: 'size' } };
  return readDxf(decodeDxf(bytes));
}
