// A geometria do SVG: comprimentos e unidades, viewBox e preserveAspectRatio, transform, dados do path, arcos e cúbicas em quadráticas na grade de
// twips, as formas básicas e a forma de um elemento (preenchimento por regionOfLoops, traço por splitSelfCrossings + mergeShapes). Puro: sem DOM, sem estado.
// Regra, tolerâncias e diferenças contra o Chromium
import { applyMatrix, compose, IDENTITY, rotateAbout, type Matrix } from '../affine';
import { cubicPoint, cubicToSegments, REFIT_TOLERANCE_PX, subCubic, type Cubic } from '../cubic';
import { curveSeg, lineSeg, quantize, samePoint, type Box, type Point, type Segment } from '../geometry';
import { regionOfLoops, splitSelfCrossings } from '../planar';
import { emptyShape, mergeShapes, type Edge, type Fill, type Shape, type Stroke } from '../shape';
import { attributeOf, type XmlElement } from '../xml';

/** Desvio máximo, em px do documento, entre a curva do arquivo e as quadráticas (o mesmo da Pen). */
export const SVG_CURVE_TOLERANCE_PX = REFIT_TOLERANCE_PX;
/** A tolerância mais o arredondamento das pontas e controles para o twip (meia diagonal de um twip, 0,0354 px), para cima. */
export const SVG_CURVE_MAX_ERROR_PX = 0.14;
/** A bisseção da cúbica: até 2^8 partes (a cúbica grande não cabe na tolerância com 16). */
const CUBIC_MAX_DEPTH = 8;
/** Teto de partes de um arco (o erro de um arco de raio 100000 px cabe em dezenas; o teto só barra o que não é finito). */
const ARC_MAX_PARTS = 2048;

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

// ---- Números e comprimentos ----

// A mesma forma do número de LENGTH (o porquê está lá).
const NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const isWsp = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r';

/** O número que começa em `at`; null se não há. */
function scanNumber(text: string, at: number): { readonly value: number; readonly end: number } | null {
  NUMBER.lastIndex = at;
  const m = NUMBER.exec(text);
  return m ? { value: Number(m[0]), end: at + m[0].length } : null;
}
/** Pula espaços e, no máximo, uma vírgula (o "comma-wsp" da norma). */
function skipSeparator(text: string, at: number): number {
  while (isWsp(text[at])) at++;
  if (text[at] === ',') {
    at++;
    while (isWsp(text[at])) at++;
  }
  return at;
}
function skipSpaces(text: string, at: number): number {
  while (isWsp(text[at])) at++;
  return at;
}

/** Os números de uma lista ("1 2,3"); `error` se sobra algo que não é número, e os que vieram antes ficam. */
function numberList(text: string): { readonly values: number[]; readonly error: boolean } {
  const values: number[] = [];
  let at = skipSpaces(text, 0);
  while (at < text.length) {
    const num = scanNumber(text, at);
    if (!num) return { values, error: true };
    values.push(num.value);
    at = skipSeparator(text, num.end);
  }
  return { values, error: false };
}

/** Pixels de cada unidade absoluta; `em` e `ex` valem 16 e 8 quando quem lê não passa o `font-size` (só o texto o passa). */
const UNIT_PX: Readonly<Record<string, number>> = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
// O ponto decimal vem junto da parte fracionária (\d+(?:\.\d*)?, não \d+\.?\d*): com dois quantificadores de dígito seguidos, um comprimento que falha depois ("1111…1x") é tentado
// de todas as divisões entre eles, e o tempo cresce com o quadrado do tamanho.
const LENGTH = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(px|pt|pc|mm|cm|in|em|ex|%)?\s*$/i;

/** Um comprimento já lido, sem viewport: em px (unidade absoluta ou número puro) ou a porcentagem crua (`percent`, o todo depende do viewport de quem usa). */
export interface ReadLength {
  readonly value: number;
  readonly percent: boolean;
}

/**
 * Lê o texto de um comprimento uma vez (`px`, `pt`, `pc`, `mm`, `cm`, `in`, `em`, `ex`, `%` ou número puro). null = ausente ou inválido (outra unidade também é inválida).
 * `em` (padrão 16) é o `font-size` do elemento e o `ex` é a metade dele.
 */
export function readLength(text: string | undefined, em = 16): ReadLength | null {
  if (text === undefined) return null;
  const m = LENGTH.exec(text);
  if (!m) return null;
  const value = Number(m[1]);
  const unit = m[2]?.toLowerCase();
  if (unit === undefined) return { value, percent: false };
  if (unit === '%') return { value, percent: true };
  return { value: value * (unit === 'em' ? em : unit === 'ex' ? em / 2 : UNIT_PX[unit]!), percent: false };
}

/** O comprimento lido em px: a `%` é do viewport (a largura para `x`, a altura para `y`, √((w² + h²)/2) para os raios e a largura do traço). */
export function resolveLength(length: ReadLength, axis: 'x' | 'y' | 'other', viewport: Viewport): number {
  if (!length.percent) return length.value;
  const whole = axis === 'x' ? viewport.width : axis === 'y' ? viewport.height : Math.sqrt((viewport.width ** 2 + viewport.height ** 2) / 2);
  return (length.value * whole) / 100;
}

/** Um comprimento em px a partir do texto (`readLength` e `resolveLength`); null = ausente ou inválido. */
export function parseLength(text: string | undefined, axis: 'x' | 'y' | 'other', viewport: Viewport, em?: number): number | null {
  const length = readLength(text, em);
  return length === null ? null : resolveLength(length, axis, viewport);
}

// ---- transform e viewBox ----

/** O número de argumentos que cada função de `transform` aceita. */
const TRANSFORM_ARGS: Readonly<Record<string, readonly number[]>> = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] };

/** O atributo `transform`: `matrix`, `translate`, `scale`, `rotate(a [cx cy])`, `skewX` e `skewY`; a primeira da lista é a de fora. null = lista inválida (quem lê a ignora inteira). */
export function parseTransform(text: string): Matrix | null {
  let m: Matrix = IDENTITY;
  let at = skipSpaces(text, 0);
  while (at < text.length) {
    const name = /^[A-Za-z]+/.exec(text.slice(at, at + 12))?.[0];
    const counts = name !== undefined && Object.hasOwn(TRANSFORM_ARGS, name) ? TRANSFORM_ARGS[name] : undefined;
    if (!name || !counts) return null;
    at = skipSpaces(text, at + name.length);
    if (text[at] !== '(') return null;
    at = skipSpaces(text, at + 1);
    const args: number[] = [];
    while (text[at] !== ')') {
      const num = scanNumber(text, at);
      if (!num) return null;
      args.push(num.value);
      at = skipSeparator(text, num.end);
    }
    at = skipSeparator(text, at + 1);
    if (!counts.includes(args.length)) return null;
    const [p, q, r, s, t, u] = args as [number, number, number, number, number, number];
    let next: Matrix;
    if (name === 'matrix') next = { a: p, b: q, c: r, d: s, tx: t, ty: u };
    else if (name === 'translate') next = { ...IDENTITY, tx: p, ty: args.length > 1 ? q : 0 };
    else if (name === 'scale') next = { ...IDENTITY, a: p, d: args.length > 1 ? q : p };
    else if (name === 'rotate') next = rotateAbout(args.length === 3 ? [q, r] : [0, 0], p);
    else if (name === 'skewX') next = { ...IDENTITY, c: Math.tan((p * Math.PI) / 180) };
    else next = { ...IDENTITY, b: Math.tan((p * Math.PI) / 180) };
    m = compose(m, next);
  }
  return m;
}

const ALIGN: Readonly<Record<string, readonly [number, number]>> = {
  xMinYMin: [0, 0],
  xMidYMin: [0.5, 0],
  xMaxYMin: [1, 0],
  xMinYMid: [0, 0.5],
  xMidYMid: [0.5, 0.5],
  xMaxYMid: [1, 0.5],
  xMinYMax: [0, 1],
  xMidYMax: [0.5, 1],
  xMaxYMax: [1, 1],
};

/**
 * A matriz que leva o `viewBox` ao viewport (com `preserveAspectRatio`: `none`, `x{Min,Mid,Max}Y{Min,Mid,Max}`, `meet` por padrão e `slice`), o tamanho do
 * sistema de dentro (`inner`, o do viewBox) e se o conteúdo passaria do viewport (`slice` com proporções diferentes: o Flush não recorta). `viewBox` ausente,
 * inválido ou de largura ou altura negativa é ignorado (identidade, `inner` = viewport); de largura ou altura zero desliga o desenho (null).
 */
export function viewBoxMatrix(viewBox: string | undefined, preserve: string | undefined, viewport: Viewport): { readonly matrix: Matrix; readonly inner: Viewport; readonly clips: boolean } | null {
  const ignored = { matrix: IDENTITY, inner: viewport, clips: false };
  if (viewBox === undefined) return ignored;
  const list = numberList(viewBox);
  if (list.error || list.values.length !== 4) return ignored;
  const [x, y, w, h] = list.values as [number, number, number, number];
  if (w < 0 || h < 0) return ignored;
  if (w === 0 || h === 0) return null;
  const words = (preserve ?? '').trim().split(/\s+/).filter((t) => t !== '');
  if (words[0] === 'defer') words.shift();
  // Valor inválido volta ao padrão (xMidYMid meet).
  const none = words[0] === 'none';
  const align = words[0] !== undefined && Object.hasOwn(ALIGN, words[0]) ? ALIGN[words[0]] : undefined;
  const valid = none || align !== undefined;
  const [ax, ay] = align ?? [0.5, 0.5];
  const slice = valid && !none && words[1] === 'slice';
  const sx = viewport.width / w;
  const sy = viewport.height / h;
  const inner: Viewport = { width: w, height: h };
  if (none && valid) return { matrix: { a: sx, b: 0, c: 0, d: sy, tx: 0 - x * sx, ty: 0 - y * sy }, inner, clips: false };
  const s = slice ? Math.max(sx, sy) : Math.min(sx, sy);
  const matrix: Matrix = { a: s, b: 0, c: 0, d: s, tx: 0 - x * s + (viewport.width - w * s) * ax, ty: 0 - y * s + (viewport.height - h * s) * ay };
  return { matrix, inner, clips: slice && Math.abs(sx - sy) > 1e-9 };
}

// ---- Dados do path ----

/** Um comando do path, já absoluto: H e V viram L, S vira C e T vira Q; todo subcaminho começa em M. */
export type PathCommand = { readonly op: 'M' | 'L' | 'C' | 'Q' | 'A' | 'Z'; readonly args: readonly number[] };

/** Quantos números cada comando leva. */
const PATH_ARGS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/**
 * O atributo `d`: M, L, H, V, C, S, Q, T, A e Z, absolutos ou relativos, com o lineto implícito depois do M, números colados (`1.5.5`, `-1-2`, expoente) e as flags
 * compactas do arco (`a1 1 0 10`). Dados com erro: os comandos até o último válido e `error` (o desenho vai até lá). Um path que não começa em M não desenha.
 */
export function parsePathData(d: string): { readonly commands: readonly PathCommand[]; readonly error: boolean } {
  const commands: PathCommand[] = [];
  const n = d.length;
  let at = skipSpaces(d, 0);
  let [cx, cy, sx, sy] = [0, 0, 0, 0];
  /** A segunda alça do último C ou S e a alça do último Q ou T (para os S e T que as refletem). */
  let lastCubic: Point | null = null;
  let lastQuad: Point | null = null;
  let closed = false;
  const fail = () => ({ commands, error: true });

  while (at < n) {
    const letter = d[at]!;
    const op = letter.toUpperCase();
    if (!(op in PATH_ARGS)) return fail();
    if (commands.length === 0 && op !== 'M') return fail();
    const relative = letter !== op;
    at = skipSpaces(d, at + 1);
    if (op === 'Z') {
      commands.push({ op: 'Z', args: [] });
      [cx, cy] = [sx, sy];
      [lastCubic, lastQuad] = [null, null];
      closed = true;
      continue;
    }
    const count = PATH_ARGS[op]!;
    for (let first = true; ; first = false) {
      // Um grupo de argumentos: o primeiro é obrigatório, os seguintes repetem o comando enquanto vier número.
      if (!first && !(at < n && /[+\-.0-9]/.test(d[at]!))) break;
      const args: number[] = [];
      for (let k = 0; k < count; k++) {
        if (op === 'A' && (k === 3 || k === 4)) {
          const flag = d[at];
          if (flag !== '0' && flag !== '1') return fail();
          args.push(flag === '1' ? 1 : 0);
          at = skipSeparator(d, at + 1);
        } else {
          const num = scanNumber(d, at);
          if (!num) return fail();
          args.push(num.value);
          at = skipSeparator(d, num.end);
        }
      }
      const ox = relative ? cx : 0;
      const oy = relative ? cy : 0;
      // Depois de um Z, o desenho recomeça no início do subcaminho que fechou.
      if (closed && op !== 'M') commands.push({ op: 'M', args: [sx, sy] });
      closed = false;
      if (op === 'M') {
        const [x, y] = [args[0]! + ox, args[1]! + oy];
        // O 1º M de um path relativo conta como absoluto (o ponto de partida é a origem); os pares seguintes do mesmo comando são linetos.
        if (first) {
          commands.push({ op: 'M', args: [x, y] });
          [sx, sy] = [x, y];
        } else commands.push({ op: 'L', args: [x, y] });
        [cx, cy] = [x, y];
        [lastCubic, lastQuad] = [null, null];
      } else if (op === 'L' || op === 'H' || op === 'V') {
        const x = op === 'V' ? cx : args[0]! + ox;
        const y = op === 'H' ? cy : args[op === 'V' ? 0 : 1]! + oy;
        commands.push({ op: 'L', args: [x, y] });
        [cx, cy] = [x, y];
        [lastCubic, lastQuad] = [null, null];
      } else if (op === 'C' || op === 'S') {
        const c1: Point = op === 'C' ? [args[0]! + ox, args[1]! + oy] : lastCubic ? [2 * cx - lastCubic[0], 2 * cy - lastCubic[1]] : [cx, cy];
        const k = op === 'C' ? 2 : 0;
        const [c2, end]: [Point, Point] = [
          [args[k]! + ox, args[k + 1]! + oy],
          [args[k + 2]! + ox, args[k + 3]! + oy],
        ];
        commands.push({ op: 'C', args: [c1[0], c1[1], c2[0], c2[1], end[0], end[1]] });
        [cx, cy] = end;
        [lastCubic, lastQuad] = [c2, null];
      } else if (op === 'Q' || op === 'T') {
        const c1: Point = op === 'Q' ? [args[0]! + ox, args[1]! + oy] : lastQuad ? [2 * cx - lastQuad[0], 2 * cy - lastQuad[1]] : [cx, cy];
        const k = op === 'Q' ? 2 : 0;
        const end: Point = [args[k]! + ox, args[k + 1]! + oy];
        commands.push({ op: 'Q', args: [c1[0], c1[1], end[0], end[1]] });
        [cx, cy] = end;
        [lastCubic, lastQuad] = [null, c1];
      } else {
        const end: Point = [args[5]! + ox, args[6]! + oy];
        commands.push({ op: 'A', args: [args[0]!, args[1]!, args[2]!, args[3]!, args[4]!, end[0], end[1]] });
        [cx, cy] = end;
        [lastCubic, lastQuad] = [null, null];
      }
    }
  }
  return { commands, error: false };
}

// ---- Curvas na grade de twips ----

/** O ponto levado por `ctm` e arredondado para o twip (sem o -0, que o toEqual distingue). */
function snap(ctm: Matrix, p: Point): Point {
  const q = quantize(applyMatrix(ctm, p));
  return [q[0] + 0, q[1] + 0];
}
const cross = (a: Point, c: Point, b: Point): number => (c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0]);

/** A quadrática, ou uma reta se o controle está alinhado com as pontas (na grade de twips o produto vetorial é exatamente 0); null se as pontas coincidem. */
function quadSegment(a: Point, c: Point, b: Point): Segment | null {
  if (samePoint(a, b)) return null;
  return Math.abs(cross(a, c, b)) < 1e-6 ? lineSeg(a, b) : curveSeg(a, c, b);
}

/**
 * A cúbica (já no documento, pontas na grade de twips) em quadráticas a até SVG_CURVE_TOLERANCE_PX, mais o arredondamento. A cúbica que volta ao ponto de partida (um laço) é
 * dividida ao meio antes: a bisseção do core descarta a parte inteira quando as duas pontas coincidem.
 */
export function cubicSegments(c: Cubic, tolerance: number = SVG_CURVE_TOLERANCE_PX): Segment[] {
  const parts: Cubic[] = samePoint(c[0], c[3]) ? [subCubic(c, 0, 0.5), subCubic(c, 0.5, 1)] : [c];
  return parts.flatMap((part) => cubicToSegments(part, { tolerance, maxDepth: CUBIC_MAX_DEPTH })).filter((s) => !(s.line && samePoint(s.a, s.b)));
}

/** O arco em torno do centro (norma F.6.5): o centro, os raios já corrigidos, o giro do eixo e o ângulo de partida e a varredura (positiva com `sweep`), no espaço do usuário. */
interface ArcCenter {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly cosP: number;
  readonly sinP: number;
  readonly theta1: number;
  readonly delta: number;
}

/**
 * A conversão de ponta a centro do arco (norma F.6.5), comum à conversão em quadráticas e à caixa justa: `rx` e `ry` positivos e `from` ≠ `to`; os raios pequenos demais
 * crescem por √Λ até o arco caber.
 */
function arcCenter(from: Point, rx: number, ry: number, phiDegrees: number, largeArc: boolean, sweep: boolean, to: Point): ArcCenter {
  const phi = (phiDegrees * Math.PI) / 180;
  const [cosP, sinP] = [Math.cos(phi), Math.sin(phi)];
  const [dx, dy] = [(from[0] - to[0]) / 2, (from[1] - to[1]) / 2];
  const [x1, y1] = [cosP * dx + sinP * dy, -sinP * dx + cosP * dy];
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    const k = Math.sqrt(lambda);
    rx *= k;
    ry *= k;
  }
  const [rx2, ry2] = [rx * rx, ry * ry];
  const den = rx2 * y1 * y1 + ry2 * x1 * x1;
  let coef = den === 0 ? 0 : Math.sqrt(Math.max(0, (rx2 * ry2 - den) / den));
  if (largeArc === sweep) coef = -coef;
  const [cxp, cyp] = [(coef * rx * y1) / ry, (-coef * ry * x1) / rx];
  const [cx, cy] = [cosP * cxp - sinP * cyp + (from[0] + to[0]) / 2, sinP * cxp + cosP * cyp + (from[1] + to[1]) / 2];
  const angle = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const [ux, uy] = [(x1 - cxp) / rx, (y1 - cyp) / ry];
  const theta1 = angle(1, 0, ux, uy);
  let delta = angle(ux, uy, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;
  return { cx, cy, rx, ry, cosP, sinP, theta1, delta };
}

/** O maior valor singular de uma matriz 2×2 [[m11, m12], [m21, m22]]. */
function largestSingular(m11: number, m12: number, m21: number, m22: number): number {
  const sum = m11 * m11 + m12 * m12 + m21 * m21 + m22 * m22;
  const det = m11 * m22 - m12 * m21;
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2);
}

/**
 * O arco do path em quadráticas na grade de twips (a conversão de ponta a centro da norma): raios multiplicados por √Λ quando Λ > 1, `rx` ou `ry` 0 vira reta e
 * pontas iguais somem. O arco é dividido em `n` partes iguais de ângulo, cada uma uma quadrática com o controle no cruzamento das tangentes. Como a quadrática é
 * invariante por transformação afim, o desvio é o do círculo unitário, (cos h + sec h)/2 − 1 com h = |Δθ|/(2n), vezes o maior valor singular σ de CTM × R(φ) × diag(rx, ry):
 * `n` é o menor inteiro com σ × desvio ≤ `tolerance`. `from` e `to` estão no espaço do usuário; `ctm` os leva ao documento.
 */
export function arcSegments(from: Point, rx: number, ry: number, phiDegrees: number, largeArc: boolean, sweep: boolean, to: Point, ctm: Matrix, tolerance: number = SVG_CURVE_TOLERANCE_PX): Segment[] {
  if (from[0] === to[0] && from[1] === to[1]) return [];
  const [a, b] = [snap(ctm, from), snap(ctm, to)];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx === 0 || ry === 0) return samePoint(a, b) ? [] : [lineSeg(a, b)];
  const arc = arcCenter(from, rx, ry, phiDegrees, largeArc, sweep, to);
  const { cx, cy, cosP, sinP, theta1, delta } = arc;
  [rx, ry] = [arc.rx, arc.ry];

  const sigma = largestSingular(ctm.a * cosP * rx + ctm.c * sinP * rx, -ctm.a * sinP * ry + ctm.c * cosP * ry, ctm.b * cosP * rx + ctm.d * sinP * rx, -ctm.b * sinP * ry + ctm.d * cosP * ry);
  let parts = 1;
  while (parts < ARC_MAX_PARTS) {
    const h = Math.abs(delta) / (2 * parts);
    if (h < Math.PI / 2 - 1e-3 && sigma * ((Math.cos(h) + 1 / Math.cos(h)) / 2 - 1) <= tolerance) break;
    parts++;
  }
  /** O ponto da elipse no ângulo t (espaço do usuário), com o raio multiplicado por `scale`. */
  const onEllipse = (t: number, scale = 1): Point => [cx + scale * (cosP * rx * Math.cos(t) - sinP * ry * Math.sin(t)), cy + scale * (sinP * rx * Math.cos(t) + cosP * ry * Math.sin(t))];
  const anchors: Point[] = [a];
  for (let k = 1; k < parts; k++) anchors.push(snap(ctm, onEllipse(theta1 + (delta * k) / parts)));
  anchors.push(b);
  const half = Math.abs(delta) / (2 * parts);
  const out: Segment[] = [];
  for (let k = 0; k < parts; k++) {
    const mid = theta1 + (delta * (k + 0.5)) / parts;
    const seg = quadSegment(anchors[k]!, snap(ctm, onEllipse(mid, 1 / Math.cos(half))), anchors[k + 1]!);
    if (seg) out.push(seg);
  }
  return out;
}

// ---- Subcaminhos ----

/** Um subcaminho já no documento, na grade de twips; `zeroLength` = só desenhou pontos (nenhum segmento). */
export interface SvgSubpath {
  readonly segs: readonly Segment[];
  readonly closed: boolean;
  readonly zeroLength: boolean;
}

/** Os subcaminhos do path no documento (`ctm` aplicada); um M sem nenhum comando de desenho depois não vira subcaminho. */
export function pathSubpaths(commands: readonly PathCommand[], ctm: Matrix): SvgSubpath[] {
  return pathSubpathsWithin(commands, ctm, Infinity).subpaths;
}

/**
 * Os mesmos subcaminhos, com um orçamento de segmentos: a conversão para assim que o total passa de `maxSegments` e devolve `over: true` (os subcaminhos ficam pela metade, e quem
 * lê descarta o elemento). Sem o orçamento a conversão de um `d` hostil (cúbicas e arcos de 100000 px, centenas de segmentos cada) custava dezenas de segundos antes de alguém
 * contar. O que passa do orçamento num comando só é o que ele mesmo gera (no máximo as 2048 partes de um arco).
 */
export function pathSubpathsWithin(commands: readonly PathCommand[], ctm: Matrix, maxSegments: number): { readonly subpaths: SvgSubpath[]; readonly over: boolean } {
  const out: SvgSubpath[] = [];
  let total = 0;
  let segs: Segment[] = [];
  let open = false;
  let drew = false;
  let closed = false;
  let user: Point = [0, 0];
  let userStart: Point = [0, 0];
  let doc: Point = [0, 0];
  let docStart: Point = [0, 0];
  const finish = (): void => {
    if (open && (segs.length > 0 || drew)) out.push({ segs, closed, zeroLength: segs.length === 0 });
    segs = [];
    open = false;
    drew = false;
    closed = false;
  };
  const add = (list: readonly Segment[], end: Point): void => {
    segs.push(...list);
    total += list.length;
    doc = end;
    drew = true;
  };
  for (const { op, args } of commands) {
    if (op === 'M') {
      finish();
      user = userStart = [args[0]!, args[1]!];
      doc = docStart = snap(ctm, user);
      open = true;
    } else if (op === 'Z') {
      if (!samePoint(doc, docStart)) {
        segs.push(lineSeg(doc, docStart));
        total++;
      }
      doc = docStart;
      user = userStart;
      closed = true;
      drew = true;
    } else if (op === 'L') {
      const end = snap(ctm, [args[0]!, args[1]!]);
      add(samePoint(doc, end) ? [] : [lineSeg(doc, end)], end);
      user = [args[0]!, args[1]!];
    } else if (op === 'Q') {
      const [c, end] = [snap(ctm, [args[0]!, args[1]!]), snap(ctm, [args[2]!, args[3]!])];
      const seg = quadSegment(doc, c, end);
      add(seg ? [seg] : [], end);
      user = [args[2]!, args[3]!];
    } else if (op === 'C') {
      const end = snap(ctm, [args[4]!, args[5]!]);
      const [c1, c2] = [applyMatrix(ctm, [args[0]!, args[1]!]), applyMatrix(ctm, [args[2]!, args[3]!])];
      const flat = samePoint(doc, end) && samePoint(doc, c1) && samePoint(doc, c2);
      add(flat ? [] : cubicSegments([doc, c1, c2, end]), end);
      user = [args[4]!, args[5]!];
    } else {
      const to: Point = [args[5]!, args[6]!];
      add(arcSegments(user, args[0]!, args[1]!, args[2]!, args[3] === 1, args[4] === 1, to, ctm), snap(ctm, to));
      user = to;
    }
    if (total > maxSegments) {
      finish();
      return { subpaths: out, over: true };
    }
  }
  finish();
  return { subpaths: out, over: false };
}

// ---- A caixa justa ----

/** As raízes em (0, 1) da derivada de uma cúbica 1D de pontos de controle p0..p3 (a conta estável da quadrática: sem o cancelamento quando o termo de 2º grau é quase 0). */
function cubicExtremes(p0: number, p1: number, p2: number, p3: number): number[] {
  const [a, b, c] = [-p0 + 3 * p1 - 3 * p2 + p3, 2 * (p0 - 2 * p1 + p2), p1 - p0];
  const roots: number[] = [];
  if (a === 0) {
    if (b !== 0) roots.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const q = -(b + (b >= 0 ? Math.sqrt(disc) : -Math.sqrt(disc))) / 2;
      roots.push(q / a);
      if (q !== 0) roots.push(c / q);
    }
  }
  return roots.filter((t) => t > 0 && t < 1);
}

/**
 * A caixa justa do caminho no espaço do usuário, a do `objectBoundingBox` da norma: retas, as pontas; Q e C, as pontas e os extremos; A, as pontas e os extremos da elipse que caem
 * dentro do arco (depois da correção dos raios). O M só conta se o subcaminho desenha algo depois (o M solto no fim não é geometria). null sem nenhum comando de desenho. Não depende da
 * tolerância da conversão em quadráticas, e coordenada que não é finita só dá uma caixa que não é finita (nunca lança nem repete).
 */
export function commandsBox(commands: readonly PathCommand[]): Box | null {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  const include = (x: number, y: number): void => {
    [minX, minY, maxX, maxY] = [Math.min(minX, x), Math.min(minY, y), Math.max(maxX, x), Math.max(maxY, y)];
  };
  let drew = false;
  let cur: Point = [0, 0];
  let sub: Point = [0, 0];
  /** O começo do subcaminho ainda não entrou na caixa (veio um M e nada foi desenhado depois). */
  let pending = false;
  const drawing = (): void => {
    if (pending) include(cur[0], cur[1]);
    pending = false;
    drew = true;
  };
  for (const { op, args } of commands) {
    if (op === 'M') {
      cur = sub = [args[0]!, args[1]!];
      pending = true;
    } else if (op === 'Z') {
      drawing();
      cur = sub;
    } else if (op === 'L') {
      drawing();
      include(args[0]!, args[1]!);
      cur = [args[0]!, args[1]!];
    } else if (op === 'Q') {
      drawing();
      const [p0, p1, p2]: [Point, Point, Point] = [cur, [args[0]!, args[1]!], [args[2]!, args[3]!]];
      include(p2[0], p2[1]);
      for (let axis = 0; axis < 2; axis++) {
        const denominator = p0[axis]! - 2 * p1[axis]! + p2[axis]!;
        const t = denominator === 0 ? -1 : (p0[axis]! - p1[axis]!) / denominator;
        if (t > 0 && t < 1) include(...quadraticPoint(p0, p1, p2, t));
      }
      cur = p2;
    } else if (op === 'C') {
      drawing();
      const c: Cubic = [cur, [args[0]!, args[1]!], [args[2]!, args[3]!], [args[4]!, args[5]!]];
      include(c[3][0], c[3][1]);
      for (let axis = 0; axis < 2; axis++) for (const t of cubicExtremes(c[0][axis]!, c[1][axis]!, c[2][axis]!, c[3][axis]!)) include(...cubicPoint(c, t));
      cur = c[3];
    } else {
      drawing();
      const [from, to]: [Point, Point] = [cur, [args[5]!, args[6]!]];
      include(to[0], to[1]);
      const [rx, ry] = [Math.abs(args[0]!), Math.abs(args[1]!)];
      if (!(from[0] === to[0] && from[1] === to[1]) && rx !== 0 && ry !== 0 && Number.isFinite(rx + ry + args[2]! + from[0] + from[1] + to[0] + to[1])) {
        const arc = arcCenter(from, rx, ry, args[2]!, args[3] === 1, args[4] === 1, to);
        // Os ângulos (na elipse) dos extremos de x e de y, e os opostos: os que a varredura do arco cobre entram.
        const [tx, ty] = [Math.atan2(-arc.sinP * arc.ry, arc.cosP * arc.rx), Math.atan2(arc.cosP * arc.ry, arc.sinP * arc.rx)];
        const sign = arc.delta < 0 ? -1 : 1;
        for (const theta of [tx, tx + Math.PI, ty, ty + Math.PI]) {
          const along = (((theta - arc.theta1) * sign) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
          if (along <= Math.abs(arc.delta)) include(arc.cx + arc.cosP * arc.rx * Math.cos(theta) - arc.sinP * arc.ry * Math.sin(theta), arc.cy + arc.sinP * arc.rx * Math.cos(theta) + arc.cosP * arc.ry * Math.sin(theta));
        }
      }
      cur = to;
    }
  }
  return drew ? { minX, minY, maxX, maxY } : null;
}

const quadraticPoint = (p0: Point, p1: Point, p2: Point, t: number): Point => [(1 - t) * (1 - t) * p0[0] + 2 * t * (1 - t) * p1[0] + t * t * p2[0], (1 - t) * (1 - t) * p0[1] + 2 * t * (1 - t) * p1[1] + t * t * p2[1]];

// ---- Formas básicas ----

const M = (x: number, y: number): PathCommand => ({ op: 'M', args: [x, y] });
const L = (x: number, y: number): PathCommand => ({ op: 'L', args: [x, y] });
const A = (rx: number, ry: number, x: number, y: number): PathCommand => ({ op: 'A', args: [rx, ry, 0, 0, 1, x, y] });
const Z: PathCommand = { op: 'Z', args: [] };

/** O retângulo como o `rect` sem cantos redondos o desenha: M x y, L, L, L, Z no espaço do usuário; o viewport e a região da máscara. */
export function rectCommands(x: number, y: number, width: number, height: number): PathCommand[] {
  return [M(x, y), L(x + width, y), L(x + width, y + height), L(x, y + height), Z];
}

/** `points` de polyline e polygon: os pares até o erro; o número ímpar de coordenadas perde a última. */
function pointsCommands(el: XmlElement, close: boolean): { commands: PathCommand[]; error: boolean } {
  const { values, error } = numberList(attributeOf(el, 'points') ?? '');
  const odd = values.length % 2 === 1;
  const commands: PathCommand[] = [];
  for (let k = 0; k + 1 < values.length; k += 2) commands.push(k === 0 ? M(values[0]!, values[1]!) : L(values[k]!, values[k + 1]!));
  if (close && commands.length > 0) commands.push(Z);
  return { commands, error: error || odd };
}

/**
 * Os comandos de path equivalentes ao elemento (a norma): `path` (o `d`), `rect` (com `rx` e `ry`: um pelo outro e cortados na metade do lado; largura ou altura ≤ 0
 * não desenha), `circle` (r ≤ 0 não desenha), `ellipse` (`rx` ou `ry` ausente vale o outro), `line`, `polyline` (aberto) e `polygon` (fechado). `viewport` resolve as
 * porcentagens. null = o elemento não desenha (tag que não é forma, medida inválida ou `d` ausente).
 */
export function elementCommands(el: XmlElement, viewport: Viewport): { readonly commands: readonly PathCommand[]; readonly error: boolean } | null {
  const len = (name: string, axis: 'x' | 'y' | 'other'): number | null => parseLength(attributeOf(el, name), axis, viewport);
  switch (el.local) {
    case 'path': {
      const d = attributeOf(el, 'd');
      return d === undefined ? null : parsePathData(d);
    }
    case 'rect': {
      const [x, y, w, h] = [len('x', 'x') ?? 0, len('y', 'y') ?? 0, len('width', 'x'), len('height', 'y')];
      if (w === null || h === null || w <= 0 || h <= 0) return null;
      let [rx, ry] = [len('rx', 'x'), len('ry', 'y')];
      if (rx !== null && rx < 0) rx = null;
      if (ry !== null && ry < 0) ry = null;
      const radii: [number, number] = [Math.min(rx ?? ry ?? 0, w / 2), Math.min(ry ?? rx ?? 0, h / 2)];
      const [qx, qy] = radii;
      if (qx === 0 || qy === 0) return { commands: [M(x, y), L(x + w, y), L(x + w, y + h), L(x, y + h), Z], error: false };
      return {
        commands: [M(x + qx, y), L(x + w - qx, y), A(qx, qy, x + w, y + qy), L(x + w, y + h - qy), A(qx, qy, x + w - qx, y + h), L(x + qx, y + h), A(qx, qy, x, y + h - qy), L(x, y + qy), A(qx, qy, x + qx, y), Z],
        error: false,
      };
    }
    case 'circle':
    case 'ellipse': {
      const [cx, cy] = [len('cx', 'x') ?? 0, len('cy', 'y') ?? 0];
      let [rx, ry]: [number | null, number | null] = el.local === 'circle' ? [len('r', 'other'), len('r', 'other')] : [len('rx', 'x'), len('ry', 'y')];
      if (rx !== null && rx < 0) rx = null;
      if (ry !== null && ry < 0) ry = null;
      const [qx, qy] = [rx ?? ry, ry ?? rx];
      if (qx === null || qy === null || qx <= 0 || qy <= 0) return null;
      return { commands: [M(cx + qx, cy), A(qx, qy, cx, cy + qy), A(qx, qy, cx - qx, cy), A(qx, qy, cx, cy - qy), A(qx, qy, cx + qx, cy), Z], error: false };
    }
    case 'line':
      return { commands: [M(len('x1', 'x') ?? 0, len('y1', 'y') ?? 0), L(len('x2', 'x') ?? 0, len('y2', 'y') ?? 0)], error: false };
    case 'polyline':
      return pointsCommands(el, false);
    case 'polygon':
      return pointsCommands(el, true);
    default:
      return null;
  }
}

// ---- A forma de um elemento ----

/** A chave de um segmento sem sentido: o mesmo trecho percorrido nos dois sentidos cai na mesma. */
function undirectedKey(s: Segment): string {
  const [p, q] = s.a[0] < s.b[0] || (s.a[0] === s.b[0] && s.a[1] <= s.b[1]) ? [s.a, s.b] : [s.b, s.a];
  return s.line ? `L${p}|${q}` : `Q${p}|${q}|${s.c}`;
}

/**
 * A forma de um elemento (um Drawing Object): o preenchimento por `regionOfLoops` (cada subcaminho aberto ganha a reta de volta só para o preenchimento; `nonzero` ou
 * `evenodd` sobre o número de voltas) e o traço pelas arestas dos subcaminhos (sem a reta de volta dos abertos), cortadas onde se cruzam e sem trechos repetidos, por cima
 * da região (`mergeShapes`: o traço divide a região e o trecho comum vira uma aresta só). Sem preenchimento e sem traço, a forma é vazia.
 */
export function drawableShape(subpaths: readonly SvgSubpath[], fill: Fill | null, rule: 'nonzero' | 'evenodd', stroke: Stroke | null): Shape {
  let region = emptyShape();
  if (fill) {
    const loops: Segment[][] = [];
    for (const sp of subpaths) {
      if (sp.segs.length === 0) continue;
      const [first, last] = [sp.segs[0]!.a, sp.segs[sp.segs.length - 1]!.b];
      loops.push(samePoint(first, last) ? [...sp.segs] : [...sp.segs, lineSeg(last, first)]);
    }
    const inside = rule === 'nonzero' ? (w: readonly number[]) => w[0] !== 0 : (w: readonly number[]) => Math.abs(w[0]!) % 2 === 1;
    if (loops.length > 0) region = regionOfLoops([loops], inside, fill);
  }
  if (!stroke) return region;
  const edges: Edge[] = subpaths.flatMap((sp) => sp.segs.map((seg): Edge => ({ seg, left: null, right: null, stroke })));
  const seen = new Set<string>();
  const strokeEdges = splitSelfCrossings({ edges }).edges.filter((e) => {
    const key = undirectedKey(e.seg);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return mergeShapes(region, { edges: strokeEdges });
}
