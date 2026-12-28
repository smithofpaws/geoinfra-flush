import { describe, expect, it } from 'vitest';
import { enterScreen, leaveScreen } from './screens';
import { fakeEnvironment } from './text/fixtures';
import { newPresentation } from './screenEdit';
import { sceneView } from './scenes';
import { savedDocumentOf } from './openDocuments';
import { editorFramesState } from './mcp/world';
import { editorOf } from './mcp/mcpFixtures';
import { createMcpHarness } from './mcp/harness';
import { FACTORY_DOCUMENT_DEFAULTS } from './document';
import { documentDifference } from './documentDiff';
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
  screenKeyTargets,
  chosenScreenProperties,
  screenOutlineRows,
  screenPaintOrder,
  screenPath,
  screenThumbnail,
  screenProperties,
  screensKind,
  screensMenuState,
  screenStage,
  screenTextBoxes,
  screenTimeline,
  screenTimelines,
  SCREEN_CONTEXT_MENU,
  SCREEN_MENU_ROUTES,
  SCREENS_DOCUMENT_DISABLED,
  TEST_FROM_CURRENT_SLIDE_LABEL,
  screenContextMenu,
  switchScreen,
  type ScreenMenuItem,
  type ScreenOutlineKey,
} from './screens';
import { screensDocument, screenTimeline as screenTimelineOf } from './screensScenario';
import { setScreensHidden } from './screenEdit';
import { UNAVAILABLE } from './unavailable';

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
  it('Delete e Backspace pedem apagar a atual, F2 pede renomear; na raiz o Delete não faz nada', () => {
    const rows = screenOutlineRows(screensDocument(3), new Set());
    for (const key of ['Delete', 'Backspace'] as const) expect(screenOutlineKey(rows, key)).toEqual({ kind: 'delete' });
    expect(screenOutlineKey(rows, 'F2')).toEqual({ kind: 'rename', id: 'screen-3' });
    const root = screenOutlineRows(screensDocument(1), new Set());
    expect(screenOutlineKey(root, 'Delete')).toEqual({ kind: 'none' });
    expect(screenOutlineKey(root, 'Backspace')).toEqual({ kind: 'none' });
    expect(screenOutlineKey(root, 'F2')).toEqual({ kind: 'rename', id: 'screen-1' });
    expect(screenOutlineKey([], 'Delete')).toEqual({ kind: 'none' });
  });
  it('Left na raiz recolhida e Right numa folha não fazem nada', () => {
    const doc = screensDocument(1);
    expect(screenOutlineKey(screenOutlineRows(doc, new Set(['screen-1'])), 'ArrowLeft')).toEqual({ kind: 'none' });
    expect(screenOutlineKey(screenOutlineRows(screensDocument(2), new Set()), 'ArrowRight')).toEqual({ kind: 'none' });
  });
});

describe('teclado com várias telas', () => {
  const doc = screensDocument(3);
  const chosen = (key: ScreenOutlineKey) => {
    const move = screenOutlineKey(screenOutlineRows(doc, new Set()), key, true);
    return move.kind === 'choose' ? [...move.choice!] : move.kind;
  };

  it('Shift com Up e Down escolhe a atual e a vizinha, sem estender; com Home e End, nada', () => {
    expect(chosen('ArrowDown')).toEqual(['screen-3', 'screen-4']);
    expect(chosen('ArrowUp')).toEqual(['screen-3', 'screen-2']);
    const already = screenOutlineRows(doc, new Set(), new Set(['screen-3', 'screen-4']));
    expect(screenOutlineKey(already, 'ArrowDown', true)).toEqual({ kind: 'choose', choice: new Set(['screen-3', 'screen-4']) });
    expect([chosen('Home'), chosen('End')]).toEqual(['none', 'none']);
    expect(screenOutlineKey(screenOutlineRows(screensDocument(1), new Set()), 'ArrowUp', true)).toEqual({ kind: 'none' });
  });
  it('com várias, Home e End na própria atual deixam só ela, e o Delete vale se há escolhida fora da raiz', () => {
    const rows = screenOutlineRows(screensDocument(1), new Set(), new Set(['screen-1', 'screen-2']));
    expect(screenOutlineKey(rows, 'Home')).toEqual({ kind: 'pick', id: 'screen-1' });
    expect(screenOutlineKey(rows, 'Delete')).toEqual({ kind: 'delete' });
  });
  it('Properties de várias telas: sem nome, Class comum ou ---, Autosnap se todas têm', () => {
    expect(chosenScreenProperties(doc, ['screen-2', 'screen-3'])).toEqual({ name: '---', instanceName: '', className: 'mx.screens.Slide', autoSnap: true, many: true });
    const other = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.id === 'screen-2' ? { ...s, className: 'x.Y', screenType: undefined } : s)) } };
    expect(chosenScreenProperties(other, ['screen-2', 'screen-3'])).toMatchObject({ className: '---', autoSnap: false });
    expect(chosenScreenProperties(doc, ['screen-2'])).toEqual(screenProperties(doc, 'screen-2'));
    expect(chosenScreenProperties(doc, [])).toBeNull();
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
    // Na raiz: slide1 e slide2 são Slide marcadas (de fora). As sem tipo da slide2 só aparecem quando a mãe é desmarcada, por cima da raiz.
    const shown = (d: Doc): Doc => ({ ...d, screens: { ...d.screens!, screens: d.screens!.screens.map((x) => (x.name === 'slide2' ? { ...x, hidden: false } : x)) } });
    expect(screenStage(untyped(doc))!.backdrop.above).toHaveLength(0);
    expect(screenPaintOrder(shown(untyped(doc)))!.above).toEqual(['screen-3', 'screen-4', 'screen-6']);
  });
  it('palco: a tela desmarcada aparece no palco das outras se nenhuma mãe fora do caminho está marcada', () => {
    const doc = screensDocument(1);
    const unmarked = (...names: string[]): Doc => ({ ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((x) => (names.includes(x.name) ? { ...x, hidden: false } : x)) } });
    // slide2a desmarcada dentro da slide2 marcada: de fora.
    expect(screenPaintOrder(unmarked('slide2a'))!.above).toEqual([]);
    expect(screenPaintOrder(unmarked('slide2a', 'slide2'))!.above).toEqual(['screen-3', 'screen-4']);
    // Na slide2a1 a slide2 é mãe (aparece apesar de marcada) e a irmã desmarcada vai por baixo.
    expect(screenPaintOrder(unmarked('slide2b'), 'screen-5')!.below).toEqual(['screen-1', 'screen-3', 'screen-6', 'screen-4']);
  });
  it('palco: a filha do caminho por último entre as irmãs e as descendentes por cima da atual', () => {
    const doc = screensDocument(1);
    const all: Doc = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((x) => ({ ...x, hidden: false })) } };
    expect(screenPaintOrder(all, 'screen-3')).toEqual({ below: ['screen-1', 'screen-2', 'screen-7'], above: ['screen-4', 'screen-5', 'screen-6'] });
    expect(screenPaintOrder(all, 'screen-4')).toEqual({ below: ['screen-1', 'screen-2', 'screen-7', 'screen-3', 'screen-6'], above: ['screen-5'] });
    expect(screenPaintOrder(all, 'nope')).toBeNull();
    expect(screenPaintOrder(createDocument('x'))).toBeNull();
  });
  it('miniatura: marcada a 50%, desmarcada cheia, com as filhas à vista e sem as mães', () => {
    const doc = screensDocument(1);
    const marked = screenThumbnail(doc, 'screen-3')!;
    expect([marked.own.length, marked.faded, marked.children.length]).toEqual([1, true, 0]);
    const off: Doc = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((x) => (x.name === 'slide2' || x.name === 'slide2a' ? { ...x, hidden: false } : x)) } };
    const shown = screenThumbnail(off, 'screen-3')!;
    expect([shown.own.length, shown.faded, shown.children.length]).toEqual([1, false, 1]);
    expect(screenThumbnail(doc, 'nope')).toBeNull();
  });
  it('Ctrl+C e Ctrl+X agem na tela atual com o foco no painel e no palco com o foco fora dele', () => {
    const doc = switchScreen(screensDocument(1), 'screen-2');
    expect(screenKeyTargets(doc, null, true)).toEqual(['screen-2']);
    expect(screenKeyTargets(doc, new Set(['screen-3', 'screen-2']), true)).toEqual(['screen-2', 'screen-3']);
    expect(screenKeyTargets(doc, null, false)).toBeNull();
    expect(screenKeyTargets(createDocument('x'), null, true)).toBeNull();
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
    expect(screensMenuState(screensDocument(1), false, false).checked).toEqual(['Screens']);
    expect(screensMenuState(screensDocument(1), true, false).checked).toEqual([]);
    expect(screensMenuState(createDocument('x'), false, false).disabled).toContain('Screens');
    expect(screensMenuState(createDocument('x'), false, false).hidden).toContain('Insert Screen');
  });
  it('screensMenuState desliga Publish, Publish Preview, Print e Play All Scenes; o Export Image, o Test Movie e o Export Movie valem na apresentação', () => {
    const state = screensMenuState(screensDocument(1), false, true);
    for (const label of ['Publish', 'Publish Preview', 'Print...', 'Play All Scenes']) {
      expect(state.disabled).toContain(label);
    }
    expect(state.disabled).toEqual(SCREENS_DOCUMENT_DISABLED);
    expect(state.disabled).not.toContain('Test Movie');
    expect(state.disabled).not.toContain('Test Scene');
    expect(state.disabled).not.toContain('Export Movie...');
    expect(state.disabled).not.toContain('Export Image...');
  });
  it('na apresentação o Test Movie vale; no formulário Test Movie e Test Scene ficam cinza', () => {
    const doc = screensDocument(1);
    expect(screensMenuState(doc, false, false).disabled).not.toContain('Test Movie');
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    for (const flush of [false, true]) {
      const state = screensMenuState(form, false, flush);
      expect(state.disabled).toEqual(expect.arrayContaining(['Export Image...', 'Export Movie...', 'Test Movie', 'Test Scene', 'Play All Scenes', TEST_FROM_CURRENT_SLIDE_LABEL]));
      expect(state.hidden).toEqual(['Insert Scene', 'Test Scene', 'Play All Scenes', TEST_FROM_CURRENT_SLIDE_LABEL]);
    }
  });
  it('na apresentação Test Scene e Play All Scenes somem do Control e o atalho do Test Scene continua valendo', () => {
    const state = screensMenuState(screensDocument(1), false, true);
    expect(state.hidden).toEqual(['Insert Scene', 'Test Scene', 'Play All Scenes']);
    // Escondido, mas não cinza: o Ctrl+Alt+Enter testa a tela atual sozinha. O Play All Scenes, escondido, fica cinza também (uma tecla dada a ele não age).
    expect(state.disabled).not.toContain('Test Scene');
    expect(state.disabled).toContain('Play All Scenes');
  });
  it('Test Movie from Current Slide só aparece numa apresentação com as opções do Flush', () => {
    expect(TEST_FROM_CURRENT_SLIDE_LABEL).toBe('Test Movie from Current Slide');
    const doc = screensDocument(1);
    const on = screensMenuState(doc, false, true);
    expect(on.disabled).not.toContain(TEST_FROM_CURRENT_SLIDE_LABEL);
    expect(on.hidden).not.toContain(TEST_FROM_CURRENT_SLIDE_LABEL);
    const off = screensMenuState(doc, false, false);
    expect(off.disabled).toEqual([...SCREENS_DOCUMENT_DISABLED, TEST_FROM_CURRENT_SLIDE_LABEL]);
    expect(off.hidden).toEqual(['Insert Scene', 'Test Scene', 'Play All Scenes', TEST_FROM_CURRENT_SLIDE_LABEL]);
    // Sem telas o item some e fica cinza, com ou sem as opções.
    for (const flush of [false, true]) {
      const plain = screensMenuState(createDocument('x'), false, flush);
      expect(plain.disabled).toEqual(['Screens', TEST_FROM_CURRENT_SLIDE_LABEL]);
      expect(plain.hidden).toEqual(['Insert Screen', 'Insert Nested Screen', TEST_FROM_CURRENT_SLIDE_LABEL]);
    }
  });
  it('Export HTML Canvas fica ligado na apresentação e cinza no formulário', () => {
    const doc = screensDocument(1);
    expect(SCREENS_DOCUMENT_DISABLED).not.toContain('Export HTML Canvas...');
    expect(screensMenuState(doc, false, false).disabled).not.toContain('Export HTML Canvas...');
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    expect(screensMenuState(form, false, false).disabled).toContain('Export HTML Canvas...');
    // O documento comum não passa por aqui: o item vale como sempre.
    expect(screensMenuState(createDocument('x'), false, false).disabled).not.toContain('Export HTML Canvas...');
  });
  it('o Insert Screen e o Insert Nested Screen valem na apresentação; o formulário os desliga (a tela nova seria Form)', () => {
    expect(SCREENS_DOCUMENT_DISABLED).not.toContain('Insert Screen');
    expect(SCREENS_DOCUMENT_DISABLED).not.toContain('Insert Nested Screen');
    expect(screensMenuState(screensDocument(1), false, false).disabled).not.toContain('Insert Screen');
    const doc = screensDocument(1);
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    const off = screensMenuState(form, false, false).disabled;
    expect(off).toContain('Insert Screen');
    expect(off).toContain('Insert Nested Screen');
    for (const label of SCREENS_DOCUMENT_DISABLED) expect(off).toContain(label);
    // Sem telas os dois somem do menu.
    expect(screensMenuState(createDocument('x'), false, false).hidden).toEqual(['Insert Screen', 'Insert Nested Screen', TEST_FROM_CURRENT_SLIDE_LABEL]);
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

describe('o menu de contexto', () => {
  const none = new Set<ScreenMenuItem>();
  it('o menu de contexto: cada item tem rota, o submenu tem Form cinza e Slide, Cut e Delete Screen cinza na raiz, Paste sempre ligado', () => {
    expect(SCREEN_MENU_ROUTES).toEqual({ 'Insert Screen': 'insert', 'Insert Nested Screen': 'insertNested', Slide: 'insertType', Cut: 'cut', Copy: 'copy', Paste: 'paste', 'Paste Nested Screen': 'pasteNested', 'Delete Screen': 'delete', 'Hide Screen': 'toggleHidden' });
    const doc = screensDocument(1);
    const child = switchScreen(doc, 'screen-2');
    const row = screenContextMenu(child, ['screen-2'], none);
    expect(row.items).toEqual(SCREEN_CONTEXT_MENU);
    expect(row.items.filter((e) => e !== 'separator' && typeof e !== 'object')).toEqual(['Insert Screen', 'Insert Nested Screen', 'Cut', 'Copy', 'Paste', 'Paste Nested Screen', 'Delete Screen', 'Hide Screen']);
    expect([...row.enabled].sort()).toEqual(['Copy', 'Cut', 'Delete Screen', 'Hide Screen', 'Insert Nested Screen', 'Insert Screen', 'Paste', 'Paste Nested Screen', 'Slide']);
    expect(row.enabled.has('Form')).toBe(false);
    expect([...row.checked]).toEqual(['Hide Screen']);
    // A raiz: Cut e Delete Screen cinza.
    const root = screenContextMenu(doc, ['screen-1'], none);
    expect(root.enabled.has('Cut')).toBe(false);
    expect(root.enabled.has('Delete Screen')).toBe(false);
    expect(root.enabled.has('Copy')).toBe(true);
    expect(root.enabled.has('Paste')).toBe(true);
    expect(root.items).toEqual(SCREEN_CONTEXT_MENU);
    // Uma tela sem tipo não tem Hide Screen marcado.
    const plain: Doc = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map(({ screenType, ...s }) => (s.id === 'screen-2' ? s : { ...s, screenType })) } };
    expect(screenContextMenu(plain, ['screen-2'], none).checked.size).toBe(0);
    // O formulário: os dois Insert ficam cinza.
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    const inForm = screenContextMenu(switchScreen(form, 'screen-2'), ['screen-2'], none);
    expect(inForm.enabled.has('Insert Screen')).toBe(false);
    expect(inForm.enabled.has('Insert Nested Screen')).toBe(false);
    expect(inForm.enabled.has('Slide')).toBe(false);
    expect(inForm.enabled.has('Delete Screen')).toBe(true);
    // Com a opção de esconder o que não existe no Flush, o Form some e o resto fica.
    const hidden = screenContextMenu(child, ['screen-2'], UNAVAILABLE.screenMenuItems);
    const submenu = hidden.items.find((e) => typeof e === 'object');
    expect(submenu).toEqual({ submenu: 'Insert Screen Type', items: ['Slide'] });
    // Esconder todos os itens do submenu tira o submenu e o separador que ficou sobrando.
    const bare = screenContextMenu(child, ['screen-2'], new Set<ScreenMenuItem>(['Form', 'Slide']));
    expect(bare.items.some((e) => typeof e === 'object')).toBe(false);
    expect(bare.items.slice(0, 3)).toEqual(['Insert Screen', 'Insert Nested Screen', 'separator']);
    expect(screenContextMenu(doc, ['nope'], none).checked.size).toBe(0);
  });
  it('o menu com várias: Cut e Delete Screen cinza só com a raiz atual, Hide Screen marcado só se todas', () => {
    const doc = switchScreen(screensDocument(1), 'screen-2');
    const view = screenContextMenu(doc, ['screen-1', 'screen-2'], none);
    expect([view.enabled.has('Cut'), view.enabled.has('Delete Screen'), view.checked.has('Hide Screen')]).toEqual([true, true, true]);
    const root = screenContextMenu(screensDocument(1), ['screen-1', 'screen-2'], none);
    expect([root.enabled.has('Cut'), root.enabled.has('Delete Screen')]).toEqual([false, false]);
    const mixed = setScreensHidden(doc, ['screen-3'], false)!.doc;
    expect(screenContextMenu(mixed, ['screen-2', 'screen-3'], none).checked.size).toBe(0);
  });
});

describe('sair e entrar numa tela', () => {
  it('sair de uma tela com a forma movida e não solta grava a forma no lugar novo', () => {
    const h = createMcpHarness(editorOf(newPresentation('p', FACTORY_DOCUMENT_DEFAULTS)), { fonts: fakeEnvironment() });
    h.call('draw_rectangle', { x: 10, y: 10, width: 50, height: 40, fill: { color: '#ff0000' }, stroke: null });
    h.call('select_all', {});
    h.call('move_selection', { dx: 100, dy: 0 });
    const editor = h.editor();
    const saved = savedDocumentOf(editor);
    const root = sceneView(editor.real, 0);
    const left = leaveScreen({ root, levels: [], state: editorFramesState(editor), memory: new Map() }, editor.scenes, editor.sceneMemory, new Map());
    expect(documentDifference(left.real, saved, 'exact')).toBeNull();
    expect(left.memory.get('screen-2')).toEqual({ frame: 0, layerId: saved.timelines[0]!.layers[0]!.id });
    expect(enterScreen(left.real, editor.scenes, left.memory)).toMatchObject({ frame: 0, selection: null });
  });
});
