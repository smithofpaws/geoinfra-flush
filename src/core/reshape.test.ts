import { describe, expect, it } from 'vitest';
import { pointAt } from './geometry';
import { replayGroupScenario, type GroupUiScenario } from './groupScenario';
import { planarFaces } from './paint';
import { refBigOval } from './reshape.fixtures';
import { bendEdge, bendGain, cornerClick, edgeNear, finishReshape, insertCorner, moveVertex, recolorRegions, regionWinner, reshapedEdges, reshapePreview, reshapeTargetAt, settleReshape, settleReshapeTracked, vertexNear, type RegionVote, type ReshapeTarget } from './reshape';
import { cleanupShape, lineShape, mergeShapes, ovalShape, rectangleShape, summarizeShape, type Shape } from './shape';

const rect = () =>
  mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, { color: '#ff0000' }, { color: '#000000', thickness: 1 }));

const GRAY = { color: '#7b7b7b' };
const STROKE = { color: '#000000', thickness: 1 };
/** O retângulo [100,100,300,200] cinza dos cenários rs-*, sozinho. */
const grayRect = () => mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, GRAY, STROKE));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

describe('remodelar', () => {
  it('acha vértices e arestas perto do ponto', () => {
    expect(vertexNear(rect(), [99, 1], 3)).toEqual([100, 0]);
    expect(vertexNear(rect(), [50, 25], 3)).toBeNull();
    const hit = edgeNear(rect(), [50, 1], 3)!;
    expect(hit.t).toBeCloseTo(0.5, 3);
  });

  it('entortar o meio da borda faz a curva passar pelo mouse e muda a área', () => {
    const s = rect();
    const { edge, t } = edgeNear(s, [50, 0], 3)!;
    const bent = bendEdge(s, edge, t, [0, -20]);
    const seg = bent.edges[edge]!.seg;
    expect(seg.line).toBe(false);
    expect(pointAt(seg, t)[1]).toBeCloseTo(-20, 1);
    // A borda de cima subiu: o preenchimento ganhou área (2/3 × 100 × 20 de uma parábola).
    expect(summarizeShape(bent).fills['#ff0000']!.area).toBeCloseTo(5000 + (2 / 3) * 100 * 20, 0);
  });

  it('mover um canto move as pontas de todas as arestas nele', () => {
    const moved = moveVertex(rect(), [100, 0], [20, -10]);
    const touching = moved.edges.filter((e) => [e.seg.a, e.seg.b].some((p) => p[0] === 120 && p[1] === -10));
    expect(touching).toHaveLength(2);
  });

  it('Ctrl+arrastar cria um vértice novo no meio da aresta', () => {
    const s = rect();
    const { edge, t } = edgeNear(s, [50, 0], 3)!;
    const { shape, vertex } = insertCorner(s, edge, t);
    expect(shape.edges).toHaveLength(5);
    expect(vertex).toEqual([50, 0]);
  });
});

describe('cornerClick', () => {
  it('cornerClick: numa reta devolve a forma do aperto; numa curva a do insertCorner (ponto no twip)', () => {
    const r = rect();
    const hit = edgeNear(r, [50, 0], 3)!;
    const insertedLine = insertCorner(r, hit.edge, hit.t).shape;
    expect(insertedLine.edges).toHaveLength(5);
    expect(cornerClick(r, hit.edge, insertedLine)).toBe(r);

    const oval = mergeShapes({ edges: [] }, ovalShape({ left: 50, top: 100, right: 250, bottom: 200 }, { color: '#0000ff' }, { color: '#000000', thickness: 1 }));
    const curve = edgeNear(oval, [188, 104], 3)!;
    const insertedCurve = insertCorner(oval, curve.edge, curve.t).shape;
    expect(oval.edges[curve.edge]!.seg.line).toBeFalsy();
    expect(cornerClick(oval, curve.edge, insertedCurve)).toBe(insertedCurve);
    expect(insertedCurve.edges).toHaveLength(oval.edges.length + 1);
  });
});

describe('reshapedEdges e reshapePreview', () => {
  const edgeTarget = (s: Shape, p: [number, number]): ReshapeTarget => ({ kind: 'edge', ...edgeNear(s, p, 3)! });

  it('reshapePreview: entortar dá só a curva nova (300,100)–(460,150)–(300,200) e nenhum vértice; canto dá as duas retas até (360,130) e o vértice; Ctrl dá as duas retas até o canto novo e o vértice; a forma do aperto não muda', () => {
    const base = grayRect();
    const before = clone(base);

    // Entortar o meio do lado direito (300,150) até (380,150): o controle anda d / (2t(1−t)) = 160.
    const bend = reshapePreview(base, edgeTarget(base, [300, 150]), [80, 0]);
    expect(bend.vertex).toBeNull();
    expect(bend.segments).toHaveLength(1);
    expect(bend.segments[0]).toMatchObject({ a: [300, 100], c: [460, 150], b: [300, 200], line: false });

    // Mover o canto (300,100) até (360,130): as duas arestas que chegam nele viram retas até lá.
    const corner = reshapePreview(base, { kind: 'vertex', vertex: [300, 100] }, [60, 30]);
    expect(corner.vertex).toEqual([360, 130]);
    expect(corner.segments).toHaveLength(2);
    const ends = corner.segments.map((s) => [s.a, s.b]).flat();
    expect(ends.filter((p) => p[0] === 360 && p[1] === 130)).toHaveLength(2);
    expect(ends).toContainEqual([100, 100]);
    expect(ends).toContainEqual([300, 200]);
    expect(corner.segments.every((s) => s.line)).toBe(true);

    // Ctrl no meio do lado de cima (200,100) até (380,60): o canto novo nasce no aperto e vai até o mouse.
    const top = edgeNear(base, [200, 100], 3)!;
    const inserted = insertCorner(base, top.edge, top.t);
    const ctrl = reshapePreview(inserted.shape, { kind: 'vertex', vertex: inserted.vertex }, [180, -40]);
    expect(ctrl.vertex).toEqual([380, 60]);
    expect(ctrl.segments).toHaveLength(2);
    expect(ctrl.segments.map((s) => [s.a, s.b]).flat().filter((p) => p[0] === 380 && p[1] === 60)).toHaveLength(2);

    expect(base).toEqual(before);
  });

  it('reshapedEdges devolve as arestas no lugar novo, na mesma ordem, com os índices das que mudaram, sem tocar na base', () => {
    const base = grayRect();
    const before = clone(base);
    const bend = reshapedEdges(base, edgeTarget(base, [300, 150]), [80, 0]);
    expect(bend.shape.edges).toHaveLength(base.edges.length);
    expect([...bend.moved]).toEqual([edgeNear(base, [300, 150], 3)!.edge]);
    const corner = reshapedEdges(base, { kind: 'vertex', vertex: [300, 100] }, [60, 30]);
    expect(corner.moved.size).toBe(2);
    for (const [i, e] of corner.shape.edges.entries()) expect(e === base.edges[i], `aresta ${i}`).toBe(!corner.moved.has(i));
    expect(base).toEqual(before);
  });
});

const RED = { color: '#ff0000' };
const vote = (fill: { color: string } | null, curved = false, moved = false): RegionVote => ({ fill, curved, moved });

describe('regionWinner', () => {
  it('regionWinner: maioria; empate curva ganha de reta; mesmo tipo ganham as movidas; sobra o primeiro voto', () => {
    // Maioria: a quantidade manda, não o tipo nem quem foi movido.
    expect(regionWinner([vote(RED), vote(RED), vote(GRAY, true, true)])).toEqual(RED);
    expect(regionWinner([vote(GRAY), vote(GRAY), vote(RED, true, true), vote(RED, true, true), vote(RED, true, true)])).toEqual(RED);
    // "Nada" é uma cor: duas retas sem cor ganham de um arco vermelho.
    expect(regionWinner([vote(null, false, true), vote(null, false, true), vote(RED, true)])).toBeNull();
    // Empate: o lado com pedaço curvo ganha (2 arcos vermelhos parados × 2 retas cinza movidas).
    expect(regionWinner([vote(RED, true), vote(RED, true), vote(GRAY, false, true), vote(GRAY, false, true)])).toEqual(RED);
    // Curva movida × reta "nada" e curva movida vermelha × reta parada cinza.
    expect(regionWinner([vote(GRAY, true, true), vote(null)])).toEqual(GRAY);
    expect(regionWinner([vote(GRAY), vote(GRAY), vote(RED, true, true), vote(RED, true, true)])).toEqual(RED);
    // Mesmo tipo dos dois lados: ganham as arestas movidas, só retas ou só curvas.
    expect(regionWinner([vote(RED), vote(RED), vote(GRAY, false, true), vote(GRAY, false, true)])).toEqual(GRAY);
    expect(regionWinner([vote(GRAY, true, true), vote(RED, true)])).toEqual(GRAY);
    // Nem curva nem movida resolve: o primeiro voto, nas duas ordens.
    expect(regionWinner([vote(RED), vote(GRAY)])).toEqual(RED);
    expect(regionWinner([vote(GRAY), vote(RED)])).toEqual(GRAY);
    // Voto curvo de quem não está no empate não conta: o empate é entre RED e GRAY, e só RED tem voto movido.
    expect(regionWinner([vote(RED, false, true), vote(RED), vote(GRAY), vote(GRAY), vote(null, true)])).toEqual(RED);
    expect(regionWinner([])).toBeNull();
  });

  it('regionWinner devolve o Fill do primeiro voto da cor vencedora', () => {
    const first = { color: '#ff0000' };
    const second = { color: '#ff0000' };
    expect(regionWinner([vote(first), vote(GRAY), vote(second)])).toBe(first);
  });
});

describe('planarFaces', () => {
  const nested = (): Shape => {
    const outer = mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, GRAY, STROKE));
    return mergeShapes(outer, rectangleShape({ left: 40, top: 40, right: 60, bottom: 60 }, RED, STROKE));
  };

  it('planarFaces: a região de fora tem a ilha por buraco; o lado de fora de tudo sobra em outside', () => {
    const shape = nested();
    const before = clone(shape);
    const { faces, outside } = planarFaces(shape);
    expect(shape).toEqual(before);
    expect(faces).toHaveLength(2);
    expect(faces.map((f) => f.holes.length).sort()).toEqual([0, 1]);
    // Só o lado de fora do retângulo grande não está dentro de região nenhuma.
    expect(outside).toHaveLength(1);
    expect(outside[0]!.area).toBeLessThan(0);
  });

  it('planarFaces: uma reta solta fora de tudo é um laço de área nula em outside; dentro de uma região é buraco dela', () => {
    const lone = mergeShapes({ edges: [] }, lineShape([500, 500], [600, 500], STROKE));
    expect(planarFaces(lone)).toMatchObject({ faces: [], outside: [{ area: 0 }] });
    const inside = mergeShapes(grayRect(), lineShape([150, 150], [250, 150], STROKE));
    const { faces } = planarFaces(inside);
    expect(faces).toHaveLength(1);
    expect(faces[0]!.holes).toHaveLength(1);
  });
});

describe('recolorRegions', () => {
  /** Como o remodelar deixa a ilha: o oval vermelho dentro do cinza, com o lado de fora dele ainda "nada". */
  const island = (): Shape => {
    const sheet = mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, GRAY, STROKE));
    const oval = ovalShape({ left: 40, top: 40, right: 60, bottom: 60 }, RED, STROKE);
    return { edges: [...sheet.edges, ...oval.edges] };
  };

  it('recolorRegions: buraco não vota, a ilha guarda a cor e os lados de fora dela passam a ter a da região; lado de fora de tudo fica null', () => {
    const base = island();
    // Um lado de fora que "sobrou" com cor: no desenho de verdade ele é a região de fora de tudo, e fica null.
    base.edges[0] = { ...base.edges[0]!, left: GRAY };
    const before = clone(base);
    const out = recolorRegions(base, new Set());
    expect(base).toEqual(before);
    expect(out.edges).toHaveLength(base.edges.length);
    // Retângulo: dentro cinza, fora null.
    for (const e of out.edges.slice(0, 4)) expect([e.left, e.right]).toEqual([null, GRAY]);
    // Oval: o lado de dentro continua vermelho (a ilha é uma região própria), o de fora vira cinza (buracos não votam).
    for (const e of out.edges.slice(4)) expect([e.left, e.right]).toEqual([GRAY, RED]);
  });

  it('recolorRegions: o pedaço pendurado (os dois lados no mesmo laço) não vota, e a região dá a cor aos dois lados dele', () => {
    const sheet = grayRect();
    // A reta só de traço que entra na região e termina solta lá dentro, com "nada" dos dois lados.
    const dangling = { seg: { a: [100, 150], c: [150, 150], b: [200, 150], line: true }, left: null, right: null, stroke: STROKE } as Shape['edges'][number];
    const out = recolorRegions({ edges: [...sheet.edges, dangling] }, new Set());
    expect([out.edges[4]!.left, out.edges[4]!.right]).toEqual([GRAY, GRAY]);
    for (const e of out.edges.slice(0, 4)) expect([e.left, e.right]).toEqual([null, GRAY]);
  });

  it('recolorRegions: uma região que não mudou fica com a cor que tem (voto unânime) e a forma volta igual', () => {
    const s = grayRect();
    expect(recolorRegions(s, new Set()).edges).toEqual(s.edges);
  });

  it('recolorRegions: vota pela maioria dos pedaços e desempata pelos movidos', () => {
    // Retângulo cinza em que um lado diz vermelho (o de baixo, movido) e os outros três cinza: a maioria é cinza.
    const s = grayRect();
    const odd = { edges: s.edges.map((e, i) => (i === 2 ? { ...e, right: RED } : e)) };
    for (const e of recolorRegions(odd, new Set([2])).edges) expect(e.right).toEqual(GRAY);
    // Dois contra dois, só retas: ganha a cor das movidas.
    const tie = { edges: s.edges.map((e, i) => (i >= 2 ? { ...e, right: RED } : e)) };
    for (const e of recolorRegions(tie, new Set([2, 3])).edges) expect(e.right).toEqual(RED);
    for (const e of recolorRegions(tie, new Set([0, 1])).edges) expect(e.right).toEqual(GRAY);
  });
});

describe('settleReshape e finishReshape', () => {
  const asEdge = (s: Shape, p: [number, number]): ReshapeTarget => ({ kind: 'edge', ...edgeNear(s, p, 3)! });
  /** A cena dos cenários rs-*: o retângulo cinza e o oval vermelho ao lado, sem encostar. */
  const OVAL = { left: 320, top: 40, right: 480, bottom: 240 };
  const withOval = (stroke: typeof STROKE | null = STROKE): Shape =>
    mergeShapes(
      mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, GRAY, stroke)),
      refBigOval(ovalShape(OVAL, RED, stroke)),
    );
  const onHalfTwip = (v: number) => Math.abs(v * 40 - Math.round(v * 40)) < 1e-9;
  const onTwip = (v: number) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9;
  const vertices = (s: Shape) => s.edges.flatMap((e) => [e.seg.a, e.seg.b]);

  it('settleReshape: o cruzamento vai para o meio twip mais próximo do exato e os controles das curvas cortadas saem da divisão, sem grade', () => {
    const base = withOval();
    const out = finishReshape(base, asEdge(base, [300, 150]), [80, 0]);
    // Os cruzamentos exatos são (323,920; 108,137) e (330,222; 189,441): os pontos de corte caem em (323,925; 108,125) e (330,225; 189,45).
    const cuts = vertices(out).filter((p) => !onTwip(p[0]) || !onTwip(p[1]));
    expect(cuts.length).toBeGreaterThan(0);
    for (const p of vertices(out)) expect(onHalfTwip(p[0]) && onHalfTwip(p[1]), `vértice ${p}`).toBe(true);
    expect(vertices(out).some((p) => p[0] === 323.925 && p[1] === 108.125)).toBe(true);
    expect(vertices(out).some((p) => p[0] === 330.225 && p[1] === 189.45)).toBe(true);
    // O primeiro pedaço da curva entortada sai da divisão no parâmetro exato do cruzamento: o controle não vai para a grade.
    const first = out.edges.find((e) => e.seg.a[0] === 300 && e.seg.a[1] === 100 && !e.seg.line)!;
    expect(first.seg.b).toEqual([323.925, 108.125]);
    expect(first.seg.c[0]).toBeCloseTo(313.0195, 2);
    expect(onHalfTwip(first.seg.c[0]) && onHalfTwip(first.seg.c[1])).toBe(false);
    // 16 arestas, todas com traço, e a lente entre a curva e o arco do oval ficou vermelha.
    expect(out.edges).toHaveLength(16);
    expect(out.edges.every((e) => e.stroke)).toBe(true);
    const fills = summarizeShape(out).fills;
    expect(fills['#7b7b7b']!.regions).toBe(1);
    // A lente e o resto do oval são duas regiões vermelhas: o pedaço da curva entre elas tem traço.
    expect(fills['#ff0000']!.regions).toBe(2);
  });

  it('settleReshape: pares só de arestas paradas não são procurados e o resultado é uma forma nova, a base fica igual', () => {
    const base = withOval();
    const before = clone(base);
    const target = asEdge(base, [300, 150]);
    const out = finishReshape(base, target, [80, 0]);
    expect(base).toEqual(before);
    expect(out).not.toBe(base);
    // Sem cruzar nada (entortar para o lado de fora), só a curva muda: as paradas continuam as mesmas, aresta por aresta.
    const free = finishReshape(base, target, [-40, 0]);
    expect(free.edges).toHaveLength(base.edges.length);
    for (const e of base.edges) if (e.seg.a[0] !== 300 || e.seg.b[0] !== 300) expect(free.edges.some((x) => x === e)).toBe(true);
  });

  it('settleReshape: aresta sem traço que o remodelar deixou com a mesma cor dos dois lados some; a que o repintar já deixava igual e não foi tocada fica', () => {
    const base = withOval(null);
    // Uma aresta sem traço com a mesma cor dos dois lados, dentro do cinza e longe do arraste (o que o repintar deixa): não é tocada.
    const spare = { seg: { a: [120, 150], c: [140, 150], b: [160, 150], line: true }, left: GRAY, right: GRAY, stroke: null } as Shape['edges'][number];
    const out = finishReshape({ edges: [...base.edges, spare] }, asEdge(base, [300, 150]), [80, 0]);
    // O pedaço da curva entortada dentro do oval ficou vermelho dos dois lados e sumiu: 15 arestas, mais a que ficou.
    expect(out.edges).toHaveLength(16);
    expect(out.edges).toContain(spare);
    expect(summarizeShape(out).fills['#ff0000']!.regions).toBe(1);
  });

  it('settleReshape: canto levado até a outra ponta tira a aresta degenerada', () => {
    const base = grayRect();
    // O canto (300,100) vai até (300,200): o lado direito vira um ponto só e o de cima, uma diagonal.
    const out = finishReshape(base, { kind: 'vertex', vertex: [300, 100] }, [0, 100]);
    expect(out.edges).toHaveLength(3);
    expect(out.edges.every((e) => e.seg.a[0] !== e.seg.b[0] || e.seg.a[1] !== e.seg.b[1])).toBe(true);
    expect(summarizeShape(out).fills['#7b7b7b']!.area).toBeCloseTo(10000, 0);
  });

  it('settleReshape: tangência de curva vira trecho reto em [t − 1/128, t + 1/128]', () => {
    // A reta só de traço x = 340 e o lado direito do retângulo entortado até (340,150): o ápice encosta na reta sem cruzar.
    const base = mergeShapes(
      mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, GRAY, STROKE)),
      lineShape([340, 60], [340, 240], STROKE),
    );
    const out = finishReshape(base, asEdge(base, [300, 150]), [40, 0]);
    expect(out.edges).toHaveLength(8);
    const common = out.edges.filter((e) => e.seg.line && e.seg.a[0] === 340 && e.seg.b[0] === 340 && Math.abs(e.seg.b[1] - e.seg.a[1]) < 2);
    expect(common).toHaveLength(1);
    const [top, bottom] = [common[0]!.seg.a, common[0]!.seg.b].sort((p, q) => p[1] - q[1]);
    expect(top).toEqual([340, 149.225]);
    expect(bottom).toEqual([340, 150.775]);
    // A curva cortada em 63/128 e 65/128: o controle do primeiro pedaço é a + (c − a) × 63/128.
    const curve = out.edges.find((e) => !e.seg.line && e.seg.a[0] === 300 && e.seg.a[1] === 100)!;
    expect(curve.seg.c[0]).toBeCloseTo(300 + 80 * (63 / 128), 4);
    expect(curve.seg.c[1]).toBeCloseTo(100 + 50 * (63 / 128), 4);
    // A reta só de traço sobra em dois pedaços, até as pontas do trecho comum.
    const pieces = out.edges.filter((e) => e.seg.line && e.seg.a[0] === 340 && e.seg.b[0] === 340 && Math.abs(e.seg.b[1] - e.seg.a[1]) > 2);
    expect(pieces.map((e) => [e.seg.a[1], e.seg.b[1]].sort((p, q) => p - q)).sort((p, q) => p[0]! - q[0]!)).toEqual([[60, 149.225], [150.775, 240]]);
    expect(summarizeShape(out).fills['#7b7b7b']!.regions).toBe(1);
  });

  it('settleReshape com moved vazio devolve a forma igual', () => {
    const s = withOval();
    expect(settleReshape(s, new Set())).toBe(s);
  });
});

describe('um passo de Desfazer por remodelar', () => {
  const steps: GroupUiScenario['steps'] = [
    ['rect', [100, 100, 300, 200], '#7b7b7b', '#000000'],
    ['oval', [320, 40, 480, 240], '#ff0000', '#000000'],
  ];
  const play = (actions: Record<string, unknown>[]) => replayGroupScenario({ steps, actions: [{ key: 'V' }, ...actions] });
  const press = (from: [number, number], path: [number, number][]) => [
    { move: [from] },
    { mouse: 'down' },
    { move: [from, ...path] },
    { mouse: 'up' },
  ];
  const undo = { key: 'Z', ctrl: true };
  const redo = { key: 'Y', ctrl: true };

  it('um passo de Desfazer por remodelar: Ctrl+Z devolve o desenho de antes do aperto e Ctrl+Shift+Z o remodelado (entortar, canto e Ctrl), sem seleção', () => {
    const before = play([]);
    const gestures: [string, Record<string, unknown>[]][] = [
      ['entortar', press([300, 150], [[340, 150], [380, 150]])],
      ['canto', press([300, 100], [[330, 115], [360, 130]])],
      // O Ctrl no meio de uma borda cria o canto no aperto: o passo é esse e o soltar não grava outro.
      ['Ctrl', [{ move: [[200, 100]] }, { keyDown: 'ctrl' }, { mouse: 'down' }, { move: [[200, 100], [290, 80], [380, 60]] }, { mouse: 'up' }, { keyUp: 'ctrl' }]],
    ];
    for (const [name, actions] of gestures) {
      const done = play(actions);
      // Remodelou de verdade (o desenho mudou) e não deixou nada selecionado.
      expect(done.content.shape, name).not.toEqual(before.content.shape);
      expect(done.selection, name).toBeNull();
      const undone = play([...actions, undo]);
      expect(undone.content.shape, `${name}: Ctrl+Z`).toEqual(before.content.shape);
      expect(undone.selection, `${name}: Ctrl+Z`).toBeNull();
      // Um passo só: o segundo Ctrl+Z não tem mais o que desfazer.
      expect(play([...actions, undo, undo]).content.shape, `${name}: Ctrl+Z duas vezes`).toEqual(before.content.shape);
      const redone = play([...actions, undo, redo]);
      expect(redone.content.shape, `${name}: Ctrl+Y`).toEqual(done.content.shape);
      expect(redone.selection, `${name}: Ctrl+Y`).toBeNull();
    }
  });

  it('um arraste que volta ao ponto do aperto não remodela nem grava passo', () => {
    const before = play([]);
    const none = play(press([300, 150], [[340, 150], [300, 150]]));
    expect(none.content.shape).toEqual(before.content.shape);
    expect(play([...press([300, 150], [[340, 150], [300, 150]]), undo]).content.shape).toEqual(before.content.shape);
  });
});

describe('settleReshapeTracked', () => {
  it('settleReshapeTracked: cleanupShape(shape, keep) igual a settleReshape nos casos de hoje; origin aponta a aresta de que cada pedaço saiu', () => {
    const base = grayRect();
    // Um lado entortado até cruzar o de baixo: as duas arestas são cortadas e cada pedaço sabe de onde veio.
    const { shape, moved } = reshapedEdges(base, { kind: 'vertex', vertex: [300, 100] }, [-250, 60]);
    const tracked = settleReshapeTracked(shape, moved);
    expect(cleanupShape(tracked.shape, tracked.keep)).toEqual(settleReshape(shape, moved));
    expect(tracked.origin).toHaveLength(tracked.shape.edges.length);
    tracked.origin.forEach((from) => expect(from).toBeGreaterThanOrEqual(0));
    tracked.origin.forEach((from) => expect(from).toBeLessThan(shape.edges.length));
    // Sem arestas remodeladas: a própria forma, cada aresta é de si mesma.
    const same = settleReshapeTracked(base, new Set());
    expect(same.shape).toBe(base);
    expect(same.origin).toEqual(base.edges.map((_, i) => i));
    // Um pedaço de aresta cortada aponta a aresta inteira de entrada.
    const crossed = reshapedEdges(base, { kind: 'edge', edge: 0, t: 0.5 }, [0, 120]);
    const cut = settleReshapeTracked(crossed.shape, crossed.moved);
    expect(cut.origin.filter((from) => from === 0).length).toBeGreaterThanOrEqual(1);
  });
});

describe('bendEdge fora do meio', () => {
  const linha = () => lineShape([100, 200], [300, 200], STROKE);

  it('f = 1 + 2·min(t, 1−t): o controle anda 1,2·d em t = 0,1, 1,5·d em 0,25 e 2·d em 0,5, simétrico e na direção de d inteiro', () => {
    expect(bendGain(0.1)).toBeCloseTo(1.2, 12);
    expect(bendGain(0.25)).toBeCloseTo(1.5, 12);
    expect(bendGain(0.5)).toBeCloseTo(2, 12);
    expect(bendGain(0.9)).toBeCloseTo(bendGain(0.1), 12);
    const base = linha();
    const c0 = base.edges[0]!.seg.c;
    for (const [t, f] of [[0.1, 1.2], [0.25, 1.5], [0.5, 2], [0.75, 1.5]] as const) {
      const c = bendEdge(base, 0, t, [30, -80]).edges[0]!.seg.c;
      expect(c[0]).toBeCloseTo(c0[0] + f * 30, 9);
      expect(c[1]).toBeCloseTo(c0[1] - f * 80, 9);
    }
  });

  it('o controle não vai para a grade de twips; as pontas e as outras arestas são as mesmas', () => {
    const base = grayRect();
    const i = edgeNear(base, [200, 100], 3)!.edge;
    const bent = bendEdge(base, i, 0.3, [1.01, -7.33]);
    const e = bent.edges[i]!;
    expect(e.seg.a).toBe(base.edges[i]!.seg.a);
    expect(e.seg.b).toBe(base.edges[i]!.seg.b);
    expect(Math.abs(e.seg.c[1] * 20 - Math.round(e.seg.c[1] * 20))).toBeGreaterThan(1e-6);
    bent.edges.forEach((o, k) => {
      if (k !== i) expect(o).toBe(base.edges[k]);
    });
    expect(bent.edges).toHaveLength(base.edges.length);
  });

  it('t junto das pontas dá f perto de 1, sem limite em 0,1/0,9', () => {
    expect(bendGain(0)).toBe(1);
    expect(bendGain(1)).toBe(1);
    expect(bendGain(0.02)).toBeCloseTo(1.04, 12);
    const c = bendEdge(linha(), 0, 0.02, [0, 50]).edges[0]!.seg.c;
    expect(c[1]).toBeCloseTo(200 + 52, 9);
  });

  it('curva que já existe: controle + bendGain(t)·d, sem dividir', () => {
    const curva = bendEdge(linha(), 0, 0.5, [0, -60]);
    const c0 = curva.edges[0]!.seg.c;
    const bent = bendEdge(curva, 0, 0.25, [10, 20]);
    expect(bent.edges).toHaveLength(1);
    expect(bent.edges[0]!.seg.c[0]).toBeCloseTo(c0[0] + 15, 9);
    expect(bent.edges[0]!.seg.c[1]).toBeCloseTo(c0[1] + 30, 9);
  });

  it('aresta de trecho cúbico: perde o run e segue a mesma conta', () => {
    const base = linha();
    const comRun = { edges: [{ ...base.edges[0]!, run: { cubic: {} as never } } as never] } as Shape;
    const bent = bendEdge(comRun, 0, 0.25, [0, 40]);
    expect((bent.edges[0] as { run?: unknown }).run).toBeUndefined();
    expect(bent.edges[0]!.seg.c[1]).toBeCloseTo(200 + 60, 9);
  });
});

describe('vertexNear e reshapeTargetAt', () => {
  it('vertexNear: no empate fica a primeira ponta; exatamente a tolerance ainda pega', () => {
    const curta = lineShape([100, 200], [104, 200], STROKE);
    expect(vertexNear(curta, [102, 200], 3)).toEqual([100, 200]);
    expect(vertexNear(curta, [103, 200], 3)).toEqual([104, 200]);
    expect(vertexNear(curta, [102, 200], 1.5)).toBeNull();
  });

  it('reshapeTargetAt: canto antes de borda, borda com t, null longe', () => {
    const s = lineShape([100, 200], [300, 200], STROKE);
    expect(reshapeTargetAt(s, [103, 200], 3)).toEqual({ kind: 'vertex', vertex: [100, 200] });
    const edge = reshapeTargetAt(s, [105, 200], 3)!;
    expect(edge.kind).toBe('edge');
    if (edge.kind === 'edge') expect(edge.t).toBeCloseTo(0.025, 3);
    expect(reshapeTargetAt(s, [200, 230], 3)).toBeNull();
  });
});
