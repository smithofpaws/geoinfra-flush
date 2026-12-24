import { describe, expect, it } from 'vitest';
import { translateGroup } from '../group';
import { FACTORY_FRAME_SOUND, createDocument, type Doc } from '../document';
import { screensDocument } from '../screensScenario';
import { nestsTooDeepIn } from './world';
import { buildSymbolScene } from '../symbolScenario';
import { openedFile, untitledFile } from '../session';
import { editorOf, openDoc, worldOf } from './mcpFixtures';
import { outcomeResult, runReadTool } from './read';
import type { McpOutcome } from './world';

/** Camada 6 (a de cima): instância com Classic Tween de 1 a 5; camada 5: Shape Tween; 4: desenho solto; 3: Drawing Object; 2: grupo; 1: instância. */
function scene() {
  const sc = buildSymbolScene([
    ['rect', [0, 0, 100, 50], '#ff0000', '#000000'],
    ['all'],
    ['symbol', 'graphic', 'Bola', 'top left'],
    ['layer'],
    ['lock', 1],
    ['oval', [200, 100, 260, 160], '#00ff00', null],
    ['all'],
    ['group'],
    ['deselect'],
    ['layer'],
    ['unlock'],
    ['on'],
    ['rect', [10, 200, 80, 260], '#0000ff', null],
    ['off'],
    ['layer'],
    ['line', [[300, 10], [350, 60]], null, '#ff00ff', 3],
    ['layer'],
    ['rect', [400, 10, 450, 60], '#ff0000', null],
    ['keyframe', 5],
    ['rect', [400, 100, 450, 160], '#0000ff', null],
    ['tween', 1],
    ['layer'],
    ['rect', [400, 100, 450, 160], '#ff0000', null],
    ['all'],
    ['symbol', 'movieClip', 'Clipe', 'top left'],
    ['deselect'],
  ]);
  // O Classic Tween da camada de cima: a instância do 1 vai à do 5, 50 px à direita.
  const t = sc.doc.timelines[0]!;
  const top = t.layers[0]!;
  const k = top.keyframes[0]!;
  const end = { ...k, start: 4, duration: 1, elements: k.elements.map((e) => translateGroup(e, 50, 0)) };
  const doc: Doc = {
    ...sc.doc,
    timelines: [{ ...t, layers: [{ ...top, keyframes: [{ ...k, duration: 4, tween: 'classic', ease: 20, label: { name: 'início', type: 'name' } }, end] }, ...t.layers.slice(1)] }],
  };
  return { doc, sc };
}
const ok = (o: McpOutcome | null): any => {
  expect(o).not.toBeNull();
  if (!o!.ok) throw new Error(o!.message);
  return o!.value;
};
const err = (o: McpOutcome | null): string => {
  expect(o).not.toBeNull();
  if (o!.ok) throw new Error('esperava erro');
  return o!.message;
};

describe('MCP leitura', () => {
  it('list_documents: nome, caminho, modified e a da frente, na ordem das abas', () => {
    const a = createDocument('a.nfl');
    const w = worldOf([openDoc(5, a, {}, { ...openedFile('C:/x/a.nfl'), dirty: true }), openDoc(2, createDocument('b'), {}, untitledFile(2))], 2);
    expect(ok(runReadTool(w, 'list_documents', {}))).toEqual({
      documents: [
        { id: 5, name: 'a.nfl', path: 'C:/x/a.nfl', modified: true, front: false },
        { id: 2, name: 'Untitled-2', path: null, modified: false, front: true },
      ],
    });
  });

  it('sem documento', () => {
    const w = worldOf([]);
    expect(ok(runReadTool(w, 'list_documents', {}))).toEqual({ documents: [] });
    for (const n of ['get_document', 'list_scenes', 'get_timeline', 'list_library', 'get_frame_objects', 'get_selection']) expect(err(runReadTool(w, n, {}))).toBe('No document is open.');
  });

  it('get_document: tamanho, fundo, frame rate e o contexto', () => {
    const { doc } = scene();
    const w = worldOf([openDoc(1, doc, { frame: 2 })]);
    expect(ok(runReadTool(w, 'get_document', {}))).toEqual({
      id: 1,
      name: 'Untitled-1',
      path: null,
      modified: false,
      width: 550,
      height: 400,
      backgroundColor: '#ffffff',
      frameRate: 24,
      sceneCount: 1,
      currentScene: 'Scene 1',
      editingSymbol: null,
      currentFrame: 3,
      frameCount: 5,
    });
  });

  it('list_scenes', () => {
    const { doc } = scene();
    const two = { ...doc, timelines: [...doc.timelines, { name: 'Intro', layers: doc.timelines[0]!.layers.slice(0, 1) }] };
    const w = worldOf([openDoc(1, two)]);
    expect(ok(runReadTool(w, 'list_scenes', {})).scenes).toEqual([
      { name: 'Scene 1', frameCount: 5, layerCount: 6, current: true },
      { name: 'Intro', frameCount: 5, layerCount: 1, current: false },
    ]);
  });

  it('get_timeline: camadas com tipo, olho, cadeado, pai e keyframes com tween e rótulo', () => {
    const { doc } = scene();
    const w = worldOf([openDoc(1, doc)]);
    const t = ok(runReadTool(w, 'get_timeline', {}));
    expect(t.timeline).toEqual({ kind: 'scene', name: 'Scene 1' });
    expect(t.frameCount).toBe(5);
    expect(t.layers).toHaveLength(6);
    expect(t.layers[0]).toMatchObject({ index: 0, name: 'Layer 6', type: 'normal', visible: true, locked: false, outline: false, parent: null });
    expect(t.layers[0].keyframes).toEqual([
      { frame: 1, duration: 4, tween: 'classic', ease: 20, label: { name: 'início', type: 'name' }, empty: false },
      { frame: 5, duration: 1, tween: 'none', empty: false },
    ]);
    expect(t.layers[1].keyframes[0]).toMatchObject({ frame: 1, duration: 4, tween: 'shape' });
    // O símbolo pelo nome: a timeline dele.
    const s = ok(runReadTool(w, 'get_timeline', { symbol: 'Bola' }));
    expect(s.timeline).toEqual({ kind: 'symbol', name: 'Bola' });
    expect(s.layers).toHaveLength(1);
  });

  it('get_timeline mostra o som do keyframe', () => {
    const { doc } = scene();
    const snd = { kind: 'sound' as const, id: 'media-1', name: 'alfa.wav', rate: 2 as const, bits: 16 as const, stereo: false, sampleCount: 4, samples: new Uint8Array(8) };
    const layer = doc.timelines[0]!.layers[0]!;
    const keyframes = layer.keyframes.map((k, i) => (i === 0 ? { ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', sync: 'stream' as const, repeat: 32767, effect: 'fadeIn' as const } } : k));
    const withSound = { ...doc, media: [snd], timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes }, ...doc.timelines[0]!.layers.slice(1)] }] };
    const t = ok(runReadTool(worldOf([openDoc(1, withSound)]), 'get_timeline', {}));
    expect(t.layers[0].keyframes[0].sound).toEqual({ item: { id: 'media-1', name: 'alfa.wav' }, sync: 'stream', loop: true, repeat: 1, effect: 'fadeIn', in: 0, out: null, envelope: [] });
    expect(t.layers[0].keyframes[1].sound).toBeUndefined();
  });

  it('o que get_timeline lê, set_frame_sound devolve igual', () => {
    const { doc } = scene();
    const snd = { kind: 'sound' as const, id: 'media-1', name: 'dois.wav', rate: 2 as const, bits: 16 as const, stereo: false, sampleCount: 44100, samples: new Uint8Array(88200) };
    const layer = doc.timelines[0]!.layers[0]!;
    const sound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', effect: 'custom' as const, envelope: [{ at: 1, left: 1, right: 32767 }, { at: 44101, left: 65535, right: 12345 }], in: 7, out: 88199, tail: 2 };
    const keyframes = layer.keyframes.map((k, i) => (i === 0 ? { ...k, sound } : k));
    const withSound = { ...doc, media: [snd], timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes }, ...doc.timelines[0]!.layers.slice(1)] }] };
    const read = ok(runReadTool(worldOf([openDoc(1, withSound)]), 'get_timeline', {})).layers[0].keyframes[0].sound;
    const at = (v: number): number => Math.round(v * 44100);
    expect([at(read.in), at(read.out)]).toEqual([7, 88199]);
    expect(read.envelope.map((p: { time: number; left: number; right: number }) => ({ at: at(p.time), left: Math.round((p.left / 100) * 32768), right: Math.round((p.right / 100) * 32768) }))).toEqual(sound.envelope);
  });

  it('get_timeline: pasta e camada filha', () => {
    const base = createDocument('x');
    const layers = [
      { ...base.timelines[0]!.layers[0]!, id: 'f', name: 'Pasta A', layerType: 'folder' as const, keyframes: [] },
      { ...base.timelines[0]!.layers[0]!, id: 'c', name: 'Filha', parentId: 'f', locked: true, visible: false, outline: true },
    ];
    const w = worldOf([openDoc(1, { ...base, timelines: [{ name: 'Scene 1', layers }] })]);
    const t = ok(runReadTool(w, 'get_timeline', {}));
    expect(t.layers[0]).toMatchObject({ type: 'folder', keyframes: [], parent: null });
    expect(t.layers[1]).toMatchObject({ parent: { index: 0, name: 'Pasta A' }, locked: true, visible: false, outline: true, keyframes: [{ frame: 1, duration: 1, tween: 'none', empty: true }] });
  });

  it('list_library: símbolos, pastas, bitmap e som com caminho', () => {
    const { doc } = scene();
    const lib: Doc = {
      ...doc,
      libraryFolders: [{ id: 'folder-1', name: 'Pasta' }],
      library: doc.library!.map((s) => (s.name === 'Bola' ? { ...s, folder: 'folder-1' } : s)),
      media: [
        { kind: 'bitmap', id: 'media-1', name: 'foto.png', width: 64, height: 32, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array() } },
        { kind: 'sound', id: 'media-2', name: 'tom.wav', rate: 3, bits: 16, stereo: false, sampleCount: 0, samples: new Uint8Array() },
      ],
    };
    const w = worldOf([openDoc(1, lib)]);
    const items = ok(runReadTool(w, 'list_library', {})).items;
    expect(items).toEqual([
      { id: 'sym-2', name: 'Clipe', path: 'Clipe', kind: 'movieClip', frameCount: 1, width: 50, height: 60 },
      { id: 'media-1', name: 'foto.png', path: 'foto.png', kind: 'bitmap', width: 64, height: 32 },
      { id: 'folder-1', name: 'Pasta', path: 'Pasta', kind: 'folder' },
      { id: 'sym-1', name: 'Bola', path: 'Pasta/Bola', kind: 'graphic', frameCount: 1, width: 100, height: 50 },
      { id: 'media-2', name: 'tom.wav', path: 'tom.wav', kind: 'sound' },
    ]);
    // Pelo caminho e pelo id.
    expect(ok(runReadTool(w, 'get_timeline', { symbol: 'Pasta/Bola' })).timeline.name).toBe('Bola');
    expect(ok(runReadTool(w, 'get_timeline', { symbol: 'sym-1' })).timeline.name).toBe('Bola');
  });

  it('get_frame_objects: forma com fills e strokes, grupo, Drawing Object, instância com símbolo e matriz, cada um com a caixa em px', () => {
    const { doc } = scene();
    const w = worldOf([openDoc(1, doc)]);
    const f = ok(runReadTool(w, 'get_frame_objects', { frame: 1 }));
    expect(f.timeline).toEqual({ kind: 'scene', name: 'Scene 1' });
    expect(f.frame).toBe(1);
    const byName = (n: string) => f.layers.find((l: any) => l.name === n);
    const loose = byName('Layer 4').objects[0];
    expect(loose).toMatchObject({ kind: 'shape', id: 'layer-4/1/shape', box: { x: 300, y: 10, width: 50, height: 50 }, strokes: [{ color: '#ff00ff', alpha: 100, thickness: 3, style: 'solid' }], fills: [], edgeCount: 1 });
    expect(loose.edges).toBeUndefined();
    expect(byName('Layer 3').objects[0]).toMatchObject({ kind: 'drawingObject', id: 'layer-3/1/0', box: { x: 10, y: 200, width: 70, height: 60 } });
    const group = byName('Layer 2').objects[0];
    expect(group).toMatchObject({ kind: 'group', id: 'layer-2/1/0', box: { x: 200, y: 100, width: 60, height: 60 } });
    expect(group.objects[0]).toMatchObject({ kind: 'shape', id: 'layer-2/1/0.shape', fills: [{ color: '#00ff00', alpha: 100 }] });
    const inst = byName('Layer 1').objects[0];
    expect(inst).toMatchObject({ kind: 'instance', id: 'layer-1/1/0', symbol: { id: 'sym-1', name: 'Bola' }, symbolType: 'graphic', box: { x: 0, y: 0, width: 100, height: 50 }, registration: [0, 0] });
    expect(inst.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
    // Só uma camada, por índice ou por nome.
    expect(ok(runReadTool(w, 'get_frame_objects', { layer: 5 })).layers.map((l: any) => l.name)).toEqual(['Layer 1']);
    expect(ok(runReadTool(w, 'get_frame_objects', { layer: 'layer 2' })).layers.map((l: any) => l.name)).toEqual(['Layer 2']);
  });

  it('get_frame_objects com includeEdges', () => {
    const { doc } = scene();
    const w = worldOf([openDoc(1, doc)]);
    const f = ok(runReadTool(w, 'get_frame_objects', { layer: 'Layer 4', includeEdges: true }));
    expect(f.layers[0].objects[0].edges).toEqual([{ from: [300, 10], control: expect.any(Array), to: [350, 60], fillLeft: null, fillRight: null, stroke: 0 }]);
  });

  it('get_frame_objects no meio de um tween: interpolated', () => {
    const { doc } = scene();
    const w = worldOf([openDoc(1, doc)]);
    const mid = ok(runReadTool(w, 'get_frame_objects', { frame: 3, layer: 0 })).layers[0];
    expect(mid).toMatchObject({ index: 0, keyframe: 1, interpolated: true });
    // O quadro do meio do Classic Tween: a instância entre a partida e a chegada.
    expect(mid.objects[0].kind).toBe('instance');
    const start = ok(runReadTool(w, 'get_frame_objects', { frame: 1, layer: 0 })).layers[0].objects[0].box.x;
    expect(mid.objects[0].box.x).toBeGreaterThan(start);
    expect(mid.objects[0].box.x).toBeLessThan(start + 50);
    const sh = ok(runReadTool(w, 'get_frame_objects', { frame: 3, layer: 1 })).layers[0];
    expect(sh.interpolated).toBe(true);
    // Shape Tween: um objeto shape sem edges nem id (nenhum se o tween está quebrado).
    for (const o of sh.objects) expect(o).toMatchObject({ kind: 'shape', id: null });
    // O keyframe de chegada não é interpolado.
    expect(ok(runReadTool(w, 'get_frame_objects', { frame: 5, layer: 0 })).layers[0]).toMatchObject({ keyframe: 5, interpolated: false });
  });

  it('contexto padrão: símbolo em edição e quadro atual', () => {
    const { doc } = scene();
    const base = editorOf(doc);
    const inSymbol = { ...base, symbolLevels: [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }] as never };
    const w = worldOf([{ id: 1, file: untitledFile(1), editor: inSymbol }]);
    expect(ok(runReadTool(w, 'get_document', {}))).toMatchObject({ editingSymbol: 'Bola', currentFrame: 1, frameCount: 1 });
    expect(ok(runReadTool(w, 'get_timeline', {})).timeline).toEqual({ kind: 'symbol', name: 'Bola' });
    // scene dado: volta à cena, no quadro 1.
    expect(ok(runReadTool(w, 'get_frame_objects', { scene: 'Scene 1' })).timeline).toEqual({ kind: 'scene', name: 'Scene 1' });
    // Com o editor na cena no quadro 3, o padrão é o 3; com `symbol`, o 1.
    const w3 = worldOf([openDoc(1, doc, { frame: 2 })]);
    expect(ok(runReadTool(w3, 'get_frame_objects', {})).frame).toBe(3);
    expect(ok(runReadTool(w3, 'get_frame_objects', { symbol: 'Bola' })).frame).toBe(1);
  });

  it('get_selection: ids, caixa da parte e caixa do todo como o Info', () => {
    const sc = buildSymbolScene([
      ['rect', [0, 0, 100, 50], '#ff0000', '#000000'],
      ['rect', [200, 100, 260, 160], '#00ff00', null],
      ['click', [230, 130]],
    ]);
    const w = worldOf([openDoc(1, sc.doc, { selection: sc.selection, layers: sc.layers })]);
    const s = ok(runReadTool(w, 'get_selection', {}));
    expect(s.document).toBe(1);
    expect(s.frame).toBe(1);
    expect(s.box).toEqual({ x: 200, y: 100, width: 60, height: 60 });
    expect(s.objects).toHaveLength(1);
    expect(s.objects[0]).toMatchObject({ id: 'layer-1/1/shape', layer: 0, frame: 1, kind: 'shape', partial: true, box: { x: 200, y: 100, width: 60, height: 60 } });
    // Sem seleção.
    expect(ok(runReadTool(worldOf([openDoc(1, sc.doc)]), 'get_selection', {}))).toEqual({ document: 1, selection: null });
    // Grupo selecionado: o id do elemento.
    const g = buildSymbolScene([['rect', [10, 10, 50, 50], '#ff0000', null], ['all'], ['group']]);
    const sg = ok(runReadTool(worldOf([openDoc(1, g.doc, { selection: g.selection, layers: g.layers })]), 'get_selection', {}));
    expect(sg.objects[0]).toMatchObject({ id: 'layer-1/1/0', kind: 'group', frame: 1, layer: 0 });
  });

  it('ler não muda o documento (mesmo objeto)', () => {
    const { doc } = scene();
    const entry = openDoc(1, doc);
    const w = worldOf([entry]);
    const before = JSON.stringify(entry.editor.real);
    for (const n of ['list_documents', 'get_document', 'list_scenes', 'get_timeline', 'list_library', 'get_frame_objects', 'get_selection']) runReadTool(w, n, {});
    expect(w.documents[0]!.editor.real).toBe(doc);
    expect(JSON.stringify(w.documents[0]!.editor.real)).toBe(before);
  });

  it('erros em inglês: documento 7, cena, símbolo, quadro fora, camada fora, argumento inválido', () => {
    const { doc } = scene();
    const w = worldOf([openDoc(1, doc, {}, openedFile('C:/x/a1-full.fla'))]);
    expect(err(runReadTool(w, 'get_document', { document: 7 }))).toBe('Document 7 is not open.');
    expect(err(runReadTool(w, 'get_timeline', { scene: 'Intro' }))).toBe('Scene "Intro" does not exist in a1-full.fla.');
    expect(err(runReadTool(w, 'get_timeline', { symbol: 'Nada' }))).toBe('Symbol "Nada" is not in the library of a1-full.fla.');
    expect(err(runReadTool(w, 'get_frame_objects', { frame: 99 }))).toBe('Frame 99 is outside the timeline (1 to 5).');
    expect(err(runReadTool(w, 'get_frame_objects', { layer: 12 }))).toBe('Layer 12 does not exist (0 to 5).');
    expect(err(runReadTool(w, 'get_frame_objects', { layer: 'Sky' }))).toBe('Layer "Sky" does not exist.');
    expect(err(runReadTool(w, 'get_frame_objects', { frame: 'x' }))).toBe('Invalid arguments: frame must be an integer from 1.');
    expect(err(runReadTool(w, 'get_frame_objects', { zoom: 1 }))).toBe('Invalid arguments: unknown argument "zoom".');
    // Nome repetido: pede o id.
    const dup = { ...doc, library: doc.library!.map((s) => ({ ...s, name: 'Bola' })) };
    expect(err(runReadTool(worldOf([openDoc(1, dup)]), 'get_timeline', { symbol: 'Bola' }))).toBe('2 library items are named "Bola"; use the id.');
    // Camada pasta e timeline vazia.
    const base = createDocument('x');
    const folder = { ...base, timelines: [{ name: 'Scene 1', layers: [{ ...base.timelines[0]!.layers[0]!, name: 'Pasta A', layerType: 'folder' as const, keyframes: [] }] }] };
    expect(err(runReadTool(worldOf([openDoc(1, folder)]), 'get_frame_objects', { layer: 0 }))).toBe('Layer "Pasta A" is a folder.');
    expect(err(runReadTool(worldOf([openDoc(1, folder)]), 'get_frame_objects', { frame: 2 }))).toBe('Frame 2 is outside the timeline (1 to 1).');
  });

  it('despacho: capture_stage e nome desconhecido são null; outcomeResult', () => {
    const w = worldOf([]);
    expect(runReadTool(w, 'capture_stage', {})).toBeNull();
    expect(runReadTool(w, 'nope', {})).toBeNull();
    expect(outcomeResult({ ok: true, value: { a: 1 } })).toEqual({ content: [{ type: 'text', text: '{"a":1}' }], structuredContent: { a: 1 } });
    expect(outcomeResult({ ok: false, message: 'x' })).toEqual({ content: [{ type: 'text', text: 'x' }], isError: true });
  });
});

describe('documento de telas', () => {
  it('get_document e list_scenes num documento de telas', () => {
    const doc = screensDocument();
    const w = worldOf([openDoc(1, doc)]);
    const got = ok(runReadTool(w, 'get_document', {}));
    expect(got.sceneCount).toBe(1);
    expect(got.currentScene).toBe(doc.screens!.sceneName);
    expect(got.currentScreen).toBe('presentation');
    expect(ok(runReadTool(w, 'list_scenes', {})).scenes).toHaveLength(1);
    expect(ok(runReadTool(w, 'list_scenes', {})).scenes[0].name).toBe(doc.screens!.sceneName);
  });

  it('documento comum não ganha currentScreen', () => {
    const { doc } = scene();
    expect('currentScreen' in ok(runReadTool(worldOf([openDoc(1, doc)]), 'get_document', {}))).toBe(false);
  });

  it('nestsTooDeepIn vê as timelines guardadas (documento de telas válido não passa do teto)', () => {
    const doc = screensDocument();
    expect(nestsTooDeepIn(editorOf(doc), doc)).toBe(false);
  });
});
