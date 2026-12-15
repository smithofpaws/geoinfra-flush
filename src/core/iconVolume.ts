// A regra do volume dos ícones sombreados: de onde vem a luz, o vetor do degradê da face, os passos da sombra por tamanho e a conferência da estrutura em camadas
// que o desenho monta (sombra, face, realce, contorno e sólidos, nessa ordem). É pura e lê só a árvore do desenho (tag e atributos como no JSX), como a regra da grade,
// por isso o teste do catálogo e os casos de borda usam a mesma função. O volume fica por dentro (face e realce) e por fora (sombra) do contorno, nunca sobre ele.
import { iconBox, type IconGridProblem, type IconNode } from './iconGrid';
import { parsePathData } from './svg/svgGeometry';
import { ICON_HUES, ICON_VOLUME_TOKENS } from './uiIcons';

/** As camadas de um ícone com volume, na ordem em que se pintam. */
export type IconVolumeLayer = 'shadow-soft' | 'shadow' | 'face' | 'flat' | 'light' | 'contour' | 'solid';

/** De onde vem a luz (cima e esquerda, como no original): o degradê clareia desse canto, o realce fica desse lado e a sombra cai do outro. */
export const ICON_LIGHT_FROM: readonly [number, number] = [-1, -1];

/** O vetor do degradê da face em fração da caixa de cada forma (objectBoundingBox): do canto da luz ao oposto. */
export const ICON_FACE_GRADIENT = { x1: 0, y1: 0, x2: 1, y2: 1 } as const;

export interface IconShadowStep {
  readonly dx: number;
  readonly dy: number;
  readonly layer: 'shadow' | 'shadow-soft';
}

export interface IconVolumePlan {
  /** Na ordem de pintura (o passo mais longe primeiro). */
  readonly shadows: readonly IconShadowStep[];
  /** Face em degradê e realce cabem. */
  readonly face: boolean;
}

/**
 * O volume que cabe num ícone de w × h px (o contorno vem antes do volume): com o lado menor a partir de 12, a sombra em dois passos e a face; de 8 a 11, um passo
 * e a face; abaixo de 8, nada (só contorno e sólidos).
 */
export function volumeFor(w: number, h: number): IconVolumePlan {
  const side = Math.min(w, h);
  if (side >= 12) return { shadows: [{ dx: 1, dy: 2, layer: 'shadow-soft' }, { dx: 1, dy: 1, layer: 'shadow' }], face: true };
  if (side >= 8) return { shadows: [{ dx: 1, dy: 1, layer: 'shadow' }], face: true };
  return { shadows: [], face: false };
}

const SHADOW_LAYERS: ReadonlySet<string> = new Set(['shadow-soft', 'shadow']);
/** A ordem de pintura dentro de uma parte: cada camada só vem depois das de posto menor. */
const RANK: Readonly<Record<string, number>> = { face: 0, flat: 0, light: 1, contour: 2, solid: 3 };
const SHADOW_TOKEN: Readonly<Record<'shadow' | 'shadow-soft', string>> = {
  shadow: `var(${ICON_VOLUME_TOKENS.shadow})`,
  'shadow-soft': `var(${ICON_VOLUME_TOKENS.shadowSoft})`,
};

/** Os atributos que dão a forma (e a silhueta) de cada elemento, na ordem em que entram na chave de geometria. */
const GEOMETRY: Readonly<Record<string, readonly string[]>> = {
  path: ['d'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'],
  polygon: ['points'],
};
const SILHOUETTE = ['strokeWidth', 'strokeDasharray', 'strokeDashoffset'] as const;
const PAINTS = ['fill', 'stroke', 'color'] as const;

/** A chave de geometria de cada elemento desenhado dentro do nó, em ordem de documento (os g só agrupam). */
function geometryOf(node: IconNode): string[] {
  const out: string[] = [];
  const visit = (n: IconNode): void => {
    const keys = GEOMETRY[n.tag];
    if (keys) out.push(`${n.tag}|${[...keys, ...SILHOUETTE].map((k) => `${k}=${String(n.attrs[k] ?? '')}`).join('|')}`);
    n.children.forEach(visit);
  };
  visit(node);
  return out;
}

const volumeOf = (node: IconNode): string | undefined => (node.attrs['data-volume'] === undefined ? undefined : String(node.attrs['data-volume']));

/** O ícone tem algum data-volume em algum ponto da árvore. */
function hasVolume(node: IconNode): boolean {
  return node.attrs['data-volume'] !== undefined || node.children.some(hasVolume);
}

interface Translate { readonly dx: number; readonly dy: number }
function translateOf(node: IconNode): Translate | null {
  const m = /^translate\(\s*(-?\d+)\s*[\s,]\s*(-?\d+)\s*\)$/.exec(String(node.attrs.transform ?? ''));
  return m ? { dx: Number(m[1]), dy: Number(m[2]) } : null;
}

/** Os pontos de ancoragem do elemento (os extremos da forma, sem os controles das curvas). */
function anchorBox(node: IconNode): readonly [number, number, number, number] | null {
  const num = (name: string): number => Number(node.attrs[name] ?? 0);
  const fromPoints = (pts: readonly number[]): readonly [number, number, number, number] | null => {
    if (pts.length < 2) return null;
    const xs = pts.filter((_, i) => i % 2 === 0);
    const ys = pts.filter((_, i) => i % 2 === 1);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  switch (node.tag) {
    case 'rect': return [num('x'), num('y'), num('x') + num('width'), num('y') + num('height')];
    case 'circle': return [num('cx') - num('r'), num('cy') - num('r'), num('cx') + num('r'), num('cy') + num('r')];
    case 'ellipse': return [num('cx') - num('rx'), num('cy') - num('ry'), num('cx') + num('rx'), num('cy') + num('ry')];
    case 'line': return fromPoints([num('x1'), num('y1'), num('x2'), num('y2')]);
    case 'polyline':
    case 'polygon': return fromPoints(String(node.attrs.points ?? '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite));
    case 'path': {
      const pts: number[] = [];
      for (const c of parsePathData(String(node.attrs.d ?? '')).commands) {
        if (c.op === 'M' || c.op === 'L') pts.push(c.args[0]!, c.args[1]!);
        else if (c.op === 'C') pts.push(c.args[4]!, c.args[5]!);
        else if (c.op === 'Q') pts.push(c.args[2]!, c.args[3]!);
        else if (c.op === 'A') pts.push(c.args[5]!, c.args[6]!);
      }
      return fromPoints(pts);
    }
    default: return null;
  }
}

/** A caixa dos elementos desenhados dentro do nó, ou null se não há nenhum. */
function boxOf(node: IconNode): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  const visit = (n: IconNode): void => {
    const b = anchorBox(n);
    if (b) box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : [b[0], b[1], b[2], b[3]];
    n.children.forEach(visit);
  };
  visit(node);
  return box;
}

/**
 * Os problemas da estrutura do volume (regra 'volume'); vazio para o ícone sem nenhum data-volume. Confere, no formato que shaded e flat produzem: as camadas de sombra
 * contra volumeFor (quantidade, ordem, translate e tinta do passo), cada sombra contra a silhueta das partes (corpos, depois sólidos, depois linhas), a face e o liso contra
 * o começo do contorno, a ordem das camadas de cada parte, o realce dentro do corpo, a tinta que só a camada declara e os matizes conhecidos.
 */
export function iconVolumeProblems(icon: IconNode): IconGridProblem[] {
  if (!hasVolume(icon)) return [];
  const problems: IconGridProblem[] = [];
  const add = (at: string, detail: string): void => void problems.push({ rule: 'volume', at, detail });
  const box = iconBox(icon);
  if (!box) return [{ rule: 'volume', at: 'svg', detail: 'o tamanho do ícone não é inteiro: não há como conferir o volume' }];
  const plan = volumeFor(box[0], box[1]);

  const shadows: { node: IconNode; at: string }[] = [];
  const parts: { node: IconNode; at: string }[] = [];
  icon.children.forEach((child, i) => {
    const at = `svg > ${child.tag}[${i}]`;
    const layer = volumeOf(child);
    if (layer !== undefined && SHADOW_LAYERS.has(layer)) shadows.push({ node: child, at });
    else if (child.attrs['data-part'] !== undefined) parts.push({ node: child, at });
    else add(at, 'filho da raiz que não é sombra (data-volume) nem parte (data-part)');
  });

  // O que cada parte tem de camadas, lido de uma vez.
  interface PartInfo { node: IconNode; at: string; bodies: string[]; solids: string[]; lines: string[]; flat: boolean }
  const infos: PartInfo[] = parts.map(({ node, at }) => {
    const layers = new Map<string, { node: IconNode; at: string }>();
    node.children.forEach((layerNode, i) => {
      const layer = volumeOf(layerNode);
      const layerAt = `${at} > ${layerNode.tag}[${i}]`;
      if (layer === undefined || RANK[layer] === undefined) {
        add(layerAt, `camada ${layer ?? '(sem data-volume)'} dentro de uma parte: só face, flat, light, contour e solid`);
        return;
      }
      if (!layers.has(layer)) layers.set(layer, { node: layerNode, at: layerAt });
    });

    // A ordem de pintura: cada camada de posto maior que a anterior.
    let last = -1;
    node.children.forEach((layerNode, i) => {
      const rank = RANK[volumeOf(layerNode) ?? ''];
      if (rank === undefined) return;
      if (rank <= last) add(`${at} > ${layerNode.tag}[${i}]`, `camada ${volumeOf(layerNode)} fora da ordem: face ou flat, depois light, depois contour, depois solid`);
      last = Math.max(last, rank);
    });

    const body = layers.get('face') ?? layers.get('flat');
    const contour = layers.get('contour');
    const light = layers.get('light');
    const bodies = body ? geometryOf(body.node) : [];
    const contourGeometry = contour ? geometryOf(contour.node) : [];

    if (light && !body) add(light.at, 'realce sem face nem liso embaixo');
    // A camada do liso de uma parte só de sólidos fica vazia (é ela que diz que o ícone é liso): sem corpo não há o que o contorno cubra.
    if (body && bodies.length > 0 && !contour) add(body.at, 'face sem contorno por cima');
    if (body && contour && bodies.some((key, i) => contourGeometry[i] !== key)) add(body.at, 'a geometria da face (ou do liso) não é o começo da geometria do contorno');
    if (light && body) {
      const inner = boxOf(body.node);
      const lit = boxOf(light.node);
      // O realce fica dentro do corpo: a caixa dos pontos de ancoragem encolhida 1 px de cada lado.
      if (inner && lit && (lit[0] < inner[0] + 1 || lit[1] < inner[1] + 1 || lit[2] > inner[2] - 1 || lit[3] > inner[3] - 1)) {
        add(light.at, `realce fora do corpo: caixa ${lit.join(', ')} contra a interna ${[inner[0] + 1, inner[1] + 1, inner[2] - 1, inner[3] - 1].join(', ')}`);
      }
    }
    return {
      node, at, bodies,
      solids: layers.has('solid') ? geometryOf(layers.get('solid')!.node) : [],
      lines: contourGeometry.slice(bodies.length),
      flat: layers.has('flat'),
    };
  });

  // As camadas de sombra contra o plano do tamanho (o ícone liso não leva sombra).
  const flat = infos.some((p) => p.flat);
  const expected = flat ? [] : plan.shadows;
  if (!plan.face && parts.some((p) => p.node.children.some((c) => volumeOf(c) === 'face' || volumeOf(c) === 'light'))) {
    add('svg', `ícone de ${box[0]} x ${box[1]} px pequeno demais para face e realce: só contorno e sólidos`);
  }
  if (shadows.length !== expected.length) {
    add('svg', flat
      ? `ícone liso (flat) com ${shadows.length} camada(s) de sombra: não leva sombra`
      : `${shadows.length} camada(s) de sombra num ícone de ${box[0]} x ${box[1]} px, esperadas ${expected.length}`);
  }
  const silhouette = [...infos.flatMap((p) => p.bodies), ...infos.flatMap((p) => p.solids), ...infos.flatMap((p) => p.lines)];
  shadows.forEach(({ node, at }, i) => {
    const want = expected[i];
    if (want) {
      const layer = volumeOf(node);
      const move = translateOf(node);
      if (layer !== want.layer) add(at, `camada ${layer} na posição ${i}: o plano pede ${want.layer}`);
      if (!move || move.dx !== want.dx || move.dy !== want.dy) add(at, `translate ${String(node.attrs.transform)}: o passo ${want.layer} pede translate(${want.dx} ${want.dy})`);
      for (const key of ['fill', 'stroke'] as const) {
        if (String(node.attrs[key]) !== SHADOW_TOKEN[want.layer]) add(at, `${key} ${String(node.attrs[key])}: a camada ${want.layer} pinta com ${SHADOW_TOKEN[want.layer]}`);
      }
    }
    const got = geometryOf(node);
    if (got.length !== silhouette.length || got.some((key, k) => key !== silhouette[k])) add(at, 'a sombra não é a silhueta das partes (corpos, depois sólidos, depois linhas)');
  });

  // A tinta vem da camada (o elemento não declara a sua), e o matiz é um dos conhecidos.
  const hues: readonly string[] = ICON_HUES;
  const checkHue = (node: IconNode, at: string): void => {
    const hue = node.attrs['data-hue'];
    if (hue !== undefined && !hues.includes(String(hue))) add(at, `data-hue ${String(hue)}: fora de ${hues.join(', ')}`);
  };
  const checkInk = (node: IconNode, at: string): void => {
    checkHue(node, at);
    for (const key of PAINTS) if (node.attrs[key] !== undefined) add(at, `${key} próprio no elemento: a tinta vem da camada`);
    node.children.forEach((child, i) => checkInk(child, `${at} > ${child.tag}[${i}]`));
  };
  for (const p of infos) {
    checkHue(p.node, p.at);
    p.node.children.forEach((layerNode, i) => {
      const layerAt = `${p.at} > ${layerNode.tag}[${i}]`;
      checkHue(layerNode, layerAt);
      layerNode.children.forEach((child, k) => checkInk(child, `${layerAt} > ${child.tag}[${k}]`));
    });
  }
  return problems;
}
