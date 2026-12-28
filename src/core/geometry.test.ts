import { describe, expect, it } from 'vitest';
import { SNAP, closestPoint, curveSeg, distanceToSegment, foldedMinima, intersect, isSpike, lineSeg, nearSameGeometry, pointAt, reverse, sameGeometry, samePoint, segmentLength, snappedIntersect, splitAt, splitMany, subSegment, tAtLength, type Point, type Segment } from './geometry';

const curve = (a: [number, number], c: [number, number], b: [number, number]): Segment => ({ a, c, b, line: false });

describe('intersect com curvas coincidentes', () => {
  it('a mesma curva em sentido oposto termina e só devolve as pontas', () => {
    const s = curve([225.5, 120.5], [269, 120.5], [299.75, 129.3]);
    const reversed = curve([299.75, 129.3], [269, 120.5], [225.5, 120.5]);
    const hits = intersect(s, reversed);
    expect(hits.map((h) => h.point).sort()).toEqual([[225.5, 120.5], [299.75, 129.3]].sort());
  });
});

describe('intersect com um pedaço da curva', () => {
  // A fusão corta uma aresta em pedaços; o corte do Ungroup (cutSelect) compara o contorno inteiro com as arestas já cortadas, então um arco encontra a metade dele. A subdivisão
  // mantinha as caixas se tocando ao longo do trecho e dobrava os pares a cada nível: o arco contra a própria metade não terminava (minutos), e pedaços com a junção na grade de
  // twips (a ponta fora da curva por alguns milésimos de pixel) levavam segundos e devolviam milhares de cruzamentos que não existem.
  it('intersect: um arco contra a metade dele termina e só devolve as pontas', () => {
    const arc = curve([366.55, 298.75], [369.45, 256.3], [384, 230.25]);
    const [head, tail] = splitAt(arc, 0.5);
    for (const half of [head, tail]) {
      const started = performance.now();
      const hits = intersect(arc, half);
      expect(performance.now() - started).toBeLessThan(1000);
      // Nenhum cruzamento isolado: no máximo as pontas do pedaço, que encostam no arco.
      expect(hits.length).toBeLessThanOrEqual(3);
      for (const h of hits) expect([half.a, half.b, arc.a, arc.b].some((p) => Math.hypot(p[0] - h.point[0], p[1] - h.point[1]) < 1e-6)).toBe(true);
    }
    expect(intersect(arc, head).some((h) => Math.abs(h.t1 - 0.5) < 1e-6 && h.t2 === 1)).toBe(true);
  });

  it('intersect: o resto de um arco cortado na grade de twips (as duas curvas quase coincidem) termina e não inventa cruzamentos', () => {
    // O par que travou o Ungroup (semente 233 do mcp-fuzz): 6,5 s e 12.246 cruzamentos antes.
    const whole = curve([169.4, 367.2], [156.8, 374.95], [139, 374.95]);
    const rest = curve([168.8, 367.55], [156.39473559856415, 374.95], [139, 374.95]);
    const started = performance.now();
    const hits = intersect(whole, rest);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(hits.length).toBeLessThanOrEqual(3);
    expect(hits.some((h) => Math.abs(h.t1 - 1) < 1e-6 && Math.abs(h.t2 - 1) < 1e-6)).toBe(true);
    // O mesmo no outro sentido e com o pedaço curto do começo (487 ms e 4.095 cruzamentos antes).
    const head = curve([169.4, 367.2], [169.11312744617462, 367.3764493882656], [168.8, 367.55]);
    expect(intersect(rest, whole).length).toBeLessThanOrEqual(3);
    expect(intersect(whole, head).length).toBeLessThanOrEqual(3);
  });

  it('intersect: cruzamentos de verdade seguem achados (X, T e tangência) e o orçamento da subdivisão não os corta', () => {
    const arch = curve([0, 0], [50, 100], [100, 0]);
    const valley = curve([0, 40], [50, -60], [100, 40]);
    const cross = intersect(arch, valley);
    expect(cross).toHaveLength(2);
    for (const h of cross) expect(Math.abs(pointAt(arch, h.t1)[1] - pointAt(valley, h.t2)[1])).toBeLessThan(1e-3);
    // Tangência: o arco e o espelho dele encostam só no ponto mais alto, (50, 50), com a mesma tangente horizontal.
    const mirror = curve([0, 100], [50, 0], [100, 100]);
    const tangent = intersect(arch, mirror);
    expect(tangent.length).toBeGreaterThanOrEqual(1);
    for (const h of tangent) expect(Math.hypot(h.point[0] - 50, h.point[1] - 50)).toBeLessThan(1e-2);
  });
});

describe('distanceToSegment em curvas', () => {
  // cutSelect decide "sobre o contorno" com distância < 1e-6: um ponto da própria curva tem de dar ~0, não 1e-5.
  it('ponto da própria curva fica a menos de 1e-9', () => {
    const s = curve([330, 150], [330, 162.4], [299.25, 171.2]);
    for (const t of [0.5, 0.37, 0.9999995 / 2, 0.123456]) expect(distanceToSegment(s, pointAt(s, t))).toBeLessThan(1e-9);
  });
});

describe('closestPoint', () => {
  const line = (a: [number, number], b: [number, number]): Segment => ({ a, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, line: true });

  it('reta: projeção do ponto, com o parâmetro e a distância', () => {
    const r = closestPoint(line([0, 0], [10, 0]), [3, 4]);
    expect(r.t).toBeCloseTo(0.3, 12);
    expect(r.point).toEqual([3, 0]);
    expect(r.distance).toBeCloseTo(4, 12);
  });

  it('reta: fora do trecho vale a ponta (t 0 ou 1 exatos)', () => {
    expect(closestPoint(line([0, 0], [10, 0]), [-5, 2])).toMatchObject({ t: 0, point: [0, 0] });
    expect(closestPoint(line([0, 0], [10, 0]), [14, 3])).toMatchObject({ t: 1, point: [10, 0] });
  });

  it('curva: o ponto da própria curva volta com o t dele e distância ~0', () => {
    const s = curve([330, 150], [330, 162.4], [299.25, 171.2]);
    for (const t of [0.5, 0.37, 0.123456]) {
      const r = closestPoint(s, pointAt(s, t));
      expect(r.t).toBeCloseTo(t, 6);
      expect(r.distance).toBeLessThan(1e-9);
    }
  });

  it('curva: a ponta mais próxima volta com t exatamente 0 ou 1', () => {
    const s = curve([0, 0], [5, 10], [10, 0]);
    expect(closestPoint(s, [-3, -3])).toMatchObject({ t: 0, point: [0, 0] });
    expect(closestPoint(s, [14, -2])).toMatchObject({ t: 1, point: [10, 0] });
  });

  it('distanceToSegment é a distância de closestPoint (a mesma conta)', () => {
    const s = curve([0, 0], [5, 10], [10, 0]);
    for (const p of [[5, -3], [2, 7], [-4, 1]] as const) expect(distanceToSegment(s, p)).toBe(closestPoint(s, p).distance);
    const l = line([0, 0], [10, 5]);
    for (const p of [[5, -3], [2, 7], [-4, 1]] as const) expect(distanceToSegment(l, p)).toBe(closestPoint(l, p).distance);
  });
});

describe('tAtLength e subSegment', () => {
  it('numa reta o comprimento é linear', () => {
    const s = lineSeg([0, 0], [30, 40]);
    expect(tAtLength(s, 25)).toBeCloseTo(0.5, 9);
    expect(tAtLength(s, 0)).toBe(0);
    expect(tAtLength(s, 99)).toBe(1);
  });
  it('numa quadrática o arco medido até t bate com o pedido', () => {
    const s = curveSeg([0, 0], [100, 0], [100, 100]);
    const total = segmentLength(s);
    for (const f of [0.1, 0.37, 0.8]) {
      const t = tAtLength(s, total * f);
      const part = subSegment(s, 0, t);
      expect(segmentLength(part)).toBeCloseTo(total * f, 3);
    }
  });
  it('subSegment é exato: os extremos são os pontos e o do meio cai na curva original', () => {
    const s = curveSeg([0, 0], [100, 0], [100, 100]);
    const sub = subSegment(s, 0.25, 0.75);
    expect(sub.a[0]).toBeCloseTo(pointAt(s, 0.25)[0], 9);
    expect(sub.b[1]).toBeCloseTo(pointAt(s, 0.75)[1], 9);
    const mid = pointAt(sub, 0.5);
    const want = pointAt(s, 0.5);
    expect(mid[0]).toBeCloseTo(want[0], 9);
    expect(mid[1]).toBeCloseTo(want[1], 9);
  });
});

describe('snappedIntersect: o que o arredondamento esconde', () => {
  it('snappedIntersect: a ponta de baixo a menos de SNAP do meio da reta nova é um encontro no próprio vértice; só nesse sentido', () => {
    const added = lineSeg([0, 0], [100, 5]);
    // A reta nova passa por (50, 2,5). O pedaço de antes termina em (50, 2,48), a 0,02 px dela e sem chegar a cruzá-la: não há cruzamento, mas a ponta é um encontro.
    const wall = lineSeg([50, -40], [50, 2.48]);
    expect(intersect(wall, added)).toEqual([]);
    const hits = snappedIntersect(wall, added);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.point).toEqual([50, 2.48]);
    expect(hits[0]!.t1).toBe(1);
    expect(hits[0]!.t2).toBeGreaterThan(0.45);
    expect(hits[0]!.t2).toBeLessThan(0.55);
    // O inverso (a ponta da forma nova perto de uma aresta de baixo) não ganha encontro: o original não corta ali.
    expect(snappedIntersect(added, wall)).toEqual([]);
    // Longe de SNAP, ou fora da caixa: nada.
    expect(snappedIntersect(lineSeg([50, -40], [50, 2.4]), added)).toEqual([]);
    expect(snappedIntersect(lineSeg([500, -40], [500, 2.48]), added)).toEqual([]);
    // Com a grade mais fina o raio é metade: 0,02 px ainda conta com SNAP, e já não conta com SNAP / 2.
    expect(snappedIntersect(wall, added, SNAP)).toHaveLength(1);
    expect(snappedIntersect(wall, added, SNAP / 2)).toEqual([]);
  });

  it('snappedIntersect: a reta de baixo que termina a 0,03 px de um cruzamento exato tem um encontro só, na ponta (o cruzamento e o encontro em T são o mesmo corte)', () => {
    // O cruzamento exato da 1ª fusão foi arredondado para o vértice V; na 2ª, a reta de baixo termina em V, a 0,025 px da reta nova, e o `intersect` ainda acha o cruzamento
    // exato (a 0,03 px de V, dentro da aresta). Os dois como encontros iam para a grade em pontos diferentes: um vértice a mais e uma aresta de 1 twip entre eles.
    const added = lineSeg([-44, 0], [0, 95]);
    const V: Point = [-20.8, 50.15];
    const below = lineSeg([0, 0], V);
    expect(intersect(below, added)).toHaveLength(1);
    expect(samePoint(intersect(below, added)[0]!.point, V, 0.036)).toBe(true);
    expect(samePoint(intersect(below, added)[0]!.point, V, 1e-6)).toBe(false);
    const hits = snappedIntersect(below, added);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.point).toEqual(V);
    expect(hits[0]!.t1).toBe(1);
    // O t2 continua o do cruzamento exato (a ponta cai a 0,025 px da reta, o mesmo lugar dela).
    expect(hits[0]!.t2).toBeGreaterThan(0.4);
    expect(hits[0]!.t2).toBeLessThan(0.6);
    // Com a ponta a mais de SNAP do cruzamento, os dois encontros são cortes diferentes e ficam.
    expect(snappedIntersect(lineSeg([0, 0], [-21.5, 51.8]), added).length).toBeGreaterThanOrEqual(1);
    // O mesmo vale para o começo da reta de baixo.
    const above = lineSeg(V, [0, 0]);
    const reversed = snappedIntersect(above, added);
    expect(reversed).toHaveLength(1);
    expect(reversed[0]!.point).toEqual(V);
    expect(reversed[0]!.t1).toBe(0);
  });

  it('snappedIntersect: a ponta a menos de SNAP da reta nova e o cruzamento exato mais adiante, num ângulo raso, são o mesmo corte: fica só o encontro da ponta', () => {
    // Duas retas (0, 0)-(-1, 3) e (-1, 0)-(0, 33) cruzam em (-0,9167, 2,75). A 1ª fusão leva o cruzamento ao vértice V = (-0,9, 2,75), a 0,0167 px da reta nova; o pedaço de
    // baixo que sai de V gira em torno dele e cruza a reta nova 0,042 px adiante (mais que SNAP): o `intersect` dava esse cruzamento e o encontro em T, dois vértices a 1 twip um do outro.
    const added = lineSeg([-1, 0], [0, 33]);
    const V: Point = [-0.9, 2.75];
    const next = lineSeg(V, [-1, 3]);
    expect(intersect(next, added)).toHaveLength(1);
    expect(Math.hypot(intersect(next, added)[0]!.point[0] - V[0], intersect(next, added)[0]!.point[1] - V[1])).toBeGreaterThan(SNAP);
    const hits = snappedIntersect(next, added);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.point).toEqual(V);
    expect(hits[0]!.t1).toBe(0);
    // O pedaço de antes, que termina em V: o mesmo encontro (sem cruzamento exato; ele vem do encontro em T).
    const before = snappedIntersect(lineSeg([0, 0], V), added);
    expect(before).toHaveLength(1);
    expect(before[0]!.point).toEqual(V);
    expect(before[0]!.t1).toBe(1);
  });

  it('snappedIntersect: a ponta só é um encontro em T se a reta nova passa pela célula da grade em volta dela; a 45° o canto da célula (0,0354 px) não conta', () => {
    const diagonal = lineSeg([0, 0], [5, 5]);
    // (1, 1,05) fica a 0,0354 px da diagonal (menos que SNAP), mas a diagonal só toca o canto da célula dele: o ponto não é o arredondamento de nenhum ponto dela.
    expect(snappedIntersect(lineSeg([3, 3.2], [1, 1.05]), diagonal)).toEqual([]);
    // (1, 1,04): a diagonal passa por dentro da célula (em (1,0249, 1,0249)), e a ponta é um encontro.
    const hits = snappedIntersect(lineSeg([3, 3.2], [1, 1.04]), diagonal);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.point).toEqual([1, 1.04]);
    // Numa reta horizontal ou vertical o limite é meio twip (0,025 px) de cada lado.
    expect(snappedIntersect(lineSeg([3, 0.2], [1, 0.024]), lineSeg([0, 0], [5, 0]))).toHaveLength(1);
    expect(snappedIntersect(lineSeg([3, 0.2], [1, 0.026]), lineSeg([0, 0], [5, 0]))).toEqual([]);
  });

  it('snappedIntersect: o cruzamento longe da ponta, depois de a aresta se afastar da outra, é outro corte e fica; as pontas da reta nova também', () => {
    // A curva sai de (50, 0,01), a 0,01 px da reta nova, sobe e volta a cruzá-la 15 px adiante: dois cortes (a ponta e o cruzamento).
    const line = lineSeg([0, 0], [100, 0]);
    const arc = curveSeg([50, 0.01], [60, 40], [70, -20]);
    const hits = snappedIntersect(arc, line);
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.some((h) => h.point[0] === 50 && h.t1 === 0)).toBe(true);
    expect(hits.some((h) => h.point[0] > 60 && h.t1 > 0.5)).toBe(true);
    // A aresta de baixo colinear com a nova, a ponta da nova no meio dela: o corte nessa ponta fica (é o vértice da forma nova), mesmo com a ponta da de baixo encostada.
    const back = snappedIntersect(lineSeg([0, -5], [0, 1]), lineSeg([0, 0], [0, -5]));
    expect(back.map((h) => h.point).sort()).toEqual([[0, -5], [0, 0]]);
  });

  it('snappedIntersect: o pedaço de baixo que corre por cima da reta nova perde o cruzamento de dentro (ruído de arredondamento) e fica só com as pontas', () => {
    const added = lineSeg([20, -200], [14, 164]);
    // Pedaço já arredondado da própria reta: as duas pontas a menos de meio twip dela, e ele a cruza por dentro (a segunda fusão cortava ali).
    const piece = lineSeg([19.9, -195], [14.85, 113]);
    expect(intersect(piece, added).length).toBe(1);
    const hits = snappedIntersect(piece, added);
    expect(hits.map((h) => h.point).sort()).toEqual([[14.85, 113], [19.9, -195]]);
    // Um cruzamento de verdade (outra reta atravessa a nova): continua.
    const cross = snappedIntersect(lineSeg([0, -50], [40, -50]), added);
    expect(cross).toHaveLength(1);
    expect(cross[0]!.point[1]).toBeCloseTo(-50, 9);
  });

  it('snappedIntersect: arestas coincidentes (fill e traço sobre a mesma curva) só têm encontros nas pontas, e eles ficam', () => {
    const arc = curveSeg([0, 0], [10, 20], [20, 0]);
    const hits = snappedIntersect(arc, curveSeg([0, 0], [10, 20], [20, 0]));
    expect(hits.length).toBeGreaterThanOrEqual(2);
    for (const h of hits) expect([[0, 0], [20, 0]]).toContainEqual(h.point);
  });

  it('sameGeometry: a curva com o controle sobre a reta e dentro do trecho é a reta; o controle que passa da ponta não é', () => {
    const line = lineSeg([0, 0], [0, -30]);
    expect(sameGeometry(curveSeg([0, 0], [0, -30], [0, -30]), line)).toBe(true);
    expect(sameGeometry(curveSeg([0, 0], [0, 0], [0, -30]), line)).toBe(true);
    expect(sameGeometry(line, curveSeg([0, -30], [0, -10], [0, 0]))).toBe(true);
    expect(sameGeometry(curveSeg([0, 0], [0, -40], [0, -30]), line)).toBe(false);
    expect(sameGeometry(curveSeg([0, 0], [1, -15], [0, -30]), line)).toBe(false);
    expect(sameGeometry(curveSeg([0, 0], [0, -15], [0, -29]), line)).toBe(false);
  });

  it('sameGeometry: duas curvas degeneradas sobre a mesma reta são a mesma geometria, mesmo com o controle em pontas diferentes; a que dobra ou sai da reta não', () => {
    const atStart = curveSeg([0, 0], [0, 0], [0, -30]);
    const atEnd = curveSeg([0, -30], [0, -30], [0, 0]);
    expect(sameGeometry(atStart, atEnd)).toBe(true);
    expect(sameGeometry(curveSeg([0, 0], [0, -30], [0, -30]), atEnd)).toBe(true);
    // O controle que passa da ponta dobra a curva sobre si mesma, e o que sai da reta a curva: não são a reta.
    expect(sameGeometry(curveSeg([0, 0], [0, -40], [0, -30]), atEnd)).toBe(false);
    expect(sameGeometry(curveSeg([0, 0], [1, -15], [0, -30]), atEnd)).toBe(false);
    // Pontas diferentes: nada.
    expect(sameGeometry(curveSeg([0, 0], [0, 0], [0, -29]), atStart)).toBe(false);
  });

  it('nearSameGeometry: o mesmo trecho a menos de SNAP (o pedaço que a grade deslocou), nos dois sentidos; pontas diferentes ou desvio maior não', () => {
    const original = curveSeg([0, 0], [10, 20], [20, 0]);
    // O pedaço de uma fusão anterior: mesmas pontas e um controle deslocado de 0,05 px (a curva anda 0,025 px no meio).
    const moved = curveSeg([0, 0], [10, 20.05], [20, 0]);
    expect(sameGeometry(original, moved)).toBe(false);
    expect(nearSameGeometry(original, moved, SNAP)).toBe(true);
    expect(nearSameGeometry(moved, reverse(original), SNAP)).toBe(true);
    // Com a grade mais fina (SNAP / 2) o mesmo desvio já não conta.
    expect(nearSameGeometry(original, moved, SNAP / 2)).toBe(false);
    // O controle 0,5 px mais alto passa de longe; outra ponta também.
    expect(nearSameGeometry(original, curveSeg([0, 0], [10, 20.5], [20, 0]), SNAP)).toBe(false);
    expect(nearSameGeometry(original, curveSeg([0, 0], [10, 20], [20, 0.05]), SNAP)).toBe(false);
    // O que já é igual continua igual.
    expect(nearSameGeometry(original, curveSeg([20, 0], [10, 20], [0, 0]), SNAP)).toBe(true);
  });
});

describe('a curva que dobra sobre si mesma, os dois ramos a centésimos de px', () => {
  // Vai de (52,15, 45,55) até perto de x = 32 e volta quase por cima de si mesma; `k` escala.
  const folded = (k: number): Segment => curve([52.15 * k, 45.55 * k], [24.25 * k, 27.2 * k], [43.75 * k, 40.1 * k]);
  const crossing: Point = [36.4, 35.2];

  it('foldedMinima: os dois ramos da curva que dobra, e nada quando ela passa uma vez só', () => {
    const fold = foldedMinima(folded(1), crossing)!;
    expect(fold.first).toBeCloseTo(0.4698, 4);
    expect(fold.turn).toBeCloseTo(0.5882, 4);
    expect(fold.second).toBeCloseTo(0.7065, 4);
    expect(foldedMinima(lineSeg([0, 0], [10, 0]), [5, 1])).toBeNull();
    expect(foldedMinima(curve([0, 0], [10, 20], [20, 0]), [10, 9])).toBeNull();
  });

  it('closestPoint: na curva que dobra, vale o ramo que passa mais perto', () => {
    const near = closestPoint(folded(5), [181.95, 176.1]);
    expect(near.t).toBeCloseTo(0.7067, 4);
    expect(near.distance).toBeCloseTo(0.0078, 4);
  });

  it('splitMany: dois cortes no mesmo ponto de uma curva que dobra dão três pedaços com spikes, dois sem', () => {
    const cuts = [{ t: 0.46985, point: crossing }, { t: 0.7065, point: crossing }];
    expect(splitMany(folded(1), cuts)).toHaveLength(2);
    const pieces = splitMany(folded(1), cuts, true);
    expect(pieces.map((p) => isSpike(p.seg))).toEqual([false, true, false]);
    expect(pieces.map((p) => [p.t0, p.t1])).toEqual([[0, 0.46985], [0.46985, 0.7065], [0.7065, 1]]);
    // Sem a dobra entre as duas passagens, o segundo corte no mesmo ponto não faz pedaço.
    const arc = curve([0, 0], [10, 20], [20, 0]);
    expect(splitMany(arc, [{ t: 0.5, point: [10, 10] }, { t: 0.501, point: [10, 10] }], true)).toHaveLength(2);
  });

  it('snappedIntersect: o cruzamento com o outro ramo da curva não é o mesmo corte do vértice', () => {
    const hits = snappedIntersect(curve([36.4, 35.2], [27.2207, 42.8073], [12.75, 57.1]), folded(1));
    expect(hits).toHaveLength(2);
    const found = hits.map((h) => h.t2).sort((a, b) => a - b);
    expect(found[0]).toBeCloseTo(0.46998, 4);
    expect(found[1]).toBeCloseTo(0.70598, 4);
  });
});
