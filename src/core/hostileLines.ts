// As duas entradas hostis da fusão de retas (400 retas que se cruzam e 2000 retas colineares escalonadas) num só lugar, para o teste de tempo
// (`hostileLines.test.ts`) e a linha do medirem a mesma coisa pela `mergeShapes`.
import { shapeFromDrag } from './drawingTools';
import type { Point } from './geometry';
import { mergeShapes, type Shape } from './shape';

const STYLE = { fill: null, stroke: { color: '#000000', thickness: 1 } };

function linesShape(lines: readonly (readonly [Point, Point])[]): Shape {
  return { edges: lines.flatMap(([a, b]) => shapeFromDrag('line', a, b, false, STYLE)?.edges ?? []) };
}

/** 400 retas pelo centro, em ângulos vizinhos e com os extremos deslocados: quase todas se cruzam (as ~60 mil peças do `splitOverlaps`). */
export function crossedLines(n = 400): Shape {
  const lines: [Point, Point][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI;
    lines.push([[300 * Math.cos(a) + 0.05 * i, 300 * Math.sin(a)], [-300 * Math.cos(a) + 0.03 * i, -300 * Math.sin(a)]]);
  }
  return linesShape(lines);
}

/** 2000 retas de 12 px sobre o eixo x, uma a cada 5 px: cada uma sobrepõe só as vizinhas. */
export function staggeredLines(n = 2000): Shape {
  return linesShape(Array.from({ length: n }, (_, i): [Point, Point] => [[i * 5, 0], [i * 5 + 12, 0]]));
}

/** A fusão do desenho: a primeira reta já está no palco e as outras entram juntas, como num caminho do draw_path. */
export function mergeLines(shape: Shape): Shape {
  return mergeShapes({ edges: shape.edges.slice(0, 1) }, { edges: shape.edges.slice(1) });
}
