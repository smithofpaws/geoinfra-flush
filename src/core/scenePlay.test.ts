// Tocar e exportar com várias cenas: o filme inteiro (quadro do filme <-> cena e quadro), Play All Scenes, a navegação do Control, o documento
// do Test Scene e a fonte de cada quadro do GIF e do vídeo.
import { describe, expect, it } from 'vitest';
import { createDocument, drawOnLayer, frameContentAt, timelineFrameCount, type Doc, type SymbolItem, type Timeline } from './document';
import { applyControl, beginPlayback, playbackFrameAt, type ControlCommand } from './playback';
import { exportSvg } from './svgExport';
import { exportSource } from './exportImage';
import { singleLayer } from './layers';
import { rectangleShape } from './shape';
import { placeFrameSelection } from './group';
import { lift, partsAt } from './selection';
import { initialTrack, sceneView, rememberScene, type SceneMemory } from './scenes';
import { stageSpanCells, type FramesStageState } from './frames';
import { buildSwfMovie } from './swfMovie';
import { switchScreen } from './screenTree';
import { screensDocument } from './screensScenario';
import {
  applyMovieControl,
  beginMoviePlayback,
  enterPlaybackScene,
  keepPlayAllScenes,
  movieControlEnabled,
  movieControlTarget,
  movieFrameOf,
  movieFrameSource,
  moviePositionAt,
  playAllScenesEnabled,
  playbackPosition,
  playsAllScenes,
  sceneLengths,
  setPlayAllScenes,
  testSceneDocument,
} from './scenePlay';

/** Cenas de `lengths` quadros, cada uma com um retângulo numa posição própria no quadro 1 (a camada tem um só keyframe do tamanho da cena). */
function scenesOf(lengths: readonly number[], extra: Partial<Doc> = {}): Doc {
  const base = createDocument('filme.nfl');
  const timelines: Timeline[] = lengths.map((n, i) => {
    const d = drawOnLayer(createDocument(), 0, 0, rectangleShape({ left: 10 + 100 * i, top: 10, right: 60 + 100 * i, bottom: 60 }, { color: '#ff0000' }, null));
    const t = d.timelines[0]!;
    const layer = t.layers[0]!;
    return { ...t, name: `Scene ${i + 1}`, layers: [{ ...layer, keyframes: layer.keyframes.map((k, j) => (j === 0 ? { ...k, duration: n } : k)) }] };
  });
  return { ...base, ...extra, timelines };
}
const L3 = [3, 5, 2] as const;
const stateOf = (doc: Doc, frame = 0): FramesStageState => ({ doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame, cells: null });

describe('o filme: sceneLengths, movieFrameOf e moviePositionAt', () => {
  it('sceneLengths/movieFrameOf/moviePositionAt: 3, 5 e 2 quadros; cena vazia conta 1; cursor além do fim conta o último', () => {
    const doc = scenesOf(L3);
    expect(sceneLengths(doc)).toEqual([3, 5, 2]);
    const lengths = sceneLengths(doc);
    expect(movieFrameOf(lengths, { scene: 0, frame: 0 })).toBe(0);
    expect(movieFrameOf(lengths, { scene: 1, frame: 0 })).toBe(3);
    expect(movieFrameOf(lengths, { scene: 1, frame: 4 })).toBe(7);
    expect(movieFrameOf(lengths, { scene: 2, frame: 1 })).toBe(9);
    // Cursor além do fim de uma cena (célula clicada depois do fim): o último quadro dela.
    expect(movieFrameOf(lengths, { scene: 0, frame: 9 })).toBe(2);
    expect(moviePositionAt(lengths, 0)).toEqual({ scene: 0, frame: 0 });
    expect(moviePositionAt(lengths, 3)).toEqual({ scene: 1, frame: 0 });
    expect(moviePositionAt(lengths, 7)).toEqual({ scene: 1, frame: 4 });
    expect(moviePositionAt(lengths, 9)).toEqual({ scene: 2, frame: 1 });
    // Preso às pontas.
    expect(moviePositionAt(lengths, -4)).toEqual({ scene: 0, frame: 0 });
    expect(moviePositionAt(lengths, 99)).toEqual({ scene: 2, frame: 1 });
    // O inverso de cada quadro.
    for (let k = 0; k < 10; k++) expect(movieFrameOf(lengths, moviePositionAt(lengths, k))).toBe(k);
    // Cena sem quadro nenhum conta 1.
    const empty = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [] }, doc.timelines[1]!] } as Doc;
    expect(sceneLengths(empty)).toEqual([1, 5]);
  });
});

describe('Play All Scenes: o estado do documento', () => {
  it('setPlayAllScenes: liga com a chave, desliga tirando-a, mesmo objeto se igual', () => {
    const doc = createDocument('x');
    expect(doc.playAllScenes).toBeUndefined();
    expect(setPlayAllScenes(doc, false)).toBe(doc);
    const on = setPlayAllScenes(doc, true);
    expect(on.playAllScenes).toBe(true);
    expect(setPlayAllScenes(on, true)).toBe(on);
    const off = setPlayAllScenes(on, false);
    expect(Object.keys(off)).not.toContain('playAllScenes');
    expect(off).toEqual(doc);
  });

  it('keepPlayAllScenes: o Desfazer não muda o Play All Scenes de agora', () => {
    const on = setPlayAllScenes(createDocument('x'), true);
    const old = createDocument('x');
    expect(keepPlayAllScenes(on, old).playAllScenes).toBe(true);
    expect(Object.keys(keepPlayAllScenes(old, on))).not.toContain('playAllScenes');
    // Já igual: o mesmo objeto.
    expect(keepPlayAllScenes(old, old)).toBe(old);
  });

  it('playsAllScenes: falso desligado, na edição de símbolo e com uma cena', () => {
    const three = scenesOf(L3);
    expect(playsAllScenes(three, false)).toBe(false);
    const on = setPlayAllScenes(three, true);
    expect(playsAllScenes(on, false)).toBe(true);
    expect(playsAllScenes(on, true)).toBe(false);
    expect(playsAllScenes(setPlayAllScenes(scenesOf([4]), true), false)).toBe(false);
  });

  it('playAllScenesEnabled: cinza na edição de símbolo', () => {
    expect(playAllScenesEnabled(false)).toBe(true);
    expect(playAllScenesEnabled(true)).toBe(false);
  });
});

describe('os comandos do Control com o filme inteiro', () => {
  it('movieControlEnabled: habilita com 2+ quadros no filme', () => {
    expect(movieControlEnabled([1])).toBe(false);
    expect(movieControlEnabled([1, 1])).toBe(true);
    expect(movieControlEnabled([3, 5, 2])).toBe(true);
  });

  it('movieControlTarget: atravessa as cenas e para nas pontas do filme', () => {
    const l = [3, 5, 2];
    const t = (scene: number, frame: number, c: ControlCommand) => movieControlTarget(l, { scene, frame }, c);
    expect(t(0, 2, 'stepForward')).toEqual({ scene: 1, frame: 0 });
    expect(t(1, 4, 'stepForward')).toEqual({ scene: 2, frame: 0 });
    expect(t(2, 1, 'stepForward')).toBeNull();
    expect(t(2, 0, 'stepBackward')).toEqual({ scene: 1, frame: 4 });
    expect(t(1, 0, 'stepBackward')).toEqual({ scene: 0, frame: 2 });
    expect(t(0, 0, 'stepBackward')).toBeNull();
    expect(t(2, 1, 'rewind')).toEqual({ scene: 0, frame: 0 });
    expect(t(0, 0, 'rewind')).toBeNull();
    expect(t(0, 0, 'goToEnd')).toEqual({ scene: 2, frame: 1 });
    expect(t(2, 1, 'goToEnd')).toBeNull();
    // Menos de 2 quadros no filme: nada.
    expect(movieControlTarget([1], { scene: 0, frame: 0 }, 'stepForward')).toBeNull();
    // Cursor além do fim da cena conta como o último dela.
    expect(t(0, 8, 'stepForward')).toEqual({ scene: 1, frame: 0 });
  });
});

describe('beginMoviePlayback, playbackPosition e applyMovieControl', () => {
  it('beginMoviePlayback: do quadro do filme; filme de 1 quadro não toca', () => {
    const doc = setPlayAllScenes(scenesOf(L3), true);
    const lengths = sceneLengths(doc);
    const r = beginMoviePlayback(stateOf(doc, 1), lengths, 0, 50)!;
    expect(r.playback).toEqual({ from: 1, startedAt: 50, fps: doc.frameRate, count: 10, loop: false, lengths });
    expect(r.state.frame).toBe(1);
    expect(beginMoviePlayback(stateOf(scenesOf([1])), [1], 0, 0)).toBeNull();
    // Loop Playback do documento entra.
    const loop = beginMoviePlayback(stateOf({ ...doc, loopPlayback: true }, 0), lengths, 0, 0)!;
    expect(loop.playback.loop).toBe(true);
  });

  it('beginMoviePlayback: no último do filme começa no 1 da primeira cena e a cena atual fica no quadro dela', () => {
    const doc = setPlayAllScenes(scenesOf(L3), true);
    const lengths = sceneLengths(doc);
    const r = beginMoviePlayback(stateOf(doc, 1), lengths, 2, 0)!;
    expect(r.playback.from).toBe(0);
    expect(playbackPosition(r.playback, r.playback.from, 2)).toEqual({ scene: 0, frame: 0 });
    // A cena atual (a 3) não saiu do quadro dela: o chamador entra na cena 1.
    expect(r.state.frame).toBe(1);
    // No último quadro de uma cena do meio: segue para a próxima (não volta ao 1).
    const mid = beginMoviePlayback(stateOf(doc, 4), lengths, 1, 0)!;
    expect(mid.playback.from).toBe(7);
    expect(mid.state.frame).toBe(4);
    const first = beginMoviePlayback(stateOf(doc, 2), lengths, 0, 0)!;
    expect(first.playback.from).toBe(2);
  });

  it('beginMoviePlayback: solta a seleção do palco no documento, como o beginPlayback', () => {
    const doc = setPlayAllScenes(scenesOf(L3), true);
    const content = frameContentAt(doc, 0, 0)!;
    const part = partsAt(content.shape, [30, 30], 3, false)!;
    const selection = placeFrameSelection({ layer: 0, frame: 0 }, { lifted: lift(content.shape, part), groups: [] });
    const state = { ...stateOf(doc, 0), selection };
    const movie = beginMoviePlayback(state, sceneLengths(doc), 0, 0)!;
    const single = beginPlayback(stateOf(doc.timelines.length ? { ...doc, timelines: [doc.timelines[0]!] } : doc, 0), 0)!;
    expect(movie.state.selection).toBeNull();
    expect(movie.state.subselection).toBeNull();
    expect(movie.state.pen).toBeNull();
    expect(single.state.selection).toBeNull();
  });

  it('playbackPosition: sem lengths, a cena atual e o quadro; com lengths, o quadro do filme pelo relógio', () => {
    const doc = setPlayAllScenes(scenesOf(L3), true);
    const lengths = sceneLengths(doc);
    const m = beginMoviePlayback(stateOf(doc, 0), lengths, 0, 0)!.playback;
    // fps do documento (12 por omissão): um quadro a cada 1000 / fps ms.
    const step = 1000 / m.fps;
    const at = (n: number) => playbackPosition(m, playbackFrameAt(m, n * step).frame, 0);
    expect(at(0)).toEqual({ scene: 0, frame: 0 });
    expect(at(2)).toEqual({ scene: 0, frame: 2 });
    expect(at(3)).toEqual({ scene: 1, frame: 0 });
    expect(at(8)).toEqual({ scene: 2, frame: 0 });
    expect(at(99)).toEqual({ scene: 2, frame: 1 });
    // Uma cena só: o que veio (a cena e o quadro dados).
    const one = beginPlayback(stateOf(doc, 0), 0)!.playback;
    expect(playbackPosition(one, 2, 1)).toEqual({ scene: 1, frame: 2 });
  });

  it('applyMovieControl: mesma cena = applyControl; outra cena devolve left sem seleção nem células e o destino', () => {
    const doc = scenesOf(L3);
    const lengths = sceneLengths(doc);
    const here = applyMovieControl(stateOf(doc, 0), lengths, 0, 'stepForward')!;
    expect(here.kind).toBe('here');
    if (here.kind === 'here') expect(here.state).toEqual(applyControl(stateOf(doc, 0), 'stepForward'));
    const cells = stageSpanCells(doc.timelines[0]!, 0, 2);
    expect(cells).not.toBeNull();
    const across = applyMovieControl({ ...stateOf(doc, 2), cells }, lengths, 0, 'stepForward')!;
    expect(across.kind).toBe('scene');
    if (across.kind === 'scene') {
      expect(across.to).toEqual({ scene: 1, frame: 0 });
      expect(across.left.frame).toBe(2);
      expect(across.left.selection).toBeNull();
      expect(across.left.cells).toBeNull();
    }
    expect(applyMovieControl(stateOf(doc, 0), lengths, 0, 'rewind')).toBeNull();
    expect(applyMovieControl(stateOf(scenesOf([1])), [1], 0, 'stepForward')).toBeNull();
  });

  it('applyMovieControl: a seleção levantada é fundida no documento ao sair da cena', () => {
    const doc = scenesOf(L3);
    const content = frameContentAt(doc, 0, 0)!;
    const part = partsAt(content.shape, [30, 30], 3, false)!;
    const selection = placeFrameSelection({ layer: 0, frame: 0 }, { lifted: lift(content.shape, part), groups: [] });
    const r = applyMovieControl({ ...stateOf(doc, 2), selection }, sceneLengths(doc), 0, 'stepForward')!;
    expect(r.kind).toBe('scene');
    if (r.kind === 'scene') {
      expect(r.left.selection).toBeNull();
      expect(timelineFrameCount(r.left.doc.timelines[0]!)).toBe(3);
      // O desenho solto volta ao keyframe (nada se perde).
      expect(frameContentAt(r.left.doc, 0, 0)!.shape.edges.length).toBeGreaterThan(0);
    }
  });
});

describe('enterPlaybackScene', () => {
  it('quadro pedido, camada lembrada, seleção lembrada solta no documento', () => {
    const real = scenesOf(L3);
    const view = sceneView(real, 1);
    // Sem memória: quadro pedido (preso ao fim), camada 0, nada selecionado.
    const fresh = enterPlaybackScene(view, undefined, 2);
    expect(fresh.doc).toBe(view);
    expect(fresh.stage.frame).toBe(2);
    expect(fresh.stage.selection).toBeNull();
    expect(fresh.stage.cells).toBeNull();
    expect(enterPlaybackScene(view, undefined, 99).stage.frame).toBe(4);
    // Com memória: a camada vem dela; a seleção e as células não.
    const left = stateOf(view, 3);
    const memory: SceneMemory = rememberScene({ ...left, layers: singleLayer(0), cells: stageSpanCells(view.timelines[0]!, 0, 3) });
    const back = enterPlaybackScene(view, memory, 0);
    expect(back.stage.frame).toBe(0);
    expect(back.stage.layers.current).toBe(0);
    expect(back.stage.selection).toBeNull();
    expect(back.stage.cells).toBeNull();
    expect(back.stage.scope).toBeNull();
    // A seleção lembrada (levantada) é solta no documento.
    const content = frameContentAt(view, 0, 1)!;
    const part = partsAt(content.shape, [130, 30], 3, false)!;
    const selection = placeFrameSelection({ layer: 0, frame: 1 }, { lifted: lift(content.shape, part), groups: [] });
    const held = rememberScene({ ...stateOf(view, 1), selection });
    const entered = enterPlaybackScene(view, held, 4);
    expect(entered.stage.selection).toBeNull();
    expect(entered.stage.frame).toBe(4);
  });
});

describe('testSceneDocument', () => {
  const symbol: SymbolItem = {
    id: 'sym-1',
    name: 'Blink',
    symbolType: 'movieClip',
    timeline: { ...scenesOf([4]).timelines[0]!, name: 'Timeline do símbolo' },
  };

  it('só a cena atual; na edição de símbolo a Timeline do símbolo com o nome dele; símbolo inexistente cai na cena', () => {
    const doc = { ...scenesOf(L3, { width: 400, height: 300, frameRate: 24, backgroundColor: '#336699' }), library: [symbol] };
    const scene = testSceneDocument(doc, 1, null);
    expect(scene.name).toBe('Scene 2');
    expect(scene.doc.timelines).toHaveLength(1);
    expect(scene.doc.timelines[0]).toBe(doc.timelines[1]);
    expect(scene.doc.width).toBe(400);
    expect(scene.doc.frameRate).toBe(24);
    expect(scene.doc.backgroundColor).toBe('#336699');
    expect(scene.doc.library).toBe(doc.library);
    const inSymbol = testSceneDocument(doc, 1, 'sym-1');
    expect(inSymbol.name).toBe('Blink');
    expect(inSymbol.doc.timelines).toHaveLength(1);
    expect(inSymbol.doc.timelines[0]!.name).toBe('Blink');
    expect(timelineFrameCount(inSymbol.doc.timelines[0]!)).toBe(4);
    const lost = testSceneDocument(doc, 2, 'nao-existe');
    expect(lost.name).toBe('Scene 3');
    expect(lost.doc.timelines[0]).toBe(doc.timelines[2]);
    // Cena fora da lista: a primeira.
    expect(testSceneDocument(doc, 9, null).name).toBe('Scene 1');
  });

  it('Test Scene num documento de telas testa a tela atual sozinha, com o nome dela, sem as mães e sem as filhas', () => {
    const doc = switchScreen({ ...screensDocument(1), library: [symbol] }, 'screen-3');
    const frozen = JSON.stringify(doc);
    const test = testSceneDocument(doc, 0, null);
    expect(test.name).toBe('slide2');
    expect(test.doc.screens).toBeUndefined();
    expect(test.doc.timelines).toHaveLength(1);
    // A timeline da tela é a mesma referência quando já leva o nome dela; o resto do documento é o dele.
    expect(test.doc.timelines[0]).toBe(doc.timelines[0]);
    expect(test.doc.timelines[0]!.name).toBe('slide2');
    expect(test.doc.width).toBe(doc.width);
    expect(test.doc.frameRate).toBe(doc.frameRate);
    expect(test.doc.backgroundColor).toBe(doc.backgroundColor);
    expect(test.doc.library).toBe(doc.library);
    // Nem a mãe nem a filha entram no filme: só uma timeline, a da tela.
    const movie = buildSwfMovie(test.doc, { includeHiddenLayers: true, player: 10 });
    expect(movie.scenes).toEqual([{ name: 'slide2', start: 0 }]);
    // Outra tela atual: o nome dela; a tela com a timeline de outro nome ganha o nome da tela.
    const other = switchScreen(doc, 'screen-6');
    expect(testSceneDocument(other, 0, null).name).toBe('slide2b');
    const renamed = { ...doc, timelines: [{ ...doc.timelines[0]!, name: 'outro' }] };
    const named = testSceneDocument(renamed, 0, null);
    expect(named.name).toBe('slide2');
    expect(named.doc.timelines[0]!.name).toBe('slide2');
    expect(JSON.stringify(doc)).toBe(frozen);
  });

  it('na edição de um símbolo dentro de uma tela o Test Scene testa o símbolo', () => {
    const doc = { ...screensDocument(3), library: [symbol] };
    const test = testSceneDocument(doc, 0, 'sym-1');
    expect(test.name).toBe('Blink');
    expect(test.doc.screens).toBeUndefined();
    expect(test.doc.timelines).toHaveLength(1);
    expect(test.doc.timelines[0]!.name).toBe('Blink');
    expect(timelineFrameCount(test.doc.timelines[0]!)).toBe(4);
  });

  it('só a raiz: o Test Scene testa a raiz', () => {
    const full = screensDocument(1);
    const doc = { ...full, screens: { ...full.screens!, screens: [full.screens!.screens[0]!] } };
    const test = testSceneDocument(doc, 0, null);
    expect(test.name).toBe('presentation');
    expect(test.doc.screens).toBeUndefined();
    expect(test.doc.timelines).toEqual([doc.timelines[0]]);
  });

  it('o SWF do Test Scene tem só a cena atual (nome e quadros)', () => {
    const doc = scenesOf(L3);
    const { doc: one } = testSceneDocument(doc, 1, null);
    const movie = buildSwfMovie(one, { includeHiddenLayers: true, player: 10 });
    expect(movie.frames).toHaveLength(5);
    expect(movie.scenes).toEqual([{ name: 'Scene 2', start: 0 }]);
  });
});

describe('movieFrameSource', () => {
  it('o quadro k do filme é a Timeline da cena e o quadro local', () => {
    const doc = scenesOf(L3);
    const expected: [number, number][] = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [1, 3], [1, 4], [2, 0], [2, 1]];
    expected.forEach(([scene, frame], k) => {
      const src = movieFrameSource(doc, k);
      expect(src.timeline).toBe(doc.timelines[scene]);
      expect(src.frame).toBe(frame);
    });
    // Além do filme: o último quadro.
    expect(movieFrameSource(doc, 40).timeline).toBe(doc.timelines[2]);
    expect(movieFrameSource(doc, 40).frame).toBe(1);
  });
});

describe('o SVG da Scene 2 sai do mesmo ExportSource do PNG', () => {
  it('exportSvg só tem o desenho da cena pedida', () => {
    const doc = scenesOf(L3);
    const src = exportSource(doc, null, 2, 1);
    expect(src.timeline).toBe(doc.timelines[1]);
    const svg = exportSvg(src);
    // Só o desenho da Scene 2 (x 110..160): o mesmo SVG de um documento que só tem ela; os das outras cenas (10..60 e 210..260) não aparecem.
    expect(svg).toBe(exportSvg(exportSource({ ...doc, timelines: [doc.timelines[1]!] }, null, 2)));
    expect(svg).toContain('110');
    expect(svg).not.toContain('M10 ');
    expect(svg).not.toContain('M210 ');
  });
});

describe('tocar, navegar, testar e exportar não mudam o documento', () => {
  it('tocar, navegar, testar e exportar não mudam o documento: beginMoviePlayback sem seleção, movieFrameSource, testSceneDocument e buildSwfMovie devolvem/leem o mesmo objeto', () => {
    const doc = setPlayAllScenes(scenesOf(L3), true);
    const frozen = JSON.stringify(doc);
    const state = stateOf(doc, 1);
    const begun = beginMoviePlayback(state, sceneLengths(doc), 0, 0)!;
    // Sem seleção: o documento do estado é o mesmo objeto (nada foi fundido).
    expect(begun.state.doc).toBe(state.doc);
    movieFrameSource(doc, 4);
    testSceneDocument(doc, 1, null);
    buildSwfMovie(doc, { includeHiddenLayers: true, player: 10 });
    expect(JSON.stringify(doc)).toBe(frozen);
    // A trilha das cenas não é tocada.
    expect(initialTrack(doc, 0).ids).toEqual([0, 1, 2]);
  });
});
