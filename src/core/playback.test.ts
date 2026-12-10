import { describe, expect, it } from 'vitest';
import { createDocument, drawOnLayer, frameContentAt, keyframeAt, timelineFrameCount, type Doc, type Timeline } from './document';
import { enterScope } from './editInPlace';
import { buildFrameScene } from './frameScenario';
import { cellStageSelection, cellList, stageSpanCells, type CellSelection, type FramesStageState } from './frames';
import { singleLayer } from './layers';
import { parseDocument, serializeDocument } from './nfl';
import {
  applyControl,
  beginPlayback,
  controlEnabled,
  controlTarget,
  endPlayback,
  endScrub,
  followSelection,
  keepLoopPlayback,
  PLAYBACK_EFFECTS,
  elapsedFrames,
  playbackFrameAt,
  playbackStagePress,
  rulerPress,
  scrubTo,
  setLoopPlayback,
  startPlayback,
  type ControlCommand,
  type PlaybackGesture,
} from './playback';
import { lift, partsAt } from './selection';
import { placeFrameSelection } from './group';
import { rectangleShape } from './shape';
import type { ToolId } from './tools';
import { marqueeOnLayers } from './multiLayer';
import { followSelection as followMulti } from './playback';

/** A cena S10 do original: Layer 1 com keyframes em 1, 3, 5, 7 e 9 (dois quadros cada), Layer 2 (em cima) com um oval em 1-6. 2 fps. */
const S10 = [
  ['fps', 2],
  ['rect', [20, 100, 70, 150], '#ff0000', '#000000'],
  ['insertFrames', 1, 1],
  ['keyframe', 3],
  ['rect', [120, 100, 170, 150], '#ff8800', '#000000'],
  ['insertFrames', 1, 3],
  ['keyframe', 5],
  ['rect', [220, 100, 270, 150], '#ffff00', '#000000'],
  ['insertFrames', 1, 5],
  ['keyframe', 7],
  ['rect', [320, 100, 370, 150], '#00cc00', '#000000'],
  ['insertFrames', 1, 7],
  ['keyframe', 9],
  ['rect', [420, 100, 470, 150], '#0000ff', '#000000'],
  ['insertFrames', 1, 9],
  ['frame', 1],
  ['layer'],
  ['oval', [100, 250, 200, 330], '#9900cc', '#000000'],
  ['removeFrames', 7, 10],
  ['frame', 1],
];

function s10(): FramesStageState {
  const scene = buildFrameScene(S10);
  return { doc: scene.doc, selection: null, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: scene.frame, cells: null };
}
const tl = (s: FramesStageState): Timeline => s.doc.timelines[0]!;
/** Seleciona o oval (Layer 2, índice 0) no quadro `frame`, como o clique da Selection. */
function withOval(s: FramesStageState, frame = 0): FramesStageState {
  const content = frameContentAt(s.doc, 0, frame)!;
  const part = partsAt(content.shape, [150, 290], 3, false)!;
  const selection = placeFrameSelection({ layer: 0, frame }, { lifted: lift(content.shape, part), groups: [] });
  return { ...s, selection, layers: singleLayer(0), cells: stageSpanCells(tl(s), 0, frame), frame };
}
const oneFrame = (): FramesStageState => {
  const doc = drawOnLayer(createDocument(), 0, 0, rectangleShape({ left: 10, top: 10, right: 60, bottom: 60 }, { color: '#ff0000' }, null));
  return { doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 0, cells: null };
};

describe('startPlayback', () => {
  it('startPlayback: toca do cursor; no último quadro ou além começa do 1; linha do tempo de 1 quadro não toca; fps e loop do documento', () => {
    const t = tl(s10());
    expect(startPlayback(t, 0, 2, false, 100)).toEqual({ from: 0, startedAt: 100, fps: 2, count: 10, loop: false });
    expect(startPlayback(t, 4, 24, true, 0)).toEqual({ from: 4, startedAt: 0, fps: 24, count: 10, loop: true });
    // No último quadro e além dele (cursor de uma célula clicada depois do fim) começa do 1.
    expect(startPlayback(t, 9, 2, false, 0)?.from).toBe(0);
    expect(startPlayback(t, 15, 2, false, 0)?.from).toBe(0);
    expect(startPlayback(tl(oneFrame()), 0, 24, false, 0)).toBeNull();
    expect(controlEnabled(t)).toBe(true);
    expect(controlEnabled(tl(oneFrame()))).toBe(false);
  });
});

describe('playbackFrameAt', () => {
  it('playbackFrameAt: cada quadro, também o de partida, fica 1000/fps ms a 2, 12 e 24 fps; o loop volta ao 1 com o mesmo intervalo; um salto do relógio dá o quadro do tempo; antes do início é o de partida', () => {
    const t = tl(s10());
    for (const fps of [2, 12, 24]) {
      const p = startPlayback(t, 0, fps, false, 1000)!;
      const period = 1000 / fps;
      expect(playbackFrameAt(p, 1000)).toEqual({ frame: 0, done: false });
      expect(playbackFrameAt(p, 1000 + period - 0.5).frame).toBe(0);
      expect(playbackFrameAt(p, 1000 + period).frame).toBe(1);
      expect(playbackFrameAt(p, 1000 + 8 * period).frame).toBe(8);
      expect(playbackFrameAt(p, 1000 + 9 * period)).toEqual({ frame: 9, done: true });
      // Depois do fim fica no último.
      expect(playbackFrameAt(p, 1000 + 50 * period)).toEqual({ frame: 9, done: true });
    }
    // Antes do início: o de partida.
    expect(playbackFrameAt(startPlayback(t, 3, 2, false, 1000)!, 900).frame).toBe(3);
    // Do meio: o 5 (índice 4) dura 500 ms e o último é o 10.
    const mid = startPlayback(t, 4, 2, false, 0)!;
    expect(playbackFrameAt(mid, 500).frame).toBe(5);
    expect(playbackFrameAt(mid, 2500)).toEqual({ frame: 9, done: true });
    // Loop: depois do último vem o 1 com o mesmo intervalo, nunca done.
    const loop = startPlayback(t, 0, 2, true, 0)!;
    expect(playbackFrameAt(loop, 4500)).toEqual({ frame: 9, done: false });
    expect(playbackFrameAt(loop, 5000)).toEqual({ frame: 0, done: false });
    expect(playbackFrameAt(loop, 5500).frame).toBe(1);
    expect(playbackFrameAt(loop, 9500).frame).toBe(9);
    // Um salto do relógio (a tela parada) dá o quadro do tempo, não o seguinte.
    expect(playbackFrameAt(startPlayback(t, 0, 2, true, 0)!, 12000).frame).toBe(4);
    // O limite exato não se perde no arredondamento (3 fps: 1000/3).
    const third = startPlayback(t, 0, 3, false, 0)!;
    expect(playbackFrameAt(third, 1000).frame).toBe(3);
    expect(playbackFrameAt(third, 2000).frame).toBe(6);
  });
});

describe('controlTarget', () => {
  it('controlTarget: +1, −1, 1 e o último da linha do tempo; nada nos extremos; atual mais curta vai ao fim da linha do tempo; cursor além do fim; menos de 2 quadros nada; controlEnabled', () => {
    const t = tl(s10());
    const go = (cursor: number, c: ControlCommand) => controlTarget(t, cursor, c);
    expect(go(0, 'stepForward')).toBe(1);
    expect(go(8, 'stepForward')).toBe(9);
    expect(go(9, 'stepForward')).toBeNull();
    expect(go(0, 'stepBackward')).toBeNull();
    expect(go(9, 'stepBackward')).toBe(8);
    expect(go(5, 'rewind')).toBe(0);
    expect(go(0, 'rewind')).toBeNull();
    // Go To End vai ao fim da linha do tempo (10), também com a camada atual mais curta (a Layer 2 tem 6 quadros, n-end).
    expect(t.layers[0]!.keyframes.at(-1)!.start + t.layers[0]!.keyframes.at(-1)!.duration).toBe(6);
    expect(go(0, 'goToEnd')).toBe(9);
    expect(go(9, 'goToEnd')).toBeNull();
    // Cursor além do fim (célula clicada depois do fim): Step Forward nada; Step Backward vai a min(cursor − 1, último); Go To End vai ao último.
    expect(go(14, 'stepForward')).toBeNull();
    expect(go(14, 'stepBackward')).toBe(9);
    expect(go(10, 'stepBackward')).toBe(9);
    expect(go(14, 'goToEnd')).toBe(9);
    // 1 quadro: nada.
    const one = tl(oneFrame());
    for (const c of ['stepForward', 'stepBackward', 'rewind', 'goToEnd'] as const) expect(controlTarget(one, 0, c), c).toBeNull();
    expect(timelineFrameCount(one)).toBe(1);
  });
});

describe('beginPlayback e endPlayback', () => {
  it('beginPlayback e endPlayback: a seleção do palco é solta e não volta ao parar, as células ficam, Subselection e Pen terminam, para no quadro da tela; sem loop termina no último quadro da linha do tempo e fica', () => {
    const selected = withOval(s10());
    expect(selected.selection).not.toBeNull();
    const begun = beginPlayback(selected, 50)!;
    expect(begun.state.selection).toBeNull();
    expect(begun.state.subselection).toBeNull();
    expect(begun.state.pen).toBeNull();
    // As células (o trecho do oval) ficam.
    expect(cellList(tl(begun.state), begun.state.cells)).toEqual([0, 0, 6]);
    expect(begun.playback).toEqual({ from: 0, startedAt: 50, fps: 2, count: 10, loop: false });
    // Parar com o oval à vista (quadro 4): o oval NÃO volta a ficar selecionado (t-selstop); o cursor é o quadro da tela e as células ficam.
    const stopped = endPlayback(begun.state, 3);
    expect(stopped.selection).toBeNull();
    expect(stopped.frame).toBe(3);
    expect(cellList(tl(stopped), stopped.cells)).toEqual([0, 0, 6]);
    // Sem loop o fim é o último quadro da linha do tempo e fica nele.
    const end = endPlayback(begun.state, playbackFrameAt(begun.playback, 99999).frame);
    expect(end.frame).toBe(9);
    // 1 quadro: nada muda.
    expect(beginPlayback(oneFrame(), 0)).toBeNull();
    // O documento sem mudança de forma: a seleção só parada é devolvida igual ao documento original.
    expect(begun.state.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.length).toBe(selected.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.length);
    // O Loop Playback e o fps do documento entram no Playback.
    const loop = beginPlayback({ ...s10(), doc: setLoopPlayback({ ...s10().doc, frameRate: 12 }, true), frame: 4 }, 7)!;
    expect(loop.playback).toEqual({ from: 4, startedAt: 7, fps: 12, count: 10, loop: true });
    // Enter no último quadro: do 1, e o cursor já vai para o 1.
    const last = beginPlayback({ ...s10(), frame: 9 }, 0)!;
    expect(last.playback.from).toBe(0);
    expect(last.state.frame).toBe(0);
    expect(begun.state.frame).toBe(0);
  });
});

describe('Loop Playback', () => {
  it('Loop Playback: setLoopPlayback liga e desliga, documento novo desligado, keepLoopPlayback mantém o de agora depois do Desfazer', () => {
    const doc = createDocument();
    expect(doc.loopPlayback).toBeUndefined();
    const on = setLoopPlayback(doc, true);
    expect(on.loopPlayback).toBe(true);
    expect(setLoopPlayback(on, true)).toBe(on);
    expect(setLoopPlayback(doc, false)).toBe(doc);
    const off = setLoopPlayback(on, false);
    expect('loopPlayback' in off).toBe(false);
    // Nada de `loopPlayback: undefined` explícito.
    expect(Object.keys(off)).not.toContain('loopPlayback');
    // O Desfazer devolve um documento de antes: o Loop Playback é o de agora.
    const restored = createDocument();
    expect(keepLoopPlayback(on, restored).loopPlayback).toBe(true);
    expect(keepLoopPlayback(doc, setLoopPlayback(restored, true)).loopPlayback).toBeUndefined();
    expect(keepLoopPlayback(doc, restored)).toBe(restored);
    expect(keepLoopPlayback(on, on)).toBe(on);
    const roundTrip = parseDocument(serializeDocument(on), 'x');
    expect(roundTrip.ok && roundTrip.doc.loopPlayback).toBe(true);
  });
});

describe('applyControl', () => {
  it('applyControl: os quatro soltam a seleção do palco (mesmo com o objeto à vista); Step mantém as células, Rewind e Go To End as tiram; null nos extremos não muda nada', () => {
    // n-shape-fwd1: o oval segue no palco (mesmo trecho) mas deixa de estar selecionado; o trecho 1-6 fica.
    const sel = withOval(s10());
    const fwd = applyControl(sel, 'stepForward')!;
    expect(fwd.frame).toBe(1);
    expect(fwd.selection).toBeNull();
    expect(cellList(tl(fwd), fwd.cells)).toEqual([0, 0, 6]);
    expect(fwd.layers.current).toBe(0);
    const back = applyControl({ ...sel, frame: 3 }, 'stepBackward')!;
    expect(back.frame).toBe(2);
    expect(back.selection).toBeNull();
    expect(cellList(tl(back), back.cells)).toEqual([0, 0, 6]);
    for (const c of ['rewind', 'goToEnd'] as const) {
      const out = applyControl({ ...sel, frame: 4 }, c)!;
      expect(out.frame).toBe(c === 'rewind' ? 0 : 9);
      expect(out.selection).toBeNull();
      expect(out.cells).toBeNull();
    }
    // Extremos: null, nada muda.
    expect(applyControl(s10(), 'stepBackward')).toBeNull();
    expect(applyControl(s10(), 'rewind')).toBeNull();
    expect(applyControl({ ...s10(), frame: 9 }, 'stepForward')).toBeNull();
    expect(applyControl({ ...s10(), frame: 9 }, 'goToEnd')).toBeNull();
    expect(applyControl(oneFrame(), 'stepForward')).toBeNull();
    // Subselection e Pen terminam e nenhuma função devolve passo de Desfazer.
    const pen = { ...s10(), pen: {} as never, subselection: {} as never };
    const moved = applyControl(pen, 'stepForward')!;
    expect(moved.pen).toBeNull();
    expect(moved.subselection).toBeNull();
    // Não mutou o argumento.
    expect(sel.selection).not.toBeNull();
    expect(sel.frame).toBe(0);
  });
});

describe('régua', () => {
  it('rulerPress, scrubTo e endScrub: a marca agarra sem mudar nada, fora dela é o clique da régua limitado ao último; o arraste anda ao vivo até o último, mantém as células e a seleção do aperto aparece no mesmo keyframe; soltar noutro keyframe a solta', () => {
    const sel = withOval(s10());
    // Na marca: só agarra, nada muda; held é a seleção do palco.
    const press = rulerPress(sel, 0);
    expect(press.state).toBe(sel);
    expect(press.held).toBe(sel.selection);
    // Arrastar até o 5 (índice 4): o oval selecionado continua (mesmo keyframe), as células ficam.
    const at5 = scrubTo(sel, press.held, 4);
    expect(at5.frame).toBe(4);
    expect(at5.selection?.frame).toBe(4);
    expect(at5.selection?.lifted).toBe(sel.selection!.lifted);
    expect(cellList(tl(at5), at5.cells)).toEqual([0, 0, 6]);
    // No 9 (índice 8) a camada acaba (6 quadros): some; o 20 fica no último (10).
    const at9 = scrubTo(at5, press.held, 8);
    expect(at9.selection).toBeNull();
    expect(at9.frame).toBe(8);
    const at20 = scrubTo(at9, press.held, 19);
    expect(at20.frame).toBe(9);
    expect(at20.selection).toBeNull();
    expect(cellList(tl(at20), at20.cells)).toEqual([0, 0, 6]);
    // Mesmo quadro: o mesmo estado.
    expect(scrubTo(at20, press.held, 9)).toBe(at20);
    // Soltar no 3: a seleção do aperto volta (selecionada) e fica.
    const at3 = scrubTo(at20, press.held, 2);
    const up = endScrub(at3, press.held);
    expect(up.frame).toBe(2);
    expect(up.selection?.frame).toBe(2);
    // Soltar num quadro em que a seleção não está: é solta no documento e sai.
    const away = endScrub(scrubTo(sel, press.held, 8), press.held);
    expect(away.selection).toBeNull();
    // Sem seleção de aperto, soltar não muda nada.
    expect(endScrub(at20, null)).toBe(at20);
    // Fora da marca é o clique da régua: tira células e seleção, e limita ao último (click-7, click-20).
    const click7 = rulerPress(sel, 6);
    expect(click7.held).toBeNull();
    expect(click7.state.frame).toBe(6);
    expect(click7.state.selection).toBeNull();
    expect(click7.state.cells).toBeNull();
    expect(rulerPress(sel, 19).state.frame).toBe(9);
    // Subselection e Pen terminam na primeira mudança de quadro.
    const withPen = { ...sel, pen: {} as never };
    expect(scrubTo(withPen, sel.selection, 1).pen).toBeNull();
  });
});

describe('PLAYBACK_EFFECTS e playbackStagePress', () => {
  it('PLAYBACK_EFFECTS e playbackStagePress: o que para, o que para e age, o que continua e o que é ignorado; aviso para as ferramentas de desenho, Hand e Zoom agem', () => {
    const want: Record<PlaybackGesture, string> = {
      toggle: 'stop',
      escape: 'stop',
      control: 'stopThenAct',
      timeline: 'stopThenAct',
      history: 'stopThenAct',
      command: 'stopThenAct',
      document: 'stopThenAct',
      tool: 'continue',
      chrome: 'continue',
      stageCommand: 'ignore',
    };
    expect({ ...PLAYBACK_EFFECTS }).toEqual(want);
    for (const tool of ['rectangle', 'oval', 'line', 'pencil', 'brush', 'pen'] as ToolId[]) expect(playbackStagePress(tool), tool).toBe('notice');
    expect(playbackStagePress('hand')).toBe('allow');
    expect(playbackStagePress('zoom')).toBe('allow');
    for (const tool of ['selection', 'paintBucket', 'subselection', 'lasso', 'freeTransform', 'eraser', 'inkBottle', 'eyedropper', 'text'] as ToolId[]) {
      expect(playbackStagePress(tool), tool).toBe('ignore');
    }
  });
});

describe('Bordas', () => {
  it('Bordas: camadas de comprimentos diferentes tocam e vão até o fim da linha do tempo; edição no lugar (beginPlayback, endPlayback, applyControl); followSelection no mesmo keyframe e noutro', () => {
    // A Layer 2 acaba no 6 e a linha do tempo no 10: toca até o 10.
    const begun = beginPlayback(s10(), 0)!;
    expect(begun.playback.count).toBe(10);
    expect(playbackFrameAt(begun.playback, 4500)).toEqual({ frame: 9, done: true });
    expect(keyframeAt(tl(s10()).layers[0]!, 8)).toBeUndefined();

    // followSelection: mesmo keyframe segue; outro keyframe ou camada que acaba antes, não.
    const sel = withOval(s10());
    expect(followSelection(sel.doc, sel.selection, 3)?.frame).toBe(3);
    expect(followSelection(sel.doc, sel.selection, 6)).toBeNull();
    expect(followSelection(sel.doc, null, 3)).toBeNull();
    const onL1 = placeFrameSelection({ layer: 1, frame: 0 }, { lifted: lift(frameContentAt(sel.doc, 1, 0)!.shape, partsAt(frameContentAt(sel.doc, 1, 0)!.shape, [45, 125], 3, false)!), groups: [] });
    expect(followSelection(sel.doc, onL1, 1)?.frame).toBe(1);
    expect(followSelection(sel.doc, onL1, 2)).toBeNull();
    const unmarked = { ...sel.selection!, unmarked: true as const };
    expect(followSelection(sel.doc, unmarked, 2)?.unmarked).toBe(true);

    // Edição no lugar: o grupo do oval (Layer 2) no quadro 1.
    const grouped = buildFrameScene([...S10, ['selectrect', [90, 240, 210, 340]], ['group']]);
    const base: FramesStageState = { doc: grouped.doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 0, cells: null };
    const entered = enterScope(base.doc, null, { layer: 0, frame: 0 }, 0, null)!;
    const editing: FramesStageState = { ...base, doc: entered.doc, scope: entered.scope, selection: entered.selection };
    expect(editing.scope).not.toBeNull();
    const play = beginPlayback(editing, 0)!;
    expect(play.state.scope).toBeNull();
    // O grupo fica selecionado SEM destaque (ed-play-stop).
    expect(play.state.selection).not.toBeNull();
    expect(play.state.selection!.unmarked).toBe(true);
    expect(play.state.selection!.groups).toEqual([0]);
    // Parado no 3 (índice 2) o grupo continua selecionado sem destaque; no fim (10) não está mais lá.
    expect(endPlayback(play.state, 2).selection?.unmarked).toBe(true);
    expect(endPlayback(play.state, 2).selection?.frame).toBe(2);
    expect(endPlayback(play.state, 9).selection).toBeNull();
    // Step Forward sai da edição, vai ao 2 e deixa o grupo selecionado COM destaque e o trecho dele (1-6) selecionado na Timeline (ed-fwd).
    const fwd = applyControl(editing, 'stepForward')!;
    expect(fwd.scope).toBeNull();
    expect(fwd.frame).toBe(1);
    expect(fwd.selection).not.toBeNull();
    expect(fwd.selection!.unmarked).toBeUndefined();
    expect(fwd.selection!.frame).toBe(1);
    expect(cellList(tl(fwd), fwd.cells)).toEqual([0, 0, 6]);
    // Rewind e Go To End saem e seguem a regra geral (nada no palco, sem células).
    const end = applyControl(editing, 'goToEnd')!;
    expect(end.scope).toBeNull();
    expect(end.selection).toBeNull();
    expect(end.cells).toBeNull();
    expect(end.frame).toBe(9);
    // Step num extremo na edição no lugar: nada (não sai).
    expect(applyControl({ ...editing, frame: 9 }, 'stepForward')).toBeNull();
    // Arrastar a régua na edição no lugar: a primeira mudança de quadro sai sem nada selecionado.
    const scrub = scrubTo(editing, null, 3);
    expect(scrub.scope).toBeNull();
    expect(scrub.selection).toBeNull();
    expect(scrub.frame).toBe(3);
    // Não mutou o documento recebido: a edição segue de pé.
    expect(editing.scope).not.toBeNull();
    // Cena sem edição, célula selecionada: cellStageSelection continua valendo nos outros comandos.
    const cells: CellSelection | null = stageSpanCells(tl(s10()), 1, 2);
    expect(cellStageSelection(s10().doc, cells, 2, 1, false)).not.toBeNull();
    const doc: Doc = s10().doc;
    expect(doc.timelines).toHaveLength(1);
  });
});

const TWO_RECTS = [['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000']];
const twoLayerSelection = () => {
  const { doc } = buildFrameScene(TWO_RECTS);
  const sel = marqueeOnLayers(doc, 0, { left: 150, top: 50, right: 350, bottom: 280 }, null).selection!;
  return { doc, sel };
};

describe('seleção de várias camadas', () => {
  it('followSelection de várias camadas: só segue se o keyframe de cada camada com parte é o mesmo nos dois quadros', () => {
    const { doc, sel } = twoLayerSelection();
    // Uma linha do tempo de um quadro só: o keyframe não muda; o quadro 5 está além do fim das camadas.
    expect(followMulti(doc, sel, 0)).toEqual(sel);
    expect(followMulti(doc, sel, 5)).toBeNull();
  });
});
describe('o fps da reprodução em curso', () => {
  it('a reprodução em curso guarda o fps do Enter: mudar doc.frameRate não muda playbackFrameAt; a seguinte usa o novo', () => {
    let doc = createDocument();
    const layer = doc.timelines[0]!.layers[0]!;
    doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, duration: 24 }] }] }] };
    const playing = startPlayback(doc.timelines[0]!, 0, doc.frameRate, false, 0)!;
    const changed = { ...doc, frameRate: 6 };
    // Ritmo antigo: 24 fps (um quadro a cada ~41,7 ms), com o documento já em 6 fps.
    expect(changed.frameRate).toBe(6);
    expect(playbackFrameAt(playing, 500).frame).toBe(12);
    // A reprodução seguinte parte do fps novo.
    const next = startPlayback(changed.timelines[0]!, 0, changed.frameRate, false, 0)!;
    expect(playbackFrameAt(next, 500).frame).toBe(3);
  });
});

describe('elapsedFrames', () => {
  it('elapsedFrames: períodos de 1000/fps ms desde o começo, 0 antes dele, com o limite exato (3 fps: 1000 ms = 3)', () => {
    expect(elapsedFrames(100, 100, 24)).toBe(0);
    expect(elapsedFrames(100, 141, 24)).toBe(0);
    expect(elapsedFrames(100, 142, 24)).toBe(1);
    expect(elapsedFrames(0, 1000, 3)).toBe(3);
    expect(elapsedFrames(500, 100, 24)).toBe(0);
    // playbackFrameAt usa a mesma conta.
    const p = { from: 0, startedAt: 10, fps: 12, count: 100, loop: true };
    for (const now of [10, 50, 94, 95, 1000]) expect(playbackFrameAt(p, now).frame).toBe(elapsedFrames(10, now, 12) % 100);
  });
});
