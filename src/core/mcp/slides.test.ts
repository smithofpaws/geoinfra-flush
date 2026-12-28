// As ferramentas MCP dos slides, rodadas como o App as aplica (harness): lista, inserir, escolher, renomear, mover, apagar, o que o desenho muda e as recusas.
import { describe, expect, it } from 'vitest';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, frameContentAt, setFrameContent, type Doc, type GroupElement, type SoundItem, type SymbolItem } from '../document';
import { documentDifference } from '../documentDiff';
import { enterGroup, focusDocument, unfocusDocument } from '../editInPlace';
import { contentBounds } from '../group';
import { STEP_ACTIONS } from '../historyPanel';
import { moveStageSelection } from '../multiLayer';
import { placeStageSelection } from '../selection';
import { enterSymbolInPlace } from '../symbolEdit';
import { deleteScreen, moveScreen, newPresentation, renameScreen } from '../screenEdit';
import { currentScreen, screenTimeline, switchScreen } from '../screenTree';
import { fakeEnvironment } from '../text/fixtures';
import { createMcpHarness, savedDocumentProblem, type McpHarness } from './harness';
import { editorOf, openDoc, worldOf } from './mcpFixtures';
import { editorFramesState } from './world';
import { runSlideTool, type McpSlideInfo } from './slides';
import { initialScreenSession } from '../screens';

const fonts = fakeEnvironment();
const presentation = (): Doc => newPresentation('Aula', FACTORY_DOCUMENT_DEFAULTS);
const harness = (doc: Doc = presentation()): McpHarness => createMcpHarness(editorOf(doc), { fonts });

const textOf = (h: McpHarness, name: string, args: Record<string, unknown> = {}): string => {
  const c = h.call(name, args).result.content[0];
  return c && c.type === 'text' ? c.text : '';
};
/** A chamada que tem de dar certo. */
const ok = <T = Record<string, unknown>>(h: McpHarness, name: string, args: Record<string, unknown> = {}): T => {
  const { result } = h.call(name, args);
  expect(result.isError, `${name}: ${result.content[0]?.type === 'text' ? result.content[0].text : ''}`).not.toBe(true);
  return result.structuredContent as T;
};
/** A recusa: o texto, sem passo e sem mudar o editor. */
const refused = (h: McpHarness, name: string, args: Record<string, unknown>): string => {
  const before = h.editor();
  const call = h.call(name, args);
  expect(call.result.isError, name).toBe(true);
  expect(call.step).toBeNull();
  expect(h.editor()).toBe(before);
  const c = call.result.content[0]!;
  return c.type === 'text' ? c.text : '';
};
const list = (h: McpHarness) => ok<{ current: string; total: number; slides: McpSlideInfo[] }>(h, 'list_slides');
const names = (h: McpHarness): string[] => list(h).slides.map((s) => s.name);
const current = (h: McpHarness): string => currentScreen(h.saved())!.name;
const rect = (x: number) => ({ x, y: 10, width: 50, height: 40, fill: { color: '#ff0000' }, stroke: null });

/** presentation > slide1, slide2 > child. */
const tree = (): McpHarness => {
  const h = harness();
  ok(h, 'insert_slide');
  ok(h, 'insert_slide', { into: 'slide2', name: 'child' });
  return h;
};

describe('list_slides', () => {
  it('list_slides devolve a árvore na ordem do painel, com mãe, nível, atual, quadros, camadas, parada e origem', () => {
    const h = tree();
    ok(h, 'insert_frames', { frame: 2, endFrame: 3 });
    ok(h, 'insert_layer', { name: 'Top' });
    const out = list(h);
    expect(out.current).toBe('child');
    expect(out.total).toBe(2);
    expect(out.slides).toEqual([
      { name: 'presentation', parent: null, level: 0, current: false, frames: 1, layers: 1, stop: null, origin: { x: 0, y: 0 } },
      { name: 'slide1', parent: 'presentation', level: 1, current: false, frames: 1, layers: 1, stop: 1, origin: { x: 0, y: 0 } },
      { name: 'slide2', parent: 'presentation', level: 1, current: false, frames: 1, layers: 1, stop: null, origin: { x: 0, y: 0 } },
      { name: 'child', parent: 'slide2', level: 2, current: true, frames: 3, layers: 2, stop: 2, origin: { x: 0, y: 0 } },
    ]);
  });

  it('list_slides lista também as telas de uma mãe recolhida', () => {
    const doc = tree().saved();
    const mother = doc.screens!.screens.find((s) => s.name === 'slide2')!.id;
    const h = createMcpHarness(editorOf(doc, {}, { screens: { ...initialScreenSession(), collapsed: new Set([mother]) } }), { fonts });
    expect(names(h)).toEqual(['presentation', 'slide1', 'slide2', 'child']);
  });

  it('documento comum e formulário: o erro diz por quê', () => {
    const plain = harness(createDocument('Untitled-1'));
    expect(refused(plain, 'list_slides', {})).toBe('Untitled-1 has no slides: it is not a presentation. new_document with type "presentation" creates one.');
    const doc = presentation();
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.parent === null ? { ...s, screenType: 'Form' as const } : s)) } };
    const h = harness(form);
    for (const [name, args] of [['list_slides', {}], ['insert_slide', {}], ['select_slide', { slide: 'slide1' }]] as const) {
      expect(refused(h, name, args), name).toBe('Untitled-1 is a form application; the slide tools work with presentations only.');
    }
  });

  it('list_slides lê um documento de trás e não recusa com uma janela aberta', () => {
    const world = worldOf([openDoc(1, createDocument('a')), openDoc(2, presentation())], 1);
    const out = runSlideTool(world, { busy: 'modal', fileBusy: true }, 'list_slides', { document: 2 });
    expect(out).toMatchObject({ ok: true, value: { kind: 'list', value: { document: 2, current: 'slide1' } } });
  });
});

describe('insert_slide', () => {
  it('insert_slide insere depois do atual, depois do dado e dentro do dado, com o lugar e o nome da interface, e o novo fica atual', () => {
    const h = harness();
    expect(ok(h, 'insert_slide')).toMatchObject({ action: 'Insert Screen', total: 2, slide: { name: 'slide2', parent: 'presentation', current: true } });
    expect(ok(h, 'insert_slide', { into: 'slide1' })).toMatchObject({ action: 'Insert Nested Screen', slide: { name: 'slide3', parent: 'slide1', current: true } });
    expect(ok(h, 'insert_slide', { after: 'slide1' })).toMatchObject({ action: 'Insert Screen', slide: { name: 'slide4', parent: 'presentation' } });
    expect(names(h)).toEqual(['presentation', 'slide1', 'slide3', 'slide4', 'slide2']);
    expect(current(h)).toBe('slide4');
    expect(savedDocumentProblem(h.saved())).toBeNull();
  });

  it('insert_slide com name é um passo só e um Desfazer tira o slide', () => {
    const h = harness();
    const call = h.call('insert_slide', { name: 'intro' });
    expect(call.step).toBe('screen.insert');
    expect(call.recorded).not.toBeNull();
    expect(current(h)).toBe('intro');
    expect(h.undo()).toBe('screen.insert');
    expect(names(h)).toEqual(['presentation', 'slide1']);
    expect(h.undo()).toBeNull();
  });

  it('depois da raiz o slide entra dentro dela', () => {
    const h = harness();
    expect(ok(h, 'insert_slide', { after: 'presentation', name: 'last' })).toMatchObject({ action: 'Insert Nested Screen', slide: { parent: 'presentation' } });
    expect(names(h)).toEqual(['presentation', 'slide1', 'last']);
  });

  it('nome inválido, after com into e o teto de profundidade não gravam passo', () => {
    const h = harness();
    expect(refused(h, 'insert_slide', { name: 'has space' })).toBe('Screen names cannot have spaces.');
    expect(refused(h, 'insert_slide', { name: 'slide1' })).toBe('The name "slide1" is already in use. Type a different name.');
    expect(refused(h, 'insert_slide', { after: 'slide1', into: 'slide1' })).toBe('Invalid arguments: give after or into, not both.');
    expect(refused(h, 'insert_slide', { after: 'nope' })).toBe('Slide "nope" does not exist in Untitled-1. list_slides shows the names.');
    // slide1 está no nível 1: 99 slides aninhados chegam ao 100.
    for (let i = 0; i < 99; i++) ok(h, 'insert_slide', { into: current(h) });
    expect(list(h).slides.at(-1)!.level).toBe(100);
    expect(refused(h, 'insert_slide', { into: current(h) })).toBe('Slides cannot nest deeper than 100 levels.');
  });
});

describe('select_slide', () => {
  it('select_slide torna atual pelo nome, sem passo e sem alterações, e volta ao quadro e à camada lembrados', () => {
    const h = createMcpHarness(editorOf(tree().saved()), { fonts });
    ok(h, 'select_slide', { slide: 'slide1' });
    ok(h, 'insert_frames', { frame: 2, endFrame: 6 });
    ok(h, 'insert_layer', { name: 'Top' });
    ok(h, 'go_to_frame', { frame: 4 });
    ok(h, 'select_slide', { slide: 'slide2' });
    expect(h.editor().stage.frame).toBe(0);
    const call = h.call('select_slide', { slide: 'slide1' });
    expect(call.step).toBeNull();
    expect(call.result.structuredContent).toMatchObject({ action: null, slide: { name: 'slide1', current: true } });
    expect(h.editor().stage.frame).toBe(3);
    expect(h.editor().stage.layers.current).toBe(0);
    const fresh = createMcpHarness(editorOf(presentation()), { fonts });
    ok(fresh, 'select_slide', { slide: 'presentation' });
    expect(fresh.world().documents[0]!.file.dirty).toBe(false);
  });

  it('o nome exato vence; sem ele vale o único sem maiúsculas; dois candidatos são erro', () => {
    const h = harness();
    ok(h, 'insert_slide', { name: 'Intro' });
    ok(h, 'insert_slide', { name: 'intro' });
    ok(h, 'select_slide', { slide: 'Intro' });
    expect(current(h)).toBe('Intro');
    ok(h, 'select_slide', { slide: 'SLIDE1' });
    expect(current(h)).toBe('slide1');
    expect(refused(h, 'select_slide', { slide: 'INTRO' })).toBe('More than one slide matches "INTRO": Intro, intro. Use the exact name.');
  });

  /** slide1 atual com um retângulo em x = 10, selecionado. */
  const boxOnSlide1 = (): McpHarness => {
    const h = tree();
    ok(h, 'select_slide', { slide: 'slide1' });
    ok(h, 'draw_rectangle', rect(10));
    ok(h, 'select_all');
    return h;
  };
  const LEAVING = [['select_slide', { slide: 'slide2' }], ['insert_slide', { after: 'slide1' }]] as const;
  const slide1 = (doc: Doc) => screenTimeline(doc, doc.screens!.screens.find((s) => s.name === 'slide1')!.id)!;
  const contentOf = (doc: Doc, timeline: Doc['timelines'][number]) => frameContentAt({ ...doc, timelines: [timeline] }, 0, 0)!;
  const closed = (h: McpHarness, name: string): void => {
    expect(h.editor().stage.scope, name).toBeNull();
    expect(h.editor().symbolLevels, name).toEqual([]);
    expect(h.editor().stage.selection, name).toBeNull();
    expect(savedDocumentProblem(h.saved()), name).toBeNull();
  };

  it('select_slide e insert_slide fecham o símbolo aberto e a edição feita dentro fica no item da Library', () => {
    for (const [name, args] of LEAVING) {
      const base = boxOnSlide1();
      ok(base, 'convert_to_symbol', { name: 'box' });
      const session = enterSymbolInPlace({ root: base.saved(), levels: [], state: editorFramesState(base.editor()), memory: new Map() }, { layer: 0, frame: 0 }, 0, 1)!;
      const { doc: _view, ...stage } = session.state;
      const h = createMcpHarness(editorOf(session.root, stage, { symbolLevels: session.levels }), { fonts });
      ok(h, 'draw_rectangle', rect(100));
      ok(h, 'select_all');
      ok(h, 'move_selection', { dx: 20, dy: 0 });
      expect(h.editor().symbolLevels, name).toHaveLength(1);
      const before = h.saved();
      ok(h, name, args);
      closed(h, name);
      const item = h.saved().library!.find((i) => i.name === 'box')!;
      expect(item, name).toEqual(before.library!.find((i) => i.name === 'box'));
      const inside = contentOf(h.saved(), (item as SymbolItem).timeline);
      const box = contentBounds({ kind: 'group', shape: inside.shape, elements: inside.elements ?? [] })!;
      // Nas coordenadas do símbolo o de antes começa em 0 e o desenhado dentro vai de 100 a 150; os dois movidos 20.
      expect([box.minX, box.maxX], name).toEqual([20, 170]);
      expect(slide1(h.saved()), name).toEqual(slide1(before));
    }
  });

  it('select_slide e insert_slide fecham o grupo aberto e a forma movida dentro fica no slide', () => {
    for (const [name, args] of LEAVING) {
      const base = boxOnSlide1();
      ok(base, 'group_selection');
      const doc = base.saved();
      const entered = enterGroup(frameContentAt(doc, 0, 0)!, [], 0, null)!;
      const scope = { layer: 0, frame: 0, levels: entered.levels };
      const real = setFrameContent(doc, 0, 0, entered.root);
      // A forma movida fica levantada (ainda não fundida): só a saída do grupo a grava.
      const focused = focusDocument(real, scope);
      const moved = moveStageSelection(focused, placeStageSelection(0, [{ layer: 0, selection: entered.selection! }], 0)!, 100, 0);
      const h = createMcpHarness(editorOf(unfocusDocument(real, scope, moved.doc), { scope, selection: moved.selection }), { fonts });
      ok(h, name, args);
      closed(h, name);
      const content = contentOf(h.saved(), slide1(h.saved()));
      expect(content.elements, name).toHaveLength(1);
      const group = content.elements![0] as GroupElement;
      expect(contentBounds(group)!.minX, name).toBeCloseTo(110);
    }
  });

  it('a mãe recolhida se abre para o slide escolhido e para o inserido', () => {
    const doc = switchScreen(tree().saved(), 'screen-2');
    const mother = doc.screens!.screens.find((s) => s.name === 'slide2')!.id;
    const collapsed = () => createMcpHarness(editorOf(doc, {}, { screens: { ...initialScreenSession(), collapsed: new Set([mother]) } }), { fonts });
    for (const [name, args] of [['select_slide', { slide: 'child' }], ['insert_slide', { into: 'slide2' }]] as const) {
      const h = collapsed();
      ok(h, name, args);
      expect([...h.editor().screens!.collapsed], name).toEqual([]);
    }
  });
});

describe('rename_slide, move_slide e delete_slide', () => {
  it('rename_slide, move_slide e delete_slide dão o documento das regras da interface, um passo cada, com a linha do History', () => {
    const h = tree();
    const same = (expected: Doc) => expect(documentDifference(h.saved(), expected, 'exact')).toBeNull();
    const id = (name: string) => h.saved().screens!.screens.find((s) => s.name === name)!.id;

    let before = h.saved();
    const child = id('child');
    let call = h.call('rename_slide', { name: 'last' });
    expect(call.step).toBe('screen.rename');
    expect(call.result.structuredContent).toMatchObject({ action: STEP_ACTIONS['screen.rename'], slide: { name: 'last' } });
    same((renameScreen(before, child, 'last') as { doc: Doc }).doc);
    expect(screenTimeline(h.saved(), id('last'))!.name).toBe('last');

    before = h.saved();
    call = h.call('move_slide', { slide: 'last', before: 'slide1' });
    expect(call.step).toBe('screen.move');
    same(moveScreen(before, id('last'), { kind: 'before', target: id('slide1') })!.doc);
    expect(names(h)).toEqual(['presentation', 'last', 'slide1', 'slide2']);

    before = h.saved();
    const gone = id('slide2');
    call = h.call('delete_slide', { slide: 'slide2' });
    expect(call.step).toBe('screen.delete');
    same(deleteScreen(before, gone)!.doc);
    expect(call.result.structuredContent).toMatchObject({ action: 'Delete Screen', deleted: ['slide2'] });
  });

  it('a raiz não se move nem se apaga', () => {
    const h = tree();
    expect(refused(h, 'move_slide', { slide: 'presentation', into: 'slide1' })).toBe('"presentation" is the root of the presentation: it cannot be moved.');
    expect(refused(h, 'delete_slide', { slide: 'presentation' })).toBe('"presentation" is the root of the presentation: it cannot be deleted.');
  });

  it('mover para dentro de si, ao lado da raiz, para o mesmo lugar ou fundo demais é erro sem passo', () => {
    const h = tree();
    const itself = '"slide2" cannot move into itself or into a slide inside it.';
    expect(refused(h, 'move_slide', { slide: 'slide2', into: 'slide2' })).toBe(itself);
    expect(refused(h, 'move_slide', { slide: 'slide2', after: 'child' })).toBe(itself);
    expect(refused(h, 'move_slide', { slide: 'slide2', before: 'presentation' })).toBe('Nothing goes before or after "presentation", the root of the presentation. Use into.');
    expect(refused(h, 'move_slide', { slide: 'slide2', after: 'slide1' })).toBe('Nothing changed.');
    expect(refused(h, 'move_slide', { slide: 'slide2', before: 'slide2' })).toBe('Nothing changed.');
    expect(refused(h, 'move_slide', { slide: 'slide2' })).toBe('Invalid arguments: give exactly one of before, after and into.');
    expect(refused(h, 'move_slide', { slide: 'slide2', before: 'slide1', into: 'slide1' })).toBe('Invalid arguments: give exactly one of before, after and into.');
    ok(h, 'select_slide', { slide: 'slide1' });
    for (let i = 0; i < 98; i++) ok(h, 'insert_slide', { into: current(h) });
    expect(refused(h, 'move_slide', { slide: 'slide2', into: current(h) })).toBe('Slides cannot nest deeper than 100 levels.');
  });

  it('o nome com espaço, repetido ou inválido volta o aviso da interface', () => {
    const h = tree();
    expect(refused(h, 'rename_slide', { slide: 'slide1', name: 'a b' })).toBe('Screen names cannot have spaces.');
    expect(refused(h, 'rename_slide', { slide: 'slide1', name: 'slide2' })).toBe('The name "slide2" is already in use. Type a different name.');
    expect(refused(h, 'rename_slide', { slide: 'slide1', name: '1st' })).toBe('"1st" cannot be a screen name: it starts with a digit.');
    expect(refused(h, 'rename_slide', { slide: 'slide1', name: 'slide1' })).toBe('Nothing changed.');
    // Maiúsculas distinguem, e o acento passa.
    ok(h, 'rename_slide', { slide: 'slide1', name: 'Slide2' });
    ok(h, 'rename_slide', { slide: 'child', name: 'introdução' });
  });

  it('apagar o atual e o último de dentro escolhe a linha vizinha e lista os apagados', () => {
    const h = tree();
    expect(ok(h, 'delete_slide', { slide: 'child' })).toMatchObject({ slide: { name: 'slide2', current: true }, deleted: ['child'] });
    ok(h, 'insert_slide', { into: 'slide2', name: 'child' });
    expect(ok(h, 'delete_slide', { slide: 'slide2' })).toMatchObject({ slide: { name: 'slide1' }, total: 1, deleted: ['slide2', 'child'] });
    expect(ok(h, 'delete_slide', { slide: 'slide1' })).toMatchObject({ slide: { name: 'presentation' }, total: 1 });
    expect(savedDocumentProblem(h.saved())).toBeNull();
  });
});

describe('as outras ferramentas depois do select_slide', () => {
  const wav: SoundItem = { kind: 'sound', id: 'media-1', name: 'beep.wav', rate: 2, bits: 16, stereo: false, sampleCount: 4, samples: new Uint8Array(8) };
  const start = (): McpHarness => {
    const h = harness({ ...presentation(), media: [wav] });
    ok(h, 'draw_rectangle', rect(10));
    ok(h, 'insert_slide');
    ok(h, 'select_slide', { slide: 'slide1' });
    return h;
  };
  const CALLS: readonly (readonly [string, Record<string, unknown>])[] = [
    ['draw_rectangle', rect(200)],
    ['draw_oval', { x: 10, y: 100, width: 40, height: 30 }],
    ['add_text', { x: 10, y: 200, text: 'Title' }],
    ['import_svg', { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>' }],
    ['insert_layer', { name: 'Top' }],
    ['insert_frames', { frame: 2, endFrame: 10 }],
    ['draw_rectangle', { ...rect(300), layer: 'Top' }],
    ['insert_keyframe', { layer: 'Top', frame: 5 }],
    ['create_tween', { type: 'classic', layer: 'Top', frame: 1 }],
    ['set_frame_sound', { layer: 'Top', frame: 1, name: 'beep.wav' }],
  ];

  it('desenho, texto, import_svg, camadas, keyframes, tweens e som mudam só o slide escolhido', () => {
    const h = start();
    ok(h, 'select_slide', { slide: 'slide2' });
    const others = (doc: Doc) => doc.screens!.screens.filter((x) => x.name !== 'slide2').map((x) => screenTimeline(doc, x.id)!);
    const kept = others(h.saved());
    for (const [name, args] of CALLS) {
      const before = screenTimeline(h.saved(), currentScreen(h.saved())!.id);
      ok(h, name, args);
      expect(screenTimeline(h.saved(), currentScreen(h.saved())!.id), name).not.toBe(before);
      expect(others(h.saved()), name).toEqual(kept);
    }
    expect(savedDocumentProblem(h.saved())).toBeNull();
  });

  it('o Desfazer volta a chamada certa com outro slide atual e mostra o slide dela', () => {
    const h = start();
    ok(h, 'select_slide', { slide: 'slide2' });
    ok(h, 'insert_layer', { name: 'Only2' });
    ok(h, 'select_slide', { slide: 'slide1' });
    expect(h.undo()).toBe('layer.insert');
    expect(current(h)).toBe('slide2');
    expect(h.saved().timelines[0]!.layers.map((l) => l.name)).toEqual(['Layer 1']);
    // Os contadores de camada são de cada slide: o slide1 segue na Layer 2.
    ok(h, 'select_slide', { slide: 'slide1' });
    ok(h, 'insert_layer');
    expect(h.saved().timelines[0]!.layers[0]!.name).toBe('Layer 2');
  });

  it('a forma movida e não solta continua no lugar novo depois de trocar de slide', () => {
    const h = start();
    ok(h, 'select_all');
    ok(h, 'move_selection', { dx: 100, dy: 0 });
    const moved = h.saved().timelines[0]!;
    ok(h, 'select_slide', { slide: 'slide2' });
    ok(h, 'select_slide', { slide: 'slide1' });
    expect(h.saved().timelines[0]!.layers[0]!.keyframes[0]!.shape).toEqual(moved.layers[0]!.keyframes[0]!.shape);
  });

  it('as coordenadas são as do slide na origem e no deslocado, e a origem vem na lista', () => {
    const doc = start().saved();
    const shifted = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.name === 'slide2' ? { ...s, matrix: { ...s.matrix, tx: 100, ty: 50 } } : s)) } };
    const h = harness(shifted);
    for (const slide of ['slide1', 'slide2']) {
      ok(h, 'select_slide', { slide });
      ok(h, 'draw_rectangle', { ...rect(20), y: 300, objectDrawing: true });
      const out = ok<{ layers: { objects: { kind: string; box: unknown }[] }[] }>(h, 'get_frame_objects');
      expect(out.layers[0]!.objects.find((o) => o.kind === 'drawingObject')!.box, slide).toEqual({ x: 20, y: 300, width: 50, height: 40 });
    }
    expect(list(h).slides.map((s) => s.origin)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 50 }]);
  });
});

describe('recusas e reprodução', () => {
  const EDITS = [['insert_slide', {}], ['select_slide', { slide: 'slide1' }], ['rename_slide', { name: 'x' }], ['move_slide', { slide: 'slide1', into: 'slide2' }], ['delete_slide', { slide: 'slide1' }]] as const;

  it('janela, arraste, texto em edição, ação de arquivo e documento de trás recusam as cinco de edição, na ordem das outras', () => {
    const world = worldOf([openDoc(1, createDocument('a')), openDoc(2, presentation())], 1);
    const front = worldOf([openDoc(2, presentation())]);
    const message = (w: typeof world, busy: 'modal' | 'drag' | 'textEdit' | null, fileBusy: boolean, name: string, args: Record<string, unknown>) => {
      const out = runSlideTool(w, { busy, fileBusy }, name, args)!;
      return out.ok ? '' : out.message;
    };
    for (const [name, args] of EDITS) {
      expect(message(world, 'modal', true, name, { ...args, document: 2 }), name).toBe('Document 2 is not the front document; Flush edits only the front document.');
      expect(message(front, 'modal', true, name, args), name).toContain('A dialog is open');
      expect(message(front, 'drag', false, name, args), name).toContain('drag is in progress');
      expect(message(front, 'textEdit', false, name, args), name).toContain('text field is being edited');
      expect(message(front, null, true, name, args), name).toContain('file');
      expect(message(world, 'modal', false, name, args), name).toContain('A dialog is open');
    }
  });

  it('tocando, a Timeline para antes de inserir, escolher, mover e apagar', () => {
    const world = tree().world();
    for (const [name, args] of [['insert_slide', {}], ['select_slide', { slide: 'slide1' }], ['move_slide', { slide: 'slide1', into: 'slide2' }], ['delete_slide', { slide: 'slide1' }]] as const) {
      expect(runSlideTool(world, { busy: 'playing', fileBusy: false }, name, args), name).toEqual({ ok: true, value: { kind: 'stopFirst' } });
    }
    expect(runSlideTool(world, { busy: 'playing', fileBusy: false }, 'rename_slide', { name: 'x' })).toMatchObject({ value: { kind: 'rename' } });
    const h = tree();
    ok(h, 'insert_frames', { frame: 2, endFrame: 5 });
    ok(h, 'play');
    ok(h, 'select_slide', { slide: 'slide1' });
    expect(h.playing()).toBe(false);
    expect(textOf(h, 'list_slides')).toContain('slide1');
  });
});
