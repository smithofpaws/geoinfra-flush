// O campo de texto como objeto do palco. Segue o bitmap (src/core/bitmap.ts): um GroupElement com `text`, shape vazio e
// elements [], que só muda pela matriz. Quadrilátero, caixa, clique e retângulo da seleção, e as marcas do destaque. Regra em
// ("Objeto do palco") e nas capturas.
import { applyMatrix, compose, IDENTITY, invert, type Matrix } from '../affine';
import type { FrameElement } from '../document';
import { gridApply } from '../fixedMatrix';
import type { Box, Point } from '../geometry';
import type { Quad } from '../selection';
import { fieldBox } from './field';

/** A amostra "Other elements" de fábrica do destaque. */
export const TEXT_HIGHLIGHT_COLOR = '#0066ff';
/** O quadrado de cada canto do destaque, em pixels de tela, centrado no canto. */
export const TEXT_CORNER_SQUARE_PX = 5;

export const isTextField = (e: FrameElement): boolean => e.text !== undefined;

/** A caixa local do campo (a área com a margem de 2 px): fieldBox. null se não é texto. */
export const textLocalBox = (e: FrameElement): Box | null => (e.text ? fieldBox(e.text) : null);

/** Os 4 cantos da caixa do campo levados pela matriz (gridApply), TL, TR, BR, BL. null se não é texto. */
export function textQuad(e: FrameElement): Quad | null {
  const b = textLocalBox(e);
  if (!b) return null;
  const m = e.matrix ?? IDENTITY;
  return [gridApply(m, [b.minX, b.minY]), gridApply(m, [b.maxX, b.minY]), gridApply(m, [b.maxX, b.maxY]), gridApply(m, [b.minX, b.maxY])];
}

/** A caixa alinhada aos eixos do quadrilátero. */
export function textBox(e: FrameElement): Box | null {
  const q = textQuad(e);
  if (!q) return null;
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * As caixas dos campos de texto de uma lista de elementos, em coordenadas de quem os leva: `outer` é a matriz da lista. A matriz de cada elemento é relativa à do grupo de fora, então o texto
 * de dentro de grupos e instâncias leva a composição de todas.
 */
export function textBoxesIn(elements: readonly FrameElement[], outer: Matrix): Box[] {
  const boxes: Box[] = [];
  const walk = (list: readonly FrameElement[], at: Matrix): void => {
    for (const e of list) {
      const total = compose(at, e.matrix ?? IDENTITY);
      const b = textBox({ ...e, matrix: total });
      if (b) boxes.push(b);
      else if (e.elements.length) walk(e.elements, total);
    }
  };
  walk(elements, outer);
  return boxes;
}

/** p dentro do quadrilátero (o campo inteiro, não só as letras), com `tolerance` em px do palco. */
export function hitsText(e: FrameElement, p: Point, tolerance: number): boolean {
  const b = textLocalBox(e);
  if (!b) return false;
  const inv = invert(e.matrix ?? IDENTITY);
  if (!inv) return false;
  const [x, y] = applyMatrix(inv, p);
  // A tolerância é em px do palco: cada eixo local a leva pela inversa.
  const tx = tolerance * Math.hypot(inv.a, inv.c);
  const ty = tolerance * Math.hypot(inv.b, inv.d);
  return x >= b.minX - tx && x <= b.maxX + tx && y >= b.minY - ty && y <= b.maxY + ty;
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const segmentsCross = (a: Point, b: Point, c: Point, d: Point): boolean => {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0);
};

/** O quadrilátero encosta no retângulo: algum canto dentro, algum lado cruza o retângulo ou o retângulo está dentro dele. */
export function textTouchesRect(e: FrameElement, rect: Box): boolean {
  const q = textQuad(e);
  if (!q) return false;
  if (q.some((p) => p[0] >= rect.minX && p[0] <= rect.maxX && p[1] >= rect.minY && p[1] <= rect.maxY)) return true;
  const corners: Point[] = [[rect.minX, rect.minY], [rect.maxX, rect.minY], [rect.maxX, rect.maxY], [rect.minX, rect.maxY]];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (segmentsCross(q[i]!, q[(i + 1) % 4]!, corners[j]!, corners[(j + 1) % 4]!)) return true;
  const inside = (p: Point) => {
    const s = [0, 1, 2, 3].map((i) => cross(q[i]!, q[(i + 1) % 4]!, p));
    return s.every((v) => v >= 0) || s.every((v) => v <= 0);
  };
  return corners.every(inside);
}

/** O destaque: o quadrilátero em 1 px de tela e um quadrado de 5 × 5 px de tela centrado em cada canto (quem desenha escolhe o px). */
export function textMarks(e: FrameElement): { readonly quad: Quad; readonly corners: readonly Point[] } | null {
  const quad = textQuad(e);
  return quad ? { quad, corners: [...quad] } : null;
}
