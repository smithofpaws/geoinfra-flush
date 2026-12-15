import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import { createDocument, type Doc, type Keyframe } from './document';
import { libraryUseCounts, repointInstances, unusedLibraryItems } from './library';
import { createEmptySymbol, resolveInstances } from './symbol';
import { forEachText, mapTexts } from './text/walk';
import { sampleField, textElement } from './text/fixtures';
import { emptyShape } from './shape';
import {
  currentScreen,
  initialScreenSession,
  isValidScreenName,
  mapScreenTimelines,
  planScreenHistoryStep,
  sceneNames,
  screenById,
  screenChain,
  screenMatrix,
  screenOutlineKey,
  screenOutlineRows,
  screenPath,
  screenProperties,
  screensKind,
  screensMenuState,
  screenStage,
  screenTextBoxes,
  screenTimeline,
  screenTimelines,
  SCREENS_DOCUMENT_DISABLED,
  switchScreen,
  type ScreenOutlineKey,
} from './screens';
import { screensDocument, screenTimeline as screenTimelineOf } from './screensScenario';

const names = (rows: ReturnType<typeof screenOutlineRows>) => rows.map((r) => r.name);

describe('modelo das telas', () => {
  it('a tela atual é a única sem timeline e a timeline dela é timelines[0]', () => {
    const doc = screensDocument(1);
    expect(currentScreen(doc)?.name).toBe('presentation');
    expect(screenTimelines(doc)).toHaveLength(6);
    expect(screenTimeline(doc, 'screen-1')).toBe(doc.timelines[0]);
    expect(screenTimeline(doc, 'screen-9')).toBeNull();
  });
  it('screenPath vai da raiz até a tela e é vazio para id que não existe', () => {
    const doc = screensDocument(1);
    expect(screenPath(doc, 'screen-5').map((s) => s.name)).toEqual(['presentation', 'slide2', 'slide2a', 'slide2a1']);
    expect(screenPath(doc, 'nope')).toEqual([]);
  });
  it('screenMatrix compõe as matrizes da raiz até a tela', () => {
    const doc = screensDocument(1);
    const m = screenMatrix(doc, 'screen-4');
    expect([m.tx, m.ty]).toEqual([275 - 50 - 10, 180 - 15]);
    expect(screenMatrix(createDocument('x'))).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
  });
  it('screenChain lista as translações da raiz até a tela (a atual por padrão) e é vazia sem telas ou com id inexistente', () => {
    const doc = screensDocument(1);
    expect(screenChain(doc, 'screen-4')).toEqual({ x: [275, -50, -10], y: [180, -15, 0] });
    expect(screenChain(switchScreen(doc, 'screen-3'))).toEqual({ x: [275, -50], y: [180, -15] });
    expect(screenChain(doc, 'nope')).toEqual({ x: [], y: [] });
    expect(screenChain(createDocument('x'))).toEqual({ x: [], y: [] });
  });
  it('sceneNames usa o nome da cena com telas e o das timelines sem', () => {
    expect(sceneNames(screensDocument(1))).toEqual(['Scene 1']);
    expect(sceneNames(createDocument('x'))).toEqual(['Scene 1']);
  });
  it('screensKind: presentation e application pela raiz', () => {
    const doc = screensDocument(1);
    expect(screensKind(doc)).toBe('presentation');
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    expect(screensKind(form)).toBe('application');
    expect(screensKind(createDocument('x'))).toBeNull();
  });
  it('mapScreenTimelines devolve o mesmo documento quando nada muda', () => {
    const doc = screensDocument(1);
    expect(mapScreenTimelines(doc, (t) => t)).toBe(doc);
    const renamed = mapScreenTimelines(doc, (t) => ({ ...t, name: t.name + '!' }));
    expect(renamed).not.toBe(doc);
    expect(screenTimeline(renamed, 'screen-3')!.name).toBe('slide2!');
    expect(screenTimeline(renamed, 'screen-1')).toBe(doc.timelines[0]);
  });
  it('nome de tela: sem espaço e não vazio; acento e hífen passam', () => {
    expect(isValidScreenName('tela_ação')).toBe(true);
    expect(isValidScreenName('Ensaio-PA')).toBe(true);
    expect(isValidScreenName('dois nomes')).toBe(false);
    expect(isValidScreenName('')).toBe(false);
  });
});

describe('switchScreen', () => {
  it('switchScreen põe a timeline da tela em timelines[0]', () => {
    const doc = screensDocument(1);
    const to = switchScreen(doc, 'screen-4');
    expect(currentScreen(to)?.id).toBe('screen-4');
    expect(to.timelines[0]).toBe(screenTimeline(doc, 'screen-4'));
    expect(screenTimeline(to, 'screen-1')).toBe(doc.timelines[0]);
    expect(to.timelines).toHaveLength(1);
  });
  it('switchScreen ida e volta devolve um documento igual', () => {
    const doc = screensDocument(1);
    const back = switchScreen(switchScreen(doc, 'screen-6'), 'screen-1');
    expect(back).toEqual(doc);
  });
  it('id que já é a atual ou que não existe devolve o mesmo objeto', () => {
    const doc = screensDocument(1);
    expect(switchScreen(doc, 'screen-1')).toBe(doc);
    expect(switchScreen(doc, 'screen-99')).toBe(doc);
    const plain = createDocument('x');
    expect(switchScreen(plain, 'screen-1')).toBe(plain);
  });
});

describe('linhas do Screen Outline', () => {
  it('linhas do Screen Outline: pré-ordem, profundidade, caixa, última filha e atual', () => {
    const rows = screenOutlineRows(screensDocument(1), new Set());
    expect(names(rows)).toEqual(['presentation', 'slide1', 'slide2', 'slide2a', 'slide2a1', 'slide2b', 'tela_ação']);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 1, 2, 3, 2, 1]);
    expect(rows.map((r) => r.hasChildren)).toEqual([true, false, true, true, false, false, false]);
    expect(rows.map((r) => r.open)).toEqual([true, false, true, true, false, false, false]);
    expect(rows.find((r) => r.current)?.name).toBe('presentation');
    expect(rows.filter((r) => r.last).map((r) => r.name)).toEqual(['presentation', 'slide2a1', 'slide2b', 'tela_ação']);
  });
  it('recolher esconde as filhas', () => {
    const rows = screenOutlineRows(screensDocument(1), new Set(['screen-3']));
    expect(names(rows)).toEqual(['presentation', 'slide1', 'slide2', 'tela_ação']);
    expect(rows[2]!.open).toBe(false);
  });
  it('sem telas não há linhas', () => {
    expect(screenOutlineRows(createDocument('x'), new Set())).toEqual([]);
  });
});

describe('teclado do painel', () => {
  // A sequência de o: Down x3, Left x2, Right x2, Down, End, Home, Up.
  it('teclado: a sequência de teclas dá as telas esperadas', () => {
    let doc = screensDocument(1);
    const collapsed = new Set<string>();
    const press = (key: ScreenOutlineKey): string => {
      const move = screenOutlineKey(screenOutlineRows(doc, collapsed), key);
      if (move.kind === 'pick') doc = switchScreen(doc, move.id);
      if (move.kind === 'collapse') collapsed.add(move.id);
      if (move.kind === 'expand') collapsed.delete(move.id);
      return currentScreen(doc)!.name;
    };
    expect(press('ArrowDown')).toBe('slide1');
    expect(press('ArrowDown')).toBe('slide2');
    expect(press('ArrowDown')).toBe('slide2a');
    // k4: Left na slide2a aberta a recolhe; a atual continua.
    expect(press('ArrowLeft')).toBe('slide2a');
    expect(collapsed.has('screen-4')).toBe(true);
    // k5: Left na recolhida vai à mãe.
    expect(press('ArrowLeft')).toBe('slide2');
    // k6: Right na slide2 (aberta) vai à primeira filha; k7: Right na slide2a recolhida a abre.
    expect(press('ArrowRight')).toBe('slide2a');
    expect(press('ArrowRight')).toBe('slide2a');
    expect(collapsed.has('screen-4')).toBe(false);
    expect(press('ArrowDown')).toBe('slide2a1');
    expect(press('End')).toBe('tela_ação');
    expect(press('Home')).toBe('presentation');
    expect(press('ArrowUp')).toBe('presentation');
  });
  it('caixa recolhe e expande sem trocar', () => {
    const doc = screensDocument(3);
    const rows = screenOutlineRows(doc, new Set());
    expect(screenOutlineKey(rows, 'ArrowLeft')).toEqual({ kind: 'collapse', id: 'screen-3' });
    const closed = screenOutlineRows(doc, new Set(['screen-3']));
    expect(screenOutlineKey(closed, 'ArrowRight')).toEqual({ kind: 'expand', id: 'screen-3' });
  });
  it('Left na raiz recolhida e Right numa folha não fazem nada', () => {
    const doc = screensDocument(1);
    expect(screenOutlineKey(screenOutlineRows(doc, new Set(['screen-1'])), 'ArrowLeft')).toEqual({ kind: 'none' });
    expect(screenOutlineKey(screenOutlineRows(screensDocument(2), new Set()), 'ArrowRight')).toEqual({ kind: 'none' });
  });
});

describe('palco da tela', () => {
  it('palco: apresentação com as mães em below e sem filhas', () => {
    const doc = screensDocument(1);
    const stage = screenStage(switchScreen(doc, 'screen-4'))!;
    expect(stage.offset).toEqual([215, 165]);
    // Mães: presentation e slide2, uma forma cada, em coordenadas do palco.
    expect(stage.backdrop.below).toHaveLength(2);
    expect(stage.backdrop.above).toHaveLength(0);
    expect(stage.crumbs.map((c) => c.name)).toEqual(['presentation', 'slide2', 'slide2a']);
    const rootStage = screenStage(doc)!;
    expect(rootStage.backdrop.below).toHaveLength(0);
  });
  it('palco: telas sem tipo (scr-raw) aparecem a 50% como fundo; as Slide que não são mães não', () => {
    const doc = screensDocument(1);
    const untyped = (d: Doc): Doc => {
      const tree = d.screens!;
      return { ...d, screens: { ...tree, screens: tree.screens.map((x) => (x.name === 'slide2a' || x.name === 'slide2b' ? { ...x, screenType: undefined } : x)) } };
    };
    // Na raiz: slide1 e slide2 são Slide (de fora), slide2a e slide2b sem tipo (no fundo).
    expect(screenStage(untyped(doc))!.backdrop.below.length).toBeGreaterThan(screenStage(doc)!.backdrop.below.length);
  });
  it('o palco de uma tela traz as translações das telas da raiz até ela, por eixo', () => {
    const doc = screensDocument(1);
    // presentation (275, 180) > slide2 (-50, -15) > slide2a (-10, 0): a soma é o offset do palco.
    const stage = screenStage(switchScreen(doc, 'screen-4'))!;
    expect(stage.sampling).toEqual({ x: [275, -50, -10], y: [180, -15, 0] });
    expect(stage.sampling.x.reduce((a, b) => a + b, 0)).toBe(stage.offset[0]);
    expect(stage.sampling.y.reduce((a, b) => a + b, 0)).toBe(stage.offset[1]);
    // Na raiz só a dela; a miniatura pede a de outra tela.
    expect(screenStage(doc)!.sampling).toEqual({ x: [275], y: [180] });
    expect(screenStage(doc, 'screen-3')!.sampling).toEqual({ x: [275, -50], y: [180, -15] });
  });
  it('a miniatura pede o palco de outra tela', () => {
    const doc = screensDocument(1);
    const stage = screenStage(doc, 'screen-3')!;
    expect(stage.offset).toEqual([225, 165]);
    expect(stage.backdrop.below).toHaveLength(1);
  });
  it('sem telas ou com id inexistente é null', () => {
    expect(screenStage(createDocument('x'))).toBeNull();
    expect(screenStage(screensDocument(1), 'nope')).toBeNull();
  });
  it('formulário: na raiz as filhas no fundo; no form2 a raiz e o form1 (below) e nada da atual', () => {
    const doc = screensDocument(1);
    const base = doc.screens!;
    const keep = base.screens.slice(0, 3).map((s, i) => ({ ...s, screenType: 'Form' as const, className: 'mx.screens.Form', parent: i === 0 ? null : 'screen-1' }));
    const form = { ...doc, screens: { ...base, screens: keep } };
    const atRoot = screenStage(form)!;
    expect(atRoot.backdrop.below).toHaveLength(0);
    expect(atRoot.backdrop.above).toHaveLength(2);
    const atForm2 = screenStage(switchScreen(form, 'screen-3'))!;
    expect(atForm2.backdrop.below).toHaveLength(2);
    expect(atForm2.backdrop.above).toHaveLength(0);
  });
  it('formulário: tela com visible false (ou filha de uma) não aparece', () => {
    const doc = screensDocument(1);
    const base = doc.screens!;
    const keep = base.screens.slice(0, 3).map((s, i) => ({
      ...s,
      screenType: 'Form' as const,
      parent: i === 0 ? null : 'screen-1',
      params: i === 1 ? [{ name: 'visible', valueType: 'Boolean', value: 'false' }] : [{ name: 'visible', valueType: 'Boolean', value: 'true' }],
    }));
    const form = { ...doc, screens: { ...base, screens: keep } };
    expect(screenStage(form)!.backdrop.above).toHaveLength(1);
  });
  it('screenTextBoxes é vazio sem texto', () => {
    expect(screenTextBoxes(screensDocument(1), 'screen-1')).toEqual([]);
  });
  it('screenTextBoxes leva a matriz de cada grupo de fora (o texto de dentro de um grupo deslocado)', () => {
    const doc = screensDocument(1);
    const text = textElement(sampleField(), { matrix: translation(10, 0) });
    const group = { kind: 'group' as const, shape: emptyShape(), elements: [text], matrix: translation(0, 100) };
    const layer = doc.timelines[0]!.layers[0]!;
    const withText = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [group] }, ...layer.keyframes.slice(1)] }] }] };
    const [box] = screenTextBoxes(withText, 'screen-1');
    // A tela está em (275, 180): 10 do texto + 0 do grupo; 100 do grupo.
    expect(box!.minX).toBeCloseTo(275 + 10, 5);
    expect(box!.minY).toBeCloseTo(180 + 100 - 2, 5);
  });
});

describe('propriedades e menus', () => {
  it('screenProperties: Slide com Autosnap, Form sem, Class de cada uma', () => {
    const doc = screensDocument(1);
    expect(screenProperties(doc, 'screen-2')).toEqual({ name: 'slide1', instanceName: 'slide1', className: 'mx.screens.Slide', autoSnap: true });
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => ({ ...s, screenType: 'Form' as const, className: 'mx.screens.Form', instanceName: 'inst' })) } };
    expect(screenProperties(form, 'screen-2')).toEqual({ name: 'slide1', instanceName: 'inst', className: 'mx.screens.Form', autoSnap: false });
    expect(screenProperties(doc, 'x')).toBeNull();
    expect(screenById(doc, 'screen-2')?.name).toBe('slide1');
  });
  it('screensMenuState: Screens marcado no documento de telas, cinza no comum', () => {
    expect(screensMenuState(screensDocument(1), false).checked).toEqual(['Screens']);
    expect(screensMenuState(screensDocument(1), true).checked).toEqual([]);
    expect(screensMenuState(createDocument('x'), false).disabled).toContain('Screens');
    expect(screensMenuState(createDocument('x'), false).hidden).toContain('Insert Screen');
  });
  it('screensMenuState desliga Test Movie, Test Scene, Publish, Publish Preview, Export Image, Export Movie, Export HTML Canvas e Print', () => {
    const state = screensMenuState(screensDocument(1), false);
    for (const label of ['Test Movie', 'Test Scene', 'Publish', 'Publish Preview', 'Export Image...', 'Export Movie...', 'Export HTML Canvas...', 'Print...']) {
      expect(state.disabled).toContain(label);
    }
    expect(state.disabled).toEqual(SCREENS_DOCUMENT_DISABLED);
    expect(state.hidden).toEqual(['Insert Scene']);
  });
  it('a sessão começa com o painel de 95 px, aberto e sem memória', () => {
    const s = initialScreenSession();
    expect(s.outlineWidth).toBe(95);
    expect(s.outlineHidden).toBe(false);
    expect(s.collapsed.size).toBe(0);
    expect(s.memory.size).toBe(0);
  });
});

describe('percursos veem as telas guardadas', () => {
  /** O documento de telas com um símbolo na Library e a instância dele (e um texto) na timeline GUARDADA da slide2 (screen-3). */
  function withInstanceInStored(): { doc: Doc; symbolId: string } {
    const base = screensDocument(1);
    const made = createEmptySymbol(base, { name: 'Sym', type: 'graphic' });
    const instance = { kind: 'group' as const, shape: emptyShape(), elements: [], instance: { symbolId: made.symbolId, type: 'graphic' as const } };
    const text = textElement(sampleField());
    const doc = {
      ...made.doc,
      screens: {
        ...made.doc.screens!,
        screens: made.doc.screens!.screens.map((s) => {
          if (s.id !== 'screen-3') return s;
          const layer = s.timeline!.layers[0]!;
          const k: Keyframe = { ...layer.keyframes[0]!, elements: [instance, text] };
          return { ...s, timeline: { ...s.timeline!, layers: [{ ...layer, keyframes: [k] }] } };
        }),
      },
    };
    return { doc, symbolId: made.symbolId };
  }
  it('percursos veem as telas guardadas (textos, resolveInstances, uso na Library, repointInstances)', () => {
    const { doc, symbolId } = withInstanceInStored();
    // textos
    let texts = 0;
    forEachText(doc, () => texts++);
    expect(texts).toBe(1);
    expect(mapTexts(doc, (e) => e)).toBe(doc);
    const mapped = mapTexts(doc, (e) => ({ ...e, text: { ...e.text!, name: 'x' } }));
    expect(mapped).not.toBe(doc);
    // uso na Library: a instância mora só na tela guardada
    expect(libraryUseCounts(doc).get(symbolId)).toBe(1);
    expect(unusedLibraryItems(doc)).not.toContain(symbolId);
    // resolveInstances: o conteúdo do símbolo chega à instância guardada
    const filled = { ...doc, library: doc.library!.map((i) => (i.id === symbolId ? { ...i, timeline: screenTimelineOf('Sym', [0, 0, 10, 10]) } : i)) };
    const resolved = resolveInstances(filled);
    expect(screenTimeline(resolved, 'screen-3')!.layers[0]!.keyframes[0]!.elements[0]!.shape.edges.length).toBeGreaterThan(0);
    expect(resolveInstances(resolved)).toBe(resolved);
    // repointInstances: a instância guardada aponta para o outro símbolo
    const other = createEmptySymbol(doc, { name: 'Other', type: 'graphic' });
    const moved = repointInstances(other.doc, symbolId, other.symbolId);
    const inst = screenTimeline(moved, 'screen-3')!.layers[0]!.keyframes[0]!.elements[0]!;
    expect(inst.instance!.symbolId).toBe(other.symbolId);
  });
});

describe('planScreenHistoryStep', () => {
  const a = screensDocument(1);
  const b = switchScreen(a, 'screen-4');
  it('passo de outra tela, sem símbolo aberto: switchScreen', () => {
    expect(planScreenHistoryStep('undo', { doc: a, levels: [], scope: null }, { doc: b, levels: [], scope: null }, undefined)).toEqual({ kind: 'switchScreen' });
  });
  it('passo da mesma tela: o plano do símbolo (sem níveis, a regra dos grupos)', () => {
    expect(planScreenHistoryStep('undo', { doc: a, levels: [], scope: null }, { doc: a, levels: [], scope: null }, undefined).kind).not.toBe('switchScreen');
  });
  it('sem passo: none', () => {
    expect(planScreenHistoryStep('undo', undefined, { doc: a, levels: [], scope: null }, undefined)).toEqual({ kind: 'none' });
  });
});
