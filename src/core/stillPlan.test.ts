import { multiFrameScene } from './multiFrameScenario';
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, createLayer, setFrameContent, type Doc, type GroupElement, type Layer, type SymbolItem } from './document';
import type { EditBackdrop } from './editInPlace';
import { mergeShapes, rectangleShape, emptyShape } from './shape';
import { moveSelection, selectAll, type PlacedSelection } from './selection';
import { textElement } from './text/fixtures';
import { MAX_STILL_IMAGES, RUNS_START, drawsText, frameReadsBackdrop, pieceMoves, readsBackdrop, samePlan, sameBackdrop, stepRuns, stillPlan, textAbove, type StillFrame, type StillPlan } from './stillPlan';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const box = (l: number) => mergeShapes(emptyShape(), rectangleShape({ left: l, top: 10, right: l + 40, bottom: 50 }, RED, BLACK));
const group = (l: number): GroupElement => ({ kind: 'group', shape: box(l), elements: [] });

/** Um documento de `n` camadas, cada uma com um retângulo solto (camada i em x = 100 i). */
function docOf(n: number, extra?: (layers: Layer[]) => void): Doc {
  const doc = createDocument();
  const layers = Array.from({ length: n }, (_, i) => ({ ...createLayer(i + 1), keyframes: [{ ...blankKeyframe(0, 10), shape: box(100 * i), elements: [] }] }));
  extra?.(layers);
  return { ...doc, timelines: [{ ...doc.timelines[0]!, layers }] };
}
const frame = (doc: Doc, selection: PlacedSelection | null = null, over: Partial<StillFrame> = {}): StillFrame => ({ doc, frame: 0, selection, copy: false, onion: false, ...over });
const selectedLayer = (doc: Doc, layer: number, groups?: readonly number[]): PlacedSelection => {
  const kf = doc.timelines[0]!.layers[layer]!.keyframes[0]!;
  return { layer, frame: 0, lifted: selectAll(kf.shape), ...(groups ? { groups } : {}) };
};
const moved = (s: PlacedSelection, d = 7): PlacedSelection => ({ ...s, lifted: moveSelection(s.lifted, d, d) });
const withLayer = (doc: Doc, i: number, f: (l: Layer) => Layer): Doc => {
  const t = doc.timelines[0]!;
  return { ...doc, timelines: [{ ...t, layers: t.layers.map((l, j) => (j === i ? f(l) : l)) }, ...doc.timelines.slice(1)] };
};
const withKey = (doc: Doc, i: number, k: Partial<Layer['keyframes'][number]>): Doc => withLayer(doc, i, (l) => ({ ...l, keyframes: l.keyframes.map((x, j) => (j === 0 ? { ...x, ...k } : x)) }));

describe('stillPlan', () => {
  const doc = docOf(3);
  const sel = selectedLayer(doc, 1);

  it('stillPlan: nada mudou dá null', () => {
    expect(stillPlan(frame(doc, sel), frame(doc, sel))).toBeNull();
  });

  it('stillPlan: quadro diferente dá null', () => {
    expect(stillPlan(frame(doc, sel), frame(doc, moved(sel), { frame: 1 }))).toBeNull();
  });

  it('stillPlan: outra camada mudou dá null', () => {
    const other = withKey(doc, 0, { duration: 9 });
    expect(stillPlan(frame(doc, sel), frame(other, moved(sel)))).toBeNull();
    const renamed = withLayer(doc, 2, (l) => ({ ...l, name: 'outra' }));
    expect(stillPlan(frame(doc, sel), frame(renamed, moved(sel)))).toBeNull();
  });

  it('stillPlan: outro keyframe da mesma camada mudou dá null', () => {
    const two = withLayer(docOf(2), 1, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5 }, { ...blankKeyframe(5, 5), shape: box(300) }] }));
    const later = withLayer(two, 1, (l) => ({ ...l, keyframes: [l.keyframes[0]!, { ...l.keyframes[1]!, shape: box(333) }] }));
    const s = selectedLayer(two, 1);
    expect(stillPlan(frame(two, s), frame(later, moved(s)))).toBeNull();
  });

  it('stillPlan: Library, cena ou propriedade do documento mudou dá null', () => {
    const lib: SymbolItem = { id: 's1', name: 's', symbolType: 'movieClip', timeline: doc.timelines[0]! };
    expect(stillPlan(frame(doc, sel), frame({ ...doc, library: [lib] }, moved(sel)))).toBeNull();
    expect(stillPlan(frame(doc, sel), frame({ ...doc, backgroundColor: '#123456' }, moved(sel)))).toBeNull();
    expect(stillPlan(frame(doc, sel), frame({ ...doc, timelines: [...doc.timelines, doc.timelines[0]!] }, moved(sel)))).toBeNull();
    expect(stillPlan(frame(doc, sel), frame({ ...doc, timelines: [{ ...doc.timelines[0]!, name: 'x' }] }, moved(sel)))).toBeNull();
  });

  it('stillPlan: não muda os argumentos', () => {
    const a = frame(doc, sel);
    const b = frame(doc, moved(sel));
    const snapA = JSON.stringify(a.selection);
    stillPlan(a, b);
    expect(JSON.stringify(a.selection)).toBe(snapA);
    expect(a.doc).toBe(doc);
  });

  it('stillPlan: só a parte solta andou dá lifted sem elementos', () => {
    const plan = stillPlan(frame(doc, sel), frame(doc, moved(sel)))!;
    expect(plan.parts).toEqual([{ layer: 1, at: 0, lifted: true, parked: false, elements: [], shape: false, rest: false }]);
    expect(plan.copy).toBe(false);
  });

  it('stillPlan: grupos selecionados movidos entram em elements', () => {
    const g = withKey(doc, 1, { elements: [group(0), group(60), group(120)] });
    const s = selectedLayer(g, 1, [0, 2]);
    const g2 = withKey(g, 1, { elements: [group(5), g.timelines[0]!.layers[1]!.keyframes[0]!.elements[1]!, group(125)] });
    const plan = stillPlan(frame(g, s), frame(g2, s))!;
    expect(plan.parts[0]!.elements).toEqual([0, 2]);
    expect(plan.parts[0]!.lifted).toBe(false);
  });

  it('stillPlan: elemento não selecionado que mudou entra em elements', () => {
    const g = withKey(doc, 1, { elements: [group(0), group(60)] });
    const s = selectedLayer(g, 1, [0]);
    const g2 = withKey(g, 1, { elements: [g.timelines[0]!.layers[1]!.keyframes[0]!.elements[0]!, group(65)] });
    const plan = stillPlan(frame(g, s), frame(g2, s))!;
    expect(plan.parts[0]!.elements).toEqual([0, 1]);
  });

  it('stillPlan: forma da camada sem seleção mudou dá shape', () => {
    const next = withKey(doc, 2, { shape: box(250) });
    const plan = stillPlan(frame(doc), frame(next))!;
    expect(plan.parts).toEqual([{ layer: 2, at: 0, lifted: false, parked: false, elements: [], shape: true, rest: false }]);
  });

  it('stillPlan: rest ou parts mudou (alça do gradiente, Shift+clique) dá rest na camada', () => {
    const other = { ...sel, lifted: { ...sel.lifted, rest: box(1) } };
    expect(stillPlan(frame(doc, sel), frame(doc, other))!.parts).toEqual([{ layer: 1, at: 0, lifted: true, parked: true, elements: [], shape: false, rest: true }]);
    const parts = { ...sel, lifted: { ...sel.lifted, parts: { ...sel.lifted.parts } } };
    expect(stillPlan(frame(doc, sel), frame(doc, parts))!.parts[0]!.rest).toBe(true);
    expect(stillPlan(frame(doc, sel), frame(doc, moved(sel)))!.parts[0]!.rest).toBe(false);
  });

  it('stillPlan: seleção trocou de camada ou de grupos dá null', () => {
    expect(stillPlan(frame(doc, sel), frame(doc, moved(selectedLayer(doc, 2))))).toBeNull();
    const g = withKey(doc, 1, { elements: [group(0), group(60)] });
    expect(stillPlan(frame(g, selectedLayer(g, 1, [0])), frame(g, moved(selectedLayer(g, 1, [1]))))).toBeNull();
    expect(stillPlan(frame(doc, null), frame(doc, moved(sel)))).toBeNull();
  });

  it('stillPlan: várias camadas dá uma parte por camada', () => {
    const a = selectedLayer(doc, 0);
    const b = selectedLayer(doc, 2);
    const multi: PlacedSelection = { ...a, others: [{ layer: 2, lifted: b.lifted }] };
    const next: PlacedSelection = { ...multi, lifted: moveSelection(a.lifted, 3, 3), others: [{ layer: 2, lifted: moveSelection(b.lifted, 3, 3) }] };
    const plan = stillPlan(frame(doc, multi), frame(doc, next))!;
    expect(plan.parts.map((p) => [p.layer, p.lifted])).toEqual([[0, true], [2, true]]);
  });

  it('stillPlan: Edit Multiple Frames usa o keyframe da parte', () => {
    const t = docOf(1);
    const two = withLayer(t, 0, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5 }, { ...blankKeyframe(5, 5), shape: box(300) }] }));
    const main: PlacedSelection = { layer: 0, frame: 0, keyFrame: 5, lifted: selectAll(box(300)) };
    const plan = stillPlan(frame(two, main), frame(two, moved(main)))!;
    expect(plan.parts[0]!.at).toBe(5);
  });

  it('stillPlan: Alt liga copy e trocar o copy muda o plano', () => {
    const a = stillPlan(frame(doc, sel, { copy: true }), frame(doc, moved(sel), { copy: true }))!;
    const b = stillPlan(frame(doc, sel), frame(doc, moved(sel)))!;
    expect(a.copy).toBe(true);
    expect(samePlan(a, b)).toBe(false);
    expect(stillPlan(frame(doc, sel), frame(doc, moved(sel), { copy: true }))).toBeNull();
  });

  it('stillPlan: Alt anda com o deslocamento do arraste, sem a seleção mudar', () => {
    const a = frame(doc, sel, { copy: true, copyOffset: [0, 0] });
    expect(stillPlan(a, frame(doc, sel, { copy: true, copyOffset: [0, 0] }))).toBeNull();
    const plan = stillPlan(a, frame(doc, sel, { copy: true, copyOffset: [5, 3] }))!;
    expect(plan.parts.map((p) => [p.layer, p.lifted])).toEqual([[1, true]]);
  });

  it('stillPlan: parked segue selectionChanged', () => {
    const back: PlacedSelection = { ...sel, lifted: moveSelection(moveSelection(sel.lifted, 4, 4), -4, -4) };
    const plan = stillPlan(frame(doc, moved(sel)), frame(doc, back))!;
    expect(plan.parts[0]!.parked).toBe(true);
    expect(stillPlan(frame(doc, sel), frame(doc, moved(sel)))!.parts[0]!.parked).toBe(false);
  });

  it('stillPlan: camada Mask travada ou mascarada dá null', () => {
    const m = docOf(3, (ls) => {
      ls[0] = { ...ls[0]!, layerType: 'mask', locked: true };
      ls[1] = { ...ls[1]!, layerType: 'masked', parentId: ls[0]!.id, locked: true };
      ls[2] = { ...ls[2]!, layerType: 'masked', parentId: ls[0]!.id };
    });
    // Mascarada travada (cortada) e máscara que corta: null; mascarada solta, que é como uma camada comum: plano.
    const [s0, s1, s2] = [0, 1, 2].map((i) => selectedLayer(m, i)) as [PlacedSelection, PlacedSelection, PlacedSelection];
    expect(stillPlan(frame(m, s1), frame(m, moved(s1)))).toBeNull();
    expect(stillPlan(frame(m, s0), frame(m, moved(s0)))).toBeNull();
    expect(stillPlan(frame(m, s2), frame(m, moved(s2)))).not.toBeNull();
  });

  it('stillPlan: quadro de tween dá null', () => {
    const tw = withLayer(doc, 1, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, tween: 'classic' as const, duration: 5 }, { ...blankKeyframe(5, 5), shape: box(300) }] }));
    const s = selectedLayer(tw, 1);
    const mid = { ...s, frame: 2 };
    expect(stillPlan(frame(tw, mid, { frame: 2 }), frame(tw, moved(mid), { frame: 2 }))).toBeNull();
    // No keyframe de partida o quadro é o do próprio keyframe.
    expect(stillPlan(frame(tw, s), frame(tw, moved(s)))).not.toBeNull();
  });

  it('stillPlan: Onion Skin com quadros e documento mudado dá null', () => {
    const next = withKey(doc, 2, { shape: box(250) });
    expect(stillPlan(frame(doc, null, { onion: true }), frame(next, null, { onion: true }))).toBeNull();
    expect(stillPlan(frame(doc, sel, { onion: false }), frame(doc, moved(sel), { onion: true }))).toBeNull();
  });

  it('stillPlan: Onion Skin só com a seleção andando dá o plano', () => {
    const plan = stillPlan(frame(doc, sel, { onion: true }), frame(doc, moved(sel), { onion: true }));
    expect(plan?.parts.map((p) => p.layer)).toEqual([1]);
  });
});

describe('samePlan', () => {
  it('samePlan: compara partes e copy', () => {
    const doc = docOf(3);
    const sel = selectedLayer(doc, 1);
    const a = stillPlan(frame(doc, sel), frame(doc, moved(sel)))!;
    const b = stillPlan(frame(doc, moved(sel)), frame(doc, moved(sel, 14)))!;
    expect(samePlan(a, b)).toBe(true);
    const s2 = selectedLayer(doc, 2);
    const c = stillPlan(frame(doc, s2), frame(doc, moved(s2)))!;
    expect(samePlan(a, c)).toBe(false);
    expect(samePlan(a, { ...a, copy: true })).toBe(false);
  });
});

describe('pieceMoves', () => {
  const plan: StillPlan = { parts: [{ layer: 1, at: 0, lifted: true, parked: false, elements: [2], shape: false, rest: false }], copy: false };
  it('pieceMoves: ghost para e rest e restStrokes só andam com o plano dizendo; lifted, copyShape, elementCopy e pasted andam na camada do plano; elementos do plano andam; outra camada para', () => {
    for (const kind of ['rest', 'restStrokes', 'ghost'] as const) expect(pieceMoves(plan, { kind, layer: 1, at: 0 })).toBe(false);
    const withRest = { ...plan, parts: [{ ...plan.parts[0]!, rest: true }] };
    for (const kind of ['rest', 'restStrokes'] as const) expect(pieceMoves(withRest, { kind, layer: 1, at: 0 })).toBe(true);
    expect(pieceMoves(withRest, { kind: 'ghost', layer: 1, at: 0 })).toBe(false);
    for (const kind of ['lifted', 'copyShape', 'elementCopy', 'pasted'] as const) {
      expect(pieceMoves(plan, { kind, layer: 1, at: 0 })).toBe(true);
      expect(pieceMoves(plan, { kind, layer: 0, at: 0 })).toBe(false);
    }
    expect(pieceMoves(plan, { kind: 'element', layer: 1, at: 0, index: 2 })).toBe(true);
    expect(pieceMoves(plan, { kind: 'element', layer: 1, at: 0, index: 1 })).toBe(false);
    expect(pieceMoves(plan, { kind: 'element', layer: 0, at: 0, index: 2 })).toBe(false);
    expect(pieceMoves(plan, { kind: 'shape', layer: 1, at: 0 })).toBe(false);
    expect(pieceMoves({ ...plan, parts: [{ ...plan.parts[0]!, shape: true }] }, { kind: 'shape', layer: 1, at: 0 })).toBe(true);
  });
});

describe('stepRuns', () => {
  const run = (pattern: string) => [...pattern].reduce((s, c) => stepRuns(s, c === 'M'), RUNS_START);
  it('stepRuns: S M S dá 2 imagens', () => {
    expect(run('SMS')).toMatchObject({ images: 2, overflow: false });
  });
  it('stepRuns: começar andando deixa a imagem 0 só com o fundo', () => {
    expect(run('M')).toMatchObject({ images: 1, moving: true, mRun: 0 });
    expect(run('MS')).toMatchObject({ images: 2, moving: false });
  });
  it('stepRuns: S M S M S dá 3', () => {
    expect(run('SMSMS')).toMatchObject({ images: 3, overflow: false, mRun: 1 });
  });
  it('stepRuns: S M S M S M S passa do máximo', () => {
    expect(MAX_STILL_IMAGES).toBe(3);
    expect(run('SMSMSMS')).toMatchObject({ images: 4, overflow: true });
    expect(stepRuns(run('SMSMSMS'), true).overflow).toBe(true);
  });
});

describe('readsBackdrop', () => {
  const inst = (blendMode: string | undefined, symbolId = 'a', elements: GroupElement[] = []): GroupElement => ({
    kind: 'group',
    shape: emptyShape(),
    elements,
    instance: { symbolId, type: 'movieClip', ...(blendMode ? { blendMode: blendMode as 'multiply' } : {}) },
  });
  it('readsBackdrop: Multiply lê; Normal e Layer não; dentro de um Layer não conta; num símbolo aninhado conta', () => {
    expect(readsBackdrop([inst('multiply')], [])).toBe(true);
    expect(readsBackdrop([inst(undefined)], [])).toBe(false);
    expect(readsBackdrop([inst('layer')], [])).toBe(false);
    expect(readsBackdrop([inst('layer', 'a', [inst('multiply', 'b')])], [])).toBe(false);
    expect(readsBackdrop([{ kind: 'group', shape: emptyShape(), elements: [inst('screen', 'b')] }], [])).toBe(true);
    const nested: SymbolItem = { id: 'a', name: 'a', symbolType: 'movieClip', timeline: { name: 'a', layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [inst('erase', 'c')] }] }] } };
    expect(readsBackdrop([inst(undefined, 'a')], [nested])).toBe(true);
    expect(readsBackdrop([inst('layer', 'a')], [nested])).toBe(false);
  });
  it('frameReadsBackdrop: guarda por documento e quadro', () => {
    const base = docOf(1);
    const blended = setFrameContent(base, 0, 0, { shape: emptyShape(), elements: [inst('multiply')] });
    expect(frameReadsBackdrop(blended, 0)).toBe(true);
    expect(frameReadsBackdrop(blended, 0)).toBe(true);
    expect(frameReadsBackdrop(base, 0)).toBe(false);
    const hidden = withLayer(blended, 0, (l) => ({ ...l, visible: false }));
    expect(frameReadsBackdrop(hidden, 0)).toBe(false);
  });
});

describe('sameBackdrop', () => {
  it('sameBackdrop: item a item pela identidade', () => {
    const shape = box(0);
    const els = [group(0)];
    const make = (outline?: string): EditBackdrop => ({ below: [{ shape, elements: [...els], ...(outline ? { outline } : {}) }], above: [] });
    expect(sameBackdrop(make(), make())).toBe(true);
    expect(sameBackdrop(make(), make('#fff'))).toBe(false);
    expect(sameBackdrop(make(), { below: [], above: [] })).toBe(false);
    expect(sameBackdrop(make(), { below: [{ shape: box(1), elements: els }], above: [] })).toBe(false);
    expect(sameBackdrop(make(), { below: [{ shape, elements: [group(0)] }], above: [] })).toBe(false);
  });

  it('sameBackdrop: a forma vazia do caminho (editBackdrop faz uma nova a cada chamada) é a mesma que outra vazia', () => {
    const els = [group(0)];
    const make = (): EditBackdrop => ({ below: [], above: [{ shape: emptyShape(), elements: els }] });
    expect(sameBackdrop(make(), make())).toBe(true);
    // Vazia só vale contra vazia: com arestas continua diferente.
    expect(sameBackdrop(make(), { below: [], above: [{ shape: box(0), elements: els }] })).toBe(false);
  });
});

describe('drawsText', () => {
  const inst = (symbolId: string): GroupElement => ({ kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId, type: 'movieClip' } });
  const symbolWith = (id: string, elements: GroupElement[]): SymbolItem => ({ id, name: id, symbolType: 'movieClip', timeline: { name: id, layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements }] }] } });
  it('drawsText: texto solto, em grupo e num símbolo aninhado conta; sem texto não', () => {
    expect(drawsText([textElement()], [])).toBe(true);
    expect(drawsText([group(0), group(60)], [])).toBe(false);
    expect(drawsText([], [])).toBe(false);
    expect(drawsText([{ kind: 'group', shape: emptyShape(), elements: [textElement()] }], [])).toBe(true);
    const inner = symbolWith('b', [textElement()]);
    const outer = symbolWith('a', [inst('b')]);
    expect(drawsText([inst('a')], [outer, inner])).toBe(true);
    expect(drawsText([inst('a')], [outer, symbolWith('b', [group(0)])])).toBe(false);
    // Instância de um símbolo que não está na Library não tem o que desenhar.
    expect(drawsText([inst('x')], [])).toBe(false);
  });
  it('drawsText: o símbolo já visto não é varrido de novo (e um ciclo não trava)', () => {
    const loop = symbolWith('a', [inst('a')]);
    expect(drawsText([inst('a'), inst('a')], [loop])).toBe(false);
  });
  it('drawsText: qualquer quadro do símbolo conta, e a instância com Blending também', () => {
    const lateText: SymbolItem = { id: 'a', name: 'a', symbolType: 'movieClip', timeline: { name: 'a', layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0, 5), elements: [] }, { ...blankKeyframe(5, 5), elements: [textElement()] }] }] } };
    expect(drawsText([inst('a')], [lateText])).toBe(true);
    const blended: GroupElement = { ...inst('a'), instance: { symbolId: 'a', type: 'movieClip', blendMode: 'multiply' } };
    expect(drawsText([blended], [lateText])).toBe(true);
  });
});

describe('textAbove', () => {
  const withText = (doc: Doc, i: number, at = 0): Doc => {
    const k = doc.timelines[0]!.layers[i]!.keyframes[at]!;
    return withLayer(doc, i, (l) => ({ ...l, keyframes: l.keyframes.map((x, j) => (j === at ? { ...x, elements: [...k.elements, textElement()] } : x)) }));
  };
  const planOf = (doc: Doc, layer: number): StillPlan => {
    const s = selectedLayer(doc, layer);
    return stillPlan(frame(doc, s), frame(doc, moved(s)))!;
  };
  it('textAbove: texto na camada do plano ou acima conta, só abaixo não; camada escondida não conta; guarda por documento', () => {
    const base = docOf(3);
    expect(textAbove(base, planOf(base, 1))).toBe(false);
    // A camada 0 é a do topo: acima da 1.
    const top = withText(base, 0);
    expect(textAbove(top, planOf(top, 1))).toBe(true);
    // Na própria camada do plano também conta (texto abaixo do pedaço na mesma camada é conservador).
    const same = withText(base, 1);
    expect(textAbove(same, planOf(same, 1))).toBe(true);
    // Só abaixo (camada 2) não conta.
    const below = withText(base, 2);
    expect(textAbove(below, planOf(below, 1))).toBe(false);
    expect(textAbove(below, planOf(below, 2))).toBe(true);
    // Escondida não é desenhada.
    const hidden = withLayer(top, 0, (l) => ({ ...l, visible: false }));
    expect(textAbove(hidden, planOf(hidden, 1))).toBe(false);
    // O resultado é por documento: o documento sem texto não herda o do outro, e repetir dá o mesmo.
    expect(textAbove(base, planOf(base, 1))).toBe(false);
    expect(textAbove(top, planOf(top, 1))).toBe(true);
  });
  it('textAbove: o plano mais de baixo decide, e qualquer keyframe da camada conta', () => {
    const two = withLayer(docOf(3), 0, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5 }, { ...blankKeyframe(5, 5), elements: [] }] }));
    const late = withText(two, 0, 1);
    expect(textAbove(late, planOf(late, 2))).toBe(true);
    expect(textAbove(two, planOf(two, 2))).toBe(false);
  });
  it('textAbove: texto dentro de um símbolo da Library conta', () => {
    const base = docOf(2);
    const sym: SymbolItem = { id: 's', name: 's', symbolType: 'graphic', timeline: { name: 's', layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [textElement()] }] }] } };
    const inst: GroupElement = { kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: 's', type: 'graphic' } };
    const doc = { ...withLayer(base, 0, (l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, elements: [inst] })) })), library: [sym] };
    expect(textAbove(doc, planOf(doc, 1))).toBe(true);
  });
});

describe('prévia da cópia em várias camadas', () => {
  it('a prévia da cópia anda em toda camada com parte da seleção', () => {
    const doc = docOf(2);
    const sel = selectedLayer(doc, 0);
    const other = selectedLayer(doc, 1);
    const both: PlacedSelection = { ...sel, others: [{ layer: 1, lifted: other.lifted, ...(other.groups ? { groups: other.groups } : {}) }] };
    const plan = stillPlan(frame(doc, both, { copy: true, copyOffset: [0, 0] }), frame(doc, both, { copy: true, copyOffset: [5, 3] }))!;
    expect(plan.parts.filter((p) => p.lifted).map((p) => p.layer)).toEqual([0, 1]);
  });
});

describe('a prévia da cópia com a seleção em vários quadros', () => {
  it('a prévia da cópia redesenha todos os keyframes da seleção', () => {
    const { doc, sel, frame } = multiFrameScene([['rect', [40, 40, 100, 100], '#ff0000', null], ['keyframe', 2], ['rect', [40, 40, 100, 100], '#ff0000', null], ['frame', 1]], 0);
    const before = { doc, frame, selection: sel, copy: true, copyOffset: [0, 0] as const, onion: false };
    const plan = stillPlan(before, { ...before, copyOffset: [10, 0] as const })!;
    expect(plan.parts.map((p) => p.at)).toEqual([0, 1]);
  });
});
