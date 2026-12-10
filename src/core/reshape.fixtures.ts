// Cenas dos cenários rs-* (os roteiro de ações) para os testes do remodelar.
import type { RefShape } from './refCompare';
import type { Point } from './geometry';
import type { GroupUiStep } from './groupScenario';
import { stepShape } from './scenario';
import { mergeShapes, type Shape } from './shape';

/**
 * O oval [320,40,480,240] dos cenários rs-*: o original põe os vértices de cima e de baixo da esquerda em x = 343,4 e o `ovalShape` em 343,45
 * (6868,8 twips). Diferença conhecida do oval, fora do  (o original arredonda de um jeito que não é "meio twip para baixo" em todos
 * os tamanhos: 6868,8 vai para 6868, mas 3282,8 vai para 3283): os testes partem do oval do original para conferir os cortes na grade de meio
 * twip sem folga.
 */
export const refBigOval = (shape: Shape): Shape => {
  const fix = (p: Point): Point => (p[0] === 343.45 ? [343.4, p[1]] : p);
  return { edges: shape.edges.map((e) => ({ ...e, seg: { ...e.seg, a: fix(e.seg.a), b: fix(e.seg.b) } })) };
};

/**
 * `shape` com cada ponta e controle que o original exportou a 1 twip de distância (o arredondamento do oval do original difere do `ovalShape` em
 * 1 twip em alguns vértices) trocado pelo ponto do original. Só os pontos de arestas que o remodelar não mudou aparecem no export iguais
 * aos da cena de partida; os outros (cortados, entortados) ficam como estão.
 */
export function snapToRef(shape: Shape, ref: RefShape): Shape {
  const theirs = ref.edges.flatMap((f) => f.points);
  const snap = (p: Point): Point => theirs.find((q) => (q[0] !== p[0] || q[1] !== p[1]) && Math.abs(q[0] - p[0]) <= 0.0501 && Math.abs(q[1] - p[1]) <= 0.0501) ?? p;
  return { edges: shape.edges.map((e) => ({ ...e, seg: { ...e.seg, a: snap(e.seg.a), c: e.seg.line ? e.seg.c : snap(e.seg.c), b: snap(e.seg.b) } })) };
}

/** A cena de montagem de um roteiro (`steps` de `rect`, `oval` e `line`), fundida na ordem; os ovais partem do que o original exportou (`ref`), se dado. */
export function sceneFromSteps(steps: readonly GroupUiStep[], ref?: RefShape): Shape {
  let scene: Shape = { edges: [] };
  for (const step of steps) {
    if (step[0] === 'line') {
      scene = mergeShapes(scene, stepShape(['line', step[1], null, step[3]]));
    } else if (step[0] === 'rect' || step[0] === 'oval') {
      // Os roteiros rs-* só têm cor sólida (o gradiente não entra aqui).
      const [kind, [left, top, right, bottom], fill, stroke, thickness] = step as [typeof step[0], typeof step[1], string | null, string | null, number?];
      const spec = thickness === undefined || !stroke ? stroke : { color: stroke, thickness, cap: 'round' as const, join: 'round' as const, miter: 3 };
      const drawn = stepShape([kind, { left, top, right, bottom }, fill, spec]);
      scene = mergeShapes(scene, kind === 'oval' && ref ? snapToRef(drawn, ref) : drawn);
    }
  }
  return scene;
}
