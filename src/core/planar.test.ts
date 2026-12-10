import { describe, expect, it } from 'vitest';
import { lineSeg, quantizeHalfTwip, type Piece, type Point, type Segment } from './geometry';
import { splitAtCrossings, closedPathShape, layeredRegionsOfLoops, regionOfLoops, unionOfLoops } from './planar';
import { closeSlivers, splitOverlaps } from './sliverRepair';
import { fusionMerge, fusionPieceShape, type FusionPiece } from './fusionProps';
import { emptyShape, fillAt, mergeShapes, shapeBounds, shapeFaces, summarizeShape, type Fill, type Shape } from './shape';

const RED: Fill = { color: '#ff0000' };
const BLUE: Fill = { color: '#0000ff' };
/** Retângulo horário na tela (x, y, w, h). */
const rect = (x: number, y: number, w: number, h: number): Segment[] => {
  const p: Point[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  return p.map((a, i) => lineSeg(a, p[(i + 1) % 4]!));
};
/** O mesmo retângulo no sentido contrário (um buraco). */
const hole = (x: number, y: number, w: number, h: number): Segment[] => rect(x, y, w, h).map((s) => lineSeg(s.b, s.a)).reverse();

describe('regionOfLoops', () => {
  it('um grupo com voltas diferentes de zero = unionOfLoops de hoje (mesmas arestas)', () => {
    const loops = [rect(0, 0, 100, 100), rect(50, 50, 100, 100)];
    const a = regionOfLoops([loops], (w) => w[0] !== 0, RED);
    const b = unionOfLoops(loops, RED);
    expect(a).toEqual(b);
    expect(a.edges.length).toBe(8);
  });

  it('retângulo menos faixa (r ≠ 0 e o = 0) = retângulo menor', () => {
    const band = [rect(0, 0, 100, 100), hole(10, 10, 80, 80)];
    const r = regionOfLoops([[rect(0, 0, 100, 100)], band], (w) => w[0] !== 0 && w[1] === 0, RED);
    expect(shapeBounds(r)).toMatchObject({ minX: 10, minY: 10, maxX: 90, maxY: 90 });
  });

  it('um buraco anti-horário fica de fora', () => {
    const r = regionOfLoops([[rect(0, 0, 100, 100), hole(40, 40, 20, 20)]], (w) => w[0] !== 0, RED);
    expect(summarizeShape(r)).toBeDefined();
    expect(r.edges.length).toBe(8);
  });

  it('a grade de meio twip leva os cruzamentos para o meio twip', () => {
    const diamond: Point[] = [[50, -1], [103, 50], [50, 101], [-3, 50]];
    const loop = diamond.map((p, i) => lineSeg(p, diamond[(i + 1) % 4]!));
    const r = regionOfLoops([[rect(0, 0, 100, 100), loop]], (w) => w[0] !== 0, RED, quantizeHalfTwip);
    expect(r.edges.some((e) => e.seg.b[1] !== Math.round(e.seg.b[1]) || e.seg.a[1] !== Math.round(e.seg.a[1]))).toBe(true);
    for (const e of r.edges) for (const p of [e.seg.a, e.seg.b]) for (const v of p) expect(Math.abs(v * 40 - Math.round(v * 40))).toBeLessThan(1e-6);
  });
});

describe('layeredRegionsOfLoops', () => {
  const inside = (w: readonly number[]) => w[0] !== 0;

  it('uma camada = regionOfLoops (as mesmas arestas)', () => {
    const loops = [rect(0, 0, 100, 100), rect(50, 50, 100, 100)];
    expect(layeredRegionsOfLoops([{ groups: [loops], inside, fill: RED }])).toEqual(regionOfLoops([loops], inside, RED));
  });

  it('a camada de cima vence e o desenho é o de pintar uma por cima da outra (mergeShapes)', () => {
    const under = rect(0, 0, 100, 100);
    const over = rect(60, 40, 100, 100);
    const layered = layeredRegionsOfLoops([
      { groups: [[under]], inside, fill: RED },
      { groups: [[over]], inside, fill: BLUE },
    ]);
    const painted = mergeShapes(unionOfLoops([under], RED), unionOfLoops([over], BLUE));
    expect(fillAt(layered, [30, 30])).toEqual(RED);
    expect(fillAt(layered, [80, 60])).toEqual(BLUE);
    expect(fillAt(layered, [140, 120])).toEqual(BLUE);
    expect(fillAt(layered, [30, 120])).toBeNull();
    expect(shapeFaces(layered).map((f) => [f.fill.color, f.area]).sort()).toEqual(shapeFaces(painted).map((f) => [f.fill.color, f.area]).sort());
  });

  it('a mesma cor nas duas camadas se une (a divisa some)', () => {
    const r = layeredRegionsOfLoops([
      { groups: [[rect(0, 0, 100, 100)]], inside, fill: RED },
      { groups: [[rect(50, 0, 100, 100)]], inside, fill: RED },
    ]);
    expect(shapeFaces(r)).toHaveLength(1);
    expect(shapeBounds(r)).toMatchObject({ minX: 0, maxX: 150 });
  });

  it('camadas que dividem parte do contorno saem com o mesmo corte nas duas: nenhuma cor fica com laço aberto', () => {
    // A de baixo é o retângulo inteiro; a de cima divide com ela o lado da esquerda inteiro e a metade do de cima e do de baixo: o contorno comum
    // é cortado onde a de cima termina (x = 60) e as duas camadas usam o mesmo corte.
    const r = layeredRegionsOfLoops([
      { groups: [[rect(0, 0, 100, 100)]], inside, fill: RED },
      { groups: [[rect(0, 0, 60, 100)]], inside, fill: BLUE },
    ]);
    expect(shapeFaces(r).map((f) => [f.fill.color, f.area]).sort()).toEqual([['#0000ff', 6000], ['#ff0000', 4000]]);
    // Cada preenchimento fecha: o laço de cada cor tem um lado que sai de cada vértice por onde chega um.
    for (const color of ['#ff0000', '#0000ff']) {
      const balance = new Map<string, number>();
      const bump = (p: Point, d: number) => balance.set(`${p}`, (balance.get(`${p}`) ?? 0) + d);
      for (const e of r.edges) {
        if (e.right?.color === color) (bump(e.seg.a, 1), bump(e.seg.b, -1));
        if (e.left?.color === color) (bump(e.seg.b, 1), bump(e.seg.a, -1));
      }
      expect([...balance.values()].every((v) => v === 0), color).toBe(true);
    }
  });
});

describe('closedPathShape (tirado do draw_path)', () => {
  const GREEN_STROKE = { color: '#00ff00', thickness: 1 };
  it('closedPathShape: horário, laço que cruza a si mesmo vira a união com o traço cortado', () => {
    // Horário na tela: o preenchimento fica à direita de cada lado, e o traço vai em cada aresta.
    const square = closedPathShape(rect(0, 0, 100, 100), RED, GREEN_STROKE);
    expect(square.edges).toHaveLength(4);
    expect(square.edges.every((e) => e.left === null && e.right === RED && e.stroke === GREEN_STROKE)).toBe(true);
    // Anti-horário é invertido: a mesma forma, com o preenchimento à direita de cada lado.
    const reversed = closedPathShape(hole(0, 0, 100, 100), RED, null);
    expect(reversed.edges).toHaveLength(4);
    expect(reversed.edges.every((e) => e.left === null && e.right === RED && e.stroke === null)).toBe(true);
    expect(shapeFaces(reversed).map((f) => f.area)).toEqual([10000]);
    // O laço em oito (a gravata) cruza a si mesmo em (50, 50): a união dos laços (não nulo) com o traço nas arestas já cortadas.
    const bow: Point[] = [[0, 0], [100, 100], [100, 0], [0, 100]];
    const loop = bow.map((p, i) => lineSeg(p, bow[(i + 1) % 4]!));
    const crossed = closedPathShape(loop, RED, GREEN_STROKE);
    expect(crossed.edges.filter((e) => e.stroke).length).toBe(6);
    expect(crossed.edges.some((e) => samePointXY(e.seg.a, [50, 50]) || samePointXY(e.seg.b, [50, 50]))).toBe(true);
    expect(shapeFaces(crossed).length).toBe(2);
    // Sem traço, só a região: nenhuma aresta com traço.
    expect(closedPathShape(loop, RED, null).edges.some((e) => e.stroke)).toBe(false);
  });
});

const samePointXY = (p: Point, q: Point): boolean => p[0] === q[0] && p[1] === q[1];

describe('entrada hostil: muitos cruzamentos', () => {
  it('400 retas que se cruzam todas (~80 mil pontos de corte) dividem em tempo de segundos, não de meio minuto (snapToCuts era O(N^3): 30 s medidos)', () => {
    const segs: Segment[] = [];
    for (let i = 0; i < 400; i++) {
      const a = (i / 400) * Math.PI;
      segs.push(lineSeg([300 * Math.cos(a) + 0.05 * i, 300 * Math.sin(a)], [-300 * Math.cos(a) + 0.03 * i, -300 * Math.sin(a)]));
    }
    const t = performance.now();
    const pieces = splitAtCrossings(segs);
    // Mesma divisão de antes do índice (medida: 60821 pedaços); a folga é para máquina lenta (medido 1,6 s).
    expect(pieces.length).toBe(60821);
    expect(performance.now() - t).toBeLessThan(15000);
  }, 60000);
});

describe('closeSlivers', () => {
  const edge = (a: Point, b: Point, left: Fill | null, right: Fill | null) => ({ seg: lineSeg(a, b), left, right, stroke: null });
  it('deixa como está o que já fecha', () => {
    const edges = [edge([0, 0], [10, 0], null, RED), edge([10, 0], [10, 10], null, RED), edge([10, 10], [0, 0], null, RED)];
    expect(closeSlivers(edges)).toEqual(edges);
  });
  it('um pedaço minúsculo solto some, e o laço fecha', () => {
    const closed = [edge([0, 0], [10, 0], null, RED), edge([10, 0], [10, 10], null, RED), edge([10, 10], [0, 0], null, RED)];
    const stray = edge([10, 0], [10.05, 0], null, RED);
    const out = closeSlivers([...closed, stray]);
    expect(out).toHaveLength(3);
  });
});

describe('closeSlivers: a lente fina (K36)', () => {
  const GREEN: Fill = { color: '#00ff00' };
  const edge = (a: Point, b: Point, left: Fill | null, right: Fill | null) => ({ seg: lineSeg(a, b), left, right, stroke: null });
  const triangle = [edge([0, 0], [10, 0], null, RED), edge([10, 0], [10, 10], null, RED), edge([10, 10], [0, 0], null, RED)];
  // Um laço verde fechado por A (0, 0) → X → D (0, 1) e pela aresta A-D de baixo (o verde à esquerda dela, de D para A).
  const green = (d: number) => [edge([0, 0], [-10, 0], null, GREEN), edge([-10, 0], [0, d], null, GREEN)];
  it('fecha a lente de 1 px com aresta direta (K36)', () => {
    // A aresta A-D, de 1 px, traz o vermelho à direita a mais: o vermelho fica aberto em A e D, e só ela tira o desequilíbrio dos dois (a busca de pedaços minúsculos não chega: 1 px).
    const lens = edge([0, 0], [0, 1], GREEN, RED);
    const out = closeSlivers([...triangle, ...green(1), lens]);
    expect(out).toEqual([...triangle, ...green(1), { ...lens, right: null }]);
  });
  it('não usa aresta direta maior que 1,5 px', () => {
    const edges = [...triangle, ...green(2), edge([0, 0], [0, 2], GREEN, RED)];
    expect(closeSlivers(edges)).toEqual(edges);
  });
  it('a aresta que ficaria nua não é lente: o desequilíbrio fica como está', () => {
    const edges = [...triangle, edge([0, 0], [0, 1], null, RED)];
    expect(closeSlivers(edges)).toEqual(edges);
  });
  it('nunca troca uma cor por outra', () => {
    // Azul e vermelho dos dois lados da aresta direta: tirar um deixa o outro, e a aresta nunca troca de cor.
    const lens = edge([0, 0], [0, 1], BLUE, RED);
    const out = closeSlivers([...triangle, lens]);
    for (const e of out) expect([null, RED, BLUE]).toContainEqual(e.left);
    expect(out.find((e) => e.seg.b[1] === 1)?.right === null || out.find((e) => e.seg.b[1] === 1)?.right === RED).toBe(true);
  });
});

describe('layeredRegionsOfLoops do K36: nenhum vértice aberto', () => {
  it('as duas camadas do K36 na meia grade fecham o azul e o vermelho em todo vértice', () => {
    const shape = fusionPieceShape(
      {
        kind: 'layers',
        layers: [
          { loops: [{ start: [0, 0], segments: [{ to: [-400, -100], control: [-400, 0] }, { to: [-400, 0] }, { to: [0, 0] }] }], rule: 'nonzero', fill: '#ff0000' },
          { loops: [{ start: [-400, -100], segments: [{ to: [0, -100], control: [-400, 0] }, { to: [-1360, 0] }, { to: [-400, -100], control: [0, -100] }] }], rule: 'nonzero', fill: '#0000ff' },
        ],
      },
      [0, 0],
      'halfTwip',
    );
    const net = new Map<string, number>();
    const at = (k: string, n: number): void => void net.set(k, (net.get(k) ?? 0) + n);
    const vk = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;
    for (const e of shape.edges) {
      for (const [fill, dir] of [[e.right, 1], [e.left, -1]] as const) {
        if (!fill) continue;
        at(`${fill.color}|${vk(dir > 0 ? e.seg.a : e.seg.b)}`, 1);
        at(`${fill.color}|${vk(dir > 0 ? e.seg.b : e.seg.a)}`, -1);
      }
    }
    expect([...net].filter(([, n]) => n !== 0)).toEqual([]);
  });
});

describe('splitOverlaps (K34, K35)', () => {
  const item = (a: Point, b: Point) => ({ piece: { seg: lineSeg(a, b), t0: 0, t1: 1 } });
  it('parte o pedaço reto nas pontas do outro que cai sobre ele', () => {
    const out = splitOverlaps([item([-25, -5], [0, -5]), item([-24.65, -5], [-25, -5])]);
    expect(out.map((o) => [o.piece.seg.a[0], o.piece.seg.b[0]])).toEqual([[-25, -24.65], [-24.65, 0], [-24.65, -25]]);
  });
  it('um pedaço de curva achatado pela grade conta como reto; a curva de verdade e o que não está na mesma reta ficam inteiros', () => {
    const flat = { piece: { seg: { a: [-24.65, -5], c: [-24.825, -5], b: [-25, -5], line: false } as Segment, t0: 0, t1: 1 } };
    expect(splitOverlaps([item([-25, -5], [0, -5]), flat])).toHaveLength(3);
    const bent = { piece: { seg: { a: [-24.65, -5], c: [-24.8, -4.9], b: [-25, -5], line: false } as Segment, t0: 0, t1: 1 } };
    expect(splitOverlaps([item([-25, -5], [0, -5]), bent])).toHaveLength(2);
    expect(splitOverlaps([item([-25, -5], [0, -5]), item([-24, -4], [-20, -4])])).toHaveLength(2);
  });
  it('os t0 e t1 dos pedaços novos ficam dentro do intervalo do pedaço de que saíram', () => {
    const [a, b] = splitOverlaps([{ piece: { seg: lineSeg([0, 0], [10, 0]), t0: 0.2, t1: 0.6 } }, item([4, 0], [12, 0])]);
    expect(a!.piece.t0).toBeCloseTo(0.2);
    expect(a!.piece.t1).toBeCloseTo(0.2 + 0.4 * 0.4);
    expect(b!.piece.t1).toBeCloseTo(0.6);
  });
});

describe('splitOverlaps com involved: só os pares com um pedaço cortado', () => {
  const item = (a: Point, b: Point, t0 = 0, t1 = 1) => ({ piece: { seg: lineSeg(a, b), t0, t1 } });
  const cut = (it: { piece: Piece }) => it.piece.t0 > 0 || it.piece.t1 < 1;
  it('o par com um pedaço cortado se corta como sem o filtro, qualquer que seja a ordem', () => {
    const whole = item([-25, -5], [0, -5]);
    const tail = item([-24.65, -5], [-25, -5], 0.3, 1);
    expect(splitOverlaps([whole, tail], cut).map((o) => [o.piece.seg.a[0], o.piece.seg.b[0]])).toEqual(splitOverlaps([whole, tail]).map((o) => [o.piece.seg.a[0], o.piece.seg.b[0]]));
    expect(splitOverlaps([tail, whole], cut)).toHaveLength(3);
  });
  it('duas retas inteiras que se sobrepõem ficam como estão', () => {
    const items = [item([0, 0], [12, 0]), item([5, 0], [17, 0])];
    expect(splitOverlaps(items, cut)).toEqual(items);
  });
  it('as 2000 escalonadas inteiras não são cortadas com o filtro de pedaço cortado', () => {
    const items = Array.from({ length: 2000 }, (_, i) => item([i * 5, 0], [i * 5 + 12, 0]));
    expect(splitOverlaps(items, cut)).toHaveLength(2000);
  });
  it('nenhum involved: devolve a lista sem cortar', () => {
    const items = [item([-25, -5], [0, -5]), item([-24.65, -5], [-25, -5])];
    expect(splitOverlaps(items, () => false)).toEqual(items);
  });
  it('um involved só corta os pares dele: as duas inteiras que se sobrepõem ficam, a que ele toca é cortada', () => {
    const items = [item([0, 0], [12, 0]), item([5, 0], [17, 0]), item([30, 0], [40, 0], 0.1, 0.9), item([35, 0], [50, 0])];
    const out = splitOverlaps(items, (_, i) => i === 2);
    // As duas primeiras ficam inteiras; a 4a cai sobre a ponta do involved (40) e ele sobre a ponta dela (35): 2 + 2 pedaços.
    expect(out).toHaveLength(6);
    expect(out.slice(0, 2)).toEqual(items.slice(0, 2));
  });
});

describe('mergeShapes: K35', () => {
  it('fundir de novo o K35 mantém a aresta do alto (área 145,8 px²)', () => {
    const step = (piece: FusionPiece): Shape => fusionPieceShape(piece, [0, 0], 'twip');
    const base = fusionMerge(emptyShape(), step({ kind: 'rect', box: [[-500, -100], [-480, -80]], radius: 1, fill: '#ff0000', stroke: { color: '#000000', thickness: 1 } }), 'twip');
    const loops = step({ kind: 'loops', loops: [{ start: [-500, -100], segments: [{ to: [0, 0] }, { to: [900, 0] }] }, { start: [0, -100], segments: [{ to: [-500, 0] }, { to: [-500, -100] }] }], rule: 'nonzero', fill: '#ff0000' });
    const once = fusionMerge(base, loops, 'twip');
    const twice = fusionMerge(once, loops, 'twip');
    const red = (x: Shape): number => summarizeShape(x).fills['#ff0000']?.area ?? 0;
    expect(red(once)).toBeCloseTo(145.8, 1);
    expect(red(twice)).toBeCloseTo(145.8, 1);
  });
});

describe('splitOverlaps: entrada hostil', () => {
  const asItem = (seg: Segment) => ({ piece: { seg, t0: 0, t1: 1 } });
  it('os ~60 mil pedaços de 400 retas cruzadas passam em tempo de segundos (era O(P^2): ~3,6e9 testes de caixa)', () => {
    const segs: Segment[] = [];
    for (let i = 0; i < 400; i++) {
      const a = (i / 400) * Math.PI;
      segs.push(lineSeg([300 * Math.cos(a) + 0.05 * i, 300 * Math.sin(a)], [-300 * Math.cos(a) + 0.03 * i, -300 * Math.sin(a)]));
    }
    const items = splitAtCrossings(segs).map((p) => ({ piece: { seg: p.seg, t0: 0, t1: 1 } }));
    const t = performance.now();
    const out = splitOverlaps(items);
    // Mesma divisão de antes do índice (60862: 41 pedaços vizinhos quase colineares); a folga é para máquina lenta.
    expect(out).toHaveLength(60862);
    expect(performance.now() - t).toBeLessThan(10000);
  }, 120000);
  it('2000 retas colineares escalonadas (cada uma sobrepõe só as vizinhas) cortam em tempo de segundos e sem explosão de pedaços', () => {
    const items = Array.from({ length: 2000 }, (_, i) => asItem(lineSeg([i * 5, 0], [i * 5 + 12, 0])));
    const t = performance.now();
    const out = splitOverlaps(items);
    expect(performance.now() - t).toBeLessThan(10000);
    // Cada reta de 12 cai sobre as pontas de 2 vizinhas à frente e de 2 atrás: no máximo 5 pedaços.
    expect(out.length).toBeGreaterThan(items.length);
    expect(out.length).toBeLessThanOrEqual(items.length * 5);
  }, 120000);
  it('o mesmo resultado em retas na diagonal e na vertical (agrupamento por reta não depende do eixo)', () => {
    const diag = splitOverlaps([asItem(lineSeg([0, 0], [10, 10])), asItem(lineSeg([4, 4], [14, 14]))]);
    expect(diag).toHaveLength(4);
    const vert = splitOverlaps([asItem(lineSeg([3, 0], [3, 10])), asItem(lineSeg([3, 14], [3, 4]))]);
    expect(vert).toHaveLength(4);
  });
});
