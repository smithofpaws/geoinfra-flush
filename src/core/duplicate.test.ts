import { multiFrameScene } from './multiFrameScenario';
import { stagePartFrame, type PlacedSelection } from './selection';
import { shapeBounds } from './shape';
import { setFrameContent } from './document';
import { duplicateStageSelection, stageCopyPreview } from './duplicate';
import { buildFrameScene } from './frameScenario';
import { selectAllOnLayers } from './multiLayer';
import { stageParts } from './selection';
import { describe, expect, it } from 'vitest';
import { quantizeHalfTwip } from './geometry';
import { frameContentAt, type FrameContent, type GroupElement } from './document';
import { copiesOnRelease, copyPreview, duplicateFrameSelection, insertsCornerOnPress, moveRelease, recordsOnDrag } from './duplicate';
import { groupsOnly, hasShapeParts, moveFrameSelection, selectAllContent, selectionBox, translateGroup, type FrameSelection } from './group';
import { replayGroupScenario, type GroupReplay, type GroupUiScenario } from './groupScenario';
import { commitSelection, lift, noParts, partsAt, selectAll, selectionChanged } from './selection';
import { cleanupShape, fillAt, mergeShapes, mergeTracked, ovalShape, rectangleShape, sameFill, summarizeShape, translateShape, type Edge, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const GREEN = { color: '#00ff00' };
const BLACK = { color: '#000000', thickness: 1 };

const rect = (left: number, top: number, right: number, bottom: number, fill: { color: string } | null = RED, stroke: typeof BLACK | null = BLACK): Shape =>
  mergeShapes({ edges: [] }, rectangleShape({ left, top, right, bottom }, fill, stroke));
/** Um desenho solto como o do quadro: o retângulo do original dos roteiros alt-* (50,100)-(200,200). */
const redRect = () => rect(50, 100, 200, 200);
const blueOval = () => mergeShapes({ edges: [] }, ovalShape({ left: 50, top: 50, right: 200, bottom: 150 }, BLUE, BLACK));
const fillOnlyRect = () => rect(50, 100, 200, 200, RED, null);
const group = (shape: Shape, extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements: [], ...extra });
const looseContent = (shape: Shape): FrameContent => ({ shape, elements: [] });
const boxOf = (c: FrameContent, s: FrameSelection) => {
  const b = selectionBox(c, s)!;
  return [b.minX, b.minY, b.maxX, b.maxY];
};
const hasFill = (shape: Shape, p: [number, number]) => fillAt(shape, p) !== null;
const deepFreeze = <T,>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
};

/** A aresta no sentido a → b "menor" (troca os lados se virar), em texto: compara conjuntos de arestas sem depender da ordem nem do sentido. */
function canon(e: Edge): string {
  const [a, c, b] = [e.seg.a, e.seg.c, e.seg.b];
  const flip = a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
  const fill = (f: Edge['left']) => f?.color ?? '-';
  const stroke = e.stroke ? `${e.stroke.color}/${e.stroke.thickness}` : '-';
  const [l, r] = flip ? [e.right, e.left] : [e.left, e.right];
  const [p, q] = flip ? [b, a] : [a, b];
  return `${p}>${q} c${e.seg.line ? 'L' : c} ${fill(l)}|${fill(r)} ${stroke}`;
}
const canonSet = (s: Shape): string[] => s.edges.map(canon).sort();

describe('mergeTracked', () => {
  it('Invariantes mergeTracked sem grade dá o resultado de hoje; com quantizeHalfTwip os cruzamentos ficam no meio twip', () => {
    const base = blueOval();
    const copy = translateShape(selectAll(base).floating, 33.35, 21.1);
    const def = mergeTracked(base, copy);
    expect(canonSet(mergeTracked(base, copy, undefined).shape)).toEqual(canonSet(def.shape));
    const half = mergeTracked(base, copy, quantizeHalfTwip);
    const onGrid = (shape: Shape, step: number) => shape.edges.every((e) => [e.seg.a, e.seg.b].every((p) => Math.abs(p[0] * step - Math.round(p[0] * step)) < 1e-6 && Math.abs(p[1] * step - Math.round(p[1] * step)) < 1e-6));
    expect(onGrid(def.shape, 20)).toBe(true);
    expect(onGrid(half.shape, 40)).toBe(true);
    expect(onGrid(half.shape, 20)).toBe(false);
  });

  it('mergeTracked: soltar parado dá o mesmo que mergeShapes (retângulo por cima, oval por cima, só preenchimento)', () => {
    const cases: [string, Shape, [number, number]][] = [
      ['retângulo +50,+30', redRect(), [50, 30]],
      ['oval +60,+40', blueOval(), [60, 40]],
      ['só preenchimento +50,+30', fillOnlyRect(), [50, 30]],
    ];
    for (const [name, base, [dx, dy]] of cases) {
      const copy = translateShape(selectAll(base).floating, dx, dy);
      const t = mergeTracked(base, copy);
      expect(canonSet(cleanupShape(t.shape, t.keep)), name).toEqual(canonSet(mergeShapes(base, copy)));
    }
  });

  it('mergeTracked: os pedaços da cópia levam as marcas — o traço dela e os lados preenchidos dela; os de baixo nunca são marcados', () => {
    const base = redRect();
    const copy = translateShape(selectAll(base).floating, 50, 30);
    const t = mergeTracked(base, copy);
    // O contorno da cópia [100,130,250,230] cortado nos cruzamentos (200,130) e (100,200): 4 lados viram 6 pedaços.
    expect(t.strokes.size).toBe(6);
    expect(t.fills.size).toBe(6);
    for (const i of t.strokes) {
      const e = t.shape.edges[i]!;
      expect(e.stroke).toEqual(BLACK);
      const xs = [e.seg.a[0], e.seg.b[0]];
      const ys = [e.seg.a[1], e.seg.b[1]];
      // Todo pedaço marcado está sobre o contorno da cópia.
      expect(xs.every((x) => x === 100) || xs.every((x) => x === 250) || ys.every((y) => y === 130) || ys.every((y) => y === 230)).toBe(true);
    }
    for (const key of t.fills) {
      const i = Number.parseInt(key, 10);
      const side = key.endsWith('L') ? 'left' : 'right';
      expect(t.shape.edges[i]![side]).toEqual(RED);
    }
    // Do original ficam 4 pedaços (o que a cópia cobre some) e nenhum é da cópia.
    expect(t.shape.edges.length - t.strokes.size).toBe(4);
  });

  it('mergeTracked: a cópia só com preenchimento fica inteira (as arestas dela sobre o vermelho do original não separam nada, e mergeShapes as tira)', () => {
    const base = fillOnlyRect();
    const copy = translateShape(selectAll(base).floating, 50, 30);
    const t = mergeTracked(base, copy);
    const merged = mergeShapes(base, copy);
    // Sem traço e com o mesmo vermelho dos dois lados, o pedaço de dentro do original some em mergeShapes; no rastreio ele fica marcado.
    const dropped = t.shape.edges.filter((e) => !e.stroke && sameFill(e.left, e.right));
    expect(dropped.length).toBeGreaterThan(0);
    expect(t.shape.edges.length).toBeGreaterThan(merged.edges.length);
    expect(t.strokes.size).toBe(0);
    // Cada pedaço da cópia tem o lado de dentro marcado (a cópia tem preenchimento só do lado direito).
    expect(t.fills.size).toBe(6);
    for (const key of t.fills) expect(key.endsWith('R')).toBe(true);
  });

  it('mergeTracked: keep são as arestas de baixo, fora da caixa da cópia, que já não separavam nada (mergeShapes as conserva)', () => {
    // Uma aresta sem traço e com o mesmo preenchimento dos dois lados, longe da cópia, como a que o repintar deixa.
    const far: Shape = { edges: [{ seg: { a: [400, 300], c: [410, 300], b: [420, 300], line: true }, left: RED, right: RED, stroke: null }] };
    const base: Shape = { edges: [...redRect().edges, ...far.edges] };
    const copy = translateShape(selectAll(redRect()).floating, 50, 30);
    const t = mergeTracked(base, copy);
    expect(t.keep.size).toBe(1);
    const [k] = [...t.keep];
    expect(t.shape.edges[k!]!.seg.a).toEqual([400, 300]);
    // Com o keep, a limpeza conserva a aresta, como mergeShapes; sem ele, ela cairia.
    expect(cleanupShape(t.shape, t.keep).edges.some((e) => e.seg.a[0] === 400)).toBe(true);
    expect(cleanupShape(t.shape).edges.some((e) => e.seg.a[0] === 400)).toBe(false);
    expect(mergeShapes(base, copy).edges.some((e) => e.seg.a[0] === 400)).toBe(true);
  });

  it('mergeTracked não muda a base nem a forma nova (objetos congelados)', () => {
    const base = deepFreeze(redRect());
    const copy = deepFreeze(translateShape(selectAll(base).floating, 50, 30));
    expect(() => mergeTracked(base, copy)).not.toThrow();
    // Uso da marca: lift sobre o resultado devolve uma seleção cuja parte solta é só a cópia.
    const t = mergeTracked(base, copy);
    const lifted = lift(t.shape, { fills: t.fills, strokes: t.strokes }, t.keep);
    expect(lifted.floating.edges.length).toBe(6);
  });
});

describe('copiesOnRelease e insertsCornerOnPress', () => {
  it('copiesOnRelease: Alt ou Ctrl no soltar copiam; sem os dois, move', () => {
    expect(copiesOnRelease({ alt: true, ctrl: false })).toBe(true);
    expect(copiesOnRelease({ alt: false, ctrl: true })).toBe(true);
    expect(copiesOnRelease({ alt: true, ctrl: true })).toBe(true);
    expect(copiesOnRelease({ alt: false, ctrl: false })).toBe(false);
  });

  it('insertsCornerOnPress: Alt ou Ctrl no aperto no meio de uma borda criam canto', () => {
    expect(insertsCornerOnPress({ alt: true, ctrl: false })).toBe(true);
    expect(insertsCornerOnPress({ alt: false, ctrl: true })).toBe(true);
    expect(insertsCornerOnPress({ alt: false, ctrl: false })).toBe(false);
  });
});

describe('duplicateFrameSelection: forma solta', () => {
  it('forma solta: o original fica e a cópia funde como desenhada por último (+50,+30 e +300,0)', () => {
    const content = looseContent(redRect());
    const sel = selectAllContent(content)!;
    const over = duplicateFrameSelection(content, sel, 50, 30)!;
    // A cópia [100,130,250,230] sobre o original [50,100,200,200]: 10 arestas e duas regiões vermelhas (o traço da cópia as separa).
    expect(over.content.shape.edges.length).toBe(10);
    expect(summarizeShape(over.content.shape).fills['#ff0000']!.regions).toBe(2);
    expect(hasFill(over.content.shape, [60, 110])).toBe(true);
    expect(hasFill(over.content.shape, [240, 220])).toBe(true);
    // Só a cópia fica selecionada, com os traços dela.
    expect(boxOf(over.content, over.selection!)).toEqual([100, 130, 250, 230]);
    expect(over.selection!.groups).toEqual([]);
    expect(over.selection!.lifted.floating.edges.length).toBe(6);
    const apart = duplicateFrameSelection(content, sel, 300, 0)!;
    expect(apart.content.shape.edges.length).toBe(8);
    expect(summarizeShape(apart.content.shape).fills['#ff0000']!.regions).toBe(2);
    expect(boxOf(apart.content, apart.selection!)).toEqual([350, 100, 500, 200]);
    expect(apart.selection!.lifted.floating.edges.length).toBe(4);
  });

  it('oval por cima de oval: a seleção da cópia sai da fusão rastreada, sem cortar pelo contorno (16 arestas)', () => {
    const content = looseContent(blueOval());
    const sel = selectAllContent(content)!;
    const edit = duplicateFrameSelection(content, sel, 60, 40)!;
    // A fusão do documento é a de sempre; a seleção não multiplica as arestas (o corte pelo contorno dava centenas).
    expect(canonSet(edit.content.shape)).toEqual(canonSet(mergeShapes(content.shape, translateShape(sel.lifted.floating, 60, 40))));
    expect(edit.content.shape.edges.length).toBe(16);
    expect(edit.selection!.lifted.original.edges.length).toBeLessThanOrEqual(24);
    expect(edit.selection!.lifted.floating.edges.length).toBeLessThanOrEqual(16);
    expect(boxOf(edit.content, edit.selection!)).toEqual([110, 90, 260, 190]);
  });

  it('a cópia fica selecionada parada: soltar sem mover dá o conteúdo; a seta a tira e deixa o vão', () => {
    const content = looseContent(redRect());
    const edit = duplicateFrameSelection(content, selectAllContent(content)!, 50, 30)!;
    const lifted = edit.selection!.lifted;
    expect(selectionChanged(lifted)).toBe(false);
    expect(canonSet(commitSelection(lifted))).toEqual(canonSet(edit.content.shape));
    // A seta para a direita anda só a cópia: onde ela cobria o original, o vermelho não volta (vão de 1 px em x 100–101, y 130–200).
    const arrow = moveFrameSelection(edit.content, edit.selection!, 1, 0);
    const after = commitSelection(arrow.selection!.lifted);
    expect(after.edges.length).toBe(11);
    expect(hasFill(after, [100.5, 160])).toBe(false);
    expect(hasFill(after, [60, 110])).toBe(true);
    expect(hasFill(after, [150, 160])).toBe(true);
    expect(boxOf(arrow.content, arrow.selection!)).toEqual([101, 130, 251, 230]);
  });

  it('só o preenchimento: a cópia sem traço funde com a mesma cor e fica selecionada', () => {
    const shape = redRect();
    const fillOnly = partsAt(shape, [120, 150], 3, false)!;
    expect(fillOnly.strokes.size).toBe(0);
    const content = looseContent(shape);
    const sel: FrameSelection = { lifted: lift(shape, fillOnly), groups: [] };
    const edit = duplicateFrameSelection(content, sel, 50, 30)!;
    // Oito arestas e uma região só: a cópia sem traço apaga os traços do original que cobre, e as arestas de dentro somem.
    expect(edit.content.shape.edges.length).toBe(8);
    expect(summarizeShape(edit.content.shape).fills['#ff0000']!.regions).toBe(1);
    expect(boxOf(edit.content, edit.selection!)).toEqual([100, 130, 250, 230]);
    expect(edit.selection!.lifted.floating.edges.every((e) => !e.stroke)).toBe(true);
  });

  it('uma seleção já movida: o original funde onde está e a cópia anda a partir dali', () => {
    const content = looseContent(redRect());
    const moved = moveFrameSelection(content, selectAllContent(content)!, 10, 0).selection!;
    const edit = duplicateFrameSelection(content, moved, 50, 30)!;
    // O original fica em [60,100,210,200] (onde a seleção estava) e a cópia em [110,130,260,230].
    expect(hasFill(edit.content.shape, [65, 110])).toBe(true);
    expect(hasFill(edit.content.shape, [52, 110])).toBe(false);
    expect(boxOf(edit.content, edit.selection!)).toEqual([110, 130, 260, 230]);
  });

  it('arraste de 0 no twip ou sem seleção: null', () => {
    const content = looseContent(redRect());
    const sel = selectAllContent(content)!;
    expect(duplicateFrameSelection(content, sel, 0, 0)).toBeNull();
    // Menos de meio twip vai para 0 na grade: Alt+clique sem mover não faz nada.
    expect(duplicateFrameSelection(content, sel, 0.01, -0.01)).toBeNull();
    expect(duplicateFrameSelection(content, { lifted: lift(content.shape, noParts()), groups: [] }, 50, 30)).toBeNull();
    expect(duplicateFrameSelection(content, { lifted: lift(content.shape, noParts()), groups: [7] }, 50, 30)).toBeNull();
  });

  it('não muda o conteúdo nem a seleção recebidos (objetos congelados)', () => {
    const content = deepFreeze({ shape: redRect(), elements: [group(rect(300, 50, 380, 120, GREEN))] });
    const sel = deepFreeze(selectAllContent(content)!);
    expect(() => duplicateFrameSelection(content, sel, 50, 30)).not.toThrow();
    expect(() => copyPreview(content, sel, 50, 30)).not.toThrow();
  });
});

describe('duplicateFrameSelection: grupos e Drawing Objects', () => {
  // Como: azul embaixo, vermelho no meio, verde no topo; o vermelho é copiado.
  const blue = group(rect(50, 50, 200, 150, BLUE));
  const red = group(rect(100, 100, 250, 200, RED));
  const green = group(rect(350, 250, 450, 330, GREEN));
  const stack = (middle: GroupElement): FrameContent => ({ shape: { edges: [] }, elements: [blue, middle, green] });

  it('grupos e Drawing Objects: as cópias vão para o fim de elements na ordem dos originais, com a marca e a matriz; os originais não mudam', () => {
    const dobj = group(red.shape, { drawingObject: true });
    for (const middle of [red, dobj]) {
      const content = stack(middle);
      const edit = duplicateFrameSelection(content, groupsOnly(content.shape, [1]), 150, 100)!;
      expect(edit.content.elements.length).toBe(4);
      // Os três primeiros são os mesmos objetos: o original não muda nem sai do lugar.
      expect(edit.content.elements.slice(0, 3)).toEqual([blue, middle, green]);
      expect(edit.content.elements[1]).toBe(middle);
      const copy = edit.content.elements[3]!;
      expect(copy.drawingObject).toBe(middle.drawingObject);
      expect(copy).toEqual(translateGroup(middle, 150, 100));
      expect(edit.selection!.groups).toEqual([3]);
      expect(hasShapeParts(edit.selection!)).toBe(false);
      expect(boxOf(edit.content, edit.selection!)).toEqual([250, 200, 400, 300]);
    }
    // Várias selecionadas: sobem na ordem dos originais, e só elas ficam selecionadas.
    const content = stack(red);
    const two = duplicateFrameSelection(content, groupsOnly(content.shape, [0, 2]), 20, 40)!;
    expect(two.content.elements).toEqual([blue, red, green, translateGroup(blue, 20, 40), translateGroup(green, 20, 40)]);
    expect(two.selection!.groups).toEqual([3, 4]);
    // Com matriz: a translação se compõe e o conteúdo fica intacto.
    const turned = group(red.shape, { matrix: { a: 0, b: 1, c: -1, d: 0, tx: 5, ty: 6 } });
    const withMatrix = stack(turned);
    const copy = duplicateFrameSelection(withMatrix, groupsOnly(withMatrix.shape, [1]), 150, 100)!.content.elements[3]!;
    expect(copy.shape).toBe(turned.shape);
    expect(copy.matrix).toEqual({ a: 0, b: 1, c: -1, d: 0, tx: 155, ty: 106 });
  });

  it('seleção mista: as duas partes copiam e as duas cópias ficam selecionadas', () => {
    const oval = blueOval();
    const content: FrameContent = { shape: oval, elements: [group(rect(250, 50, 350, 150, GREEN))] };
    const sel = selectAllContent(content)!;
    expect(hasShapeParts(sel)).toBe(true);
    const edit = duplicateFrameSelection(content, sel, 60, 40)!;
    // A cópia do oval funde com o desenho solto; a do grupo vai para o topo da pilha.
    expect(edit.content.elements.length).toBe(2);
    expect(edit.content.elements[0]).toBe(content.elements[0]);
    expect(edit.selection!.groups).toEqual([1]);
    expect(hasShapeParts(edit.selection!)).toBe(true);
    expect(boxOf(edit.content, edit.selection!)).toEqual([110, 90, 410, 190]);
    expect(canonSet(edit.content.shape)).toEqual(canonSet(mergeShapes(oval, translateShape(sel.lifted.floating, 60, 40))));
  });
});

describe('Alt+arrastar pelo replay do mouse da Selection', () => {
  const steps: GroupUiScenario['steps'] = [['rect', [50, 100, 200, 200], '#ff0000', '#000000']];
  const altDrag = [{ move: [[120, 150]] }, { keyDown: 'alt' }, { mouse: 'down' }, { move: [[120, 150], [170, 180]] }, { mouse: 'up' }, { keyUp: 'alt' }];
  const rectOf = (r: GroupReplay, snap: string) => {
    const s = r.snaps[snap]!;
    return { edges: s.content.shape.edges.length, selection: s.selection && boxOf(s.content, s.selection), floating: s.selection?.lifted.floating.edges.length };
  };

  it('um Alt+arraste é um passo de Desfazer: Ctrl+Z tira a cópia e devolve a seleção do Ctrl+A; o segundo Ctrl+Z não muda nada', () => {
    const r = replayGroupScenario({
      steps,
      actions: [
        { key: 'A', ctrl: true },
        { snap: 'before' },
        ...altDrag,
        { snap: 'copied' },
        { key: 'Z', ctrl: true },
        { snap: 'undo1' },
        { key: 'Z', ctrl: true },
        { snap: 'undo2' },
      ],
    });
    expect(rectOf(r, 'before')).toEqual({ edges: 4, selection: [50, 100, 200, 200], floating: 4 });
    expect(rectOf(r, 'copied')).toEqual({ edges: 10, selection: [100, 130, 250, 230], floating: 6 });
    // O passo único tira a cópia e a seleção de antes (o retângulo inteiro, com os traços) volta.
    expect(rectOf(r, 'undo1')).toEqual({ edges: 4, selection: [50, 100, 200, 200], floating: 4 });
    expect(rectOf(r, 'undo2')).toEqual(rectOf(r, 'undo1'));
  });

  it('Alt+clique sem mover não faz nada: nenhum passo de Desfazer, a seleção continua a mesma e a seta seguinte anda tudo', () => {
    const r = replayGroupScenario({
      steps,
      actions: [
        { key: 'A', ctrl: true },
        { move: [[120, 150]] },
        { keyDown: 'alt' },
        { mouse: 'down' },
        { mouse: 'up' },
        { keyUp: 'alt' },
        { snap: 'click' },
        { vk: 39 },
        { snap: 'arrow' },
        { key: 'Z', ctrl: true },
        { snap: 'undo' },
      ],
    });
    expect(rectOf(r, 'click')).toEqual({ edges: 4, selection: [50, 100, 200, 200], floating: 4 });
    expect(rectOf(r, 'arrow')).toEqual({ edges: 4, selection: [51, 100, 201, 200], floating: 4 });
    // O único passo de Desfazer é o da seta: o Alt+clique não gravou nenhum.
    expect(rectOf(r, 'undo')).toEqual({ edges: 4, selection: [50, 100, 200, 200], floating: 4 });
  });

  it('Alt+seta não faz nada e Ctrl+arrastar a seleção também copia', () => {
    const arrow = replayGroupScenario({ steps, actions: [{ key: 'A', ctrl: true }, { vk: 39, alt: true }, { snap: 'arrow' }, { vk: 39 }, { snap: 'arrow2' }] });
    expect(rectOf(arrow, 'arrow')).toEqual({ edges: 4, selection: [50, 100, 200, 200], floating: 4 });
    expect(rectOf(arrow, 'arrow2')).toEqual({ edges: 4, selection: [51, 100, 201, 200], floating: 4 });
    const ctrl = replayGroupScenario({
      steps,
      actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { keyDown: 'ctrl' }, { mouse: 'down' }, { move: [[120, 150], [170, 180]] }, { mouse: 'up' }, { keyUp: 'ctrl' }, { snap: 'copied' }],
    });
    expect(rectOf(ctrl, 'copied')).toEqual({ edges: 10, selection: [100, 130, 250, 230], floating: 6 });
  });
});

describe('passo do arraste da Selection', () => {
  it('recordsOnDrag: só o movimento ao vivo grava; a prévia da cópia e o ponto do aperto não', () => {
    expect(recordsOnDrag(false, [10, 0], false)).toBe(true);
    expect(recordsOnDrag(false, [0, -1], false)).toBe(true);
    expect(recordsOnDrag(false, [0, 0], false)).toBe(false);
    expect(recordsOnDrag(false, [10, 5], true)).toBe(false);
    expect(recordsOnDrag(true, [10, 5], false)).toBe(false);
  });

  it('moveRelease: no ponto do aperto none ou discard, fora dele record ou rename', () => {
    expect(moveRelease(false, [0, 0])).toBe('none');
    expect(moveRelease(true, [0, 0])).toBe('discard');
    expect(moveRelease(false, [20, 0])).toBe('record');
    expect(moveRelease(true, [0, 20])).toBe('rename');
  });
});

describe('replay do vai e volta e do clique parado', () => {
  const steps: GroupUiScenario['steps'] = [['rect', [50, 100, 200, 200], '#ff0000', '#000000']];
  const rows = (r: GroupReplay) => r.history.map((x) => x.name);

  it('replay: o vai e volta com Alt não grava passo nem copia; o arraste comum que volta retira o passo gravado ao vivo; Alt apertado no meio e volta, também nada', () => {
    const out = [{ move: [[120, 150], [170, 180]] }, { move: [[170, 180], [120, 150]] }];
    const alt = replayGroupScenario({
      steps,
      actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { keyDown: 'alt' }, { mouse: 'down' }, ...out, { mouse: 'up' }, { keyUp: 'alt' }],
    });
    expect(rows(alt)).toEqual([]);
    expect(alt.content.shape.edges).toHaveLength(4);
    expect(boxOf(alt.content, alt.selection!)).toEqual([50, 100, 200, 200]);

    const plain = replayGroupScenario({ steps, actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { mouse: 'down' }, ...out, { mouse: 'up' }] });
    expect(rows(plain)).toEqual([]);
    expect(boxOf(plain.content, plain.selection!)).toEqual([50, 100, 200, 200]);

    // Mover ao vivo (grava), apertar o Alt e voltar ao aperto: o passo sai.
    const mid = replayGroupScenario({
      steps,
      actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { mouse: 'down' }, { move: [[170, 180]] }, { keyDown: 'alt' }, { move: [[120, 150]] }, { mouse: 'up' }, { keyUp: 'alt' }],
    });
    expect(rows(mid)).toEqual([]);

    // Arraste de verdade: Move sem Alt, Duplicate com Alt (um passo só).
    const move = replayGroupScenario({ steps, actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { mouse: 'down' }, { move: [[170, 180]] }, { mouse: 'up' }] });
    expect(rows(move)).toEqual(['Move']);
    const copy = replayGroupScenario({ steps, actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { keyDown: 'alt' }, { mouse: 'down' }, { move: [[170, 180]] }, { mouse: 'up' }, { keyUp: 'alt' }] });
    expect(rows(copy)).toEqual(['Duplicate']);
    // Alt apertado no meio de um arraste que já gravou: o passo vira Duplicate.
    const late = replayGroupScenario({ steps, actions: [{ key: 'A', ctrl: true }, { move: [[120, 150]] }, { mouse: 'down' }, { move: [[170, 180]] }, { keyDown: 'alt' }, { mouse: 'up' }, { keyUp: 'alt' }] });
    expect(rows(late)).toEqual(['Duplicate']);
  });

  it('replay: Alt+clique e Ctrl+clique parados no meio de um traço não selecionam nada e gravam Reshape', () => {
    for (const key of ['alt', 'ctrl']) {
      const r = replayGroupScenario({ steps, actions: [{ move: [[125, 100]] }, { keyDown: key }, { mouse: 'down' }, { mouse: 'up' }, { keyUp: key }] });
      // Numa reta nada muda: o lado continua uma aresta só e nada fica selecionado.
      expect(r.content.shape.edges, key).toHaveLength(4);
      expect(r.selection, key).toBeNull();
      expect(rows(r), key).toEqual(['Reshape']);
    }
    // Sem Alt o clique no traço seleciona o trecho, como antes, e não grava passo.
    const plain = replayGroupScenario({ steps, actions: [{ move: [[125, 100]] }, { mouse: 'down' }, { mouse: 'up' }] });
    expect(plain.selection).not.toBeNull();
    expect(rows(plain)).toEqual([]);
    // Na curva fica o ponto novo (9 arestas).
    const oval = replayGroupScenario({
      steps: [['oval', [50, 100, 250, 200], '#ff0000', '#000000']],
      actions: [{ move: [[188, 104]] }, { keyDown: 'alt' }, { mouse: 'down' }, { mouse: 'up' }, { keyUp: 'alt' }],
    });
    expect(oval.content.shape.edges).toHaveLength(9);
    expect(oval.selection).toBeNull();
    expect(rows(oval)).toEqual(['Reshape']);
  });
});

describe('copyPreview', () => {
  it('a parte solta no lugar novo, sem fundir, e cada grupo copiado logo depois do original', () => {
    const red = group(rect(100, 100, 250, 200, RED));
    const content: FrameContent = { shape: rect(10, 10, 60, 60), elements: [red, group(rect(300, 100, 340, 140, GREEN))] };
    const sel: FrameSelection = { lifted: selectAll(content.shape), groups: [0] };
    const preview = copyPreview(content, sel, 50, 30);
    expect(preview.shape).toEqual(translateShape(sel.lifted.floating, 50, 30));
    expect(preview.elements).toEqual([{ after: 0, element: translateGroup(red, 50, 30) }]);
    const groupsOnlyPreview = copyPreview(content, groupsOnly(content.shape, [1]), 5, 5);
    expect(groupsOnlyPreview.shape).toBeNull();
    expect(groupsOnlyPreview.elements.map((e) => e.after)).toEqual([1]);
  });
});

describe('Alt+arrastar com a seleção em várias camadas', () => {
  const two = (bottom: FrameContent) => {
    const doc = buildFrameScene([['layer']]).doc;
    return setFrameContent(setFrameContent(doc, 0, 0, { shape: { edges: [] }, elements: [group(redRect())] }), 1, 0, bottom);
  };

  it('duplicateStageSelection: cada cópia na camada do original, só as cópias selecionadas, a atual na mais de baixo com forma solta; sem forma solta não muda', () => {
    const doc = deepFreeze(two(looseContent(redRect())));
    const edit = duplicateStageSelection(doc, selectAllOnLayers(doc, 0).selection!, 300, 0)!;
    expect(frameContentAt(edit.doc, 0, 0)!.elements).toHaveLength(2);
    expect(stageParts(edit.selection).map((p) => [p.layer, p.selection.groups])).toEqual([[0, [1]], [1, []]]);
    expect(edit.current).toBe(1);
    const groups = two({ shape: { edges: [] }, elements: [group(redRect())] });
    expect(duplicateStageSelection(groups, selectAllOnLayers(groups, 0).selection!, 300, 0)!.current).toBeNull();
    expect(duplicateStageSelection(groups, selectAllOnLayers(groups, 0).selection!, 0, 0)).toBeNull();
  });

  it('stageCopyPreview: a parte da camada, null na camada sem parte', () => {
    const doc = two(looseContent({ edges: [] }));
    const sel = selectAllOnLayers(doc, 0).selection!;
    expect(stageCopyPreview(doc, sel, 0, 0, 10, 0)!.elements).toHaveLength(1);
    expect(stageCopyPreview(doc, sel, 1, 0, 10, 0)).toBeNull();
  });
});

describe('Alt+arrastar com a seleção em vários quadros', () => {
  it('a cópia do arraste nasce no keyframe de cada parte', () => {
    const { doc, sel } = multiFrameScene([['rect', [40, 40, 100, 100], '#ff0000', null], ['keyframe', 2], ['rect', [40, 40, 100, 100], '#ff0000', null], ['frame', 1]], 0);
    const edit = duplicateStageSelection(doc, sel, 60, 0)!;
    const frames = (s: PlacedSelection) => stageParts(s).map((p) => `${p.layer}:${stagePartFrame(s, p)}`);
    expect(frames(edit.selection!)).toEqual(frames(sel));
    for (const k of edit.doc.timelines[0]!.layers[0]!.keyframes) expect(shapeBounds(k.shape)!.maxX).toBe(160);
  });
});
