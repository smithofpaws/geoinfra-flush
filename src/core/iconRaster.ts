// O rasterizador do desenho de um ícone da grade: diz que pixel cada elemento pinta, com que tinta, em que camada do volume e em que matiz. Vale só para o que o ícone
// na grade usa (retângulo e caminho de segmentos horizontais, verticais ou a 45°, traço de 1 px com ponta quadrada, preenchimento em pixel inteiro): ali o resultado
// de cada pixel não depende de suavização nem de escolha do navegador, então a conta dá o mesmo que o desenho com crispEdges. O que sai desse subconjunto é recusado
// com o caminho do elemento, em vez de adivinhado. Puro: lê a árvore do desenho (como a regra da grade) e devolve dado novo.
import type { IconNode } from './iconGrid';
import type { RgbaImage } from './png';
import { parsePathData } from './svg/svgGeometry';
import type { IconRgb } from './uiIcons';

export interface IconRasterPixel {
  /** A tinta como escrita no atributo, depois da herança: 'currentColor', 'var(--icon-flat)', 'url(#icon-face)'... */
  readonly paint: string;
  /** O data-volume do g mais próximo ('shadow', 'shadow-soft', 'face', 'flat', 'light', 'contour', 'solid') ou null. */
  readonly layer: string | null;
  /** O data-hue do g mais próximo ou null. */
  readonly hue: string | null;
}

export interface IconRaster {
  readonly width: number;
  readonly height: number;
  /** Linha a linha, de cima para baixo; null = nada pintado (o fundo aparece). */
  readonly pixels: readonly (IconRasterPixel | null)[];
}

/** O elemento que o rasterizador não sabe pintar, com o caminho dele (`svg > g[2] > path[0]`, o mesmo de quem confere a grade). */
export class IconRasterError extends Error {
  constructor(readonly at: string, detail: string) {
    super(`${at}: ${detail}`);
    this.name = 'IconRasterError';
  }
}

type Point = readonly [number, number];
interface Subpath {
  readonly points: readonly Point[];
  readonly closed: boolean;
}

/** O que o filho herda do pai, como no SVG. */
interface Style {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: string;
  readonly fillRule: string;
  readonly dash: string | undefined;
}

interface Context {
  readonly style: Style;
  readonly dx: number;
  readonly dy: number;
  readonly layer: string | null;
  readonly hue: string | null;
}

/** Sem fill declarado o SVG pinta de preto; sem stroke, nada. */
const ROOT_STYLE: Style = { fill: 'black', stroke: 'none', strokeWidth: '1', fillRule: 'nonzero', dash: undefined };
const TRANSLATE = /^translate\(\s*(-?\d+)\s*[\s,]\s*(-?\d+)\s*\)$/;
const EPS = 1e-9;

const isWhole = (v: number): boolean => Math.abs(v - Math.round(v)) < EPS;
const isHalf = (v: number): boolean => isWhole(v - 0.5);

/** O tipo do segmento: horizontal, vertical, a 45° ou nenhum desses (inclinado). */
function kindOf(a: Point, b: Point): 'point' | 'h' | 'v' | 'd' | 'x' {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return 'point';
  if (Math.abs(dy) < EPS) return 'h';
  if (Math.abs(dx) < EPS) return 'v';
  return Math.abs(Math.abs(dx) - Math.abs(dy)) < EPS ? 'd' : 'x';
}

/** Os lados do caminho, com o que fecha cada subcaminho (o lado de volta ao começo). */
function edgesOf(subpaths: readonly Subpath[], closeAll: boolean): [Point, Point][] {
  const out: [Point, Point][] = [];
  for (const sp of subpaths) {
    const pts = sp.points;
    for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i]!, pts[i + 1]!]);
    if ((sp.closed || closeAll) && pts.length > 2) out.push([pts[pts.length - 1]!, pts[0]!]);
  }
  return out;
}

/** O elemento como subcaminhos de segmentos; recusa curva, arco e o retângulo arredondado. */
function geometryOf(node: IconNode, at: string): Subpath[] {
  const num = (name: string): number => {
    const v = Number(node.attrs[name] ?? 0);
    if (!Number.isFinite(v)) throw new IconRasterError(at, `${name} ${String(node.attrs[name])}: não é um número`);
    return v;
  };
  if (node.tag === 'rect') {
    if (node.attrs.rx !== undefined || node.attrs.ry !== undefined) throw new IconRasterError(at, 'rect arredondado (rx, ry): só o retângulo de cantos retos é pintado');
    const [x, y, w, h] = [num('x'), num('y'), num('width'), num('height')];
    return [{ points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true }];
  }
  const parsed = parsePathData(String(node.attrs.d ?? ''));
  if (parsed.error || parsed.commands.length === 0) throw new IconRasterError(at, `d ${String(node.attrs.d ?? '')}: caminho ilegível`);
  const out: { points: Point[]; closed: boolean }[] = [];
  let current: { points: Point[]; closed: boolean } | null = null;
  parsed.commands.forEach((c, i) => {
    if (c.op === 'M') {
      current = { points: [[c.args[0]!, c.args[1]!]], closed: false };
      out.push(current);
    } else if (c.op === 'L') {
      current!.points.push([c.args[0]!, c.args[1]!]);
    } else if (c.op === 'Z') {
      current!.closed = true;
    } else {
      throw new IconRasterError(at, `comando ${c.op} (#${i}): só se pinta com segmentos retos; curva e arco ficam fora do desenho na grade`);
    }
  });
  return out;
}

/** O ponto está sobre o segmento (o centro do pixel na borda conta como dentro). */
function onSegment(p: Point, a: Point, b: Point): boolean {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  if (Math.abs(cross) > EPS) return false;
  return p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
}

/** O número de voltas do contorno em torno do ponto (a regra do não-zero) e o de cruzamentos (par-ímpar). */
function winding(p: Point, edges: readonly (readonly [Point, Point])[]): { turns: number; crossings: number } {
  let turns = 0;
  let crossings = 0;
  for (const [a, b] of edges) {
    const up = a[1] <= p[1];
    if (up === b[1] <= p[1]) continue;
    const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (up ? cross > 0 : cross < 0) {
      turns += up ? 1 : -1;
      crossings++;
    }
  }
  return { turns, crossings };
}

/**
 * Pinta `put` nos pixels do preenchimento: os centros de dentro e os da borda. A borda de um corpo é coberta pelo traço do mesmo elemento ou do contorno que vem depois,
 * então contar o centro sobre a borda não muda o desenho final.
 */
function fillPixels(subpaths: readonly Subpath[], rule: string, width: number, height: number, dx: number, dy: number, put: (x: number, y: number) => void): void {
  const edges = edgesOf(subpaths, true).map(([a, b]): [Point, Point] => [[a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy]]);
  if (edges.length === 0) return;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const centre: Point = [x + 0.5, y + 0.5];
      if (edges.some(([a, b]) => onSegment(centre, a, b))) {
        put(x, y);
        continue;
      }
      const w = winding(centre, edges);
      if (rule === 'evenodd' ? w.crossings % 2 === 1 : w.turns !== 0) put(x, y);
    }
  }
}

/** Pinta `put` nos pixels do traço de 1 px de ponta quadrada: nos segmentos horizontais e verticais a faixa com as pontas, e a 45° os pixels cujo centro está no segmento. */
function strokePixels(subpaths: readonly Subpath[], at: string, dx: number, dy: number, put: (x: number, y: number) => void): void {
  for (const sp of subpaths) {
    const real = edgesOf([sp], false).filter(([a, b]) => kindOf(a, b) !== 'point');
    real.forEach(([a, b], i) => {
      const kind = kindOf(a, b);
      if (kind === 'x') throw new IconRasterError(at, `segmento de (${a[0]}, ${a[1]}) a (${b[0]}, ${b[1]}): só se traça na horizontal, na vertical e a 45°`);
      for (const v of [a[0], a[1], b[0], b[1]]) if (!isHalf(v)) throw new IconRasterError(at, `traço de 1 px em ${v}: a coordenada cai no meio do pixel (k + 0,5)`);
      // Uma quina mais fechada que um ângulo reto abre a ponta da emenda além do pixel: fica fora do que se mede.
      const next = real[(i + 1) % real.length]!;
      if (i + 1 < real.length || sp.closed) {
        const [u, v] = [[b[0] - a[0], b[1] - a[1]], [next[1][0] - next[0][0], next[1][1] - next[0][1]]] as const;
        if (u[0] * v[0] + u[1] * v[1] < -EPS) throw new IconRasterError(at, 'quina mais fechada que um ângulo reto: a emenda passa do pixel');
      }
      const [x0, y0, x1, y1] = [a[0] + dx, a[1] + dy, b[0] + dx, b[1] + dy];
      if (kind === 'h') {
        for (let x = Math.floor(Math.min(x0, x1)); x <= Math.floor(Math.max(x0, x1)); x++) put(x, Math.floor(y0));
      } else if (kind === 'v') {
        for (let y = Math.floor(Math.min(y0, y1)); y <= Math.floor(Math.max(y0, y1)); y++) put(Math.floor(x0), y);
      } else {
        const steps = Math.round(Math.abs(x1 - x0));
        const [sx, sy] = [Math.sign(x1 - x0), Math.sign(y1 - y0)];
        for (let k = 0; k <= steps; k++) put(Math.floor(x0 + k * sx), Math.floor(y0 + k * sy));
      }
    });
  }
}

/** O estilo do filho: o do pai com o que o nó declara por cima. */
function styleOf(node: IconNode, parent: Style): Style {
  const own = (name: string): string | undefined => {
    const v = node.attrs[name];
    return v === undefined || String(v) === 'inherit' ? undefined : String(v);
  };
  return {
    fill: own('fill') ?? parent.fill,
    stroke: own('stroke') ?? parent.stroke,
    strokeWidth: own('strokeWidth') ?? parent.strokeWidth,
    fillRule: own('fillRule') ?? parent.fillRule,
    dash: own('strokeDasharray') ?? parent.dash,
  };
}

/**
 * O desenho do ícone pixel a pixel. Cada elemento pinta, na ordem do documento (o último que pinta fica), primeiro o preenchimento e depois o traço; um `g` com
 * `translate(dx dy)` inteiro desloca o que está dentro; o que cai fora do viewBox não aparece. Assume um ícone que passa na regra da grade (viewBox 1:1, coordenadas na
 * paridade do traço). Lança `IconRasterError` com o caminho do elemento para tag fora de svg, g, rect e path, rect arredondado, curva e arco, segmento que não é
 * horizontal, vertical nem a 45°, traço que não é de 1 px, tracejado e preenchimento sem traço de aresta inclinada (o pixel da borda ficaria à escolha do navegador;
 * na face e no liso a borda é a do contorno que vem por cima, então vale).
 */
export function rasterizeIcon(icon: IconNode): IconRaster {
  if (icon.tag !== 'svg') throw new IconRasterError('svg', `a raiz é <${icon.tag}>, não <svg>`);
  const [width, height] = [Number(icon.attrs.width), Number(icon.attrs.height)];
  if (!(width >= 1) || !(height >= 1) || !isWhole(width) || !isWhole(height)) throw new IconRasterError('svg', `tamanho ${String(icon.attrs.width)} x ${String(icon.attrs.height)}: o desenho tem tamanho inteiro em pixels`);
  const pixels: (IconRasterPixel | null)[] = new Array<IconRasterPixel | null>(width * height).fill(null);

  const visit = (node: IconNode, at: string, parent: Context, root: boolean): void => {
    if (node.tag === 'svg' ? !root : node.tag !== 'g' && node.tag !== 'rect' && node.tag !== 'path') {
      throw new IconRasterError(at, `<${node.tag}> não é pintado: só svg, g, rect e path`);
    }
    const style = styleOf(node, parent.style);
    let [dx, dy] = [parent.dx, parent.dy];
    if (node.attrs.transform !== undefined) {
      const m = TRANSLATE.exec(String(node.attrs.transform));
      if (!m) throw new IconRasterError(at, `transform ${String(node.attrs.transform)}: só vale translate(dx dy) com deslocamento inteiro`);
      dx += Number(m[1]);
      dy += Number(m[2]);
    }
    const volume = node.attrs['data-volume'];
    const hue = node.attrs['data-hue'];
    const context: Context = {
      style, dx, dy,
      layer: volume !== undefined ? String(volume) : parent.layer,
      hue: hue !== undefined ? String(hue) : parent.hue,
    };
    if (node.tag === 'g' || node.tag === 'svg') {
      node.children.forEach((child, i) => visit(child, `${at} > ${child.tag}[${i}]`, context, false));
      return;
    }

    const subpaths = geometryOf(node, at);
    const put = (paint: string) => (x: number, y: number): void => {
      if (x >= 0 && y >= 0 && x < width && y < height) pixels[y * width + x] = { paint, layer: context.layer, hue: context.hue };
    };
    const stroked = style.stroke !== 'none';
    if (style.fill !== 'none') {
      if (!stroked && context.layer !== 'face' && context.layer !== 'flat') {
        for (const [a, b] of edgesOf(subpaths, true)) {
          const kind = kindOf(a, b);
          if (kind === 'd' || kind === 'x') throw new IconRasterError(at, 'preenchimento sem traço com aresta inclinada: o pixel da borda fica à escolha do navegador');
        }
      }
      fillPixels(subpaths, style.fillRule, width, height, dx, dy, put(style.fill));
    }
    if (stroked) {
      if (Number(style.strokeWidth) !== 1) throw new IconRasterError(at, `traço de largura ${style.strokeWidth}: só se mede o de 1 px`);
      if (style.dash !== undefined && style.dash !== 'none') throw new IconRasterError(at, `tracejado ${style.dash}: o traço é contínuo`);
      strokePixels(subpaths, at, dx, dy, put(style.stroke));
    }
  };
  visit(icon, 'svg', { style: ROOT_STYLE, dx: 0, dy: 0, layer: null, hue: null }, true);
  return { width, height, pixels };
}

/** O pixel (x, y) do desenho, ou null se nada o pinta ou se cai fora. */
export function iconRasterAt(raster: IconRaster, x: number, y: number): IconRasterPixel | null {
  if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) return null;
  return raster.pixels[y * raster.width + x] ?? null;
}

/** A imagem do desenho: (width + 2·margin) × (height + 2·margin) com o fundo e cada pixel pintado na cor que `colourOf` dá. */
export function paintIconRaster(raster: IconRaster, colourOf: (pixel: IconRasterPixel) => IconRgb, background: IconRgb, margin: number): RgbaImage {
  const [width, height] = [raster.width + 2 * margin, raster.height + 2 * margin];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([background[0], background[1], background[2], 255], i * 4);
  for (let y = 0; y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      const pixel = raster.pixels[y * raster.width + x];
      if (!pixel) continue;
      const c = colourOf(pixel);
      data.set([c[0], c[1], c[2], 255], ((y + margin) * width + x + margin) * 4);
    }
  }
  return { width, height, data };
}
