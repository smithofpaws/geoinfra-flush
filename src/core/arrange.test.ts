import { arrangeStageEnabled, arrangeStageSelection } from './arrange';
import { describe, expect, it } from 'vitest';
import {
  ARRANGE_COMMANDS,
  LOCK_LABELS,
  arrangeEnabled,
  arrangeSelection,
  hasLockedElements,
  lockEnabled,
  lockFrameSelection,
  lockStageEnabled,
  lockStageSelection,
  unlockAllEnabled,
  unlockAllOnLayers,
  unlockFrame,
  type ArrangeCommand,
} from './arrange';
import { frameContentAt, setFrameContent, type Doc, type FrameContent, type GroupElement } from './document';
import { buildFrameScene } from './frameScenario';
import { replayGroupScenario, type GroupUiScenario } from './groupScenario';
import { groupBounds, groupsOnly, isLocked, type FrameSelection } from './group';
import { placeStageSelection, stageParts, marqueeSelect, type PlacedSelection } from './selection';
import { emptyShape, rectangleShape, type Shape } from './shape';
import { MULTI_ON, multiFrameScene } from './multiFrameScenario';
import { multiFrameView } from './multiFrame';

const RED = { color: '#ff0000' };
const GREEN = { color: '#00ff00' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };

const rect = (left: number, top: number, right: number, bottom: number, fill = RED): Shape => rectangleShape({ left, top, right, bottom }, fill, BLACK);
const group = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [] });
const content = (shape: Shape, elements: GroupElement[]): FrameContent => ({ shape, elements });
const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
};

// Três grupos sobrepostos: vermelho embaixo, verde no meio, azul em cima, e um oval solto.
const R = group(rect(100, 100, 200, 200, RED));
const G = group(rect(150, 120, 250, 220, GREEN));
const B = group(rect(180, 140, 280, 240, BLUE));
const loose = rect(10, 10, 60, 60);
const stack = content(loose, [R, G, B]);
const names = (c: FrameContent) => c.elements.map((e) => (e === R ? 'R' : e === G ? 'G' : e === B ? 'B' : '?')).join('');
const pick = (...groups: number[]): FrameSelection => groupsOnly(loose, groups);

describe('arrangeEnabled', () => {
  it('arrangeEnabled: true com um ou mais grupos/Drawing Objects e nenhuma parte solta (de cima, do meio, de baixo, dois); false sem seleção, só com forma solta e com forma solta + grupo', () => {
    expect(arrangeEnabled(pick(2))).toBe(true);
    expect(arrangeEnabled(pick(1))).toBe(true);
    expect(arrangeEnabled(pick(0))).toBe(true);
    expect(arrangeEnabled(pick(0, 2))).toBe(true);
    expect(arrangeEnabled(null)).toBe(false);
    expect(arrangeEnabled(pick())).toBe(false);
    const parts = { lifted: marqueeSelect(loose, { left: 0, top: 0, right: 70, bottom: 70 }), groups: [] };
    expect(arrangeEnabled(parts)).toBe(false);
    expect(arrangeEnabled({ ...parts, groups: [2] })).toBe(false);
  });

  it('ARRANGE_COMMANDS na ordem do menu', () => {
    expect(ARRANGE_COMMANDS).toEqual(['front', 'forward', 'backward', 'back']);
  });
});

describe('Bring to Front e Send to Back', () => {
  it('Bring to Front e Send to Back: os selecionados vão para o topo / para o começo da pilha de elementos mantendo a ordem entre si (R e G para a frente: [B, R, G]; G e B para trás: [G, B, R]); o desenho solto não muda; seleção com os índices novos e o mesmo pivot', () => {
    const sel: FrameSelection = { ...pick(0, 1), pivot: [150, 150] };
    const front = arrangeSelection(stack, sel, 'front')!;
    expect(names(front.content)).toBe('BRG');
    expect(front.content.shape).toBe(loose);
    expect(front.selection!.groups).toEqual([1, 2]);
    expect(front.selection!.pivot).toEqual([150, 150]);
    expect(front.selection!.lifted).toBe(sel.lifted);
    const back = arrangeSelection(stack, pick(1, 2), 'back')!;
    expect(names(back.content)).toBe('GBR');
    expect(back.content.shape).toBe(loose);
    expect(back.selection!.groups).toEqual([0, 1]);
    expect('pivot' in back.selection!).toBe(false);
  });

  it('um elemento só no meio da pilha vai ao topo e ao fundo (os outros mantêm a ordem)', () => {
    const front = arrangeSelection(stack, pick(1), 'front')!;
    expect(names(front.content)).toBe('RBG');
    expect(front.selection!.groups).toEqual([2]);
    const back = arrangeSelection(stack, pick(1), 'back')!;
    expect(names(back.content)).toBe('GRB');
    expect(back.selection!.groups).toEqual([0]);
  });
});

describe('Bring Forward e Send Backward', () => {
  it('Bring Forward e Send Backward trocam com o vizinho que encosta: Forward no verde → [R, B, G]; Backward no verde → [G, R, B]', () => {
    expect(names(arrangeSelection(stack, pick(1), 'forward')!.content)).toBe('RBG');
    expect(names(arrangeSelection(stack, pick(1), 'backward')!.content)).toBe('GRB');
    expect(arrangeSelection(stack, pick(1), 'forward')!.selection!.groups).toEqual([2]);
    expect(arrangeSelection(stack, pick(1), 'backward')!.selection!.groups).toEqual([0]);
  });

  it('Bring Forward e Send Backward pulam quem não encosta pela caixa: [A, B, C] com A longe de B, Forward em A → [B, C, A]; borda com borda conta; vários selecionados mantêm a ordem (R e G, Forward → [B, R, G]; R e B, Forward → [G, R, B]; Backward → [R, B, G])', () => {
    const A = group(rect(0, 0, 100, 100));
    const Bg = group(rect(200, 0, 300, 100, GREEN));
    const C = group(rect(50, 50, 350, 150, BLUE));
    const abc = content(emptyShape(), [A, Bg, C]);
    // A só encosta em C: o B não conta (a caixa dele está longe).
    const jumped = arrangeSelection(abc, groupsOnly(emptyShape(), [0]), 'forward')!;
    expect(jumped.content.elements).toEqual([Bg, C, A]);
    expect(jumped.selection!.groups).toEqual([2]);
    // Para trás, do mesmo jeito: C pula o B? Não: o C encosta no B e no A, então só cai abaixo do B.
    expect(arrangeSelection(abc, groupsOnly(emptyShape(), [2]), 'backward')!.content.elements).toEqual([A, C, Bg]);
    // A caixa decide, não o desenho: oval com a caixa cruzada por outro oval cujo desenho não encosta.
    const D = group(rect(100, 0, 200, 100, GREEN));
    const edge = content(emptyShape(), [A, D]);
    // Borda com borda (x = 100) conta: A sobe para cima do D.
    expect(arrangeSelection(edge, groupsOnly(emptyShape(), [0]), 'forward')!.content.elements).toEqual([D, A]);
    const apart = content(emptyShape(), [A, group(rect(100.05, 0, 200, 100, GREEN))]);
    expect(arrangeSelection(apart, groupsOnly(emptyShape(), [0]), 'forward')).toBeNull();
    // Vários, todos encostados: cada um passa pelo primeiro não selecionado acima, na pilha já atualizada.
    expect(names(arrangeSelection(stack, pick(0, 1), 'forward')!.content)).toBe('BRG');
    expect(names(arrangeSelection(stack, pick(0, 2), 'forward')!.content)).toBe('GRB');
    expect(names(arrangeSelection(stack, pick(1, 2), 'backward')!.content)).toBe('GBR');
    expect(names(arrangeSelection(stack, pick(2), 'backward')!.content)).toBe('RBG');
  });

  it('sem ninguém que encoste nada muda; um elemento largo que encosta em todos recebe o de baixo para cima dele', () => {
    const w = (l: number) => group(rect(l, 0, l + 30, 30));
    // Todos lado a lado a 10 de distância: nenhum encosta em nenhum.
    const apart = content(emptyShape(), [w(0), w(40), w(80), w(120)]);
    expect(arrangeSelection(apart, groupsOnly(emptyShape(), [0, 2]), 'forward')).toBeNull();
    // Um grande no meio encosta em todos.
    const wide = group(rect(0, 0, 150, 30, GREEN));
    const one = content(emptyShape(), [w(0), wide, w(80), w(120)]);
    const out = arrangeSelection(one, groupsOnly(emptyShape(), [0]), 'forward')!;
    expect(out.content.elements[0]).toBe(wide);
    expect(out.content.elements[1]).toBe(one.elements[0]);
    expect(out.selection!.groups).toEqual([1]);
  });
});

describe('sem mudança e entradas inválidas', () => {
  it('sem mudança devolve null (Front no de cima, Back no de baixo, Forward sem ninguém que encoste) e com parte solta devolve null; não muta a entrada', () => {
    const frozen = deepFreeze(content(loose, [R, G, B]));
    const commands: ArrangeCommand[] = ['front', 'forward', 'backward', 'back'];
    expect(arrangeSelection(frozen, pick(2), 'front')).toBeNull();
    expect(arrangeSelection(frozen, pick(2), 'forward')).toBeNull();
    expect(arrangeSelection(frozen, pick(0), 'back')).toBeNull();
    expect(arrangeSelection(frozen, pick(0), 'backward')).toBeNull();
    expect(arrangeSelection(frozen, pick(1, 2), 'front')).toBeNull();
    // Sem seleção ou só parte solta: desabilitado, sempre null.
    const parts = { lifted: marqueeSelect(loose, { left: 0, top: 0, right: 70, bottom: 70 }), groups: [] };
    for (const cmd of commands) {
      expect(arrangeSelection(frozen, null, cmd)).toBeNull();
      expect(arrangeSelection(frozen, pick(), cmd)).toBeNull();
      expect(arrangeSelection(frozen, parts, cmd)).toBeNull();
      expect(arrangeSelection(frozen, { ...parts, groups: [1] }, cmd)).toBeNull();
    }
    // Com mudança também não muta.
    const out = arrangeSelection(frozen, pick(0), 'front')!;
    expect(out.content.elements).not.toBe(frozen.elements);
    expect(names(frozen)).toBe('RGB');
  });

  it('índice fora da pilha é ignorado; Drawing Objects e grupos dividem a pilha', () => {
    const object: GroupElement = { ...group(rect(120, 120, 220, 220, GREEN)), drawingObject: true };
    const mixed = content(emptyShape(), [R, object, B]);
    const out = arrangeSelection(mixed, groupsOnly(emptyShape(), [1, 7]), 'back')!;
    expect(out.content.elements).toEqual([object, R, B]);
    expect(out.selection!.groups).toEqual([0]);
    expect(out.content.elements[0]).toBe(object);
  });
});

describe('Lock e Unlock All', () => {
  const lockOf = (e: GroupElement): GroupElement => ({ ...e, locked: true });
  const parts = { lifted: marqueeSelect(loose, { left: 0, top: 0, right: 70, bottom: 70 }), groups: [] };

  it('lockEnabled e lockStageEnabled: a regra do Arrange numa camada (um ou mais grupos/Drawing Objects, nenhuma parte solta); várias camadas: todas as partes sem parte solta; null → false', () => {
    expect(LOCK_LABELS).toEqual({ lock: 'Lock', unlockAll: 'Unlock All' });
    expect(lockEnabled(pick(1))).toBe(true);
    expect(lockEnabled(pick(0, 2))).toBe(true);
    expect(lockEnabled(null)).toBe(false);
    expect(lockEnabled(pick())).toBe(false);
    expect(lockEnabled(parts)).toBe(false);
    expect(lockEnabled({ ...parts, groups: [2] })).toBe(false);
    const at = (f: FrameSelection, layer = 0): PlacedSelection => placeStageSelection(0, [{ layer, selection: f }], layer)!;
    expect(lockStageEnabled(null)).toBe(false);
    expect(lockStageEnabled(at(pick(1)))).toBe(true);
    expect(lockStageEnabled(at(parts))).toBe(false);
    expect(lockStageEnabled(at({ ...parts, groups: [2] }))).toBe(false);
    const two = placeStageSelection(0, [{ layer: 0, selection: pick(0) }, { layer: 1, selection: pick(1) }], 0)!;
    expect(lockStageEnabled(two)).toBe(true);
    const mixed = placeStageSelection(0, [{ layer: 0, selection: pick(0) }, { layer: 1, selection: { ...parts, groups: [1] } }], 0)!;
    expect(lockStageEnabled(mixed)).toBe(false);
  });

  it('lockFrameSelection trava grupo e Drawing Object selecionados, seleção null, pilha e geometria iguais; parte solta ou nada → null; não muta', () => {
    const dobj: GroupElement = { ...G, drawingObject: true };
    const c = deepFreeze(content(loose, [R, dobj, B]));
    const edit = lockFrameSelection(c, deepFreeze(pick(0, 1)))!;
    expect(edit.selection).toBeNull();
    expect(edit.content.shape).toBe(loose);
    expect(edit.content.elements.map(isLocked)).toEqual([true, true, false]);
    expect(edit.content.elements[1]).toEqual({ ...dobj, locked: true });
    expect(edit.content.elements[0]!.shape).toBe(R.shape);
    expect(edit.content.elements[2]).toBe(B);
    expect(lockFrameSelection(c, null)).toBeNull();
    expect(lockFrameSelection(c, pick())).toBeNull();
    expect(lockFrameSelection(c, { ...parts, groups: [2] })).toBeNull();
  });

  it('arrangeSelection com um travado na pilha o conta como qualquer outro (Forward passa por cima dele, Backward vai para baixo dele)', () => {
    const c = content(loose, [R, lockOf(G), B]);
    const fwd = arrangeSelection(c, pick(0), 'forward')!;
    expect(fwd.content.elements.map((e) => e.shape)).toEqual([G.shape, R.shape, B.shape]);
    expect(fwd.content.elements[0]!.locked).toBe(true);
    expect(fwd.selection!.groups).toEqual([1]);
    const back = arrangeSelection(c, pick(2), 'backward')!;
    expect(back.content.elements.map((e) => e.shape)).toEqual([R.shape, B.shape, G.shape]);
    expect(back.content.elements[2]!.locked).toBe(true);
    expect(arrangeSelection(c, pick(0), 'front')!.content.elements.map((e) => e.shape)).toEqual([G.shape, B.shape, R.shape]);
  });

  it('unlockFrame destrava só o nível (o travado de dentro de um grupo continua) e seleciona exatamente os destravados; sem travado → null; não muta', () => {
    const inner = lockOf(group(rect(110, 110, 120, 120)));
    const outer = lockOf({ ...group(rect(300, 300, 400, 400)), elements: [inner] });
    const c = deepFreeze(content(loose, [R, lockOf(G), outer]));
    expect(hasLockedElements(c)).toBe(true);
    expect(hasLockedElements(content(loose, [R, { ...group(rect(0, 0, 5, 5)), elements: [inner] }]))).toBe(false);
    const edit = unlockFrame(c)!;
    expect(edit.content.elements.map(isLocked)).toEqual([false, false, false]);
    expect(edit.content.elements.every((e) => !('locked' in e))).toBe(true);
    expect(edit.content.elements[2]!.elements[0]).toBe(inner);
    expect(edit.content.elements[0]).toBe(R);
    expect(edit.selection!.groups).toEqual([1, 2]);
    expect(edit.selection!.lifted.floating.edges).toHaveLength(0);
    expect(unlockFrame(content(loose, [R, B]))).toBeNull();
  });

  // Duas camadas: a de cima (0, atual) com o grupo azul, a de baixo (1) com o vermelho.
  const two = (): Doc =>
    buildFrameScene([
      ['rect', [0, 0, 100, 100], '#ff0000', '#000000'],
      ['selectall'],
      ['group'],
      ['deselect'],
      ['layer'],
      ['rect', [200, 0, 300, 100], '#0000ff', '#000000'],
      ['selectall'],
      ['group'],
      ['deselect'],
    ]).doc;
  const lockedAt = (doc: Doc, layer: number): Doc => {
    const c = frameContentAt(doc, layer, 0)!;
    return setFrameContent(doc, layer, 0, { shape: c.shape, elements: c.elements.map(lockOf) });
  };

  it('unlockAllEnabled: true com algum travado no nível de qualquer camada pegável, com qualquer seleção; false sem travado, com o travado só dentro de um grupo e com o travado só numa camada travada ou escondida', () => {
    const doc = two();
    expect(unlockAllEnabled(doc, 0)).toBe(false);
    expect(unlockAllEnabled(lockedAt(doc, 1), 0)).toBe(true);
    expect(unlockAllEnabled(lockedAt(doc, 0), 0)).toBe(true);
    const inner = frameContentAt(doc, 0, 0)!;
    const nested = setFrameContent(doc, 0, 0, { shape: inner.shape, elements: [{ ...group(rect(0, 0, 5, 5)), elements: [lockOf(inner.elements[0]!)] }] });
    expect(unlockAllEnabled(nested, 0)).toBe(false);
    const withLayer = (d: Doc, change: object): Doc => {
      const t = d.timelines[0]!;
      return { ...d, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 1 ? { ...l, ...change } : l)) }] };
    };
    expect(unlockAllEnabled(withLayer(lockedAt(doc, 1), { locked: true }), 0)).toBe(false);
    expect(unlockAllEnabled(withLayer(lockedAt(doc, 1), { visible: false }), 0)).toBe(false);
  });

  it('unlockAllOnLayers destrava em todas as camadas pegáveis, seleção nas duas camadas, current = a de cima entre as que tinham travado; camada travada ou escondida fica de fora; lockStageSelection em duas camadas trava as duas partes com seleção null e current null', () => {
    const doc = deepFreeze(two());
    const sel = placeStageSelection(0, [{ layer: 0, selection: groupsOnly(frameContentAt(doc, 0, 0)!.shape, [0]) }, { layer: 1, selection: groupsOnly(frameContentAt(doc, 1, 0)!.shape, [0]) }], 1)!;
    const locking = lockStageSelection(doc, sel)!;
    expect(locking.selection).toBeNull();
    expect(locking.current).toBeNull();
    expect(frameContentAt(locking.doc, 0, 0)!.elements.map(isLocked)).toEqual([true]);
    expect(frameContentAt(locking.doc, 1, 0)!.elements.map(isLocked)).toEqual([true]);
    expect(lockStageSelection(doc, null)).toBeNull();
    const out = unlockAllOnLayers(locking.doc, 0)!;
    expect(out.current).toBe(0);
    expect(stageParts(out.selection).map((p) => [p.layer, p.selection.groups])).toEqual([[0, [0]], [1, [0]]]);
    expect(frameContentAt(out.doc, 1, 0)!.elements.map(isLocked)).toEqual([false]);
    expect(unlockAllOnLayers(doc, 0)).toBeNull();
    // Só a camada de baixo tem travado: ela vira a atual.
    const only = unlockAllOnLayers(lockedAt(doc, 1), 0)!;
    expect(only.current).toBe(1);
    expect(stageParts(only.selection).map((p) => p.layer)).toEqual([1]);
    // Camada travada: fica de fora e continua travada.
    const t = locking.doc.timelines[0]!;
    const frozen: Doc = { ...locking.doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 1 ? { ...l, locked: true } : l)) }] };
    const partial = unlockAllOnLayers(frozen, 0)!;
    expect(frameContentAt(partial.doc, 1, 0)!.elements.map(isLocked)).toEqual([true]);
    expect(stageParts(partial.selection).map((p) => p.layer)).toEqual([0]);
  });

  it('Desfazer (replayGroupScenario com um roteiro montado no teste): Lock é um passo — Ctrl+Z destrava e devolve R selecionado, Ctrl+Y trava sem seleção; Unlock All é um passo — Ctrl+Z trava de novo com a seleção de antes, Ctrl+Y destrava e seleciona os destravados; Lock com forma solta + grupo e Unlock All sem travado não gravam passo (o Ctrl+Z seguinte desfaz o passo anterior)', () => {
    const steps: GroupUiScenario['steps'] = [['rect', [50, 50, 250, 200], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['oval', [100, 250, 300, 350], '#999999', '#000000']];
    const lockKey = { key: 'L', ctrl: true, alt: true };
    const unlockKey = { key: 'L', ctrl: true, alt: true, shift: true };
    const undoKey = { key: 'Z', ctrl: true };
    const redoKey = { key: 'Y', ctrl: true };
    const r = replayGroupScenario({
      steps,
      actions: [
        { click: [100, 80] }, lockKey, { probe: 'locked' },
        undoKey, { probe: 'undo-lock' },
        redoKey, { probe: 'redo-lock' },
        unlockKey, { probe: 'unlocked' },
        undoKey, { probe: 'undo-unlock' },
        redoKey, { probe: 'redo-unlock' },
      ],
    });
    const state = (probe: string) => [r.elementProbes[probe]!.elements.map((e) => e.locked), r.elementProbes[probe]!.elements.map((e) => e.selected)];
    expect(state('locked')).toEqual([[true], [false]]);
    expect(state('undo-lock')).toEqual([[false], [true]]);
    expect(state('redo-lock')).toEqual([[true], [false]]);
    expect(state('unlocked')).toEqual([[false], [true]]);
    // A seleção de antes do Unlock All era nada.
    expect(state('undo-unlock')).toEqual([[true], [false]]);
    expect(state('redo-unlock')).toEqual([[false], [true]]);

    // Sem passo: Unlock All sem travado, e Lock com forma solta + grupo selecionados.
    const none = replayGroupScenario({
      steps,
      actions: [
        { click: [100, 80] }, lockKey, unlockKey, undoKey, { probe: 'back' },
        { click: [540, 390] }, { key: 'A', ctrl: true }, lockKey, { probe: 'mixed' },
      ],
    });
    // Lock → Unlock All → Ctrl+Z (desfaz só o Unlock All): R travado de novo.
    expect(none.elementProbes.back!.elements.map((e) => e.locked)).toEqual([true]);
    // Ctrl+A pega só o oval (R travado fica de fora): o Lock sem grupo selecionado não faz nada.
    expect(none.elementProbes.mixed!.elements.map((e) => e.locked)).toEqual([true]);
    const pure = replayGroupScenario({
      steps,
      actions: [unlockKey, { click: [100, 80] }, { key: 'A', ctrl: true }, lockKey, { probe: 'mixed' }, undoKey, { probe: 'after-undo' }],
    });
    expect(pure.elementProbes.mixed!.elements.map((e) => [e.locked, e.selected])).toEqual([[false, true]]);
    // Nenhum passo foi gravado (Unlock All sem travado e Lock com forma solta): o Ctrl+Z não muda nada.
    expect(pure.elementProbes['after-undo']!.elements.map((e) => [e.locked, e.selected])).toEqual([[false, true]]);
  });
});

const twoLayers = () => {
  const built = buildFrameScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['layer'], ['rect', [200, 10, 260, 60], '#00ff00', '#000000'], ['selectall'], ['group'], ['deselect']]).doc;
  let doc = setFrameContent(built, 0, 0, stack);
  doc = setFrameContent(doc, 1, 0, stack);
  return doc;
};
const picked = (layer0: number[], layer1: number[]) => placeStageSelection(0, [{ layer: 0, selection: groupsOnly(loose, layer0) }, { layer: 1, selection: groupsOnly(loose, layer1) }], 0)!;

describe('Arrange com a seleção em várias camadas', () => {
  it('arrangeStageSelection: cada camada na própria pilha, seleção e camada atual iguais', () => {
    const doc = deepFreeze(twoLayers());
    const edit = arrangeStageSelection(doc, picked([0], [0]), 'front')!;
    for (const layer of [0, 1]) expect(names(frameContentAt(edit.doc, layer, 0)!)).toBe('GBR');
    expect(edit.current).toBeNull();
    expect(stageParts(edit.selection).map((p) => [p.layer, p.selection.groups])).toEqual([[0, [2]], [1, [2]]]);
    // Só a camada 1 muda; a 0 continua o mesmo conteúdo.
    const one = arrangeStageSelection(doc, picked([2], [0]), 'front')!;
    expect(frameContentAt(one.doc, 0, 0)).toStrictEqual(frameContentAt(doc, 0, 0));
    expect(arrangeStageSelection(doc, picked([2], [2]), 'forward')).toBeNull();
  });

  it('Bring to Front e Send to Back sem efeito são um passo vazio; Bring Forward e Send Backward, nenhum', () => {
    const doc = deepFreeze(twoLayers());
    for (const [sel, cmd] of [[picked([2], [2]), 'front'], [picked([0], [0]), 'back']] as const) {
      const edit = arrangeStageSelection(doc, sel, cmd)!;
      expect(edit.doc).toBe(doc);
      expect(edit.selection).toBe(sel);
      expect(edit.current).toBeNull();
    }
    expect(arrangeStageSelection(doc, picked([2], [2]), 'forward')).toBeNull();
    expect(arrangeStageSelection(doc, picked([0], [0]), 'backward')).toBeNull();
  });

  it('arrangeStageEnabled: forma solta em qualquer camada desabilita; vários quadros não', () => {
    expect(arrangeStageEnabled(picked([0], [1]))).toBe(true);
    const withLoose = placeStageSelection(0, [{ layer: 0, selection: groupsOnly(loose, [0]) }, { layer: 1, selection: { lifted: marqueeSelect(loose, { left: 0, top: 0, right: 100, bottom: 100 }), groups: [] } }], 0)!;
    expect(arrangeStageEnabled(withLoose)).toBe(false);
    expect(arrangeStageEnabled({ ...picked([0], [1]), keyFrame: 1 })).toBe(true);
    expect(arrangeStageEnabled(null)).toBe(false);
  });
});

describe('Arrange com vários keyframes', () => {
  // Dois Drawing Objects empilhados em cada um de dois keyframes.
  const STACKS: unknown[][] = [
    ['on'], ['rect', [10, 10, 60, 60], '#ff0000', null], ['rect', [70, 10, 120, 60], '#00ff00', null], ['off'],
    ['keyframe', 2], ['on'], ['rect', [10, 10, 60, 60], '#ff0000', null], ['rect', [70, 10, 120, 60], '#00ff00', null], ['off'],
    ['frame', 1],
  ];
  const lefts = (doc: Doc, at: number) => frameContentAt(doc, 0, at)!.elements.map((e) => groupBounds(e)!.minX);

  it('Arrange com partes em vários keyframes muda cada pilha no lugar', () => {
    const { doc } = multiFrameScene(STACKS);
    const firsts = [0, 1].map((frame) => ({ layer: 0, frame, selection: groupsOnly(frameContentAt(doc, 0, frame)!.shape, [0]) }));
    const sel = placeStageSelection(0, firsts, 0)!;
    const edit = arrangeStageSelection(doc, sel, 'front')!;
    for (const at of [0, 1]) expect(lefts(edit.doc, at)).toEqual([70, 10]);
    expect(edit.current).toBeNull();
  });
  it('Unlock All com a lista de keyframes alcança todos; sem ela, só o quadro atual', () => {
    const { doc, sel } = multiFrameScene(STACKS);
    const locked = lockStageSelection(doc, sel)!.doc;
    const keys = multiFrameView(locked.timelines[0]!, 0, MULTI_ON)!.keys;
    const all = unlockAllOnLayers(locked, 0, keys)!;
    for (const at of [0, 1]) expect(frameContentAt(all.doc, 0, at)!.elements.some(isLocked)).toBe(false);
    const one = unlockAllOnLayers(locked, 0)!;
    expect(frameContentAt(one.doc, 0, 1)!.elements.every(isLocked)).toBe(true);
  });
});
