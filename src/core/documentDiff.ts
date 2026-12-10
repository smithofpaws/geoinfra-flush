// Onde dois documentos diferem: a comparação que o harness do MCP usa para dizer "grava e reabre igual" (modo exato) e "o Desfazer volta ao
// começo" (modo do desenho). Puro, iterativo (pilha própria: um documento fundo não estoura a pilha) e sem mudar nada do que recebe.
import { areaTerm, arcLength, samePoint, sameGeometry, segmentBounds, type Box } from './geometry';
import { paintKey, sameStroke, type Edge, type Fill, type Shape, type Stroke } from './shape';

/**
 * 'exact': estrutural, número por `===` (-0 igual a 0, porque o JSON não tem -0), chave com `undefined` igual a chave ausente (como o `toEqual`),
 * `Uint8Array` byte a byte. 'drawing': igual ao exato, mas todo desenho solto (objeto com `edges`) é comparado pela assinatura do que se vê, com
 * tolerância, e não pela lista de arestas.
 */
export type DifferenceMode = 'exact' | 'drawing';

/**
 * As tolerâncias do modo 'drawing'. O retângulo de seleção solto sem mover deixa os pontos do corte nas curvas (regra do original) e o
 * estado que o passo da Timeline grava solta a seleção por outro caminho: a lista de arestas muda sem o desenho mudar. Calibradas no design: o maior
 * desvio visto em ~24.000 chamadas foi 7 % da tolerância de área (2,9 px²), 0,5 % da de comprimento e 5 % da da caixa.
 */
export const DRAWING_TOLERANCE = {
  /** px² de área por px de perímetro da pintura. */
  areaPerPerimeter: 0.05,
  /** px². */
  area: 0.01,
  /** px de traço. */
  length: 0.5,
  /** Do comprimento do traço. */
  lengthRatio: 0.001,
  /** px em cada lado da caixa. */
  box: 0.1,
} as const;

/** px: o pedaço de traço (2 twips) que a comparação com `slivers` deixa passar sem olhar a caixa. */
const SLIVER_STROKE = 0.1;

export interface DrawingSignature {
  /** Por paintKey: área (lado direito soma areaTerm, lado esquerdo subtrai), perímetro (arcLength das arestas que a tocam) e a caixa delas. */
  readonly fills: ReadonlyMap<string, { readonly area: number; readonly perimeter: number; readonly box: Box }>;
  /** Por classe de sameStroke: o comprimento (arcLength) e a caixa. */
  readonly strokes: readonly { readonly stroke: Stroke; readonly length: number; readonly box: Box }[];
}

const unionBox = (a: Box | null, b: Box): Box => (a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b);

/**
 * O que se vê de um desenho solto: a área de cada pintura (o `arcLength` e o `segmentBounds` de verdade, não o `segmentLength` de 5 pontos, que erra
 * demais nas curvas achatadas) e o comprimento de cada traço. A lista de arestas fica de fora: ela muda sem o desenho mudar.
 */
export function drawingSignature(shape: Shape): DrawingSignature {
  const fills = new Map<string, { area: number; perimeter: number; box: Box | null }>();
  const strokes: { stroke: Stroke; length: number; box: Box | null }[] = [];
  for (const edge of shape.edges) {
    const length = arcLength(edge.seg);
    const box = segmentBounds(edge.seg);
    const term = areaTerm(edge.seg);
    for (const [side, fill] of [['right', edge.right], ['left', edge.left]] as const) {
      if (!fill) continue;
      const key = paintKey(fill);
      const entry = fills.get(key) ?? { area: 0, perimeter: 0, box: null };
      entry.area += side === 'right' ? term : -term;
      entry.perimeter += length;
      entry.box = unionBox(entry.box, box);
      fills.set(key, entry);
    }
    if (edge.stroke) {
      const stroke = edge.stroke;
      const entry = strokes.find((s) => sameStroke(s.stroke, stroke)) ?? (strokes[strokes.push({ stroke, length: 0, box: null }) - 1] as { stroke: Stroke; length: number; box: Box | null });
      entry.length += length;
      entry.box = unionBox(entry.box, box);
    }
  }
  const done = new Map<string, { area: number; perimeter: number; box: Box }>();
  for (const [key, v] of fills) done.set(key, { area: v.area, perimeter: v.perimeter, box: v.box! });
  return { fills: done, strokes: strokes.map((s) => ({ stroke: s.stroke, length: s.length, box: s.box! })) };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isShape = (v: unknown): v is Shape => isObject(v) && Array.isArray(v.edges) && v.edges.every((e) => isObject(e) && isObject(e.seg));

const MAX_TEXT = 300;
const clip = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text);
const show = (v: unknown): string => {
  if (typeof v === 'string') return JSON.stringify(v.length > 60 ? `${v.slice(0, 59)}…` : v);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null || v === undefined) return String(v);
  return Array.isArray(v) ? 'lista' : ArrayBuffer.isView(v) ? 'bytes' : 'objeto';
};
const kindOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : ArrayBuffer.isView(v) ? 'bytes' : typeof v);

const boxesDiffer = (a: Box, b: Box): boolean =>
  Math.abs(a.minX - b.minX) > DRAWING_TOLERANCE.box ||
  Math.abs(a.minY - b.minY) > DRAWING_TOLERANCE.box ||
  Math.abs(a.maxX - b.maxX) > DRAWING_TOLERANCE.box ||
  Math.abs(a.maxY - b.maxY) > DRAWING_TOLERANCE.box;

const round = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * null = o mesmo desenho; senão o que difere (a pintura ou o traço só num lado, a área, o comprimento ou a caixa fora da tolerância). Com `slivers` (lasca abaixo
 * de 1 twip é limite da grade) a pintura que só existe num lado vale área zero e a caixa das pinturas não conta e a do traço só conta se o comprimento difere mais de 2 twips: uma lasca de 0,01 px de espessura estica a caixa sem se ver.
 */
export function drawingDifference(a: Shape, b: Shape, slivers = false): string | null {
  const [sa, sb] = [drawingSignature(a), drawingSignature(b)];
  for (const key of new Set([...sa.fills.keys(), ...sb.fills.keys()])) {
    const [fa, fb] = [sa.fills.get(key), sb.fills.get(key)];
    if ((!fa || !fb) && !slivers) return `a pintura ${key} só existe ${fa ? 'no primeiro' : 'no segundo'} desenho`;
    const [areaA, areaB] = [fa?.area ?? 0, fb?.area ?? 0];
    const tolerance = DRAWING_TOLERANCE.area + DRAWING_TOLERANCE.areaPerPerimeter * Math.max(fa?.perimeter ?? 0, fb?.perimeter ?? 0);
    if (Math.abs(areaA - areaB) > tolerance) return `a área da pintura ${key} é ${round(areaA)} contra ${round(areaB)} (tolerância ${round(tolerance)})`;
    if (!slivers && fa && fb && boxesDiffer(fa.box, fb.box)) return `a caixa da pintura ${key} difere (${JSON.stringify(fa.box)} contra ${JSON.stringify(fb.box)})`;
  }
  const used = new Set<number>();
  for (const s of sa.strokes) {
    const at = sb.strokes.findIndex((t, i) => !used.has(i) && sameStroke(s.stroke, t.stroke));
    if (at < 0) return `o traço ${s.stroke.color} de espessura ${s.stroke.thickness} só existe no primeiro desenho`;
    used.add(at);
    const t = sb.strokes[at]!;
    const tolerance = DRAWING_TOLERANCE.length + DRAWING_TOLERANCE.lengthRatio * Math.max(s.length, t.length);
    if (Math.abs(s.length - t.length) > tolerance) return `o comprimento do traço ${s.stroke.color} é ${round(s.length)} contra ${round(t.length)} (tolerância ${round(tolerance)})`;
    // Com `slivers` um pedaço de traço de até 2 twips (0,1 px) a mais ou a menos esticaria a caixa sem se ver (K34): só o comprimento conta.
    const sliverStroke = slivers && Math.abs(s.length - t.length) <= SLIVER_STROKE;
    if (!sliverStroke && boxesDiffer(s.box, t.box)) return `a caixa do traço ${s.stroke.color} difere (${JSON.stringify(s.box)} contra ${JSON.stringify(t.box)})`;
  }
  const extra = sb.strokes.findIndex((_, i) => !used.has(i));
  return extra >= 0 ? `o traço ${sb.strokes[extra]!.stroke.color} de espessura ${sb.strokes[extra]!.stroke.thickness} só existe no segundo desenho` : null;
}

interface Pair {
  readonly a: unknown;
  readonly b: unknown;
  readonly path: string;
}

/**
 * null = iguais; senão '<caminho>: <o que difere>' (até 300 caracteres), o caminho no formato do checkDocument ('timelines[0].layers[2].keyframes[1].shape';
 * a raiz é '(raiz)'). Números por === (-0 igual a 0); chave com undefined = ausente; arrays pelo tamanho e item a item; Uint8Array byte a byte; objetos
 * pela união das chaves. 'drawing': todo objeto com `edges` (Shape) é comparado pela drawingSignature com DRAWING_TOLERANCE (pintura ou traço só num lado é
 * diferença). Iterativo; não muda nada. A primeira diferença na ordem do documento.
 */
export function documentDifference(a: unknown, b: unknown, mode: DifferenceMode = 'exact'): string | null {
  const stack: Pair[] = [{ a, b, path: '' }];
  const fail = (path: string, what: string): string => clip(`${path === '' ? '(raiz)' : path}: ${what}`);
  while (stack.length > 0) {
    const { a: x, b: y, path } = stack.pop()!;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') {
      // NaN nunca é igual a NaN: a regra `finite` do checkDocument o recusa antes, e uma conferência que o deixasse passar esconderia o defeito.
      return fail(path, `${x} contra ${y}`);
    }
    if (ArrayBuffer.isView(x) && ArrayBuffer.isView(y)) {
      const [bx, by] = [new Uint8Array(x.buffer, x.byteOffset, x.byteLength), new Uint8Array(y.buffer, y.byteOffset, y.byteLength)];
      if (bx.length !== by.length) return fail(path, `${bx.length} bytes contra ${by.length}`);
      for (let i = 0; i < bx.length; i++) if (bx[i] !== by[i]) return fail(path, `o byte ${i} é ${bx[i]} contra ${by[i]}`);
      continue;
    }
    if (kindOf(x) !== kindOf(y)) return fail(path, `${show(x)} (${kindOf(x)}) contra ${show(y)} (${kindOf(y)})`);
    if (Array.isArray(x)) {
      const list = y as unknown[];
      if (x.length !== list.length) return fail(path, `lista de ${x.length} itens contra ${list.length}`);
      for (let i = x.length - 1; i >= 0; i--) stack.push({ a: x[i], b: list[i], path: `${path}[${i}]` });
      continue;
    }
    if (isObject(x)) {
      const obj = y as Record<string, unknown>;
      if (mode === 'drawing' && isShape(x) && isShape(obj)) {
        const problem = drawingDifference(x, obj);
        if (problem !== null) return fail(path, problem);
        continue;
      }
      const keys = [...new Set([...Object.keys(x), ...Object.keys(obj)])];
      for (let i = keys.length - 1; i >= 0; i--) {
        const key = keys[i]!;
        stack.push({ a: x[key], b: obj[key], path: path === '' ? key : `${path}.${key}` });
      }
      continue;
    }
    // Texto, booleano, null, undefined ou função: já diferem (x !== y).
    return fail(path, `${show(x)} contra ${show(y)}`);
  }
  return null;
}

// ---- As arestas de duas formas, sem ordem nem sentido ----

/** A chave de um ponto na grade de meio twip: a que agrupa as arestas antes de casar pelo `sameGeometry` (a tolerância dele é 1e-6, muito abaixo de meio twip). */
const halfTwipKey = (p: readonly [number, number]): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;

const sameSide = (f: Fill | null, g: Fill | null): boolean => (f === null || g === null ? f === g : paintKey(f) === paintKey(g));

/** A aresta `e` e a `f` são a mesma: a mesma geometria, no mesmo sentido com os mesmos lados ou no sentido contrário com os lados trocados, e o mesmo traço. */
function sameEdge(e: Edge, f: Edge): boolean {
  if (!sameGeometry(e.seg, f.seg) || !sameStroke(e.stroke, f.stroke)) return false;
  const forward = samePoint(e.seg.a, f.seg.a, 1e-6) && samePoint(e.seg.b, f.seg.b, 1e-6);
  if (forward && sameSide(e.left, f.left) && sameSide(e.right, f.right)) return true;
  const backward = samePoint(e.seg.a, f.seg.b, 1e-6) && samePoint(e.seg.b, f.seg.a, 1e-6);
  return backward && sameSide(e.left, f.right) && sameSide(e.right, f.left);
}

const px = (n: number): string => String(Math.round(n * 1000) / 1000);
const edgeText = (e: Edge): string => {
  const { a, b, c } = e.seg;
  const sides = `${e.left ? paintKey(e.left) : '-'}|${e.right ? paintKey(e.right) : '-'}`;
  return `(${px(a[0])}, ${px(a[1])})${e.seg.line ? '' : ` via (${px(c[0])}, ${px(c[1])})`} to (${px(b[0])}, ${px(b[1])}) [${sides}${e.stroke ? `, stroke ${e.stroke.color} ${e.stroke.thickness}` : ''}]`;
};

/**
 * null = as duas formas têm as mesmas arestas, em qualquer ordem e sentido; senão onde diferem (o número de arestas de cada lado e até três de cada uma
 * que não têm par). O par é um a um: `sameGeometry` (reta ou curva, pontas e controle), os mesmos preenchimentos de cada lado (a aresta invertida troca
 * `left` e `right`) e o mesmo traço. O trecho cúbico (`run`) não conta. As arestas são agrupadas pelas pontas na grade de meio twip antes de casar, para a
 * conta ficar perto de O(n log n). Não muda nada do que recebe.
 */
export function edgeSetDifference(a: Shape, b: Shape): string | null {
  const groups = new Map<string, { first: Edge[]; second: Edge[] }>();
  const keyOf = (e: Edge): string => {
    const [p, q] = [halfTwipKey(e.seg.a), halfTwipKey(e.seg.b)].sort();
    return `${p}|${q}`;
  };
  const group = (key: string): { first: Edge[]; second: Edge[] } => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { first: [], second: [] }));
    return g;
  };
  for (const e of a.edges) group(keyOf(e)).first.push(e);
  for (const e of b.edges) group(keyOf(e)).second.push(e);
  const onlyFirst: Edge[] = [];
  const onlySecond: Edge[] = [];
  for (const { first, second } of groups.values()) {
    const taken = new Set<number>();
    for (const e of first) {
      const at = second.findIndex((f, i) => !taken.has(i) && sameEdge(e, f));
      if (at < 0) onlyFirst.push(e);
      else taken.add(at);
    }
    second.forEach((f, i) => !taken.has(i) && onlySecond.push(f));
  }
  if (onlyFirst.length === 0 && onlySecond.length === 0) return null;
  const list = (edges: readonly Edge[]): string => (edges.length === 0 ? 'none' : edges.slice(0, 3).map(edgeText).join('; ') + (edges.length > 3 ? `; and ${edges.length - 3} more` : ''));
  const text = `${a.edges.length} edges against ${b.edges.length}; only in the first: ${list(onlyFirst)}; only in the second: ${list(onlySecond)}`;
  return text.length > 800 ? `${text.slice(0, 799)}…` : text;
}
