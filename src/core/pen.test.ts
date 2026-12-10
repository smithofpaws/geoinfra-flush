import { describe, expect, it } from 'vitest';
import { cubicToSegments, type Cubic } from './cubic';
import type { Point } from './geometry';
import {
  constrain45,
  isPenDoubleClick,
  PEN_DOUBLE_CLICK_MS,
  PEN_DOUBLE_CLICK_PX,
  penSecondPressIgnored,
  PEN_CLOSE_PX,
  penAfterHistory,
  penClosesAt,
  penInput,
  penRepeatsAt,
  penSegmentShape,
  PEN_LOOK_DEFAULT,
  penView,
  type PenLook,
  type PenAnchor,
  type PenInput,
  type PenPath,
} from './pen';
import { mergeShapes, pointKey, rectangleShape, summarizeShape, type Stroke } from './shape';
import { replayUiScenario, type UiReplay, type UiScenario } from './uiScenario';

const STROKE: Stroke = { color: '#0000ff', thickness: 2 };

type Mods = { shift?: boolean; alt?: boolean; ctrl?: boolean };
const down = (p: Point, o: Mods & { origin?: readonly PenAnchor[]; double?: boolean } = {}): PenInput => ({
  kind: 'down',
  p,
  shift: !!o.shift,
  alt: !!o.alt,
  ctrl: !!o.ctrl,
  ...(o.origin ? { origin: o.origin } : {}),
  ...(o.double ? { double: true } : {}),
});
const move = (p: Point, o: Mods = {}): PenInput => ({ kind: 'move', p, shift: !!o.shift, alt: !!o.alt });
const up = (p: Point, o: Mods = {}): PenInput => ({ kind: 'up', p, shift: !!o.shift, alt: !!o.alt });
const click = (p: Point, o: Mods = {}): PenInput[] => [down(p, o), up(p, o)];
const END: PenInput = { kind: 'end' };
const DOUBLE: PenInput = { kind: 'double' };

type Commit = NonNullable<ReturnType<typeof penInput>['commit']>;

/** Roda as entradas em sequência (o id do caminho novo é o próximo inteiro); devolve o caminho final e os commits. */
function run(inputs: PenInput[], start: PenPath | null = null, pixel = 1) {
  let path = start;
  let nextId = (start?.id ?? 0) + 1;
  const commits: Commit[] = [];
  for (const input of inputs) {
    const step = penInput(path, input, { pixel, newId: nextId });
    if (step.commit) commits.push(step.commit);
    if (step.path && step.path.id === nextId) nextId++;
    path = step.path;
  }
  return { path, commits };
}

const points = (path: PenPath | null) => path?.anchors.map((a) => a.point);
const corner = (point: Point): PenAnchor => ({ point, in: point, out: point });
const openPath = (anchors: PenAnchor[], extra: Partial<PenPath> = {}): PenPath => ({ id: 1, anchors, press: null, closed: false, ...extra });
const triangle = () => run([...click([100, 100]), ...click([200, 100]), ...click([200, 200])]).path!;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

describe('retas e como terminar', () => {
  it('cliques: cantos no twip; cada soltar a partir do segundo entrega o segmento [a, a, b, b] com o caminho de antes', () => {
    const { path, commits } = run([...click([100, 100]), ...click([200, 100]), ...click([200, 200])]);
    expect(points(path)).toEqual([[100, 100], [200, 100], [200, 200]]);
    expect(path?.anchors).toEqual([corner([100, 100]), corner([200, 100]), corner([200, 200])]);
    expect(commits.map((c) => c.segment)).toEqual([
      [[100, 100], [100, 100], [200, 100], [200, 100]],
      [[200, 100], [200, 100], [200, 200], [200, 200]],
    ]);
    // O primeiro clique não entrega nada; o `before` de cada segmento é o caminho de antes do aperto (sem aperto).
    expect(commits[0]!.before.anchors).toHaveLength(1);
    expect(commits[0]!.before.press).toBeNull();
    expect(commits[1]!.before.anchors).toHaveLength(2);
    expect(run(click([100, 100])).commits).toHaveLength(0);
    // Pontos vão para a grade de twips (1/20 px).
    expect(points(run(click([100.04, 100.06])).path)).toEqual([[100.05, 100.05]]);
  });

  it('duplo clique: o segundo aperto no mesmo lugar é ignorado e o duplo clique termina sem commit', () => {
    const before = run([...click([100, 100]), ...click([200, 100])]);
    const again = run([down([200, 100]), up([200, 100])], before.path);
    expect(again.commits).toHaveLength(0);
    expect(points(again.path)).toEqual([[100, 100], [200, 100]]);
    expect(again.path?.press).toBeNull();
    const ignored = penInput(before.path, down([200, 100]), { pixel: 1, newId: 9 });
    expect(ignored.path?.press).toEqual({ kind: 'ignored' });
    const end = penInput(again.path, DOUBLE, { pixel: 1, newId: 9 });
    expect(end).toEqual({ path: null, commit: null, edit: null });
  });

  it('Ctrl+clique termina sem o ponto; end termina; sem caminho, Ctrl+clique não faz nada', () => {
    const open = run([...click([100, 100]), ...click([200, 100])]).path;
    const ctrl = run([down([300, 300], { ctrl: true }), up([300, 300], { ctrl: true })], open);
    expect(ctrl.path).toBeNull();
    expect(ctrl.commits).toHaveLength(0);
    expect(run([END], open)).toEqual({ path: null, commits: [] });
    expect(run(click([300, 300], { ctrl: true }))).toEqual({ path: null, commits: [] });
  });

  it('penSegmentShape: reta pura sem run, com o traço dado e sem preenchimento', () => {
    const shape = penSegmentShape([[100, 100], [100, 100], [200, 100], [200, 100]], STROKE)!;
    expect(shape.edges).toHaveLength(1);
    const edge = shape.edges[0]!;
    expect(edge.seg.line).toBe(true);
    expect([edge.seg.a, edge.seg.b]).toEqual([[100, 100], [200, 100]]);
    expect(edge.run).toBeUndefined();
    expect(edge.stroke).toBe(STROKE);
    expect([edge.left, edge.right]).toEqual([null, null]);
    // Segmento de comprimento zero não é nada.
    expect(penSegmentShape([[100, 100], [100, 100], [100, 100], [100, 100]], STROKE)).toBeNull();
  });

  it('retas alinhadas em sequência viram uma aresta ao fundir', () => {
    const first = penSegmentShape([[100, 100], [100, 100], [150, 100], [150, 100]], STROKE)!;
    const second = penSegmentShape([[150, 100], [150, 100], [200, 100], [200, 100]], STROKE)!;
    const joined = mergeShapes(first, second);
    expect(joined.edges).toHaveLength(1);
    expect([joined.edges[0]!.seg.a, joined.edges[0]!.seg.b]).toEqual([[100, 100], [200, 100]]);
    const third = penSegmentShape([[200, 100], [200, 100], [200, 200], [200, 200]], STROKE)!;
    expect(mergeShapes(joined, third).edges).toHaveLength(2);
  });

  it('zoom 200%: limite de arraste e raio de fechar contam em pixels de tela', () => {
    // 2 px de tela = 1 px do documento: 1 não passa do limite, 1,2 passa.
    const corner1 = run([down([100, 100]), move([101, 100]), up([101, 100])], null, 0.5).path!;
    expect(corner1.anchors[0]).toEqual(corner([100, 100]));
    const dragged = run([down([100, 100]), move([101.2, 100]), up([101.2, 100])], null, 0.5).path!;
    expect(dragged.anchors[0]!.out).toEqual([101.2, 100]);
    // 3 px de tela = 1,5 px do documento.
    const open = openPath([corner([100, 100]), corner([200, 100]), corner([200, 200])]);
    expect(penClosesAt(open, [101.4, 100], 0.5)).toBe(true);
    expect(penClosesAt(open, [101.6, 100], 0.5)).toBe(false);
    expect(penClosesAt(open, [101.6, 100], 1)).toBe(true);
  });
});

describe('fechar', () => {
  it('penClosesAt: exato e até 3 px de tela fecha, 3,6 px não; só aberto, sem aperto e com 2+ pontos; zoom 200%', () => {
    const open = triangle();
    expect(PEN_CLOSE_PX).toBe(3);
    expect(penClosesAt(open, [100, 100], 1)).toBe(true);
    expect(penClosesAt(open, [102, 102], 1)).toBe(true);
    expect(penClosesAt(open, [103, 100], 1)).toBe(true);
    expect(penClosesAt(open, [103, 102], 1)).toBe(false);
    expect(penClosesAt(open, [200, 100], 1)).toBe(false);
    // 2 pontos já fecham; 1 só não; null não; fechado não; com um aperto em andamento não.
    expect(penClosesAt(openPath([corner([100, 100]), corner([200, 100])]), [100, 100], 1)).toBe(true);
    expect(penClosesAt(openPath([corner([100, 100])]), [100, 100], 1)).toBe(false);
    expect(penClosesAt(null, [100, 100], 1)).toBe(false);
    expect(penClosesAt({ ...open, closed: true }, [100, 100], 1)).toBe(false);
    expect(penClosesAt({ ...open, press: { kind: 'ignored' } }, [100, 100], 1)).toBe(false);
    // Zoom 200%: 3 px de tela são 1,5 px do documento.
    expect(penClosesAt(open, [103, 100], 0.5)).toBe(false);
    expect(penClosesAt(open, [101, 100], 0.5)).toBe(true);
  });

  it('fechar: o segmento termina exatamente no primeiro ponto, o caminho fica fechado e o próximo aperto começa outro (newId)', () => {
    const open = triangle();
    // Perto do primeiro ponto (a 2,8 px): fecha no ponto, não onde o mouse estava.
    const closed = run([down([102, 102]), up([102, 102])], open);
    expect(closed.commits).toHaveLength(1);
    expect(closed.commits[0]!.segment).toEqual([[200, 200], [200, 200], [100, 100], [100, 100]]);
    expect(closed.commits[0]!.before).toBe(open);
    expect(closed.path!.closed).toBe(true);
    expect(closed.path!.press).toBeNull();
    expect(closed.path!.anchors).toHaveLength(3);
    expect(closed.path!.id).toBe(open.id);
    // O próximo aperto começa outro caminho, com o id novo.
    const next = penInput(closed.path, down([300, 250]), { pixel: 1, newId: 7 });
    expect(next.path!.id).toBe(7);
    expect(next.path!.closed).toBe(false);
    expect(next.path!.anchors).toHaveLength(0);
    expect(next.path!.press).toMatchObject({ kind: 'anchor', closing: false, before: null });
    expect(next.commit).toBeNull();
    // A 3,6 px não fecha: entra um ponto novo e o caminho continua aberto.
    const near = run([...click([103, 102])], open);
    expect(near.path!.closed).toBe(false);
    expect(points(near.path)).toEqual([[100, 100], [200, 100], [200, 200], [103, 102]]);
  });

  it('fechar arrastando: a entrada do primeiro ponto é o espelho do mouse e o primeiro segmento não muda', () => {
    const open = triangle();
    const closed = run([down([100, 100]), move([130, 100]), up([130, 100])], open);
    expect(closed.commits).toHaveLength(1);
    // Só o segmento que fecha usa a entrada nova: [último, saída do último, entrada do primeiro, primeiro].
    expect(closed.commits[0]!.segment).toEqual([[200, 200], [200, 200], [70, 100], [100, 100]]);
    expect(closed.path!.closed).toBe(true);
    expect(closed.path!.anchors[0]).toEqual({ point: [100, 100], in: [70, 100], out: [100, 100] });
    expect(closed.path!.anchors.slice(1)).toEqual(open.anchors.slice(1));
    // O primeiro segmento (do primeiro ponto ao segundo) continua o de antes.
    expect(penView(closed.path!, null, 1).curves[0]).toEqual([[100, 100], [100, 100], [200, 100], [200, 100]]);
  });

  it('penSegmentShape não tem preenchimento; fundido sobre um retângulo, divide a região e corta os traços', () => {
    const rect = rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, { color: '#ff0000' }, { color: '#000000', thickness: 1 });
    expect(summarizeShape(rect).fills['#ff0000']?.regions).toBe(1);
    const cut = penSegmentShape([[150, 50], [150, 50], [150, 250], [150, 250]], STROKE)!;
    expect(cut.edges.every((e) => e.left === null && e.right === null)).toBe(true);
    const merged = mergeShapes(rect, cut);
    expect(summarizeShape(merged).fills['#ff0000']?.regions).toBe(2);
    // Os lados de cima e de baixo são cortados em x = 150 (vértices novos).
    const keys = new Set(merged.edges.flatMap((e) => [pointKey(e.seg.a), pointKey(e.seg.b)]));
    expect(keys.has(pointKey([150, 100]))).toBe(true);
    expect(keys.has(pointKey([150, 200]))).toBe(true);
    expect(merged.edges.some((e) => e.stroke === STROKE)).toBe(true);
  });
});

describe('pontos de curva', () => {
  it('arraste: ponto no aperto, saída no mouse (twip), entrada no espelho; até 2 px de tela continua canto', () => {
    const base = run(click([100, 200])).path;
    const curved = run([down([200, 100]), move([200, 100]), move([260.03, 100]), up([260.03, 100])], base).path!;
    expect(curved.anchors[1]).toEqual({ point: [200, 100], in: [139.95, 100], out: [260.05, 100] });
    // Arraste na diagonal e para cima: (240,70) → saída (240,70), entrada (160,130).
    const diag = run([down([200, 100]), move([240, 70]), up([240, 70])], base).path!;
    expect(diag.anchors[1]).toEqual({ point: [200, 100], in: [160, 130], out: [240, 70] });
    // Até 2 px de tela (inclusive) continua canto; passou, vira ponto de curva.
    const small = run([down([200, 100]), move([202, 100]), up([202, 100])], base).path!;
    expect(small.anchors[1]).toEqual(corner([200, 100]));
    const over = run([down([200, 100]), move([202.5, 100]), up([202.5, 100])], base).path!;
    expect(over.anchors[1]).toEqual({ point: [200, 100], in: [197.5, 100], out: [202.5, 100] });
    // Durante o arraste o ponto está no aperto, e o ponto novo só entra ao soltar.
    const mid = run([down([200, 100]), move([260, 100])], base).path!;
    expect(mid.anchors).toHaveLength(1);
    expect(mid.press).toMatchObject({ kind: 'anchor', dragged: true, anchor: { point: [200, 100], out: [260, 100], in: [140, 100] } });
  });

  it('o segmento que chega no ponto de curva é [anterior, saída do anterior, entrada, ponto] e o seguinte sai pela saída', () => {
    const { path, commits } = run([...click([100, 200]), down([200, 100]), move([260, 100]), up([260, 100]), ...click([300, 200])]);
    expect(commits.map((c) => c.segment)).toEqual([
      [[100, 200], [100, 200], [140, 100], [200, 100]],
      [[200, 100], [260, 100], [300, 200], [300, 200]],
    ]);
    expect(path!.anchors).toHaveLength(3);
  });

  it('primeiro ponto arrastado: só alça de saída', () => {
    const { path, commits } = run([down([100, 200]), move([100, 150]), up([100, 150]), ...click([200, 200])]);
    expect(path!.anchors[0]).toEqual({ point: [100, 200], in: [100, 200], out: [100, 150] });
    expect(commits.map((c) => c.segment)).toEqual([[[100, 200], [100, 150], [200, 200], [200, 200]]]);
  });

  it('terminar num ponto de curva descarta a saída (nenhum commit)', () => {
    const arrived = run([...click([100, 200]), down([200, 100]), move([260, 100]), up([260, 100])]);
    expect(arrived.commits).toHaveLength(1);
    const ended = run([END], arrived.path);
    expect(ended).toEqual({ path: null, commits: [] });
    expect(run([DOUBLE], arrived.path).commits).toHaveLength(0);
  });

  it('penSegmentShape: curva em cubicToSegments num run só compartilhado, pontas exatas; alças alinhadas dão uma reta com run', () => {
    const c: Cubic = [[100, 200], [100, 200], [140, 100], [200, 100]];
    const shape = penSegmentShape(c, STROKE)!;
    expect(shape.edges.length).toBe(cubicToSegments(c).length);
    expect(shape.edges.length).toBeGreaterThan(1);
    const run1 = shape.edges[0]!.run!;
    expect(run1.cubic).toBe(c);
    expect(shape.edges.every((e) => e.run === run1 && e.stroke === STROKE && e.left === null && e.right === null)).toBe(true);
    expect(shape.edges[0]!.seg.a).toEqual([100, 200]);
    expect(shape.edges.at(-1)!.seg.b).toEqual([200, 100]);
    // Alças em cima da reta entre as pontas (o segundo segmento): uma reta, mas com run.
    const flat: Cubic = [[200, 100], [200, 100], [250, 150], [300, 200]];
    const line = penSegmentShape(flat, STROKE)!;
    expect(line.edges).toHaveLength(1);
    expect(line.edges[0]!.seg.line).toBe(true);
    expect(line.edges[0]!.run?.cubic).toBe(flat);
  });
});

describe('Alt', () => {
  it('Alt no meio do arraste congela a entrada no espelho de antes do Alt; soltar o Alt não desfaz a quebra', () => {
    const base = run(click([100, 200])).path;
    const dragged = run([down([200, 100]), move([200, 100]), move([230, 100]), move([230, 100], { alt: true }), move([260, 100], { alt: true })], base).path!;
    expect(dragged.press).toMatchObject({ kind: 'anchor', frozenIn: [170, 100], anchor: { in: [170, 100], out: [260, 100] } });
    const done = run([up([260, 100], { alt: true })], dragged);
    expect(done.path!.anchors[1]).toEqual({ point: [200, 100], in: [170, 100], out: [260, 100] });
    expect(done.commits[0]!.segment).toEqual([[100, 200], [100, 200], [170, 100], [200, 100]]);
    // Alt solto no meio do arraste: a entrada continua onde parou e a saída segue o mouse.
    const released = run([move([270, 100], { alt: false })], dragged).path!;
    expect(released.press).toMatchObject({ anchor: { in: [170, 100], out: [270, 100] } });
    // Virando o arraste: a entrada fica, a saída vai para onde o mouse foi.
    const turned = run([move([230, 140], { alt: true })], dragged).path!;
    expect(turned.press).toMatchObject({ anchor: { in: [170, 100], out: [230, 140] } });
  });

  it('Alt antes do botão: aperto ignorado, nenhum ponto nem commit; o caminho segue igual', () => {
    const open = run([...click([100, 200]), ...click([200, 200])]).path!;
    const pressed = run([down([300, 100], { alt: true }), move([360, 100], { alt: true })], open);
    expect(pressed.path!.press).toEqual({ kind: 'ignored' });
    const released = run([up([360, 100], { alt: true })], pressed.path);
    expect(released.commits).toHaveLength(0);
    expect(released.path!.anchors).toEqual(open.anchors);
    expect(released.path!.press).toBeNull();
    // O clique seguinte continua do último ponto.
    const next = run(click([300, 200]), released.path);
    expect(next.commits[0]!.segment).toEqual([[200, 200], [200, 200], [300, 200], [300, 200]]);
    // Sem caminho aberto, Alt antes do botão não faz nada (nem ponto).
    expect(run([down([300, 100], { alt: true }), up([300, 100], { alt: true })])).toEqual({ path: null, commits: [] });
  });
});

describe('Shift', () => {
  it('constrain45: (100,100)→(200,130) dá (200,100); (200,100)→(230,230) dá (200,230); (100,100)→(180,200) dá (200,200); (200,200)→(140,330) dá (70,330); alças de (200,100): (260,115) → (260,100), (240,150) → (250,150)', () => {
    expect(constrain45([100, 100], [200, 130])).toEqual([200, 100]);
    expect(constrain45([200, 100], [230, 230])).toEqual([200, 230]);
    expect(constrain45([100, 100], [180, 200])).toEqual([200, 200]);
    expect(constrain45([200, 200], [140, 330])).toEqual([70, 330]);
    expect(constrain45([200, 100], [260, 115])).toEqual([260, 100]);
    expect(constrain45([200, 100], [240, 150])).toEqual([250, 150]);
    // Os oito sentidos e o ponto sobre ele mesmo.
    expect(constrain45([0, 0], [-100, 5])).toEqual([-100, 0]);
    expect(constrain45([0, 0], [3, -100])).toEqual([0, -100]);
    expect(constrain45([0, 0], [100, -90])).toEqual([100, -100]);
    expect(constrain45([0, 0], [-90, -100])).toEqual([-100, -100]);
    expect(constrain45([5, 5], [5, 5])).toEqual([5, 5]);
  });

  it('Shift não muda o primeiro ponto; o fechamento conta o mouse cru', () => {
    const first = run(click([103, 107], { shift: true })).path!;
    expect(points(first)).toEqual([[103, 107]]);
    // Os pontos seguintes vão para o múltiplo de 45° a partir do último: reta (100,100)→(200,100) e depois (200,100)→(200,230).
    const { path, commits } = run([...click([100, 100]), ...click([200, 130], { shift: true }), ...click([230, 230], { shift: true })]);
    expect(points(path)).toEqual([[100, 100], [200, 100], [200, 230]]);
    expect(commits[1]!.segment).toEqual([[200, 100], [200, 100], [200, 230], [200, 230]]);
    // Fechar com Shift: o mouse cru decide (101,101 fecha); sem fechar, o Shift trava (a 45°, longe do primeiro ponto).
    const closed = run([down([101, 101], { shift: true }), up([101, 101], { shift: true })], path);
    expect(closed.path!.closed).toBe(true);
    expect(closed.commits[0]!.segment[3]).toEqual([100, 100]);
    // Shift no arraste trava a alça em relação ao ponto; a entrada continua o espelho.
    const base = run(click([100, 200])).path;
    const dragged = run([down([200, 100]), move([260, 115], { shift: true }), up([260, 115], { shift: true })], base).path!;
    expect(dragged.anchors[1]).toEqual({ point: [200, 100], in: [140, 100], out: [260, 100] });
    const diag = run([down([200, 100]), move([240, 150], { shift: true }), up([240, 150], { shift: true })], base).path!;
    expect(diag.anchors[1]).toEqual({ point: [200, 100], in: [150, 50], out: [250, 150] });
  });
});

describe('o que mostrar', () => {
  const curved: PenAnchor = { point: [200, 100], in: [140, 100], out: [260, 100] };

  it('penView: um ponto só = \'lone\' e elástico reto até o mouse', () => {
    const one = openPath([corner([100, 100])]);
    const view = penView(one, { p: [150, 120], shift: false }, 1);
    expect(view.marks).toEqual([{ point: [100, 100], mark: 'lone' }]);
    expect(view.curves).toEqual([]);
    expect(view.handles).toEqual([]);
    expect(view.elastic).toEqual([[100, 100], [100, 100], [150, 120], [150, 120]]);
    // Com o aperto que cria o primeiro ponto (ainda sem ponto colocado) também é um ponto só.
    const pressed = run([down([100, 100])]).path!;
    expect(penView(pressed, null, 1).marks).toEqual([{ point: [100, 100], mark: 'lone' }]);
  });

  // Último ponto como círculo vazado: é o original com Show pen preview ligado (
  // com a preferência desligada o original o enche.
  it('penView: marcas (primeiro \'circle\' com um segmento e \'square\' com mais, meio \'square\', último \'circle\'; fechado: primeiro \'filled\')', () => {
    const marks = (anchors: PenAnchor[], extra: Partial<PenPath> = {}) => penView(openPath(anchors, extra), null, 1).marks.map((m) => m.mark);
    expect(marks([corner([0, 0]), corner([10, 0])])).toEqual(['circle', 'circle']);
    expect(marks([corner([0, 0]), corner([10, 0]), corner([10, 10])])).toEqual(['square', 'square', 'circle']);
    expect(marks([corner([0, 0]), corner([10, 0]), corner([10, 10]), corner([0, 10])])).toEqual(['square', 'square', 'square', 'circle']);
    expect(marks([corner([0, 0]), corner([10, 0]), corner([10, 10])], { closed: true })).toEqual(['filled', 'square', 'square']);
    // O ponto do aperto entra por último (e conta para o 'square' do primeiro).
    const pressed = run([down([300, 100])], openPath([corner([100, 100]), corner([200, 100])])).path!;
    expect(penView(pressed, null, 1).marks.map((m) => [m.point, m.mark])).toEqual([[[100, 100], 'square'], [[200, 100], 'square'], [[300, 100], 'circle']]);
  });

  it('penView: elástico reto depois de canto, curvo pela saída depois de ponto de curva, até o primeiro ponto quando fecharia, travado com Shift; nenhum com o botão apertado nem fechado', () => {
    const afterCorner = openPath([corner([100, 100]), corner([200, 100])]);
    expect(penView(afterCorner, { p: [250, 160], shift: false }, 1).elastic).toEqual([[200, 100], [200, 100], [250, 160], [250, 160]]);
    const afterCurve = openPath([corner([100, 200]), curved]);
    expect(penView(afterCurve, { p: [300, 200], shift: false }, 1).elastic).toEqual([[200, 100], [260, 100], [300, 200], [300, 200]]);
    // Sobre o primeiro ponto (com 2+ pontos): o elástico vai até ele.
    expect(penView(afterCorner, { p: [102, 101], shift: false }, 1).elastic).toEqual([[200, 100], [200, 100], [100, 100], [100, 100]]);
    expect(penView(openPath([corner([100, 100])]), { p: [102, 101], shift: false }, 1).elastic).toEqual([[100, 100], [100, 100], [102, 101], [102, 101]]);
    // Shift: o alvo vai para o múltiplo de 45° a partir do último ponto.
    expect(penView(afterCorner, { p: [230, 110], shift: true }, 1).elastic).toEqual([[200, 100], [200, 100], [230, 100], [230, 100]]);
    // Nenhum: sem mouse, botão apertado, fechado.
    expect(penView(afterCorner, null, 1).elastic).toBeNull();
    expect(penView({ ...afterCorner, press: { kind: 'ignored' } }, { p: [250, 160], shift: false }, 1).elastic).toBeNull();
    const pressed = run([down([300, 100])], afterCorner).path!;
    expect(penView(pressed, { p: [300, 100], shift: false }, 1).elastic).toBeNull();
    expect(penView({ ...afterCorner, closed: true }, { p: [250, 160], shift: false }, 1).elastic).toBeNull();
  });

  it('penView: alças do último ponto e a saída do penúltimo; durante o arraste o segmento que chega entra em curves', () => {
    // Sem aperto: as duas alças do último ponto de curva (a saída do penúltimo, um canto, não aparece).
    const before = penView(openPath([corner([100, 200]), curved]), null, 1);
    expect(before.handles).toEqual([
      { anchor: [200, 100], handle: [140, 100] },
      { anchor: [200, 100], handle: [260, 100] },
    ]);
    expect(before.curves).toEqual([[[100, 200], [100, 200], [140, 100], [200, 100]]]);
    // Depois do clique seguinte, o ponto de curva fica com só a saída (o último, um canto, não mostra nada).
    const last = penView(openPath([corner([100, 200]), curved, corner([300, 200])]), null, 1);
    expect(last.handles).toEqual([{ anchor: [200, 100], handle: [260, 100] }]);
    // Durante o arraste: entrada e saída do ponto sendo criado e a saída do anterior.
    const dragging = run([down([300, 100]), move([360, 140])], openPath([corner([100, 200]), curved])).path!;
    const view = penView(dragging, null, 1);
    expect(view.handles).toEqual([
      { anchor: [200, 100], handle: [260, 100] },
      { anchor: [300, 100], handle: [240, 60] },
      { anchor: [300, 100], handle: [360, 140] },
    ]);
    expect(view.curves).toEqual([
      [[100, 200], [100, 200], [140, 100], [200, 100]],
      [[200, 100], [260, 100], [240, 60], [300, 100]],
    ]);
    // Fechamento arrastado: a entrada do primeiro e a saída do último.
    const closing = run([down([100, 100]), move([130, 100])], triangle()).path!;
    const closingView = penView(closing, null, 1);
    expect(closingView.handles).toEqual([{ anchor: [100, 100], handle: [70, 100] }]);
    expect(closingView.curves.at(-1)).toEqual([[200, 200], [200, 200], [70, 100], [100, 100]]);
    // Fechado: nenhuma alça, e o último trecho é o que fechou.
    const done = run([down([100, 100]), move([130, 100]), up([130, 100])], triangle()).path!;
    const doneView = penView(done, null, 1);
    expect(doneView.handles).toEqual([]);
    expect(doneView.curves).toHaveLength(3);
  });
});

describe('Desfazer e Refazer', () => {
  it('penAfterHistory: mesmo id e aberto → o do passo; current null, fechado ou outro id → null', () => {
    const current = openPath([corner([0, 0]), corner([10, 0])]);
    const restored = openPath([corner([0, 0])]);
    expect(penAfterHistory(current, restored)).toBe(restored);
    expect(penAfterHistory(null, restored)).toBeNull();
    expect(penAfterHistory({ ...current, closed: true }, restored)).toBeNull();
    expect(penAfterHistory(current, { ...restored, id: 2 })).toBeNull();
    expect(penAfterHistory(current, null)).toBeNull();
  });
});

describe('Desfazer e Refazer com o roteiro refeito', () => {
  const ESC = { key: '\u001b' };
  const UNDO = { key: 'Z', ctrl: true };
  const REDO = { key: 'Y', ctrl: true };
  const clicks = (...ps: Point[]) => ps.map((p) => ({ click: p }));
  const scenario = (actions: Record<string, unknown>[], steps: UiScenario['steps'] = []): UiScenario => ({ steps, toolbar: { fill: '#ff0000', stroke: '#000000', thickness: 1 }, actions });
  const lines = (r: UiReplay) => r.shape.edges.map((e) => [e.seg.a, e.seg.b]);

  it('cada segmento é um passo e o primeiro clique não (replayUiScenario em linha: três cliques, Esc, Ctrl+Z, Ctrl+Z)', () => {
    const base: Record<string, unknown>[] = [{ key: 'P' }, ...clicks([100, 100], [200, 100], [200, 200]), ESC];
    expect(replayUiScenario(scenario(base)).shape.edges).toHaveLength(2);
    expect(lines(replayUiScenario(scenario([...base, UNDO])))).toEqual([[[100, 100], [200, 100]]]);
    expect(replayUiScenario(scenario([...base, UNDO, UNDO])).shape.edges).toHaveLength(0);
    // Um terceiro Ctrl+Z não tem mais o que desfazer (o primeiro clique não gravou passo).
    expect(replayUiScenario(scenario([...base, UNDO, UNDO, UNDO])).shape.edges).toHaveLength(0);
    // Com a montagem desfazível, o terceiro Ctrl+Z desfaz a montagem, não um "primeiro clique".
    const rect: UiScenario['steps'] = [['rect', [100, 300, 300, 380], '#ff0000', '#000000']];
    const setup = replayUiScenario(scenario([...base, UNDO, UNDO], rect), { setupUndoable: true });
    expect(setup.shape.edges).toHaveLength(4);
    expect(replayUiScenario(scenario([...base, UNDO, UNDO, UNDO], rect), { setupUndoable: true }).shape.edges).toHaveLength(0);
    // Um ponto só e Esc não deixam passo: o Ctrl+Z desfaz a montagem.
    expect(replayUiScenario(scenario([{ key: 'P' }, ...clicks([400, 300]), ESC, UNDO], rect), { setupUndoable: true }).shape.edges).toHaveLength(0);
  });

  it('Ctrl+Y devolve o segmento e o caminho continua terminado', () => {
    const r = replayUiScenario(
      scenario([{ key: 'P' }, ...clicks([100, 100], [200, 100], [200, 200]), ESC, UNDO, { capture: 'undone.png' }, REDO, { capture: 'redone.png' }, ...clicks([300, 250], [350, 250]), ESC]),
    );
    expect(r.penProbes.undone).toBeNull();
    expect(r.penProbes.redone).toBeNull();
    // Os dois segmentos voltaram e os cliques novos são outro caminho: a reta nova não liga a (200,200).
    expect(lines(r)).toEqual([[[100, 100], [200, 100]], [[200, 100], [200, 200]], [[300, 250], [350, 250]]]);
  });

  it('no meio do caminho Ctrl+Z tira o último ponto, Ctrl+Y o devolve e o caminho segue dele', () => {
    const three = [{ key: 'P' }, ...clicks([100, 100], [200, 100], [200, 200])];
    const undone = replayUiScenario(scenario([...three, UNDO, { capture: 'undone.png' }, ...clicks([300, 250]), ESC]));
    expect(undone.penProbes.undone?.anchors.map((a) => a.point)).toEqual([[100, 100], [200, 100]]);
    // O clique seguinte liga ao ponto anterior ao desfeito.
    expect(lines(undone)).toEqual([[[100, 100], [200, 100]], [[200, 100], [300, 250]]]);
    const redone = replayUiScenario(scenario([...three, UNDO, REDO, { capture: 'redone.png' }, ...clicks([300, 250]), ESC]));
    expect(redone.penProbes.redone?.anchors.map((a) => a.point)).toEqual([[100, 100], [200, 100], [200, 200]]);
    expect(lines(redone)).toEqual([[[100, 100], [200, 100]], [[200, 100], [200, 200]], [[200, 200], [300, 250]]]);
    // Fechar é um passo também: o Ctrl+Z reabre o triângulo em dois segmentos e o caminho não reabre.
    const closed = replayUiScenario(scenario([...three, ...clicks([100, 100]), UNDO, { capture: 'undone.png' }, ESC]));
    expect(lines(closed)).toEqual([[[100, 100], [200, 100]], [[200, 100], [200, 200]]]);
    expect(closed.penProbes.undone).toBeNull();
  });

  it('Ctrl+Z com só o primeiro ponto termina o caminho e desfaz o passo anterior', () => {
    const rect: UiScenario['steps'] = [['rect', [100, 300, 300, 380], '#ff0000', '#000000']];
    const r = replayUiScenario(scenario([{ key: 'P' }, ...clicks([400, 100]), { capture: 'one.png' }, UNDO, { capture: 'undone.png' }], rect), { setupUndoable: true });
    expect(r.penProbes.one?.anchors).toHaveLength(1);
    expect(r.penProbes.undone).toBeNull();
    expect(r.shape.edges).toHaveLength(0);
  });

  it('desfazer um ponto de curva o devolve com as duas alças e o segmento seguinte sai pela saída', () => {
    const curve: Record<string, unknown>[] = [{ key: 'P' }, { click: [100, 200] }, { move: [[200, 100]] }, { mouse: 'down' }, { move: [[200, 100], [260, 100]] }, { mouse: 'up' }, { click: [300, 200] }];
    const r = replayUiScenario(scenario([...curve, UNDO, { capture: 'undo1.png' }, { click: [300, 250] }, ESC]));
    const anchor = r.penProbes.undo1!.anchors.at(-1)!;
    expect(anchor).toEqual({ point: [200, 100], in: [140, 100], out: [260, 100] });
    const edges = r.shape.edges.filter((e) => e.run);
    expect(edges.some((e) => e.run!.cubic[1][0] === 260 && e.run!.cubic[3][1] === 250)).toBe(true);
  });
});

describe('casos limite', () => {
  it('edge um ponto só e end: nenhum commit', () => {
    const { path, commits } = run([...click([100, 100]), END]);
    expect(path).toBeNull();
    expect(commits).toEqual([]);
    expect(run([...click([100, 100]), DOUBLE]).commits).toEqual([]);
  });

  it('edge aperto no twip do último ponto é ignorado, mesmo arrastando', () => {
    const open = run([...click([100, 100]), ...click([200, 100])]).path!;
    const still = run([down([200.01, 100]), move([260, 100]), up([260, 100])], open);
    expect(still.commits).toHaveLength(0);
    expect(still.path!.anchors).toEqual(open.anchors);
    expect(still.path!.press).toBeNull();
    // Com Shift o twip que conta é o do ponto já travado.
    const shifted = run(click([260, 103], { shift: true }), open);
    expect(shifted.commits).toHaveLength(1);
    const same = run(click([260.01, 100.01], { shift: true }), shifted.path);
    expect(same.commits).toHaveLength(0);
  });

  it('edge penSegmentShape divide uma cúbica que cruza ela mesma', () => {
    const loop: Cubic = [[0, 0], [200, 100], [-100, 100], [100, 0]];
    const shape = penSegmentShape(loop, STROKE)!;
    expect(shape.edges.length).toBeGreaterThan(cubicToSegments(loop).length);
    // O cruzamento é um vértice onde se encontram quatro pontas de aresta.
    const ends = new Map<string, number>();
    for (const e of shape.edges) for (const p of [e.seg.a, e.seg.b]) ends.set(pointKey(p), (ends.get(pointKey(p)) ?? 0) + 1);
    expect([...ends.values()].some((n) => n === 4)).toBe(true);
    expect(shape.edges.every((e) => e.run?.cubic === loop)).toBe(true);
  });

  it('nunca muda as entradas (objetos congelados)', () => {
    let path: PenPath | null = null;
    let nextId = 1;
    const script: PenInput[] = [
      ...click([100, 200]),
      down([200, 100]),
      move([230, 100]),
      move([260, 100], { alt: true }),
      up([260, 100]),
      ...click([300, 200], { shift: true }),
      ...click([320, 260]),
      down([100, 200]),
      move([60, 200]),
      up([60, 200]),
      ...click([400, 400]),
      DOUBLE,
      END,
    ];
    for (const input of script) {
      deepFreeze(input);
      const step = penInput(path, input, { pixel: 1, newId: nextId });
      deepFreeze(step);
      if (step.path && step.path.id === nextId) nextId++;
      if (step.path) {
        penView(step.path, deepFreeze({ p: [150, 150] as Point, shift: true }), 1);
        penView(step.path, null, 1);
        penClosesAt(step.path, [100, 200], 1);
        penAfterHistory(step.path, step.path);
      }
      if (step.commit) penSegmentShape(step.commit.segment, deepFreeze({ ...STROKE }));
      path = step.path;
    }
    expect(path).toBeNull();
  });
});

describe('continuar um caminho aberto pela ponta', () => {
  const origin = [corner([100, 200]), corner([250, 100])];
  const START: Point = [250, 100];

  it('down com origin: começa a continuação na ponta (origin = pontos do caminho, sem commit nem edit); com caminho aberto o origin é ignorado; não muta (deepFreeze)', () => {
    const step = penInput(null, deepFreeze(down([251, 101], { origin })), { pixel: 1, newId: 7 });
    expect(step.commit).toBeNull();
    expect(step.edit).toBeNull();
    expect(step.path).toMatchObject({ id: 7, origin: 2, closed: false });
    expect(step.path!.anchors).toEqual(origin);
    expect(step.path!.press).toEqual({ kind: 'end', start: [251, 101], dragged: false, frozenIn: null, base: origin[1], before: null });

    // Só soltar: a continuação segue com os mesmos pontos, sem aperto e sem passo.
    const released = run([down(START, { origin }), up(START)]);
    expect(released.commits).toHaveLength(0);
    expect(released.path!.press).toBeNull();
    expect(released.path!.anchors).toEqual(origin);
    expect(released.path!.origin).toBe(2);
    // O clique seguinte acrescenta a reta a partir da ponta, com o caminho de antes (a continuação) e sem alça livre.
    const next = run(click([350, 200]), released.path);
    expect(next.commits).toHaveLength(1);
    expect(next.commits[0]!.segment).toEqual([[250, 100], [250, 100], [350, 200], [350, 200]]);
    expect(next.commits[0]!.free).toBeNull();
    expect(next.commits[0]!.before).toBe(released.path);
    expect(next.path!.origin).toBe(2);
    expect(points(next.path)).toEqual([[100, 200], [250, 100], [350, 200]]);

    // Caminho fechado: o aperto na ponta começa a continuação, com o fechado como `before`.
    const closed = triangle();
    const closedPath = run(click([100, 100]), closed).path!;
    expect(closedPath.closed).toBe(true);
    const fromClosed = penInput(closedPath, down(START, { origin }), { pixel: 1, newId: 9 });
    expect(fromClosed.path).toMatchObject({ id: 9, origin: 2 });
    expect((fromClosed.path!.press as { before: PenPath | null }).before).toBe(closedPath);
    // Com caminho aberto o `origin` é ignorado: o ponto vai para o mouse, como sempre.
    const open = run(click([300, 300])).path;
    expect(points(run([down([400, 400], { origin }), up([400, 400])], open).path)).toEqual([[300, 300], [400, 400]]);
    expect(run([down([400, 400], { origin }), up([400, 400])], open).path!.origin).toBeUndefined();
    // Alt e Ctrl não começam a continuação (como no vazio: nada).
    expect(penInput(null, down(START, { origin, alt: true }), { pixel: 1, newId: 1 }).path).toBeNull();
    expect(penInput(null, down(START, { origin, ctrl: true }), { pixel: 1, newId: 1 }).path).toBeNull();
    // Um origin de um ponto só não é caminho: o aperto começa um caminho comum.
    expect(penInput(null, down(START, { origin: [corner(START)] }), { pixel: 1, newId: 1 }).path!.origin).toBeUndefined();
  });

  it('a continuação termina: end, duplo clique e Ctrl+clique', () => {
    const started = run([down(START, { origin }), up(START)]).path;
    expect(penInput(started, END, { pixel: 1, newId: 9 })).toEqual({ path: null, commit: null, edit: null });
    expect(penInput(started, DOUBLE, { pixel: 1, newId: 9 }).path).toBeNull();
    // O segundo aperto do duplo clique no ponto que acabou de entrar não é o clique de novo (que apagaria o segmento): é ignorado.
    const added = run(click([350, 200]), started).path!;
    const second = penInput(added, down([350, 200], { double: true }), { pixel: 1, newId: 9 });
    expect(second.edit).toBeNull();
    expect(second.commit).toBeNull();
    expect(second.path!.press).toEqual({ kind: 'ignored' });
    expect(second.path!.anchors).toBe(added.anchors);
    expect(penInput(second.path, DOUBLE, { pixel: 1, newId: 9 }).path).toBeNull();
    // Sem o `double` o mesmo aperto seria o clique de novo.
    expect(penInput(added, down([350, 200]), { pixel: 1, newId: 9 }).edit).toMatchObject({ kind: 'erase' });
    expect(run([down([350, 200], { ctrl: true }), up([350, 200], { ctrl: true })], started).path).toBeNull();
    expect(run([down([350, 200], { ctrl: true }), up([350, 200], { ctrl: true })], started).commits).toHaveLength(0);
  });
});

describe('alça livre que a Pen guarda', () => {
  it('commit.free: a saída do último ponto arrastado (também a quebrada pelo Alt) e o espelho do primeiro ponto arrastado; nada em clique, fechamento ou continuação; penSegmentShape guarda no trecho e a reta com alça livre ganha trecho', () => {
    // Clique e depois arraste: a saída do ponto novo é a alça livre (a entrada é usada pelo segmento).
    const drag = run([...click([100, 200]), down([200, 100]), move([230, 100]), up([260, 100])]);
    expect(drag.commits[0]!.free).toEqual({ end: [260, 100] });
    // Alt no meio do arraste: a entrada fica onde estava e a alça livre é a saída quebrada.
    const alt = run([...click([100, 200]), down([200, 100]), move([230, 100]), move([260, 150], { alt: true }), up([260, 150], { alt: true })]);
    expect(alt.commits[0]!.segment[2]).toEqual([170, 100]);
    expect(alt.commits[0]!.free).toEqual({ end: [260, 150] });
    // Primeiro ponto arrastado: o espelho da saída dele fica no começo do primeiro trecho.
    const first = run([down([100, 250]), move([100, 200]), up([100, 200]), ...click([250, 100])]);
    expect(first.commits[0]!.free).toEqual({ start: [100, 300] });
    // Os dois ao mesmo tempo.
    const both = run([down([100, 250]), move([100, 200]), up([100, 200]), down([250, 100]), move([300, 100]), up([310, 100])]);
    expect(both.commits[0]!.free).toEqual({ start: [100, 300], end: [310, 100] });
    // Só o primeiro segmento guarda o espelho do primeiro ponto.
    const third = run(click([400, 400]), both.path);
    expect(third.commits[0]!.free).toBeNull();
    // Cliques: nenhuma alça livre. Fechar: nenhuma, mesmo arrastando.
    expect(run([...click([100, 100]), ...click([200, 100])]).commits[0]!.free).toBeNull();
    const closing = run([...click([100, 100]), ...click([200, 100]), ...click([200, 200]), down([100, 100]), move([60, 100]), up([60, 100])]);
    expect(closing.commits.at(-1)!.free).toBeNull();
    expect(closing.path!.closed).toBe(true);
    // Continuação: o ponto novo arrastado guarda a saída, mas o primeiro ponto (a ponta) nunca guarda espelho.
    const cont = [corner([100, 250]), { point: [250, 100] as Point, in: [190, 100] as Point, out: [310, 100] as Point }];
    const resumed = run([down([250, 100], { origin: cont }), up([250, 100])]);
    const added = run([down([400, 250]), move([430, 250]), up([430, 250])], resumed.path);
    expect(added.commits[0]!.free).toEqual({ end: [430, 250] });
    expect(added.commits[0]!.segment).toEqual([[250, 100], [310, 100], [370, 250], [400, 250]]);

    // penSegmentShape: o trecho guarda a alça livre (um objeto só para todas as arestas) e a reta com alça livre também ganha trecho.
    const curved: Cubic = [[100, 200], [100, 200], [140, 100], [200, 100]];
    const withFree = penSegmentShape(curved, STROKE, { end: [260, 100] })!;
    expect(new Set(withFree.edges.map((e) => e.run)).size).toBe(1);
    expect(withFree.edges[0]!.run!.free).toEqual({ end: [260, 100] });
    expect(withFree.edges[0]!.run!.cubic).toBe(curved);
    expect(penSegmentShape(curved, STROKE)!.edges[0]!.run).not.toHaveProperty('free');
    const straight: Cubic = [[0, 0], [0, 0], [100, 0], [100, 0]];
    expect(penSegmentShape(straight, STROKE)!.edges[0]).not.toHaveProperty('run');
    const lineFree = penSegmentShape(straight, STROKE, { start: [0, -30] })!;
    expect(lineFree.edges).toHaveLength(1);
    expect(lineFree.edges[0]!.run).toEqual({ cubic: straight, free: { start: [0, -30] } });
    // Continua sem forma quando o segmento não tem comprimento, com ou sem alça livre.
    expect(penSegmentShape([[5, 5], [5, 5], [5, 5], [5, 5]], STROKE, { end: [9, 9] })).toBeNull();
  });
});

describe('arrastar em cima da ponta', () => {
  const curveOrigin: PenAnchor[] = [corner([100, 250]), { point: [250, 100], in: [190, 100], out: [250, 100] }];
  const cornerOrigin: PenAnchor[] = [corner([100, 250]), corner([250, 100])];
  const dragEnd = (origin: PenAnchor[], moves: PenInput[], to: Point) => run([down([250, 100], { origin }), ...moves, up(to)]);

  it("aperto 'end' arrastado: saída no mouse (Shift em 45°), chegada girada com o comprimento (canto: igual; Alt: congelada); edit arrival só se a chegada mudou", () => {
    // Ponto de curva: a saída vai para o mouse e a chegada (60 px) gira para o lado oposto mantendo o comprimento.
    const mid = run([down([250, 100], { origin: curveOrigin }), move([290, 40])]).path!;
    const last = mid.anchors.at(-1)!;
    expect(last.out).toEqual([290, 40]);
    expect(last.in).toEqual([216.7, 149.9]);
    expect(Math.hypot(last.in[0] - 250, last.in[1] - 100)).toBeCloseTo(60, 1);
    expect(mid.anchors[0]).toEqual(curveOrigin[0]);
    expect(mid.press).toMatchObject({ kind: 'end', dragged: true, frozenIn: null });
    const done = dragEnd(curveOrigin, [move([290, 40])], [290, 40]);
    expect(done.commits).toHaveLength(0);
    expect(done.path!.press).toBeNull();
    expect(done.path!.anchors.at(-1)).toEqual({ point: [250, 100], in: [216.7, 149.9], out: [290, 40] });
    // O edit leva o caminho de antes do aperto (null aqui) e a chegada nova.
    const step = penInput(mid, up([290, 40]), { pixel: 1, newId: 9 });
    expect(step.edit).toEqual({ kind: 'arrival', end: [250, 100], arrival: [216.7, 149.9], before: null });
    expect(step.commit).toBeNull();

    // Ponta de canto: só a saída muda, a chegada fica e não há edit.
    const cornerDone = run([down([250, 100], { origin: cornerOrigin }), move([330, 100])]).path!;
    expect(cornerDone.anchors.at(-1)).toEqual({ point: [250, 100], in: [250, 100], out: [330, 100] });
    expect(penInput(cornerDone, up([330, 100]), { pixel: 1, newId: 9 }).edit).toBeNull();

    // Shift: a saída trava em 45° com a distância max(|dx|, |dy|).
    const shifted = run([down([250, 100], { origin: cornerOrigin }), move([290, 70], { shift: true })]).path!;
    expect(shifted.anchors.at(-1)!.out).toEqual([290, 60]);
    // Alt no meio do arraste: a chegada fica onde estava e a saída segue o mouse (e o edit grava a chegada congelada).
    const frozen = run([down([250, 100], { origin: curveOrigin }), move([250, 160]), move([290, 40], { alt: true })]).path!;
    expect(frozen.anchors.at(-1)).toEqual({ point: [250, 100], in: [250, 40], out: [290, 40] });
    expect(frozen.press).toMatchObject({ frozenIn: [250, 40] });
    expect(penInput(frozen, up([290, 40], { alt: true }), { pixel: 1, newId: 9 }).edit).toMatchObject({ kind: 'arrival', arrival: [250, 40] });
    // Dentro do limite de arraste (2 px) continua um clique: nada muda e não há edit.
    const near = run([down([250, 100], { origin: curveOrigin }), move([251, 101])]).path!;
    expect(near.press).toMatchObject({ dragged: false });
    expect(near.anchors).toEqual(curveOrigin);
    expect(penInput(near, up([251, 101]), { pixel: 1, newId: 9 }).edit).toBeNull();
    // Arrastar de volta para a chegada original não muda a chegada: sem edit.
    const same = run([down([250, 100], { origin: curveOrigin }), move([310, 100])]).path!;
    expect(same.anchors.at(-1)!.in).toEqual([190, 100]);
    expect(penInput(same, up([310, 100]), { pixel: 1, newId: 9 }).edit).toBeNull();
    // A saída que o arraste deu sai pelo segmento seguinte.
    const next = run(click([400, 250]), done.path);
    expect(next.commits[0]!.segment).toEqual([[250, 100], [290, 40], [400, 250], [400, 250]]);
  });
});

describe('fechar na continuação', () => {
  it('a continuação fecha no primeiro ponto do caminho original (penClosesAt e commit do segmento que fecha)', () => {
    const origin = [corner([100, 100]), corner([300, 100]), corner([300, 200])];
    const resumed = run([down([300, 200], { origin }), up([300, 200])]).path!;
    expect(penClosesAt(resumed, [100, 100], 1)).toBe(true);
    expect(penClosesAt(resumed, [101, 101], 1)).toBe(true);
    const bottom = run(click([100, 200]), resumed);
    expect(bottom.path!.origin).toBe(3);
    const closed = run(click([100, 100]), bottom.path);
    expect(closed.path!.closed).toBe(true);
    expect(closed.commits).toHaveLength(1);
    expect(closed.commits[0]!.segment).toEqual([[100, 200], [100, 200], [100, 100], [100, 100]]);
    expect(closed.commits[0]!.free).toBeNull();
    expect(closed.commits[0]!.before).toBe(bottom.path);
    // O aperto seguinte começa outro caminho (o fechado terminou).
    expect(run(click([420, 300]), closed.path).path!.id).toBeGreaterThan(closed.path!.id);
  });
});

describe('clique de novo no ponto atual', () => {
  const straightOrigin = [corner([100, 200]), corner([250, 100])];
  const curvedOrigin: PenAnchor[] = [{ point: [100, 250], in: [100, 250], out: [100, 250] }, { point: [250, 100], in: [190, 100], out: [310, 100] }];
  const resume = (origin: PenAnchor[], p: Point = origin.at(-1)!.point) => run([down(p, { origin }), up(p)]).path!;
  const press = (path: PenPath, p: Point) => penInput(path, down(p), { pixel: 1, newId: 99 });

  it('penRepeatsAt e o clique de novo no ponto atual: passo 1, passo 2 (chegada em cima / fora do ponto), passo 3 (reto / curvo); fora do raio é ponto novo; fechar tem prioridade', () => {
    const path = resume(straightOrigin);
    // penRepeatsAt: só continuação aberta, sem aperto, até PEN_CLOSE_PX (círculo); zoom 200% = 1,5 px do documento.
    expect(penRepeatsAt(path, [250, 100], 1)).toBe(true);
    expect(penRepeatsAt(path, [252, 102], 1)).toBe(true);
    expect(penRepeatsAt(path, [253.5, 100], 1)).toBe(false);
    expect(penRepeatsAt(path, [251.6, 100], 0.5)).toBe(false);
    expect(penRepeatsAt(path, [251.4, 100], 0.5)).toBe(true);
    expect(penRepeatsAt(null, [250, 100], 1)).toBe(false);
    expect(penRepeatsAt(run(click([250, 100])).path, [250, 100], 1)).toBe(false);
    expect(penRepeatsAt({ ...path, closed: true }, [250, 100], 1)).toBe(false);
    expect(penRepeatsAt(penInput(path, down([400, 400]), { pixel: 1, newId: 9 }).path, [400, 400], 1)).toBe(false);

    // Passo 3, trecho original reto: apaga o segmento que chega nele e encerra (o edit leva a continuação de antes).
    const erase = deepFreeze(press(deepFreeze(path), [251, 101]));
    expect(erase.path).toBeNull();
    expect(erase.commit).toBeNull();
    expect(erase.edit).toEqual({ kind: 'erase', to: [250, 100], before: path });

    // Passo 3, trecho original curvo (alça no outro ponto, ou na chegada): nada muda e a continuação segue.
    const curvedFar = resume([{ point: [100, 250], in: [100, 250], out: [100, 190] }, corner([250, 100])]);
    const keep = press(curvedFar, [250, 100]);
    expect(keep.edit).toBeNull();
    expect(keep.path!.press).toEqual({ kind: 'ignored' });
    expect(keep.path!.anchors).toBe(curvedFar.anchors);
    const curvedNear = resume([corner([100, 250]), { point: [250, 100], in: [190, 100], out: [250, 100] }]);
    expect(press(curvedNear, [250, 100]).edit).toBeNull();
    // Soltar depois do aperto ignorado: a continuação segue sem aperto e o clique seguinte acrescenta o segmento.
    const after = run([down([250, 100]), up([250, 100]), ...click([400, 250])], curvedFar);
    expect(after.commits).toHaveLength(1);
    expect(after.commits[0]!.segment).toEqual([[250, 100], [250, 100], [400, 250], [400, 250]]);

    // Passo 1: ponto com alça de saída (a livre da ponta): recolhe a alça, não apaga, e o segmento seguinte sai de canto.
    const withHandle = resume(curvedOrigin);
    expect(withHandle.anchors.at(-1)!.out).toEqual([310, 100]);
    const collapsed = press(withHandle, [250, 100]);
    expect(collapsed.edit).toBeNull();
    expect(collapsed.path!.anchors.at(-1)).toEqual({ point: [250, 100], in: [190, 100], out: [250, 100] });
    expect(collapsed.path!.anchors[0]).toBe(withHandle.anchors[0]);
    expect(collapsed.path!.press).toEqual({ kind: 'ignored' });
    const resumed = run([down([250, 100]), up([250, 100]), ...click([400, 250])], withHandle);
    expect(resumed.commits[0]!.segment).toEqual([[250, 100], [250, 100], [400, 250], [400, 250]]);
    // Um 3º clique (a alça já recolhida, a chegada fora do ponto no trecho original): também não apaga.
    const third = run([down([250, 100]), up([250, 100])], withHandle).path!;
    const thirdStep = press(third, [250, 100]);
    expect(thirdStep.edit).toBeNull();
    expect(thirdStep.path!.press).toEqual({ kind: 'ignored' });

    // Passo 2: segmento acrescentado nesta continuação, com a chegada em cima do ponto: apaga só ele e encerra.
    const added = run(click([150, 300]), path).path!;
    const erased = press(added, [150, 300]);
    expect(erased.path).toBeNull();
    expect(erased.edit).toEqual({ kind: 'erase', to: [150, 300], before: added });
    // Passo 2, ponto de clique-arraste: o 1º clique recolhe a saída; com a chegada fora do ponto o 2º não apaga.
    const dragged = run([down([150, 300]), move([210, 300]), up([210, 300])], path).path!;
    expect(dragged.anchors.at(-1)).toEqual({ point: [150, 300], in: [90, 300], out: [210, 300] });
    const firstAgain = press(dragged, [150, 300]);
    expect(firstAgain.edit).toBeNull();
    expect(firstAgain.path!.anchors.at(-1)).toEqual({ point: [150, 300], in: [90, 300], out: [150, 300] });
    const secondAgain = press(run([up([150, 300])], firstAgain.path).path!, [150, 300]);
    expect(secondAgain.edit).toBeNull();
    expect(secondAgain.path!.press).toEqual({ kind: 'ignored' });
    // Com o Alt logo depois do botão a chegada fica em cima do ponto: recolhe (passo 1) e depois apaga (passo 2).
    const alted = run([down([150, 300]), move([180, 300], { alt: true }), up([210, 300], { alt: true })], path).path!;
    expect(alted.anchors.at(-1)).toEqual({ point: [150, 300], in: [150, 300], out: [210, 300] });
    const collapsedAlt = run([up([150, 300])], press(alted, [150, 300]).path).path!;
    expect(collapsedAlt.anchors.at(-1)!.out).toEqual([150, 300]);
    expect(press(collapsedAlt, [150, 300]).edit).toEqual({ kind: 'erase', to: [150, 300], before: collapsedAlt });

    // Fora do raio é ponto novo (commit); dentro de 3 px é o clique de novo, não um ponto novo.
    const far = run(click([256, 100]), path);
    expect(far.commits).toHaveLength(1);
    expect(far.commits[0]!.segment[3]).toEqual([256, 100]);
    expect(run(click([252, 100]), path).commits).toHaveLength(0);
    // Fechar tem prioridade: com o primeiro ponto a 2 px da ponta o aperto fecha o caminho.
    const shortLine = resume([corner([100, 100]), corner([102, 100])]);
    const closing = press(shortLine, [101, 100]);
    expect(closing.path!.press).toMatchObject({ kind: 'anchor', closing: true });
    expect(closing.edit).toBeNull();
    // No caminho comum (sem origin) o clique no último ponto continua sem fazer nada (o mesmo twip é ignorado).
    const plain = run([...click([100, 100]), ...click([200, 100])]).path!;
    expect(press(plain, [200, 100]).path!.press).toEqual({ kind: 'ignored' });
    expect(press(plain, [200, 100]).edit).toBeNull();
    expect(run(click([201, 100]), plain).commits).toHaveLength(1);
  });
});

describe('Desfazer na continuação', () => {
  it('penAfterHistory: continuação desfeita até a ponta original termina; com segmentos novos volta; depois de apagar não volta', () => {
    const origin = [corner([100, 200]), corner([250, 100])];
    const resumed = run([down([250, 100], { origin }), up([250, 100])]).path!;
    const one = run(click([350, 200]), resumed).path!;
    const two = run(click([450, 150]), one).path!;
    expect(two.anchors).toHaveLength(4);
    // Desfazer o último segmento volta ao caminho de antes dele (com um ponto novo): a continuação segue dali.
    expect(penAfterHistory(two, one)).toBe(one);
    // Desfazer o primeiro segmento volta à ponta original: sem ponto novo, a continuação termina.
    expect(penAfterHistory(one, resumed)).toBeNull();
    expect(penAfterHistory(resumed, resumed)).toBeNull();
    // Outro id, fechado ou nenhum caminho de agora: null.
    expect(penAfterHistory(two, { ...one, id: 99 })).toBeNull();
    expect(penAfterHistory({ ...two, closed: true }, one)).toBeNull();
    expect(penAfterHistory(null, one)).toBeNull();
    // Depois de apagar o caminho de agora é null: desfazer o apagar não reabre a continuação.
    const erase = penInput(resumed, down([250, 100]), { pixel: 1, newId: 9 });
    expect(erase.path).toBeNull();
    expect(penAfterHistory(erase.path, (erase.edit as { before: PenPath }).before)).toBeNull();
    // Um caminho comum (sem origin) com um ponto só continua.
    const single = openPath([corner([0, 0])]);
    expect(penAfterHistory(openPath([corner([0, 0]), corner([10, 0])]), single)).toBe(single);
  });
});

describe('nunca muda as entradas na continuação', () => {
  it('a continuação inteira com objetos congelados: ponta, arraste, segmentos, clique de novo, apagar, fechar, duplo clique, Desfazer', () => {
    const curve: PenAnchor[] = [corner([100, 250]), { point: [250, 100], in: [190, 100], out: [310, 100] }];
    const script: PenInput[] = [
      down([250, 100], { origin: curve }),
      move([290, 40]),
      up([290, 40]),
      ...click([400, 250]),
      down([400, 250]),
      up([400, 250]),
      down([400, 250], { double: true }),
      up([400, 250]),
      down([500, 250]),
      move([560, 250]),
      up([560, 250]),
      down([500, 250]),
      up([500, 250]),
      down([100, 250]),
      up([100, 250]),
      DOUBLE,
      END,
    ];
    let path: PenPath | null = null;
    let nextId = 1;
    for (const input of script) {
      deepFreeze(input);
      const step = penInput(path, input, { pixel: 1, newId: nextId });
      deepFreeze(step);
      if (step.path && step.path.id === nextId) nextId++;
      if (step.path) {
        penView(step.path, deepFreeze({ p: [150, 150] as Point, shift: false }), 1);
        penClosesAt(step.path, [100, 250], 1);
        penRepeatsAt(step.path, [250, 100], 1);
        penAfterHistory(step.path, step.path);
      }
      if (step.commit) penSegmentShape(step.commit.segment, deepFreeze({ ...STROKE }), step.commit.free);
      path = step.path;
    }
    expect(nextId).toBeGreaterThan(1);
  });
});

// ---------- a Pen junta dois caminhos abertos pelas pontas ----------

const joinDown = (p: Point, join: Point, o: Mods & { double?: boolean } = {}): PenInput => ({ ...(down(p, o) as Extract<PenInput, { kind: 'down' }>), join });

describe('down com join', () => {
  const cont = () => openPath([corner([100, 200]), corner([250, 100])], { origin: 2 });
  const B: Point = [250, 250];

  it('down com join na continuação: o ponto é a ponta (sem quantize do mouse nem Shift); soltar entrega [último, saída do último, ponta, ponta] com commit.joined, free null e path null', () => {
    const path = cont();
    const pressed = penInput(path, deepFreeze(joinDown([251.3, 249.7], B, { shift: true })), { pixel: 1, newId: 9 });
    expect(pressed.commit).toBeNull();
    expect(pressed.path!.press).toEqual({ kind: 'anchor', start: [251.3, 249.7], anchor: corner(B), closing: false, joining: true, dragged: false, frozenIn: null, before: path });
    const released = penInput(pressed.path, up([251.3, 249.7]), { pixel: 1, newId: 9 });
    expect(released.path).toBeNull();
    expect(released.edit).toBeNull();
    expect(released.commit).toEqual({ segment: [[250, 100], [250, 100], B, B], before: path, free: null, joined: true });
  });

  it('prioridades: Ctrl, Alt e o 2º aperto de duplo clique como hoje; fechar e o clique de novo vêm antes de juntar; join ignorado sem caminho aberto', () => {
    const path = cont();
    const step = (input: PenInput, from: PenPath | null = path) => penInput(from, input, { pixel: 1, newId: 9 });
    expect(step(joinDown(B, B, { ctrl: true })).path).toBeNull();
    expect(step(joinDown(B, B, { alt: true })).path!.press).toEqual({ kind: 'ignored' });
    expect(step(joinDown(B, B, { double: true })).path!.press).toEqual({ kind: 'ignored' });
    // Sem caminho aberto o join não conta: o aperto começa um caminho novo em quantize(p).
    expect(step(joinDown([300, 300], B), null).path!.press).toMatchObject({ kind: 'anchor', anchor: corner([300, 300]) });
    // Aperto em andamento: nada muda.
    const busy = step(joinDown(B, B)).path!;
    expect(step(joinDown([1, 1], [2, 2]), busy)).toEqual({ path: busy, commit: null, edit: null });
  });
});

describe('join arrastado', () => {
  const path = openPath([corner([100, 200]), corner([250, 100])], { origin: 2 });
  const B: Point = [250, 250];

  it('join arrastado: chegada no espelho do mouse (Alt congela; Shift trava a alça em 45°); a saída do mouse descartada (free null); penView mostra o segmento curvo e as duas alças durante o arraste', () => {
    const pressed = penInput(path, joinDown(B, B), { pixel: 1, newId: 9 }).path!;
    const dragged = penInput(pressed, move([320, 290]), { pixel: 1, newId: 9 }).path!;
    const view = penView(dragged, null, 1);
    expect(view.curves.at(-1)).toEqual([[250, 100], [250, 100], [180, 210], B]);
    expect(view.handles).toContainEqual({ anchor: B, handle: [180, 210] });
    expect(view.handles).toContainEqual({ anchor: B, handle: [320, 290] });
    const released = penInput(dragged, up([320, 290]), { pixel: 1, newId: 9 });
    expect(released.path).toBeNull();
    expect(released.commit).toEqual({ segment: [[250, 100], [250, 100], [180, 210], B], before: path, free: null, joined: true });
    // Shift: a alça do mouse em 45° (max(|dx|,|dy|) = 70 na diagonal) e a chegada no espelho dela.
    const shifted = penInput(pressed, move([320, 290], { shift: true }), { pixel: 1, newId: 9 }).path!;
    expect(shifted.press).toMatchObject({ anchor: { in: [180, 180], out: [320, 320] } });
    // Alt: a chegada congela onde estava (na ponta) e a saída segue o mouse.
    const frozen = penInput(pressed, move([320, 290], { alt: true }), { pixel: 1, newId: 9 }).path!;
    expect(penInput(frozen, up([320, 290]), { pixel: 1, newId: 9 }).commit!.segment).toEqual([[250, 100], [250, 100], B, B]);
  });
});

describe('Desfazer e duplo clique (replayUiScenario em linha)', () => {
  const ESC = { key: '\u001b' };
  const UNDO = { key: 'Z', ctrl: true };
  const REDO = { key: 'Y', ctrl: true };
  const steps: UiScenario['steps'] = [['line', [[100, 100], [250, 100]], null, '#000000'], ['line', [[100, 250], [250, 250]], null, '#000000']];
  const join: Record<string, unknown>[] = [{ key: 'A' }, { click: [175, 100] }, { key: 'P' }, { click: [250, 100] }, { click: [250, 250] }];
  const scenario = (actions: Record<string, unknown>[]): UiScenario => ({ steps, toolbar: { fill: '#ff0000', stroke: '#000000', thickness: 1 }, actions });
  const edges = (r: UiReplay) => r.shape.edges.length;

  it('Desfazer depois de juntar: um passo; Ctrl+Z devolve os dois caminhos separados e penProbes null; o clique seguinte é outro caminho; Ctrl+Y devolve a junção', () => {
    const replay = replayUiScenario(
      scenario([...join, { capture: 'two' }, UNDO, { capture: 'u1' }, { click: [350, 320] }, { capture: 'cont' }, ESC, REDO, { capture: 'r1' }]),
      { setupUndoable: 'each' },
    );
    expect(edges(replay)).toBe(3);
    expect(replay.shapeProbes.two!.edges).toHaveLength(3);
    expect(replay.shapeProbes.u1!.edges).toHaveLength(2);
    expect(replay.penProbes.two).toBeNull();
    expect(replay.penProbes.u1).toBeNull();
    expect(replay.penProbes.cont!.anchors).toHaveLength(1);
    expect(replay.penProbes.cont!.origin).toBeUndefined();
    expect(replay.shapeProbes.r1!.edges).toHaveLength(3);
  });

  it('edge duplo clique na ponta do outro (click double): junta uma vez; o 2º aperto não tira o ponto juntado nem começa caminho (3 arestas, penProbes null)', () => {
    const replay = replayUiScenario(scenario([{ key: 'A' }, { click: [175, 100] }, { key: 'P' }, { click: [250, 100] }, { click: [250, 250], double: true }, { capture: 'two' }]), { setupUndoable: 'each' });
    expect(edges(replay)).toBe(3);
    expect(replay.penProbes.two).toBeNull();
  });

  it('escopo: o caminho comum da Pen (sem origin) não junta; o clique na ponta acrescenta o ponto e segue', () => {
    const replay = replayUiScenario(scenario([{ key: 'P' }, { click: [400, 100] }, { click: [250, 250] }, { capture: 'two' }]), { setupUndoable: 'each' });
    expect(replay.penProbes.two!.anchors).toHaveLength(2);
  });
});

describe('nunca muda as entradas', () => {
  it('down com join, arraste e soltar com objetos congelados', () => {
    let path: PenPath | null = deepFreeze(openPath([corner([100, 200]), corner([250, 100])], { origin: 2 }));
    for (const input of [joinDown([250, 250], [250, 250]), move([320, 290], { shift: true }), up([320, 290])]) {
      const step = penInput(path, deepFreeze(input), { pixel: 1, newId: 9 });
      deepFreeze(step);
      if (step.path) penView(step.path, null, 1);
      path = step.path;
    }
    expect(path).toBeNull();
  });
});

describe('isPenDoubleClick', () => {
  it('isPenDoubleClick: até 500 ms e 4 px de tela (inclusive) é duplo clique; mais tempo, mais longe ou sem aperto anterior não', () => {
    const prev = deepFreeze({ time: 1000, x: 50, y: 60 });
    expect(isPenDoubleClick(prev, { time: 1100, x: 50, y: 60 })).toBe(true);
    // Os dois limites valem: 500 ms e 4 px (euclidiana: 3 e 3 de distância dão 4,24 > 4).
    expect(isPenDoubleClick(prev, { time: 1500, x: 50, y: 60 })).toBe(true);
    expect(isPenDoubleClick(prev, { time: 1501, x: 50, y: 60 })).toBe(false);
    expect(isPenDoubleClick(prev, { time: 1100, x: 54, y: 60 })).toBe(true);
    expect(isPenDoubleClick(prev, { time: 1100, x: 53, y: 63 })).toBe(false);
    expect(isPenDoubleClick(prev, { time: 1100, x: 50, y: 65 })).toBe(false);
    expect(isPenDoubleClick(null, { time: 1100, x: 50, y: 60 })).toBe(false);
    expect(PEN_DOUBLE_CLICK_MS).toBe(500);
    expect(PEN_DOUBLE_CLICK_PX).toBe(4);
  });
});

describe('duplo clique depois de fechar', () => {
  it('penSecondPressIgnored: o 2º aperto do duplo clique depois de fechar ou de juntar não faz nada; com caminho aberto, sem double ou sem fechar/juntar, segue', () => {
    const closed = { ...triangle(), closed: true };
    expect(penSecondPressIgnored(closed, true, false)).toBe(true);
    expect(penSecondPressIgnored(null, true, true)).toBe(true);
    // Sem o duplo clique, ou sem ter fechado nem juntado, o aperto age.
    expect(penSecondPressIgnored(closed, false, false)).toBe(false);
    expect(penSecondPressIgnored(null, false, true)).toBe(false);
    expect(penSecondPressIgnored(null, true, false)).toBe(false);
    // Com caminho aberto o double vai para o penInput (aperto 'ignored').
    expect(penSecondPressIgnored(triangle(), true, false)).toBe(false);
    expect(penSecondPressIgnored(triangle(), true, true)).toBe(false);
  });

  it('penInput double: o caminho fechado fica; o aberto termina', () => {
    const closed = deepFreeze({ ...triangle(), closed: true });
    expect(penInput(closed, DOUBLE, { pixel: 1, newId: 9 }).path).toBe(closed);
    expect(penInput(deepFreeze(triangle()), DOUBLE, { pixel: 1, newId: 9 }).path).toBeNull();
    expect(penInput(null, DOUBLE, { pixel: 1, newId: 9 }).path).toBeNull();
    // O fechamento de verdade: clicar no primeiro ponto fecha e o duplo clique que segue mantém as marcas.
    const done = run([...click([100, 100]), ...click([200, 100]), ...click([200, 200]), ...click([100, 100]), DOUBLE]);
    expect(done.path?.closed).toBe(true);
  });
});

describe('firstFree', () => {
  it('firstFree: o primeiro ponto arrastado guarda o espelho da saída ou a entrada parada pelo Alt, e o primeiro segmento a leva em commit.free.start; clique e continuação não', () => {
    // Arraste comum: a alça livre do primeiro ponto é o espelho da saída.
    const drag = run([down([100, 250]), move([100, 200]), up([100, 200])]);
    expect(drag.path!.firstFree).toEqual([100, 300]);
    expect(drag.path!.anchors[0]!.in).toEqual([100, 250]);
    // Com Alt no meio do arraste a entrada para onde o espelho estava antes do movimento.
    const alt = run([down([100, 250]), move([100, 200]), move([150, 220], { alt: true }), up([150, 220], { alt: true })]);
    expect(alt.path!.anchors[0]!.out).toEqual([150, 220]);
    expect(alt.path!.firstFree).toEqual([100, 300]);
    // O primeiro segmento leva a alça livre do primeiro ponto em `free.start`; o que Alt parou vale, não o espelho da alça final.
    const segment = run(click([250, 100]), alt.path);
    expect(segment.commits[0]!.free).toEqual({ start: [100, 300] });
    expect(run(click([250, 100]), drag.path).commits[0]!.free).toEqual({ start: [100, 300] });
    // Clique (primeiro ponto de canto): nada. O segundo ponto arrastado leva só a dele.
    expect(run(click([100, 250])).path!.firstFree).toBeUndefined();
    expect(run(click([250, 100]), run(click([100, 250])).path).commits[0]!.free).toBeNull();
    const third = run([down([250, 100]), move([250, 150]), up([250, 150])], drag.path);
    expect(third.commits[0]!.free).toEqual({ start: [100, 300], end: [250, 150] });
    // Do segundo ponto em diante o caminho não guarda mais o primeiro: o terceiro segmento não leva `start`.
    expect(run(click([300, 300]), third.path).commits[0]!.free).toBeNull();
    // Continuação: sem firstFree.
    const origin: PenAnchor[] = [corner([100, 100]), { point: [200, 100], in: [200, 100], out: [250, 150] }];
    const cont = run([down([200, 100], { origin }), up([200, 100])]);
    expect(cont.path!.firstFree).toBeUndefined();
    // Não muta.
    expect(() => penInput(deepFreeze(alt.path), down([250, 100]), { pixel: 1, newId: 9 })).not.toThrow();
  });
});

describe('penView com as caixas da Pen (Preferences > Drawing)', () => {
  const three = openPath([corner([0, 0]), corner([10, 0]), corner([10, 10])]);
  const two = openPath([corner([0, 0]), corner([10, 0])]);
  const hover = { p: [20, 20] as Point, shift: false };
  const marks = (path: PenPath, look?: PenLook) => penView(path, null, 1, look).marks.map((m) => m.mark);

  it('penView sem look é o de hoje (PEN_LOOK_DEFAULT): preview ligado, pontos postos vazados, último círculo, elástico', () => {
    expect(PEN_LOOK_DEFAULT).toEqual({ preview: true, solidPoints: false });
    expect(penView(three, hover, 1)).toEqual(penView(three, hover, 1, PEN_LOOK_DEFAULT));
    expect(penView(three, hover, 1).elastic).not.toBeNull();
    expect(marks(three)).toEqual(['square', 'square', 'circle']);
  });

  it('sem preview e sem Show solid points: o último ponto vira o ponto cheio e não há elástico', () => {
    const look = { preview: false, solidPoints: false };
    expect(marks(three, look)).toEqual(['square', 'square', 'dot']);
    expect(marks(two, look)).toEqual(['circle', 'dot']);
    expect(penView(three, hover, 1, look).elastic).toBeNull();
    // As curvas e as alças não mudam.
    expect(penView(three, hover, 1, look).curves).toEqual(penView(three, hover, 1).curves);
  });

  it('Show solid points: os pontos postos viram quadrados cheios (o primeiro também com 2), o último círculo; o elástico segue o preview', () => {
    expect(marks(three, { preview: true, solidPoints: true })).toEqual(['filled', 'filled', 'circle']);
    expect(marks(two, { preview: false, solidPoints: true })).toEqual(['filled', 'circle']);
    expect(penView(three, hover, 1, { preview: true, solidPoints: true }).elastic).not.toBeNull();
    expect(penView(three, hover, 1, { preview: false, solidPoints: true }).elastic).toBeNull();
  });

  it('o caminho fechado e o ponto sozinho não mudam com as caixas', () => {
    const closed = openPath([corner([0, 0]), corner([10, 0]), corner([10, 10])], { closed: true });
    const one = openPath([corner([100, 100])]);
    for (const look of [{ preview: false, solidPoints: false }, { preview: true, solidPoints: true }, { preview: false, solidPoints: true }]) {
      expect(marks(closed, look)).toEqual(['filled', 'square', 'square']);
      expect(marks(one, look)).toEqual(['lone']);
    }
    // Ponto sozinho: o elástico até o mouse existe só com o preview (sem preview o original não mostra a linha).
    expect(penView(one, hover, 1, { preview: false, solidPoints: false }).elastic).toBeNull();
    expect(penView(one, hover, 1, { preview: true, solidPoints: false }).elastic).not.toBeNull();
  });
});
