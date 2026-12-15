// A leitura de um DXF como desenho: o quadro das extensões do cabeçalho vira 288 px no lado maior, o eixo Y passa a apontar para baixo, as curvas viram quadráticas, os traços (linhas,
// arcos, círculos, polilinhas e, além do original, elipses, splines e o LEADER) se fundem numa só forma como um desenho à mão, os HATCH sólidos, os SOLID e a seta do LEADER viram regiões
// preenchidas por baixo dos traços e cada TEXT e MTEXT vira um rascunho de campo (os trechos já decodificados, o alinhamento, o giro e a caixa; a fonte, as medidas e a matriz são do
// dxfTextPlacement, que precisa das fontes). Além do original, o bloco inserido é desenhado: cada bloco nomeado alcançado vira um Graphic (um por pintura BYBLOCK recebida, quando depende dela) e
// cada INSERT uma instância; o bloco anônimo (cotas, setas) é desenhado no lugar, na mesma forma de quem o insere. Só as extensões dão a escala e o traço é sempre sólido e fino (ou da largura
// do arquivo). O que não é desenhado vira nota para o Output. Puro: nunca lança e não muta nada.
import { applyMatrix, compose, IDENTITY, translation, type Matrix } from '../affine';
import { gridMatrix } from '../fixedMatrix';
import { curveSeg, hullBox, intersect, lineSeg, quantize, samePoint, TWIP, type Point, type Segment } from '../geometry';
import { layeredRegionsOfLoops, splitSelfCrossings, type LoopLayer } from '../planar';
import { STROKE_THICKNESS_LIMITS } from '../repaint';
import { emptyShape, HAIRLINE_THICKNESS, mergeShapes, type Edge, type Fill, type Shape, type Stroke } from '../shape';
import {
  blockPaintDependence,
  blockScaleHints,
  DXF_BLOCK_NESTING_LIMIT,
  DXF_EDGES_PER_WEIGHT,
  DXF_EXPANDED_LIMIT,
  dxfBlockName,
  dxfPaintKey,
  insertMatrix,
  isAnonymousBlock,
  leaderGeometry,
  minsertCells,
} from './dxfBlocks';
import { DXF_TOP_PAINT, dxfBlockPaint, dxfPaint, type DxfBlockPaint } from './dxfColors';
import { DXF_CURVE_TOLERANCE_PX, ellipseSegments, ocsMatrix, splineCurve, splineSegments } from './dxfCurves';
import {
  DXF_ENTITY_LIMIT,
  DXF_FONT_NAME_LIMIT,
  DXF_SEGMENT_LIMIT,
  DXF_SPLINE_MAX_DEGREE,
  DXF_TEXT_CHARACTER_LIMIT,
  dxfHeaderEncoding,
  parseDxf,
  type DxfBlock,
  type DxfDimStyle,
  type DxfEntity,
  type DxfFailure,
  type DxfHatchEdge,
  type DxfNote,
  type DxfParsed,
  type DxfTextStyle,
  type DxfVertex,
  type InsertEntity,
  type LeaderEntity,
} from './dxfParse';
import { mtextRuns, styleFontRef, textRuns, type DxfFontRef, type DxfTextFormat } from './dxfText';

/**
 * Entidades de dentro de blocos percorridas na conversão, no arquivo todo (uma por entidade e por vez que o bloco é percorrido: cada pintura de um Graphic e cada desenho no lugar). O custo de percorrer
 * não aparece nos orçamentos de segmentos, de caracteres e de instâncias quando o que se percorre não desenha nada (blocos anônimos vazios dentro uns dos outros, entidades que somem na grade), e
 * sem este teto uma cadeia de dez referências por nível custaria dez elevado ao nível. Passou dele, a referência não entra (`blockLimit`). Não volta com a conversão descartada: o trabalho foi feito.
 */
export const DXF_BLOCK_WORK_LIMIT = 100_000;

export { DXF_BLOCK_NESTING_LIMIT, DXF_EDGES_PER_WEIGHT, DXF_ENTITY_LIMIT, DXF_EXPANDED_LIMIT, DXF_FONT_NAME_LIMIT, DXF_SEGMENT_LIMIT, DXF_TEXT_CHARACTER_LIMIT };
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
/** Um item por cima da forma, na ordem: um texto (índice em `texts`) ou uma instância do Graphic `graphics[graphic]` (sempre anterior a quem a usa), com a matriz no espaço de quem a contém. */
export type DxfItem = { readonly kind: 'text'; readonly index: number } | { readonly kind: 'instance'; readonly graphic: number; readonly matrix: Matrix };
/** O Graphic de um bloco nomeado (ou de uma combinação de pintura dele): a forma solta nas coordenadas do bloco (o ponto base no registro) e os textos e as instâncias por cima. */
export interface DxfGraphic {
  readonly name: string;
  readonly shape: Shape;
  readonly texts: readonly DxfText[];
  readonly items: readonly DxfItem[];
}
export interface DxfDrawing {
  /** false = sem extensões válidas: nada desenhado (shape vazia, texts [], items [], graphics []). */
  readonly extents: boolean;
  /** Os preenchimentos e os traços fundidos, nas coordenadas do símbolo (canto de cima à esquerda do quadro das extensões no ponto de registro). */
  readonly shape: Shape;
  /** Os textos do nível do arquivo, na ordem (um arquivo sem bloco: os mesmos de `items`). */
  readonly texts: readonly DxfText[];
  /** Os textos e as instâncias do nível do arquivo, na ordem, por cima da forma. */
  readonly items: readonly DxfItem[];
  /** Os Graphics dos blocos, cada um depois dos que ele usa. */
  readonly graphics: readonly DxfGraphic[];
  /** O que a leitura e a conversão não desenharam (tipos não lidos, definições inválidas, contornos ilegíveis, preenchimentos além do teto, blocos), somado por tipo, na ordem da primeira aparição. */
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
    case 'insertMissing':
      return `${n} ${note.type} ${entity} referring to a missing block not imported.`;
    case 'insertScale':
      return `${n} INSERT ${entity} with a zero scale not imported.`;
    case 'insertRange':
      return `${n} INSERT ${entity} too large to place not imported.`;
    case 'blockCycle':
      return `${n} ${note.type} ${entity} that insert their own block not imported.`;
    case 'blockDepth':
      return `${n} ${note.type} ${entity} nested more than ${DXF_BLOCK_NESTING_LIMIT} levels deep not imported.`;
    case 'blockLimit':
      return `${n} ${note.type} ${entity} beyond the drawing size limits not imported.`;
    case 'xref':
      return `${n} INSERT ${entity} of external references not imported.`;
    case 'attribMultiline':
      return `${n} ATTRIB ${entity} with several lines imported as one line.`;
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

/** O que se junta de uma região do desenho (o arquivo, um Graphic, o desenho no lugar de um bloco anônimo) até virar forma e itens. */
interface Content {
  readonly edges: Edge[];
  readonly segs: Segment[];
  readonly layers: LoopLayer[];
  readonly fillSegs: Segment[];
  readonly texts: DxfText[];
  readonly items: DxfItem[];
}
const newContent = (): Content => ({ edges: [], segs: [], layers: [], fillSegs: [], texts: [], items: [] });

/** O que passou do teto de um orçamento; `kind` diz qual (a recusa do arquivo, se for do nível dele). Lançado só por dentro: quem chama `readDxf` nunca o vê. */
class Over {
  constructor(readonly kind: 'segments' | 'characters' | 'crossings' | 'coordinates') {}
}

/** Um Graphic pronto: o índice em `graphics` e o que as instâncias precisam saber dele. */
interface GraphicRef {
  readonly index: number;
  /** Quantas formas e textos a árvore expandida dele tem (a instância pesa isto). */
  readonly weight: number;
  /** Quantos níveis de referência há dentro dele. */
  readonly height: number;
}

/** O estado de uma leitura: o arquivo lido, os Graphics prontos e o que já se gastou dos orçamentos globais. */
interface Run {
  readonly parsed: DxfParsed;
  /** A escala do desenho: 288 sobre o maior lado das extensões. */
  readonly s: number;
  readonly textEnv: TextEnv;
  readonly dependent: (name: string) => boolean;
  /** A dica de escala por bloco (`blockScaleHints`). */
  readonly hints: ReadonlyMap<string, number>;
  /** Algum ponto saiu de ±DXF_COORD_LIMIT. */
  bad: boolean;
  /** Segmentos de traço convertidos (arquivo, Graphics e desenhos no lugar somados). */
  segments: number;
  /** Segmentos de contorno de preenchimento convertidos. */
  fills: number;
  /** Caracteres de texto convertidos. */
  characters: number;
  /** O peso expandido das instâncias postas. */
  expanded: number;
  readonly graphics: DxfGraphic[];
  readonly weights: number[];
  readonly heights: number[];
  /** A chave (bloco, pintura) de cada Graphic de `graphics`, para desfazer a memória quando a conversão é descartada. */
  readonly ids: string[];
  /** Os Graphics por chave; null = o bloco não deu nada (vazio ou tudo com nota). */
  readonly made: Map<string, GraphicRef | null>;
  /** As chaves (bloco, pintura) que estouraram um orçamento: não se tenta de novo (o que resta só diminui). */
  readonly failed: Set<string>;
  /** Os blocos alcançados: as notas da leitura deles entram uma vez. */
  readonly reached: Set<string>;
  readonly reachedNotes: (readonly DxfNote[])[];
  readonly notes: DxfNote[];
  /** A maior profundidade de referência vista na região em conversão (para a altura de cada Graphic). */
  reach: number;
  /** As entidades de dentro de blocos percorridas (`DXF_BLOCK_WORK_LIMIT`); não volta com a conversão descartada. */
  work: number;
}

interface Ctx {
  readonly run: Run;
  readonly s: number;
  /** O ponto do desenho (Y para cima) que fica na origem do espaço: o canto de cima à esquerda das extensões no arquivo, o ponto base num Graphic. */
  readonly origin: Point;
  /** O desenho (Y para cima) no espaço: a escala, o eixo Y invertido e a origem. */
  readonly space: Matrix;
  /** Os blocos anônimos em volta, em unidades do desenho: leva as coordenadas de quem está sendo desenhado ao desenho do espaço (a identidade fora deles). */
  readonly pre: Matrix;
  /** `space` depois de `pre`: do desenho de quem está sendo desenhado ao espaço. */
  readonly draw: Matrix;
  /** O desvio máximo das curvas em px do espaço (apertado quando o Graphic vai ser ampliado). */
  readonly tolerance: number;
  /** O que o BYBLOCK vale aqui. */
  readonly paint: DxfBlockPaint;
  /** Os nomes (maiúsculos) dos blocos em visita, de fora para dentro. */
  readonly chain: readonly string[];
}

const outOfRange = (v: number): boolean => !(Math.abs(v) <= DXF_COORD_LIMIT);

/** O espaço de um ponto de origem: x' = (x − origem.x) · s e y' = (origem.y − y) · s. */
const spaceOf = (s: number, origin: Point): Matrix => ({ a: s, b: 0, c: 0, d: -s, tx: -origin[0] * s, ty: origin[1] * s });

/** O mesmo contexto com outra matriz de blocos em volta. */
const withPre = (ctx: Ctx, pre: Matrix): Ctx => ({ ...ctx, pre, draw: pre === IDENTITY ? ctx.space : compose(ctx.space, pre) });

/** Um ponto (Y para cima) no espaço, na grade de twips; `ocs` leva do sistema da entidade ao mundo antes (a identidade para as que já estão nele) e `pre`, dos blocos anônimos em volta. */
function toSymbol(ctx: Ctx, x: number, y: number, ocs: Matrix = IDENTITY): Point {
  let [wx, wy] = ocs === IDENTITY ? [x, y] : applyMatrix(ocs, [x, y]);
  if (ctx.pre !== IDENTITY) [wx, wy] = applyMatrix(ctx.pre, [wx, wy]);
  const px = (wx - ctx.origin[0]) * ctx.s;
  const py = (ctx.origin[1] - wy) * ctx.s;
  if (outOfRange(px) || outOfRange(py)) ctx.run.bad = true;
  return quantize([px, py]);
}

/** Os pontos de uma curva já pronta (em px do espaço) também têm de caber em ±DXF_COORD_LIMIT. */
function checkRange(ctx: Ctx, segs: readonly Segment[]): void {
  for (const s of segs) {
    if (outOfRange(s.a[0]) || outOfRange(s.a[1]) || outOfRange(s.b[0]) || outOfRange(s.b[1]) || outOfRange(s.c[0]) || outOfRange(s.c[1])) ctx.run.bad = true;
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
function strokesOf(ctx: Ctx, e: Exclude<DxfEntity, { kind: 'text' | 'mtext' | 'hatch' | 'solid' | 'insert' | 'dimension' | 'leader' }>, budget: number, notes: Notes): Stroked {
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
      const list = ellipseSegments(ctx.draw, e.center, e.major, minor, e.start, sweep, budget - segs.length, ctx.tolerance);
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
      const list = splineSegments(ctx.draw, check.curve, budget - segs.length, ctx.tolerance);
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

/** Os campos de um TEXT (também os de um ATTRIB, que é o mesmo formato). */
type TextFields = Omit<Extract<DxfEntity, { kind: 'text' }>, 'kind'>;

/** A parte linear dos blocos anônimos em volta, no espaço (Y para baixo), depois do `frame` do texto: o texto de dentro de um bloco anônimo gira, escala e espelha com ele. */
function lifted(ctx: Ctx, frame: Matrix): Matrix {
  if (ctx.pre === IDENTITY) return frame;
  const { a, b, c, d } = ctx.pre;
  return compose({ a, b: 0 - b, c: 0 - c, d, tx: 0, ty: 0 }, frame);
}

/** O TEXT como rascunho de campo (alinhamento, Fit e Aligned, giro, largura, inclinação, espelho e a extrusão); null = não entra (vazio ou extrusão nula). */
function convertText(ctx: Ctx, e: TextFields, env: TextEnv, notes: Notes): DxfText | null {
  const style = textStyleOf(env, e.style);
  const base: DxfTextFormat = { font: textFontOf(env, style), height: textHeightOf(e.height, style, env), color: dxfPaint(e, ctx.paint), underline: false, overline: false, strike: false };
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
    frame: lifted(ctx, flat ? IDENTITY : { a: ocs.a, b: 0 - ocs.b, c: 0 - ocs.c, d: ocs.d, tx: 0, ty: 0 }),
  };
}

/** O MTEXT como rascunho de campo (os códigos de formato, a caixa, o anexo, a direção e a entrelinha); null = não entra (nada visível ou extrusão nula). */
function convertMtext(ctx: Ctx, e: Extract<DxfEntity, { kind: 'mtext' }>, env: TextEnv, notes: Notes): DxfText | null {
  const style = textStyleOf(env, e.style);
  const base: DxfTextFormat = { font: textFontOf(env, style), height: textHeightOf(e.height, style, env), color: dxfPaint(e, ctx.paint), underline: false, overline: false, strike: false };
  const alpha = e.transparency !== undefined ? { transparency: e.transparency } : {};
  // Dentro de um bloco o `\C0` é a cor BYBLOCK, a do INSERT; no arquivo ele segue valendo a cor da entidade.
  const blockColor = ctx.chain.length > 0 ? dxfPaint({ color: 0, ...alpha }, ctx.paint) : undefined;
  const parsed = mtextRuns(e.text, base, env.codepage, (aci) => dxfPaint({ color: aci, ...alpha }, ctx.paint), blockColor);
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
    frame: lifted(ctx, frame),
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
      return ellipseSegments(m, e.center, e.major, minor, param(from), sweep, budget, ctx.tolerance) ?? 'budget';
    }
    case 'spline': {
      const check = splineCurve(e.spline);
      if (!check.ok) return 'bad';
      return splineSegments(m, check.curve, budget, ctx.tolerance) ?? 'budget';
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
  for (const list of lists) {
    for (const note of list) {
      const key = `${note.kind}|${note.type}`;
      const i = at.get(key);
      if (i === undefined) {
        at.set(key, out.length);
        out.push(note);
        continue;
      }
      const was = out[i]!;
      out[i] = { ...was, count: was.count + note.count } as DxfNote;
    }
  }
  return out;
}

/** As linhas do Output de uma leitura que deu certo: uma por nota e, por último, a das extensões inválidas ou "Nothing to draw." quando for o caso. */
export function dxfOutputLines(label: string, drawing: DxfDrawing): string[] {
  const lines = drawing.notes.map((n) => `${label}: ${dxfNoteText(n)}`);
  if (!drawing.extents) lines.push(`${label}: Nothing was placed: the header has no usable drawing extents ($EXTMIN and $EXTMAX).`);
  else if (drawing.shape.edges.length === 0 && drawing.items.length === 0) lines.push(`${label}: Nothing to draw.`);
  return lines;
}

// ---- A conversão: o arquivo, os Graphics dos blocos e o desenho no lugar ----

const noteOf = (run: Run, kind: DxfNote['kind'], type: string): void => {
  run.notes.push({ kind, type, count: 1 } as DxfNote);
};

/** O nome de um bloco como a leitura o guarda (sem espaços nas pontas, maiúsculo). */
const keyOf = (name: string): string => name.trim().toUpperCase();

/** Os traços e os preenchimentos já juntos, cortados nos cruzamentos e fundidos como o desenho à mão (o mesmo traço duas vezes vira um); `Over('crossings')` quando passa dos limites de cruzamento. */
function finishShape(content: Content): Shape {
  const { edges, segs, layers, fillSegs } = content;
  const all = [...segs, ...fillSegs];
  if (crossingPairsExceed(all, DXF_CROSSING_LIMIT)) throw new Over('crossings');
  if (fillSegs.length > 0) {
    // Os traços que cruzam os preenchimentos e os preenchimentos que se cruzam custam muito mais que traços soltos: limites à parte, antes da região e da fusão.
    const strokeCount = segs.length;
    const withFill = (a: number, b: number): boolean => a >= strokeCount || b >= strokeCount;
    if (touchingPairs(all, DXF_FILL_BOX_PAIR_LIMIT, withFill) > DXF_FILL_BOX_PAIR_LIMIT) throw new Over('crossings');
    if (touchingPairs(all, DXF_FILL_CROSSING_LIMIT, withFill, true, false) > DXF_FILL_CROSSING_LIMIT) throw new Over('crossings');
    const groups = layers.reduce((n, l) => n + l.groups.length, 0);
    if ((fillSegs.length + 2 * touchingPairs(fillSegs, DXF_FILL_CROSSING_LIMIT, undefined, true, false)) * groups > DXF_FILL_WORK_LIMIT) throw new Over('crossings');
  }
  // Os preenchimentos por baixo (a região de todos juntos, a de depois por cima) e os traços por cima.
  const region = layers.length === 0 ? emptyShape() : layeredRegionsOfLoops(layers);
  return edges.length === 0 && layers.length > 0 ? region : mergeShapes(region, edges.length === 0 ? emptyShape() : splitSelfCrossings({ edges }));
}

const pushText = (content: Content, text: DxfText): void => {
  content.texts.push(text);
  content.items.push({ kind: 'text', index: content.texts.length - 1 });
};

/** Gasta `n` caracteres de texto do orçamento do arquivo todo; passou, `Over('characters')`. */
function spendCharacters(run: Run, n: number): void {
  run.characters += n;
  if (run.characters > DXF_TEXT_CHARACTER_LIMIT) throw new Over('characters');
}

/** Um TEXT ou MTEXT do conteúdo. */
function addText(ctx: Ctx, e: Extract<DxfEntity, { kind: 'text' | 'mtext' }>, content: Content): void {
  const { run } = ctx;
  spendCharacters(run, e.text.length);
  const placed = e.kind === 'text' ? convertText(ctx, e, run.textEnv, run.notes) : convertMtext(ctx, e, run.textEnv, run.notes);
  if (placed) pushText(content, placed);
}

/** Um HATCH sólido ou SOLID do conteúdo: o contorno entra na região de preenchimento, ou vira nota (ilegível, além do orçamento de contornos). */
function addFill(ctx: Ctx, e: Extract<DxfEntity, { kind: 'hatch' | 'solid' }>, content: Content): void {
  const { run } = ctx;
  const type = e.kind === 'hatch' ? 'HATCH' : 'SOLID';
  const ocs = ocsMatrix(e.normal, e.elevation);
  if (!ocs) {
    noteOf(run, 'invalid', type);
    return;
  }
  const left = DXF_FILL_SEGMENT_LIMIT - run.fills;
  let loops: Segment[][] | 'bad' | 'budget';
  if (e.kind === 'hatch') loops = hatchLoops(ctx, e, ocs, left);
  else {
    // Os cantos na ordem do formato (1, 2, 4, 3); sem o quarto, o terceiro vale por ele e o laço é um triângulo.
    const points = [0, 1, 3, 2].map((i) => toSymbol(ctx, e.corners[i]![0], e.corners[i]![1], ocs));
    const ring = points.map((p, i) => lineSeg(p, points[(i + 1) % 4]!)).filter((seg) => !degenerate(seg));
    loops = ring.length < 2 ? [] : ring.length > left ? 'budget' : [ring];
  }
  if (loops === 'bad') noteOf(run, 'hatchBoundary', 'HATCH');
  else if (loops === 'budget') noteOf(run, 'fillBudget', 'FILL');
  else if (loops.length > 0) {
    const fill: Fill = { color: dxfPaint(e, ctx.paint) };
    content.layers.push({ groups: loops.map((l) => [l]), inside: e.kind === 'hatch' ? hatchInside(e.style) : (w) => w[0] !== 0, fill });
    for (const l of loops) {
      content.fillSegs.push(...l);
      run.fills += l.length;
    }
  }
}

/** Põe os segmentos de um traço (sem os de comprimento zero na grade) no conteúdo, gastando o orçamento de segmentos do arquivo todo; passou, `Over('segments')`. */
function addStroke(ctx: Ctx, segs: readonly Segment[], stroke: Stroke, content: Content): void {
  const { run } = ctx;
  for (const seg of segs) {
    // Segmento de comprimento zero (depois da grade de twips) não desenha.
    if (degenerate(seg)) continue;
    content.segs.push(seg);
    content.edges.push({ seg, left: null, right: null, stroke });
    if (++run.segments > DXF_SEGMENT_LIMIT) throw new Over('segments');
  }
}

/** Uma entidade de traço do conteúdo (LINE, ARC, CIRCLE, POLYLINE, LWPOLYLINE, ELLIPSE, SPLINE). */
function addStrokes(ctx: Ctx, e: Parameters<typeof strokesOf>[1], content: Content): void {
  const { run } = ctx;
  const stroked = strokesOf(ctx, e, DXF_SEGMENT_LIMIT - run.segments, run.notes);
  if (!stroked) throw new Over('segments');
  addStroke(ctx, stroked.segs, { color: dxfPaint(e, ctx.paint), thickness: stroked.thickness }, content);
}

/** O LEADER: o caminho (retas, ou a spline por ajuste) como traço fino e, com seta, a seta cheia como preenchimento, na cor dele. */
function convertLeader(ctx: Ctx, e: LeaderEntity, content: Content): void {
  const { run } = ctx;
  if (!ocsMatrix(e.normal, 0) || e.vertices.length < 2) {
    noteOf(run, 'invalid', 'LEADER');
    return;
  }
  const style: DxfDimStyle = run.parsed.dimStyles.get(keyOf(e.dimstyle)) ?? run.parsed.dimDefaults;
  const geometry = leaderGeometry(e, style.arrowSize * (style.scale === 0 ? 1 : style.scale));
  if (!geometry) return;
  const { path, arrow } = geometry;
  let segs: Segment[];
  if (geometry.spline) {
    const [first, second, last, before] = [path[0]!, path[1]!, path[path.length - 1]!, path[path.length - 2]!];
    const check = splineCurve({
      degree: 3,
      closed: false,
      periodic: false,
      rational: false,
      knots: [],
      weights: [],
      controls: [],
      fit: path,
      startTangent: [second[0] - first[0], second[1] - first[1]],
      endTangent: [last[0] - before[0], last[1] - before[1]],
    });
    if (!check.ok) {
      noteOf(run, 'invalid', 'LEADER');
      return;
    }
    const list = splineSegments(ctx.draw, check.curve, DXF_SEGMENT_LIMIT - run.segments, ctx.tolerance);
    if (!list) throw new Over('segments');
    segs = list;
  } else {
    segs = [];
    for (let i = 0; i + 1 < path.length; i++) segs.push(lineSeg(toSymbol(ctx, path[i]![0], path[i]![1]), toSymbol(ctx, path[i + 1]![0], path[i + 1]![1])));
  }
  checkRange(ctx, segs);
  const color = dxfPaint(e, ctx.paint);
  addStroke(ctx, segs, { color, thickness: HAIRLINE_THICKNESS }, content);
  if (!arrow) return;
  const points = arrow.map((p) => toSymbol(ctx, p[0], p[1]));
  const ring = points.map((p, i) => lineSeg(p, points[(i + 1) % 3]!)).filter((seg) => !degenerate(seg));
  if (ring.length < 2) return;
  if (ring.length > DXF_FILL_SEGMENT_LIMIT - run.fills) {
    noteOf(run, 'fillBudget', 'FILL');
    return;
  }
  content.layers.push({ groups: [[ring]], inside: (w) => w[0] !== 0, fill: { color } });
  content.fillSegs.push(...ring);
  run.fills += ring.length;
}

/** Quanto do que muda numa conversão que pode ser descartada: os orçamentos, as notas, os Graphics e o conteúdo. */
interface Snapshot {
  readonly segments: number;
  readonly fills: number;
  readonly characters: number;
  readonly expanded: number;
  readonly notes: number;
  readonly graphics: number;
  readonly lengths: readonly number[] | null;
}

function snapshotOf(run: Run, content: Content | null): Snapshot {
  return {
    segments: run.segments,
    fills: run.fills,
    characters: run.characters,
    expanded: run.expanded,
    notes: run.notes.length,
    graphics: run.graphics.length,
    lengths: content ? [content.edges.length, content.segs.length, content.layers.length, content.fillSegs.length, content.texts.length, content.items.length] : null,
  };
}

/** Desfaz a conversão que estourou um orçamento: o que ela gastou, as notas, os Graphics que nasceram nela (e a memória deles) e o conteúdo que ela pôs. */
function rollback(run: Run, snap: Snapshot, content: Content | null): void {
  run.segments = snap.segments;
  run.fills = snap.fills;
  run.characters = snap.characters;
  run.expanded = snap.expanded;
  run.notes.length = snap.notes;
  for (let i = run.graphics.length - 1; i >= snap.graphics; i--) run.made.delete(run.ids[i]!);
  run.graphics.length = run.weights.length = run.heights.length = run.ids.length = snap.graphics;
  if (content && snap.lengths) {
    const [edges, segs, layers, fillSegs, texts, items] = snap.lengths as [number, number, number, number, number, number];
    content.edges.length = edges;
    content.segs.length = segs;
    content.layers.length = layers;
    content.fillSegs.length = fillSegs;
    content.texts.length = texts;
    content.items.length = items;
  }
}

/** O bloco foi alcançado: as notas da leitura dele entram no Output, uma vez. */
function markReached(run: Run, key: string, block: DxfBlock): void {
  if (run.reached.has(key)) return;
  run.reached.add(key);
  run.reachedNotes.push(block.notes);
}

/** Uma referência a `key` pode entrar? Ciclo (o bloco já está na cadeia) e profundidade (mais níveis que o documento aceita) viram nota e a referência não entra. */
function canEnter(ctx: Ctx, key: string, type: string): boolean {
  if (ctx.chain.includes(key)) {
    noteOf(ctx.run, 'blockCycle', type);
    return false;
  }
  if (ctx.chain.length + 1 > DXF_BLOCK_NESTING_LIMIT) {
    noteOf(ctx.run, 'blockDepth', type);
    return false;
  }
  return true;
}

/** O índice da pintura de um bloco nomeado e a chave do Graphic dele: o bloco que depende da pintura de fora ganha um Graphic por pintura recebida, o que não depende, um só. */
const graphicId = (run: Run, key: string, passed: DxfBlockPaint): string => `${key}\u0000${run.dependent(key) ? dxfPaintKey(passed) : ''}`;

/** O peso expandido de um Graphic: a forma 1 a cada DXF_EDGES_PER_WEIGHT arestas (o que o grupo paga por instância cresce com as arestas), cada texto 1 e cada instância o peso do Graphic dela; satura em DXF_EXPANDED_LIMIT. */
function weightOf(run: Run, shape: Shape, items: readonly DxfItem[]): number {
  let weight = Math.ceil(shape.edges.length / DXF_EDGES_PER_WEIGHT);
  for (const item of items) weight += item.kind === 'instance' ? run.weights[item.graphic]! : 1;
  return Math.min(weight, DXF_EXPANDED_LIMIT);
}

/**
 * O Graphic de um bloco nomeado para a pintura que chega: o que já está pronto, ou o convertido agora no espaço do bloco (o ponto base no registro), com a tolerância das curvas apertada pela maior
 * escala em que ele é usado. null = o bloco não deu nada (vazio ou tudo com nota); `'over'` = estourou um orçamento (a conversão é descartada) ou estourou antes e não se tenta de novo.
 */
function graphicFor(ctx: Ctx, key: string, block: DxfBlock, passed: DxfBlockPaint): GraphicRef | null | 'over' {
  const { run } = ctx;
  const id = graphicId(run, key, passed);
  if (run.made.has(id)) return run.made.get(id)!;
  if (run.failed.has(id)) return 'over';
  const snap = snapshotOf(run, null);
  const depth = ctx.chain.length + 1;
  const outerReach = run.reach;
  run.reach = depth;
  markReached(run, key, block);
  const space = spaceOf(run.s, block.base);
  const inner: Ctx = {
    run,
    s: run.s,
    origin: block.base,
    space,
    pre: IDENTITY,
    draw: space,
    tolerance: DXF_CURVE_TOLERANCE_PX / 2 ** (run.hints.get(key) ?? 0),
    paint: run.dependent(key) ? passed : DXF_TOP_PAINT,
    chain: [...ctx.chain, key],
  };
  const content = newContent();
  let shape: Shape;
  try {
    convertEntities(inner, block.entities, content);
    if (run.bad) throw new Over('coordinates');
    shape = finishShape(content);
  } catch (error) {
    if (!(error instanceof Over) || error.kind === 'coordinates') throw error;
    rollback(run, snap, null);
    run.reach = outerReach;
    run.failed.add(id);
    return 'over';
  }
  const height = run.reach - depth;
  run.reach = Math.max(outerReach, run.reach);
  if (shape.edges.length === 0 && content.items.length === 0) {
    run.made.set(id, null);
    return null;
  }
  const weight = weightOf(run, shape, content.items);
  const index = run.graphics.push({ name: dxfBlockName(block.name), shape, texts: content.texts, items: content.items }) - 1;
  run.weights.push(weight);
  run.heights.push(height);
  run.ids.push(id);
  const made: GraphicRef = { index, weight, height };
  run.made.set(id, made);
  return made;
}

/**
 * Desenha o bloco no lugar, no conteúdo de quem o chama, com `pre` (a matriz do bloco ao desenho de quem o chama) e a pintura `passed`: as arestas entram na mesma fusão e os textos e as instâncias de dentro
 * nos itens. 'drawn' = pôs algo; 'empty' = não pôs nada; 'failed' = estourou um orçamento, o que ele pôs foi descartado e a nota `blockLimit` saiu.
 */
function drawInPlace(ctx: Ctx, key: string, block: DxfBlock, passed: DxfBlockPaint, pre: Matrix, type: string, content: Content): 'drawn' | 'empty' | 'failed' {
  const { run } = ctx;
  const id = graphicId(run, key, passed);
  if (run.failed.has(id)) {
    noteOf(run, 'blockLimit', type);
    return 'failed';
  }
  const snap = snapshotOf(run, content);
  const depth = ctx.chain.length + 1;
  run.reach = Math.max(run.reach, depth);
  markReached(run, key, block);
  const inner: Ctx = { ...withPre(ctx, pre), paint: passed, chain: [...ctx.chain, key] };
  try {
    convertEntities(inner, block.entities, content);
  } catch (error) {
    if (!(error instanceof Over) || error.kind === 'coordinates') throw error;
    rollback(run, snap, content);
    run.failed.add(id);
    noteOf(run, 'blockLimit', type);
    return 'failed';
  }
  const [edges, , layers, , texts, items] = snap.lengths!;
  return content.edges.length > edges! || content.layers.length > layers! || content.texts.length > texts! || content.items.length > items! ? 'drawn' : 'empty';
}

/**
 * As células de um INSERT, uma por vez: uma (o deslocamento nulo) ou as do MINSERT, no máximo DXF_EXPANDED_LIMIT (se quem as consome ainda pede depois disso, o resto não entra, com a nota `blockLimit`).
 * Quem para antes (o orçamento acabou, o bloco não desenha nada) não paga pelas outras: milhares de MINSERT enormes não alocam uma grade de 100 mil pontos cada.
 */
function* cellsOf(ctx: Ctx, e: InsertEntity): Generator<Point | null, void> {
  if (e.columns <= 1 && e.rows <= 1) {
    yield null;
    return;
  }
  let count = 0;
  for (const cell of minsertCells(e, DXF_EXPANDED_LIMIT + 1)) {
    if (++count > DXF_EXPANDED_LIMIT) {
      noteOf(ctx.run, 'blockLimit', 'INSERT');
      return;
    }
    yield cell;
  }
}

/** Os ATTRIB visíveis de uma célula do INSERT como textos, depois da instância: as coordenadas deles já são as do desenho, deslocadas pela célula, e o BYBLOCK deles toma a pintura do INSERT. */
function addAttribs(ctx: Ctx, e: InsertEntity, cell: Point | null, passed: DxfBlockPaint, content: Content): void {
  const { run } = ctx;
  const actx: Ctx = { ...withPre(ctx, cell ? compose(ctx.pre, translation(cell[0], cell[1])) : ctx.pre), paint: passed };
  for (const attrib of e.attribs) {
    if (attrib.invisible) continue;
    spendCharacters(run, Math.max(1, attrib.text.length));
    const placed = convertText(actx, attrib, run.textEnv, run.notes);
    if (!placed) continue;
    if (attrib.multiline) noteOf(run, 'attribMultiline', 'ATTRIB');
    pushText(content, placed);
  }
}

/** O INSERT: o bloco nomeado vira uma instância do Graphic dele (uma por célula do MINSERT), o anônimo é desenhado no lugar; depois de cada um, os ATTRIB. */
function convertInsert(ctx: Ctx, e: InsertEntity, content: Content): void {
  const { run } = ctx;
  const key = keyOf(e.block);
  const block = run.parsed.blocks.get(key);
  if (!block) {
    noteOf(run, 'insertMissing', 'INSERT');
    return;
  }
  if (block.xref) {
    noteOf(run, 'xref', 'INSERT');
    return;
  }
  const w = insertMatrix(e, block.base);
  if (!w.ok) {
    noteOf(run, w.reason === 'scale' ? 'insertScale' : 'invalid', 'INSERT');
    return;
  }
  if (!canEnter(ctx, key, 'INSERT')) return;
  const passed = dxfBlockPaint(e, ctx.paint);
  const wholeLinear = compose(ctx.pre, w.matrix);
  if (![wholeLinear.a, wholeLinear.b, wholeLinear.c, wholeLinear.d].every(Number.isFinite)) {
    noteOf(run, 'insertRange', 'INSERT');
    return;
  }

  // O ATTRIB invisível não desenha: sem um visível, o bloco que não desenha nada não desenha nada em nenhuma célula.
  const visibleAttribs = e.attribs.some((attrib) => !attrib.invisible);
  if (isAnonymousBlock(block.name)) {
    for (const cell of cellsOf(ctx, e)) {
      const placed = cell ? compose(ctx.pre, compose(translation(cell[0], cell[1]), w.matrix)) : wholeLinear;
      const status = drawInPlace(ctx, key, block, passed, placed, 'INSERT', content);
      if (status === 'failed') break;
      if (status === 'empty' && !visibleAttribs) break;
      addAttribs(ctx, e, cell, passed, content);
    }
    return;
  }

  const made = graphicFor(ctx, key, block, passed);
  if (made === 'over') {
    noteOf(run, 'blockLimit', 'INSERT');
    return;
  }
  if (made && ctx.chain.length + 1 + made.height > DXF_BLOCK_NESTING_LIMIT) {
    noteOf(run, 'blockDepth', 'INSERT');
    return;
  }
  if (made) run.reach = Math.max(run.reach, ctx.chain.length + 1 + made.height);
  else if (!visibleAttribs) return;
  // Do espaço do Graphic (o ponto base na origem) ao do bloco, ao desenho de quem contém, e daí ao espaço dele.
  const back: Matrix = { a: 1 / run.s, b: 0, c: 0, d: -1 / run.s, tx: block.base[0], ty: block.base[1] };
  const instanceOf = (cell: Point | null): Matrix => gridMatrix(compose(ctx.space, compose(ctx.pre, compose(cell ? compose(translation(cell[0], cell[1]), w.matrix) : w.matrix, back))));
  let index = 0;
  for (const cell of cellsOf(ctx, e)) {
    const matrix = instanceOf(cell);
    // A parte linear da matriz é a mesma em todas as células: a da primeira diz se cabe na grade (o deslocamento de cada instância é conferido abaixo).
    if (index++ === 0 && ![matrix.a, matrix.b, matrix.c, matrix.d].every((v) => Number.isFinite(v) && Math.abs(v) < 32768)) {
      noteOf(run, 'insertRange', 'INSERT');
      return;
    }
    if (made) {
      if (run.expanded + made.weight > DXF_EXPANDED_LIMIT) {
        noteOf(run, 'blockLimit', 'INSERT');
        return;
      }
      run.expanded += made.weight;
      if (outOfRange(matrix.tx) || outOfRange(matrix.ty)) run.bad = true;
      content.items.push({ kind: 'instance', graphic: made.index, matrix });
    }
    addAttribs(ctx, e, cell, passed, content);
  }
}

/** A cota (DIMENSION, ARC_DIMENSION, LARGE_RADIAL_DIMENSION): o bloco anônimo dela desenhado no lugar, deslocado pelo `12`/`22`. */
function convertDimension(ctx: Ctx, e: Extract<DxfEntity, { kind: 'dimension' }>, content: Content): void {
  const { run } = ctx;
  const key = keyOf(e.block);
  const block = run.parsed.blocks.get(key);
  if (!block) {
    noteOf(run, 'insertMissing', e.type);
    return;
  }
  if (block.xref || !canEnter(ctx, key, e.type)) return;
  const [dx, dy] = e.offset;
  const pre = dx === 0 && dy === 0 ? ctx.pre : compose(ctx.pre, translation(dx, dy));
  drawInPlace(ctx, key, block, dxfBlockPaint(e, ctx.paint), pre, e.type, content);
}

/** As entidades de uma lista, na ordem, no conteúdo. */
function convertEntities(ctx: Ctx, list: readonly DxfEntity[], content: Content): void {
  for (const e of list) {
    // Quem percorre um bloco paga por entidade (o arquivo em si já é limitado pelo número de entidades lidas); estourou, a referência de quem está dentro é a que não entra.
    if (ctx.chain.length > 0 && ++ctx.run.work > DXF_BLOCK_WORK_LIMIT) throw new Over('segments');
    switch (e.kind) {
      case 'text':
      case 'mtext':
        addText(ctx, e, content);
        break;
      case 'hatch':
      case 'solid':
        addFill(ctx, e, content);
        break;
      case 'insert':
        convertInsert(ctx, e, content);
        break;
      case 'dimension':
        convertDimension(ctx, e, content);
        break;
      case 'leader':
        convertLeader(ctx, e, content);
        break;
      default:
        addStrokes(ctx, e, content);
    }
  }
}

/** O texto de um DXF como desenho. Ver o cabeçalho do arquivo. */
export function readDxf(text: string): DxfRead {
  const parsed = parseDxf(text);
  if (!parsed.ok) return parsed;
  const p = parsed.parsed;
  const { extents } = p;
  if (!extents) return { ok: true, drawing: { extents: false, shape: emptyShape(), texts: [], items: [], graphics: [], notes: p.notes } };
  const s = DXF_DRAWING_SIZE / Math.max(extents.maxX - extents.minX, extents.maxY - extents.minY);
  const origin: Point = [extents.minX, extents.maxY];
  const space = spaceOf(s, origin);
  const run: Run = {
    parsed: p,
    s,
    textEnv: { styles: p.styles, textSize: p.textSize, codepage: p.codepage, fonts: new Map() },
    dependent: blockPaintDependence(p.blocks),
    hints: blockScaleHints(p.blocks, p.entities),
    bad: false,
    segments: 0,
    fills: 0,
    characters: 0,
    expanded: 0,
    graphics: [],
    weights: [],
    heights: [],
    ids: [],
    made: new Map(),
    failed: new Set(),
    reached: new Set(),
    reachedNotes: [],
    notes: [],
    reach: 0,
    work: 0,
  };
  const ctx: Ctx = { run, s, origin, space, pre: IDENTITY, draw: space, tolerance: DXF_CURVE_TOLERANCE_PX, paint: DXF_TOP_PAINT, chain: [] };
  const content = newContent();
  let shape: Shape;
  try {
    convertEntities(ctx, p.entities, content);
    if (run.bad) return { ok: false, failure: { kind: 'coordinates' } };
    shape = finishShape(content);
  } catch (error) {
    if (error instanceof Over) return { ok: false, failure: { kind: error.kind } };
    throw error;
  }
  const notes = mergeDxfNotes([p.notes, ...run.reachedNotes, run.notes]);
  return { ok: true, drawing: { extents: true, shape, texts: content.texts, items: content.items, graphics: run.graphics, notes } };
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
