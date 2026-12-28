import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { checkDocument, SAVED_DOCUMENT_RULES } from './checkDocument';
import { createDocument, FACTORY_FRAME_SOUND, type BitmapItem, type Doc, type Screen, type SoundItem, type SymbolItem, type Timeline } from './document';
import { parseDocument, serializeDocument } from './nfl';
import { copyScreens, pastedScreenNames, planScreenPaste, type ScreenClipboard, type ScreenPasteMode } from './screenClipboard';
import { cutScreens, deleteScreen, SLIDE_PARAMS } from './screenEdit';
import { currentScreen, MAX_SCREEN_DEPTH, screenById, screenMatrix, screenStage, screenTimeline, switchScreen } from './screens';
import { screenTimeline as boxTimeline } from './screensScenario';
import { resolveInstances } from './symbol';

type Spec = readonly (readonly [name: string, parent: string | null])[];
const BASE: Spec = [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2']];

/** Um documento de telas pela lista (pré-ordem, a mãe pelo nome), com a matriz de cada tela pelo nome. */
function tree(spec: Spec, current: string = spec[0]![0], offsets: Readonly<Record<string, readonly [number, number]>> = {}): Doc {
  const ids = new Map(spec.map(([name], i) => [name, `screen-${i + 1}`]));
  let shown: Timeline | undefined;
  const screens = spec.map(([name, parent]): Screen => {
    const timeline = boxTimeline(name, [0, 0, 5, 5]);
    if (name === current) shown = timeline;
    return {
      id: ids.get(name)!,
      name,
      parent: parent === null ? null : ids.get(parent)!,
      screenType: 'Slide',
      className: 'mx.screens.Slide',
      matrix: { ...IDENTITY, tx: offsets[name]?.[0] ?? 0, ty: offsets[name]?.[1] ?? 0 },
      params: SLIDE_PARAMS,
      ...(name === current ? {} : { timeline }),
    };
  });
  return { ...createDocument('t.nfl'), timelines: [shown!], screens: { sceneName: 'Scene 1', screens } };
}

const shape = (doc: Doc) => doc.screens!.screens.map((s) => [s.name, s.parent === null ? null : screenById(doc, s.parent)!.name]);
const id = (doc: Doc, name: string): string => doc.screens!.screens.find((s) => s.name === name)!.id;
const go = (doc: Doc, name: string): Doc => switchScreen(doc, id(doc, name));
const copy = (doc: Doc, name: string, source = 1): ScreenClipboard => copyScreens(doc, [id(doc, name)], source)!;
function paste(doc: Doc, clip: ScreenClipboard, mode: ScreenPasteMode = 'sibling', target = 1, choice?: 'keep' | 'replace'): Doc {
  const plan = planScreenPaste(doc, clip, mode, { target, ...(choice ? { choice } : {}) });
  if (plan?.kind !== 'tree') throw new Error(`plano ${plan?.kind}`);
  return plan.edit.doc;
}
const valid = (doc: Doc) => checkDocument(doc, 10, SAVED_DOCUMENT_RULES);
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

describe('colar uma tela', () => {
  it('colar põe a cópia depois da atual e das filhas dela; na raiz e aninhada, como primeira filha', () => {
    const doc = tree(BASE, 'slide2');
    const clip = copy(doc, 'slide1');
    expect(shape(paste(doc, clip))).toEqual([['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide1_copy', 'presentation']]);
    expect(shape(paste(go(doc, 'presentation'), clip))[1]).toEqual(['slide1_copy', 'presentation']);
    expect(shape(paste(doc, clip, 'nested'))[3]).toEqual(['slide1_copy', 'slide2']);
    expect(currentScreen(paste(doc, clip))!.name).toBe('slide1_copy');
  });

  it('o nome livre fica; o ocupado vira o primeiro _copy livre, com a base sem o _copy do fim', () => {
    expect(pastedScreenNames(['intro'], new Set())).toEqual(['intro']);
    expect(pastedScreenNames(['intro'], new Set(['intro']))).toEqual(['intro_copy']);
    expect(pastedScreenNames(['intro_copy2'], new Set(['intro', 'intro_copy', 'intro_copy2']))).toEqual(['intro_copy3']);
    expect(pastedScreenNames(['intro_copy'], new Set(['intro_copy']))).toEqual(['intro_copy2']);
    expect(pastedScreenNames(['slide2', 'slide2'], new Set(['slide2']))).toEqual(['slide2_copy', 'slide2_copy2']);
    // Cada nome dado ocupa para os seguintes.
    expect(pastedScreenNames(['a_copy', 'a'], new Set(['a']))).toEqual(['a_copy', 'a_copy2']);
  });

  it('a cópia fica no mesmo lugar do palco sob qualquer mãe (screenMatrix igual, na grade de twips)', () => {
    const doc = tree(BASE, 'slide1', { presentation: [275, 200], slide1: [10.05, -20], slide2: [-33.35, 7.1], slide2a: [4, 4] });
    const clip = copy(doc, 'slide1');
    const before = screenMatrix(doc, id(doc, 'slide1'));
    for (const out of [paste(go(doc, 'slide2a'), clip), paste(go(doc, 'slide2'), clip, 'nested'), paste(go(doc, 'presentation'), clip)]) {
      const at = currentScreen(out)!;
      const m = screenMatrix(out, at.id);
      expect([m.tx, m.ty].map((v) => Math.round(v * 20))).toEqual([before.tx, before.ty].map((v) => Math.round(v * 20)));
      expect([at.matrix.tx * 20, at.matrix.ty * 20].every((v) => Math.abs(v - Math.round(v)) < 1e-6)).toBe(true);
    }
  });

  it('a cópia leva camadas, som, instâncias, parâmetros, script e a marca, com ids novos', () => {
    let doc = tree(BASE, 'slide1');
    doc = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.name === 'slide2' ? { ...s, script: 'stop();', hidden: false, componentXml: '<a/>', instanceName: 'outro' } : s)) } };
    const out = paste(doc, copy(doc, 'slide2'));
    const from = screenById(doc, id(doc, 'slide2'))!;
    const made = screenById(out, id(out, 'slide2_copy'))!;
    expect(made.id).toBe('screen-5');
    expect(screenById(out, id(out, 'slide2a_copy'))!.id).toBe('screen-6');
    expect([made.script, made.hidden, made.componentXml, made.params, made.screenType, made.instanceName]).toEqual(['stop();', false, '<a/>', from.params, 'Slide', undefined]);
    const timeline = screenTimeline(out, made.id)!;
    expect(timeline.name).toBe('slide2_copy');
    expect(timeline.layers).toEqual(screenTimeline(doc, from.id)!.layers);
    expect(valid(out)).toEqual([]);
  });

  it('colar na própria tela e numa descendente; colar duas vezes; colar a raiz', () => {
    const doc = deepFreeze(tree(BASE, 'slide2a'));
    const clip = deepFreeze(copy(doc, 'slide2'));
    const inside = paste(doc, clip);
    expect(shape(inside).slice(3)).toEqual([['slide2a', 'slide2'], ['slide2_copy', 'slide2'], ['slide2a_copy', 'slide2_copy']]);
    expect(shape(paste(go(inside, 'slide2a'), clip)).map((s) => s[0])).toContain('slide2_copy2');
    const root = paste(doc, copy(doc, 'presentation'));
    expect(root.screens!.screens).toHaveLength(8);
    expect(valid(root)).toEqual([]);
  });

  it('colar além do teto de níveis não faz nada', () => {
    const chain: Spec = [['presentation', null], ...Array.from({ length: MAX_SCREEN_DEPTH }, (_, i): readonly [string, string] => [`d${i + 1}`, i === 0 ? 'presentation' : `d${i}`])];
    const doc = tree(chain, `d${MAX_SCREEN_DEPTH}`);
    expect(planScreenPaste(doc, copy(doc, `d${MAX_SCREEN_DEPTH}`), 'nested', { target: 1 })).toBeNull();
    expect(planScreenPaste(doc, copy(doc, `d${MAX_SCREEN_DEPTH}`), 'sibling', { target: 1 })?.kind).toBe('tree');
    expect(planScreenPaste(go(doc, 'd2'), copy(doc, 'd1'), 'sibling', { target: 1 })).toBeNull();
  });

  it('cortar tira a tela com as filhas e o primeiro colar devolve os nomes; o segundo dá _copy', () => {
    const doc = tree(BASE, 'slide2');
    const clip = copy(doc, 'slide2');
    const cut = cutScreens(go(doc, 'slide2'), [id(doc, 'slide2')])!;
    expect(cut.action).toBe('screen.cut');
    expect(shape(cut.doc)).toEqual([['presentation', null], ['slide1', 'presentation']]);
    const back = paste(cut.doc, clip);
    expect(shape(back)).toEqual(shape(doc));
    expect(shape(paste(back, clip)).map((s) => s[0])).toContain('slide2a_copy');
  });

  it('a raiz não se corta', () => {
    const doc = tree(BASE);
    expect(cutScreens(doc, [id(doc, 'presentation')])).toBeNull();
  });

  it('sem telas ou com id que não existe não há o que copiar', () => {
    expect(copyScreens(createDocument('x'), ['screen-1'], 1)).toBeNull();
    expect(copyScreens(tree(BASE), ['nope'], 1)).toBeNull();
  });
});

const sound: SoundItem = { kind: 'sound', id: 'media-1', name: 'curto.wav', format: 'wav', data: '', sampleRate: 44100, channels: 1, sampleCount: 1 } as unknown as SoundItem;
const bitmap = { kind: 'bitmap', id: 'media-2', name: 'foto.png', width: 4, height: 4, data: '' } as unknown as BitmapItem;
const symbol = (name: string, fill: string): SymbolItem => ({ id: 'symbol-1', name, symbolType: 'graphic', timeline: boxTimeline(name, [0, 0, 8, 8], fill) }) as unknown as SymbolItem;

/** A origem: slide1 com uma instância de Simb, o bitmap e o som no keyframe. */
function rich(): Doc {
  const base = tree(BASE, 'slide1');
  const layer = base.timelines[0]!.layers[0]!;
  const keyframe = {
    ...layer.keyframes[0]!,
    sound: { ...FACTORY_FRAME_SOUND, mediaId: 'media-1' },
    elements: [
      { shape: { edges: [] }, elements: [], matrix: IDENTITY, instance: { symbolId: 'symbol-1', type: 'graphic' as const } },
      { shape: { edges: [] }, elements: [], matrix: IDENTITY, bitmap: { mediaId: 'media-2', width: 4, height: 4 } },
    ],
  };
  const timeline = { ...base.timelines[0]!, layers: [{ ...layer, keyframes: [keyframe] }] };
  return resolveInstances({ ...base, timelines: [timeline], library: [symbol('Simb', '#ff0000')], media: [sound, bitmap] } as unknown as Doc);
}
const target = (): Doc => resolveInstances({ ...tree([['presentation', null], ['slide1', 'presentation']], 'slide1'), library: [symbol('Simb', '#0000ff')] });
const instanceOf = (doc: Doc) => screenTimeline(doc, currentScreen(doc)!.id)!.layers[0]!.keyframes[0]!.elements[0]!;

describe('colar noutro documento', () => {
  it('colar noutra apresentação leva símbolos, sons e bitmaps; o nome repetido pergunta; keep mostra o símbolo do destino, replace o troca', () => {
    const clip = copy(rich(), 'slide1');
    const to = target();
    expect(planScreenPaste(to, clip, 'sibling', { target: 2 })).toEqual({ kind: 'conflict', names: ['Simb'] });
    const kept = paste(to, clip, 'sibling', 2, 'keep');
    expect(kept.library).toHaveLength(1);
    expect(kept.media!.map((m) => m.name)).toEqual(['curto.wav', 'foto.png']);
    expect(instanceOf(kept).shape).toBe(kept.library![0]!.timeline.layers[0]!.keyframes[0]!.shape);
    expect(kept.library![0]!.id).toBe('symbol-1');
    const replaced = paste(to, clip, 'sibling', 2, 'replace');
    expect(replaced.library).toHaveLength(1);
    expect(replaced.library![0]!.timeline.layers[0]!.keyframes[0]!.shape).toEqual(rich().library![0]!.timeline.layers[0]!.keyframes[0]!.shape);
    expect(instanceOf(replaced).instance!.symbolId).toBe(replaced.library![0]!.id);
    expect(valid(kept)).toEqual([]);
    expect(valid(replaced)).toEqual([]);
  });

  it('num documento sem telas só a Library recebe; de novo, nada muda', () => {
    const clip = copy(rich(), 'slide1');
    const to = createDocument('plano');
    const first = planScreenPaste(to, clip, 'sibling', { target: 2 });
    if (first?.kind !== 'items') throw new Error('sem itens');
    expect(first.action).toBe('screen.paste');
    expect(first.doc.screens).toBeUndefined();
    expect(first.doc.library!.map((i) => i.name)).toEqual(['Simb']);
    // Só com símbolos: o que o destino já tem não entra de novo (uma mídia entraria como "nome copy", como no Paste do palco).
    const symbolsOnly: ScreenClipboard = { ...clip, items: { ...clip.items, media: [] } };
    expect(planScreenPaste(first.doc, symbolsOnly, 'sibling', { target: 2, choice: 'keep' })).toBeNull();
  });

  it('a cópia vale depois de a tela, o símbolo e o documento de origem sumirem', () => {
    const source = rich();
    const clip = copy(source, 'slide1');
    const cut = cutScreens(go(source, 'slide1'), [id(source, 'slide1')])!.doc;
    const emptied: Doc = { ...cut, library: [], media: [] };
    const out = paste(emptied, clip);
    expect(out.library!.map((i) => i.name)).toEqual(['Simb']);
    expect(out.media!.map((m) => m.name)).toEqual(['curto.wav', 'foto.png']);
    expect(valid(out)).toEqual([]);
  });
});

describe('o .nfl', () => {
  it('a apresentação com telas coladas e desmarcadas, também a raiz, grava e relê pelo .nfl igual e passa pelo checkDocument', () => {
    const base = tree(BASE, 'slide1');
    const marked: Doc = { ...base, screens: { ...base.screens!, screens: base.screens!.screens.map((s) => (s.name === 'presentation' || s.name === 'slide2' ? { ...s, hidden: false } : s)) } };
    const doc = paste(marked, copy(marked, 'slide2'));
    expect(valid(doc)).toEqual([]);
    const loaded = parseDocument(serializeDocument(doc), doc.name);
    if (!loaded.ok) throw new Error('nfl');
    const read = loaded.doc;
    expect(read.screens).toEqual(doc.screens);
    expect(read.screens!.screens.filter((s) => s.hidden === false).map((s) => s.name)).toEqual(['presentation', 'slide2_copy', 'slide2']);
  });
});

describe('desempenho', () => {
  it('três mil telas desmarcadas: palco, cópia e colagem em tempo linear', () => {
    const n = 3000;
    const spec: Spec = [['presentation', null], ...Array.from({ length: n }, (_, i): readonly [string, string] => [`s${i}`, 'presentation'])];
    const base = tree(spec, 's0');
    const doc: Doc = { ...base, screens: { ...base.screens!, screens: base.screens!.screens.map((s) => ({ ...s, hidden: false })) } };
    const started = performance.now();
    expect(screenStage(doc)!.backdrop.below.length).toBe(n);
    const out = paste(doc, copy(doc, 'presentation'));
    expect(out.screens!.screens).toHaveLength(2 * (n + 1));
    screenStage(out);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('apagar', () => {
  it('continua sendo o mesmo corte, com a linha Delete Screen', () => {
    const doc = tree(BASE, 'slide2');
    expect(deleteScreen(doc, id(doc, 'slide2'))!.doc).toEqual(cutScreens(go(doc, 'slide2'), [id(doc, 'slide2')])!.doc);
  });
});

describe('várias telas copiadas', () => {
  const made = () => tree([['presentation', null], ['slide1', 'presentation'], ['slide1a', 'slide1'], ['slide2', 'presentation'], ['slide3', 'presentation']]);
  const shape = (doc: Doc) => doc.screens!.screens.map((s) => [s.name, s.parent === null ? null : screenById(doc, s.parent)!.name]);

  it('copiar várias: na ordem do painel, a filha dentro da mãe uma vez só', () => {
    const doc = made();
    const clip = copyScreens(doc, [id(doc, 'slide3'), id(doc, 'slide1a'), id(doc, 'slide1'), 'nope'], 1)!;
    expect(clip.screens.map((s) => [s.name, s.parent])).toEqual([['slide1', null], ['slide1a', id(doc, 'slide1')], ['slide3', null]]);
    expect(clip.stageMatrices).toHaveLength(2);
    expect(copyScreens(doc, ['nope'], 1)).toBeNull();
    expect(copyScreens(doc, [], 1)).toBeNull();
  });
  it('colar várias as põe seguidas, cada uma no seu lugar do palco, e a primeira vira a atual', () => {
    const doc = switchScreen(made(), id(made(), 'slide2'));
    const clip = copyScreens(doc, [id(doc, 'slide3'), id(doc, 'slide1')], 1)!;
    const plan = planScreenPaste(doc, clip, 'nested', { target: 1 })!;
    if (plan.kind !== 'tree') throw new Error(plan.kind);
    const out = plan.edit.doc;
    expect(shape(out).slice(3, 7)).toEqual([['slide2', 'presentation'], ['slide1_copy', 'slide2'], ['slide1a_copy', 'slide1_copy'], ['slide3_copy', 'slide2']]);
    expect(currentScreen(out)!.name).toBe('slide1_copy');
    expect(screenMatrix(out, id(out, 'slide1_copy'))).toEqual(screenMatrix(doc, id(doc, 'slide1')));
    expect(screenMatrix(out, id(out, 'slide3_copy'))).toEqual(screenMatrix(doc, id(doc, 'slide3')));
  });
});
