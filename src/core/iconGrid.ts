// A regra do ícone nítido: o desenho de um ícone da interface contra a grade de pixels. Um ícone é desenhado a 1:1 no tamanho em que aparece (o viewBox é o próprio
// tamanho em pixels), sem suavização, com traço de largura inteira e ponta quadrada; assim cada pixel dele é a tinta cheia ou nada. A conta é pura e lê só a árvore
// do desenho (tag e atributos como no JSX), por isso o teste do catálogo de ícones e os casos de borda usam a mesma função. A sombra de um sombreado é a silhueta
// deslocada em pixel inteiro (translate), a face reusa a geometria do contorno, e as tintas vêm de uma lista declarada: nenhum tom nasce de coordenada fracionária
// nem de mistura por opacidade.
import { parsePathData } from './svg/svgGeometry';

/** Um elemento do desenho de um ícone: a tag do SVG e os atributos como escritos no JSX (nomes camelCase), filhos já sem fragmentos. */
export interface IconNode {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string | number>>;
  readonly children: readonly IconNode[];
}

export type IconGridRule =
  | 'size' // raiz não é svg, viewBox não é "0 0 W H" inteiro, ou width/height diferentes de W/H
  | 'aliasing' // raiz sem shapeRendering="crispEdges", ou filho que troca o shapeRendering
  | 'element' // tag fora de svg, g, path, rect, circle, ellipse, line, polyline, polygon
  | 'attribute' // atributo fora da lista (style, mask, filter, clipPath...), transform que não é translate inteiro, ou valor ilegível
  | 'stroke-width' // largura de traço não inteira ou menor que 1
  | 'linecap' // ponta de traço diferente de 'square'
  | 'dash' // strokeDasharray com valor não inteiro, traço < 1 ou intervalo curto (a ponta quadrada o fecharia)
  | 'opacity' // opacity/fillOpacity/strokeOpacity < 1 (a mistura criaria um tom que o desenho não declara)
  | 'off-grid' // coordenada fora da paridade, ou medida não inteira
  | 'paint' // fill, stroke ou color fora da lista declarada (options.paints)
  | 'volume'; // estrutura do volume (iconVolumeProblems)

export interface IconGridOptions {
  /** As tintas que o desenho pode declarar, como escritas no atributo ('currentColor', 'none', 'url(#icon-face)', 'var(--icon-shadow)'...); ausente = não confere. */
  readonly paints?: ReadonlySet<string>;
}

export interface IconGridProblem {
  readonly rule: IconGridRule;
  /** O elemento (`svg > g[0] > path[2]`, o índice é a posição entre os irmãos) e, no path, o comando (`#3`, a partir de 0). */
  readonly at: string;
  /** Em palavras: o valor achado e o esperado ("x 2 de traço de 1 px: no meio do pixel, 1,5 ou 2,5"). */
  readonly detail: string;
}

const TAGS: ReadonlySet<string> = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const DRAWN: ReadonlySet<string> = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const ATTRS: ReadonlySet<string> = new Set([
  'viewBox', 'width', 'height', 'xmlns', 'aria-hidden', 'className',
  'fill', 'stroke', 'color', 'transform', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit', 'strokeDasharray', 'strokeDashoffset',
  'shapeRendering', 'fillRule', 'clipRule', 'opacity', 'fillOpacity', 'strokeOpacity',
  'd', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'points',
]);
const OPACITIES = ['opacity', 'fillOpacity', 'strokeOpacity'] as const;
const PAINTS = ['fill', 'stroke', 'color'] as const;
/** O único transform que vale: translate com deslocamento inteiro nos dois eixos (a paridade dos filhos não muda). */
const TRANSLATE = /^translate\(\s*(-?\d+)\s*[\s,]\s*(-?\d+)\s*\)$/;
const EPS = 1e-9;

/** A tinta, o traço e a ponta que o filho herda do pai, como no SVG. */
interface Inherited {
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: string;
  readonly strokeLinecap?: string;
  readonly strokeDasharray?: string;
  readonly strokeDashoffset?: string;
}
const INHERITED_KEYS = ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeDasharray', 'strokeDashoffset'] as const;

const isWhole = (v: number): boolean => Math.abs(v - Math.round(v)) < EPS;
/** O número com vírgula decimal, sem a poeira da conta. */
const fmt = (v: number): string => String(Math.round(v * 1e4) / 1e4).replace('.', ',');

/** O tamanho [largura, altura] em pixels do ícone, ou null se a raiz não é um svg de tamanho inteiro e 1:1. */
export function iconBox(icon: IconNode): readonly [number, number] | null {
  const size = rootSize(icon);
  return typeof size === 'string' ? null : size;
}

/** Os problemas do ícone contra o desenho no pixel; vazio = na grade. */
export function iconGridProblems(icon: IconNode, options: IconGridOptions = {}): IconGridProblem[] {
  const problems: IconGridProblem[] = [];
  const add = (rule: IconGridRule, at: string, detail: string): void => void problems.push({ rule, at, detail });

  const size = rootSize(icon);
  if (typeof size === 'string') return [{ rule: 'size', at: 'svg', detail: size }];

  const visit = (node: IconNode, at: string, inherited: Inherited, root: boolean, volume: string | undefined): void => {
    if (!TAGS.has(node.tag) || (node.tag === 'svg' && !root)) add('element', at, `<${node.tag}> não é um elemento de ícone`);
    for (const key of Object.keys(node.attrs)) {
      if (!ATTRS.has(key) && !key.startsWith('data-')) add('attribute', at, `atributo ${key} não vale num ícone na grade`);
    }
    const own = node.attrs;
    const sr = own.shapeRendering;
    if (root ? sr === undefined || String(sr) !== 'crispEdges' : sr !== undefined && String(sr) !== 'crispEdges') {
      add('aliasing', at, `shapeRendering ${sr === undefined ? 'ausente' : String(sr)}: precisa de crispEdges`);
    }
    for (const key of OPACITIES) {
      const v = own[key];
      if (v !== undefined && !(Number(v) >= 1)) add('opacity', at, `${key} ${String(v)}: a mistura criaria um tom que o desenho não declara`);
    }
    if (own.transform !== undefined && !TRANSLATE.test(String(own.transform))) {
      add('attribute', at, `transform ${String(own.transform)}: só vale translate(dx dy) com deslocamento inteiro`);
    }
    if (options.paints) {
      for (const key of PAINTS) {
        const v = own[key];
        if (v !== undefined && !options.paints.has(String(v))) add('paint', at, `${key} ${String(v)}: tinta fora da lista declarada`);
      }
    }
    const style: Inherited = { ...inherited };
    for (const key of INHERITED_KEYS) {
      const v = own[key];
      if (v !== undefined && String(v) !== 'inherit') (style as Record<string, string>)[key] = String(v);
    }

    // O g mais próximo com data-volume manda: dentro da face e do liso a geometria é a do contorno que a cobre, então a paridade é a do traço herdado mesmo sem traço.
    const layer = own['data-volume'] !== undefined ? String(own['data-volume']) : volume;
    if (DRAWN.has(node.tag)) {
      const stroked = style.stroke !== undefined && style.stroke !== 'none';
      const strokeW = Number(style.strokeWidth ?? 1);
      const w = stroked ? strokeW : (layer === 'face' || layer === 'flat') && strokeW >= 1 && isWhole(strokeW) ? strokeW : 0;
      let checkParity = true;
      if (stroked) {
        if (!(w >= 1) || !isWhole(w)) {
          add('stroke-width', at, `strokeWidth ${style.strokeWidth ?? '1'}: precisa de um número inteiro a partir de 1`);
          checkParity = false;
        }
        if (style.strokeLinecap !== 'square') add('linecap', at, `strokeLinecap ${style.strokeLinecap ?? 'ausente (butt)'}: a ponta é quadrada`);
        const dash = dashProblem(style, w);
        if (dash) add('dash', at, dash);
      }
      geometry(node, at, checkParity ? w : -1, add);
    }
    node.children.forEach((child, i) => visit(child, `${at} > ${child.tag}[${i}]`, style, false, layer));
  };
  visit(icon, 'svg', {}, true, undefined);
  return problems;
}

/** A frase do que está errado no tamanho da raiz, ou o tamanho [w, h] se está certo. */
function rootSize(icon: IconNode): string | readonly [number, number] {
  if (icon.tag !== 'svg') return `a raiz é <${icon.tag}>, não <svg>`;
  const box = /^\s*0[\s,]+0[\s,]+([\d.]+)[\s,]+([\d.]+)\s*$/.exec(String(icon.attrs.viewBox ?? ''));
  if (!box) return `viewBox ${String(icon.attrs.viewBox)}: precisa ser "0 0 largura altura"`;
  const [w, h] = [Number(box[1]), Number(box[2])];
  if (!(w >= 1) || !(h >= 1) || !isWhole(w) || !isWhole(h)) return `viewBox ${fmt(w)} x ${fmt(h)}: o tamanho em pixels é inteiro`;
  if (Number(icon.attrs.width) !== w || Number(icon.attrs.height) !== h) {
    return `width ${String(icon.attrs.width)} x height ${String(icon.attrs.height)} diferem do viewBox ${w} x ${h}: o desenho é a 1:1`;
  }
  return [w, h];
}

/** O que há de errado no tracejado (traço e intervalo inteiros, intervalo maior que a largura), ou null. */
function dashProblem(style: Inherited, w: number): string | null {
  const offset = style.strokeDashoffset;
  if (offset !== undefined && !isWhole(Number(offset))) return `strokeDashoffset ${offset}: inteiro`;
  const array = style.strokeDasharray;
  if (array === undefined || array === 'none') return null;
  const parts = array.trim().split(/[\s,]+/).map(Number);
  if (parts.some((p) => !Number.isFinite(p) || !isWhole(p))) return `strokeDasharray ${array}: só números inteiros`;
  // Número ímpar de valores: a lista se repete, traço e intervalo trocam de lugar.
  const list = parts.length % 2 ? [...parts, ...parts] : parts;
  for (let i = 0; i < list.length; i++) {
    const gap = i % 2 === 1;
    // Com a ponta quadrada cada traço cresce w/2 para cada lado: o intervalo precisa de mais que w para sobrar pixel.
    if (gap ? list[i]! < w + 1 : list[i]! < 1) {
      return gap
        ? `strokeDasharray ${array}: o intervalo ${list[i]} fecha com a ponta quadrada de ${w} px (mínimo ${w + 1})`
        : `strokeDasharray ${array}: o traço ${list[i]} é menor que 1 px`;
    }
  }
  return null;
}

type Add = (rule: IconGridRule, at: string, detail: string) => void;

/** As coordenadas do elemento contra a paridade: `w` é a largura do traço (0 = só preenchimento, -1 = largura ilegível, sem conta de paridade). */
function geometry(node: IconNode, at: string, w: number, add: Add): void {
  const attrs = node.attrs;
  const parity = w < 0 ? null : w === 0 ? 0 : w % 2 === 1 ? 0.5 : 0;
  const number = (name: string): number => {
    const raw = attrs[name];
    if (raw === undefined) return 0;
    const v = Number(raw);
    if (!Number.isFinite(v)) {
      add('attribute', at, `${name} ${String(raw)}: não é um número`);
      return 0;
    }
    return v;
  };
  const point = (axis: string, v: number, where = at): void => {
    if (parity === null) return;
    const rest = v - parity;
    if (isWhole(rest)) return;
    const lo = Math.floor(rest) + parity;
    const how = w === 0 ? `de preenchimento: em pixel inteiro, ${fmt(lo)} ou ${fmt(lo + 1)}`
      : `de traço de ${w} px: ${parity ? 'no meio do pixel' : 'na borda do pixel'}, ${fmt(lo)} ou ${fmt(lo + 1)}`;
    add('off-grid', where, `${axis} ${fmt(v)} ${how}`);
  };
  const measure = (name: string, v: number, where = at): void => {
    if (!isWhole(v)) add('off-grid', where, `${name} ${fmt(v)}: medida inteira, ${fmt(Math.floor(v))} ou ${fmt(Math.floor(v) + 1)}`);
  };

  switch (node.tag) {
    case 'line':
      point('x1', number('x1')); point('y1', number('y1')); point('x2', number('x2')); point('y2', number('y2'));
      break;
    case 'rect':
      point('x', number('x')); point('y', number('y'));
      measure('width', number('width')); measure('height', number('height')); measure('rx', number('rx')); measure('ry', number('ry'));
      break;
    case 'circle':
      point('cx', number('cx')); point('cy', number('cy')); measure('r', number('r'));
      break;
    case 'ellipse':
      point('cx', number('cx')); point('cy', number('cy')); measure('rx', number('rx')); measure('ry', number('ry'));
      break;
    case 'polyline':
    case 'polygon': {
      const raw = String(attrs.points ?? '').trim();
      const values = raw === '' ? [] : raw.split(/[\s,]+/).map(Number);
      if (values.length % 2 || values.some((v) => !Number.isFinite(v))) {
        add('attribute', at, `points ${raw}: pares de números`);
        break;
      }
      for (let i = 0; i < values.length; i += 2) { point('x', values[i]!); point('y', values[i + 1]!); }
      break;
    }
    case 'path': {
      const parsed = parsePathData(String(attrs.d ?? ''));
      if (parsed.error || parsed.commands.length === 0) {
        add('attribute', at, `d ${String(attrs.d ?? '')}: caminho ilegível`);
        break;
      }
      parsed.commands.forEach((c, i) => {
        const where = `${at}#${i}`;
        // Só os pontos da curva contam; os controles de C e Q ficam livres.
        if (c.op === 'M' || c.op === 'L') { point('x', c.args[0]!, where); point('y', c.args[1]!, where); }
        else if (c.op === 'C') { point('x', c.args[4]!, where); point('y', c.args[5]!, where); }
        else if (c.op === 'Q') { point('x', c.args[2]!, where); point('y', c.args[3]!, where); }
        else if (c.op === 'A') {
          measure('rx', c.args[0]!, where); measure('ry', c.args[1]!, where);
          point('x', c.args[5]!, where); point('y', c.args[6]!, where);
        }
      });
      break;
    }
  }
}

/** true se toda tinta (fill, stroke, color) do ícone, resolvida com a herança, é 'currentColor' ou 'none'. */
export function isMonochromeIcon(icon: IconNode): boolean {
  const inks = ['fill', 'stroke', 'color'] as const;
  const visit = (node: IconNode, fill: string | undefined): boolean => {
    for (const key of inks) {
      const v = node.attrs[key];
      if (v !== undefined && String(v) !== 'currentColor' && String(v) !== 'none') return false;
    }
    const resolved = node.attrs.fill !== undefined ? String(node.attrs.fill) : fill;
    // Sem fill em nenhum ponto da cadeia o padrão do SVG é preto, e não a tinta do texto.
    if (DRAWN.has(node.tag) && node.tag !== 'line' && resolved === undefined) return false;
    return node.children.every((child) => visit(child, resolved));
  };
  return visit(icon, undefined);
}
