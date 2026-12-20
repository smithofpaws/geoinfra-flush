// Copiar, colar, cortar e limpar quadros, Select All Frames, Reverse Frames, rótulos, habilitação dos menus e os planos. As regras vêm de
//;
import { describe, expect, it } from 'vitest';
import { FACTORY_CLASSIC, FACTORY_FRAME_SOUND, blankKeyframe, createDocument, createLayer, layerFrameCount, withFrameSound, withTweenPart, type Doc, type FrameElement, type FrameSound, type InstanceRef, type Keyframe, type Layer, type SymbolItem, type Timeline } from './document';
import {
  FRAME_CONTEXT_MENU,
  INERT_FRAME_MENU_ITEMS,
  clearFrames,
  contextPressCell,
  copyFrames,
  cutFrames,
  editFrameLabel,
  frameMenuEnabled,
  labelField,
  labelFromText,
  pasteFrames,
  planClipboardCommand,
  planFrameLabel,
  reverseFrames,
  selectAllFrames,
  setKeyframeLabel,
  synchronizeSymbols,
  type FramesClipboard,
} from './frameClipboard';
import { applyFrames, cellList, type CellSelection, type FramesStageState } from './frames';
import { emptyHistory, record, undo } from './history';
import { stepRecord } from './historyPanel';
import { singleLayer } from './layers';
import { buildSymbolScene } from './symbolScenario';
import { moveSelection, selectAll } from './selection';
import { ovalShape, rectangleShape, type Shape } from './shape';

const RED = { color: '#ff0000' };
const GREEN = { color: '#00ff00' };
const BLUE = { color: '#0000ff' };
const R = rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, null);
const O = ovalShape({ left: 350, top: 100, right: 450, bottom: 200 }, GREEN, null);
const B = rectangleShape({ left: 50, top: 300, right: 150, bottom: 350 }, BLUE, null);

/** Uma camada de teste: o id é o nome; `spec` = [duração, forma | null] de cada keyframe, em ordem. */
const layer = (name: string, spec: [number, Shape | null][], o: Partial<Layer> = {}): Layer => {
  let start = 0;
  const keyframes: Keyframe[] = spec.map(([duration, shape]) => {
    const k: Keyframe = { ...blankKeyframe(start, duration), ...(shape ? { shape } : {}) };
    start += duration;
    return k;
  });
  return { ...createLayer(1), id: name, name, keyframes, ...o };
};
const folder = (name: string, o: Partial<Layer> = {}): Layer => layer(name, [], { layerType: 'folder', ...o });
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
const docOf = (t: Timeline): Doc => ({ ...createDocument(), timelines: [t] });

const tag = (k: Keyframe): string => (k.shape === R ? 'R' : k.shape === O ? 'O' : k.shape === B ? 'B' : k.shape.edges.length === 0 && k.elements.length === 0 ? '_' : '?');
const showKeys = (keys: readonly Keyframe[]): string =>
  keys.map((k) => `${k.duration === 1 ? k.start + 1 : `${k.start + 1}-${k.start + k.duration}`}${tag(k)}${k.label ? `[${k.label.type[0]}:${k.label.name}]` : ''}`).join(' ');
/** A camada como o original a conta (quadros a partir de 1): "1-4R 5-9O 10-12B". */
const show = (l: Layer): string => showKeys(l.keyframes);

/** Seleção de células montada direto: [linha, primeiro, fim exclusivo, ...] (quadros a partir de 0). */
const rects = (t: Timeline, ...flat: number[]): CellSelection => {
  const rows: Record<string, { start: number; end: number }[]> = {};
  for (let i = 0; i < flat.length; i += 3) (rows[t.layers[flat[i]!]!.id] ??= []).push({ start: flat[i + 1]!, end: flat[i + 2]! });
  return { rows, anchor: null, origin: 'timeline' };
};
const must = <T>(v: T | null | undefined): T => {
  expect(v).not.toBeNull();
  expect(v).not.toBeUndefined();
  return v as T;
};

/** BC simplificada: Layer 2 (O 1-6, B 7-10) em cima, Layer 1 (R 1-4, O 5-9, B 10-12) embaixo. */
const bc = (): Timeline => tl(layer('Layer 2', [[6, O], [4, B]]), layer('Layer 1', [[4, R], [5, O], [3, B]]));
const pasted = (t: Timeline, cells: CellSelection, clipboard: FramesClipboard | null, cursor = 0, layers = singleLayer(t.layers.length - 1)) => {
  const out = must(pasteFrames(t, cells, cursor, layers, clipboard));
  expect(out.kind).toBe('pasted');
  return out.kind === 'pasted' ? out : (null as never);
};

describe('copyFrames', () => {
  it('copyFrames: uma linha por camada de cima para baixo, da primeira à última célula, o 1º quadro vira keyframe, além do fim continua o último trecho, só além do fim null, a seleção levantada entra fundida', () => {
    const t = bc();
    const c = must(copyFrames(t, rects(t, 0, 0, 3, 1, 3, 8)));
    // Layer 2 frames 1-3; Layer 1 frames 4-8: o quadro 4 (comum do R) vira keyframe.
    expect(c.rows.map(showKeys)).toEqual(['1-3O', '1R 2-5O']);
    // Do meio de um trecho: só o pedaço, como um keyframe.
    expect(copyFrames(t, rects(t, 1, 1, 3))!.rows.map(showKeys)).toEqual(['1-2R']);
    // Células além do fim continuam o último trecho (9-12 numa camada que acaba no 10: 2 quadros dela e 2 além).
    expect(copyFrames(t, rects(t, 0, 8, 12))!.rows.map(showKeys)).toEqual(['1-4B']);
    // Camada sem quadros: keyframe vazio.
    const empty = tl(layer('A', []));
    expect(copyFrames(empty, rects(empty, 0, 0, 3))).toBeNull();
    // Só além do fim, sem células ou só pasta: null (item desabilitado).
    expect(copyFrames(t, rects(t, 0, 10, 14))).toBeNull();
    expect(copyFrames(t, null)).toBeNull();
    const withFolder = tl(folder('F'), layer('A', [[3, R]], { parentId: 'F' }));
    expect(copyFrames(withFolder, rects(withFolder, 0, 0, 3))).toBeNull();
    // A cópia leva os mesmos objetos Shape (imutáveis) e não muda o documento.
    expect(c.rows[0]![0]!.shape).toBe(O);
    expect(show(t.layers[0]!)).toBe('1-6O 7-10B');

    // A seleção levantada entra fundida: o plano lê releaseForFrames e a cópia leva a forma movida.
    const doc = docOf(tl(layer('A', [[5, R]])));
    const lifted = moveSelection(selectAll(R), 40, 0);
    const state = stateOf(tl(layer('A', [[5, R]])), { doc, selection: { layer: 0, frame: 0, lifted }, cells: rects(tl(layer('A', [[5, R]])), 0, 0, 1) });
    const plan = must(planClipboardCommand(state, 'copyFrames', null));
    expect(plan.kind).toBe('step');
    if (plan.kind !== 'step') return;
    expect(plan.clipboard!.rows[0]![0]!.shape).not.toBe(R);
    expect(plan.clipboard!.rows[0]![0]!.shape.edges.length).toBeGreaterThan(0);
  });
});

describe('pasteFrames', () => {
  const clip = (t: Timeline, ...flat: number[]) => must(copyFrames(t, rects(t, ...flat)));

  it('pasteFrames com uma célula: a célula sai, a linha entra e os quadros comuns seguintes continuam o último keyframe colado; keyframe seguinte fica; além do fim estica o último trecho', () => {
    const t = bc();
    const row = clip(t, 1, 0, 5); // R 1-4 e O 5
    const at = (c: number, cursor = 0) => show(pasted(t, rects(t, 1, c, c + 1), row, cursor).result.timeline.layers[1]!);
    // Num quadro comum do último trecho: o B perde o quadro e o resto anda.
    expect(at(10)).toBe('1-4R 5-9O 10B 11-14R 15-16O');
    // Num keyframe (5): o trecho seguinte do O continua o último colado e o B fica.
    expect(at(4)).toBe('1-4R 5-8R 9-13O 14-16B');
    // Além do fim: o último trecho estica até antes da célula.
    expect(at(14)).toBe('1-4R 5-9O 10-14B 15-18R 19O');
    // Logo depois do fim: nada estica.
    expect(at(12)).toBe('1-4R 5-9O 10-12B 13-16R 17O');
    // Células iguais, cursor limitado à linha do tempo de antes, nada selecionado no palco.
    const cells = rects(t, 1, 4, 5);
    const out = pasted(t, cells, row, 40);
    expect(out.result.cells).toBe(cells);
    expect(out.result.frame).toBe(11);
    expect(out.result.stage).toBe('none');
    expect(out.layers).toEqual(singleLayer(1));
    // O resto do documento não muda (a camada de cima é a mesma).
    expect(out.result.timeline.layers[0]).toBe(t.layers[0]);
  });

  it('pasteFrames com várias células: saem as de dentro, o 1º comum que sobra vira keyframe com o próprio conteúdo, além do fim não conta, a camada cresce ou encolhe W − w', () => {
    const t = bc();
    const row = clip(t, 1, 0, 5);
    const at = (a: number, b: number) => pasted(t, rects(t, 1, a, b), row).result.timeline.layers[1]!;
    // Células 2-3: o R que sobra (4) vira keyframe com o próprio conteúdo (p2-3 do original).
    expect(show(at(1, 3))).toBe('1R 2-5R 6O 7R 8-12O 13-15B');
    // Sete células por cinco quadros: a camada vai a 10 (p2-8).
    expect(layerFrameCount(at(1, 8))).toBe(12 - 7 + 5);
    expect(show(at(1, 8))).toBe('1R 2-5R 6O 7O 8-10B');
    // Células que passam do fim: as de fora não contam (11-14 numa camada de 12 tira 11-12 e cola em 11-15).
    expect(show(at(10, 14))).toBe('1-4R 5-9O 10B 11-14R 15O');
    expect(layerFrameCount(at(10, 14))).toBe(15);
  });

  it('pasteFrames em bloco: linha i na i-ésima camada selecionada, linhas a mais em camadas novas logo abaixo da última (nome e cor dos contadores, vazio até a coluna, a última criada vira a atual), camadas a mais pela regra do keyframe vazio', () => {
    const t = bc();
    const two = must(copyFrames(t, rects(t, 0, 0, 3, 1, 0, 3)));
    // Duas linhas, duas camadas selecionadas: cada uma na sua.
    const both = pasted(t, rects(t, 0, 14, 15, 1, 14, 15), two);
    expect(both.result.timeline.layers.map(show)).toEqual(['1-6O 7-14B 15-17O', '1-4R 5-9O 10-14B 15-17R']);
    expect(both.result.timeline.layers).toHaveLength(2);
    // Mais linhas que camadas: a 2ª linha vai para uma camada nova logo abaixo da Layer 2 (a Layer 1 não recebe nada).
    const more = pasted(t, rects(t, 0, 14, 15), two);
    const layers = more.result.timeline.layers;
    expect(layers.map((l) => l.name)).toEqual(['Layer 2', 'Layer 3', 'Layer 1']);
    expect(layers[2]).toBe(t.layers[1]);
    expect(show(layers[1]!)).toBe('1-14_ 15-17R');
    expect(layers[1]!.outlineColor).not.toBe(layers[2]!.outlineColor);
    expect(more.layers).toEqual(singleLayer(1));
    expect(more.result.timeline.counters).toMatchObject({ layers: 3, created: 3 });
    // Coluna 0: sem keyframe vazio antes.
    expect(show(pasted(t, rects(t, 0, 0, 1), two).result.timeline.layers[1]!)).toBe('1-3R');
    // A linha seguinte sendo uma pasta: a nova fica acima dela, fora.
    const withFolder = tl(layer('A', [[6, O]]), folder('F'), layer('Inside', [[6, R]], { parentId: 'F' }));
    const rowA = must(copyFrames(withFolder, rects(withFolder, 0, 0, 2)));
    const two2 = { rows: [...rowA.rows, ...rowA.rows] };
    const out = pasted(withFolder, rects(withFolder, 0, 8, 9), two2, 0, singleLayer(0));
    expect(out.result.timeline.layers.map((l) => `${l.name}${l.parentId ? `<${l.parentId}` : ''}`)).toEqual(['A', 'Layer 3', 'F', 'Inside<F']);
    // Camadas a mais que linhas (1 linha de 5 quadros, 2 camadas): a de baixo vira keyframe vazio nas células e o trecho seguinte ganha W − w.
    const one = clip(t, 1, 0, 5);
    const v = pasted(t, rects(t, 0, 2, 3, 1, 2, 3), one).result.timeline;
    expect(show(v.layers[1]!)).toBe('1-2R 3_ 4-8R 9-13O 14-16B');
    // A de cima recebe a linha (célula 3 de uma camada: várias células no total).
    expect(show(v.layers[0]!)).toBe('1-2O 3-6R 7O 8-10O 11-14B');
    // Camada sem linha cuja primeira célula está além do fim: não muda.
    const beyond = pasted(t, rects(t, 0, 2, 3, 1, 14, 15), one).result.timeline;
    expect(beyond.layers[1]).toBe(t.layers[1]);
  });

  it('pasteFrames: sem células ou sem clipboard null, linha de pasta aberta ou fechada recusa, travada e escondida colam, células iguais e cursor limitado à linha do tempo de antes, cópia independente (keyframes novos a cada colagem)', () => {
    const t = bc();
    const row = must(copyFrames(t, rects(t, 1, 0, 5)));
    expect(pasteFrames(t, null, 0, singleLayer(1), row)).toBeNull();
    expect(pasteFrames(t, rects(t, 1, 3, 4), 0, singleLayer(1), null)).toBeNull();
    // Linha de pasta, aberta ou fechada, entre as selecionadas: o aviso.
    for (const expanded of [true, false]) {
      const f = tl(folder('F', { expanded }), layer('A', [[6, O]], { parentId: 'F' }));
      expect(pasteFrames(f, rects(f, 0, 2, 3), 0, singleLayer(0), row)).toEqual({ kind: 'folder' });
      expect(pasteFrames(f, rects(f, 0, 2, 3, 1, 2, 3), 0, singleLayer(0), row)).toEqual({ kind: 'folder' });
    }
    // Travada e escondida: cola igual.
    const lh = tl(layer('A', [[6, O]], { locked: true }), layer('B2', [[6, O]], { visible: false }));
    expect(show(pasted(lh, rects(lh, 0, 8, 9), row).result.timeline.layers[0]!)).toBe('1-8O 9-12R 13O');
    expect(pasted(lh, rects(lh, 1, 8, 9), row).result.timeline.layers[1]).not.toBe(lh.layers[1]);
    // Cada colagem usa keyframes novos: a segunda não divide objeto com a primeira nem com o clipboard.
    const a = pasted(t, rects(t, 1, 14, 15), row).result.timeline.layers[1]!;
    const b = pasted(t, rects(t, 1, 14, 15), row).result.timeline.layers[1]!;
    const [ka, kb] = [a.keyframes.at(-2)!, b.keyframes.at(-2)!];
    expect(ka).not.toBe(kb);
    expect(ka).not.toBe(row.rows[0]![0]);
    expect(ka.elements).not.toBe(kb.elements);
    expect(ka.shape).toBe(kb.shape);
  });
});

describe('cutFrames', () => {
  it('cutFrames: copia e deixa um keyframe vazio do mesmo tamanho, o que sobra vira keyframe, a camada não encurta; só além do fim null e o clipboard não muda; o Paste seguinte cola o cortado', () => {
    const t = bc();
    const cut = must(cutFrames(t, rects(t, 1, 4, 7), 4));
    expect(show(cut.result.timeline.layers[1]!)).toBe('1-4R 5-7_ 8-9O 10-12B');
    expect(layerFrameCount(cut.result.timeline.layers[1]!)).toBe(12);
    expect(cut.clipboard.rows.map(showKeys)).toEqual(['1-3O']);
    expect(cut.result.stage).toBe('none');
    expect(cut.result.cells).toEqual(rects(t, 1, 4, 7));
    // Só células além do fim: nada, e o clipboard de antes fica com quem chama.
    expect(cutFrames(t, rects(t, 1, 12, 15), 12)).toBeNull();
    expect(cutFrames(t, null, 0)).toBeNull();
    // O Paste seguinte cola o cortado.
    const next = pasted(cut.result.timeline, rects(cut.result.timeline, 1, 19, 20), cut.clipboard).result.timeline.layers[1]!;
    expect(show(next)).toBe('1-4R 5-7_ 8-9O 10-19B 20-22O');
    // Camada inteira e o último trecho: um keyframe vazio, a camada continua do mesmo tamanho.
    expect(show(must(cutFrames(t, rects(t, 1, 0, 12), 0)).result.timeline.layers[1]!)).toBe('1-12_');
    expect(show(must(cutFrames(t, rects(t, 0, 6, 10), 0)).result.timeline.layers[0]!)).toBe('1-6O 7-10_');
  });
});

describe('clearFrames e selectAllFrames', () => {
  it('clearFrames: um keyframe vazio por faixa contígua de dentro, atravessando keyframes, o 1º comum depois vira keyframe, a camada mantém o tamanho; só além do fim ou sem células null', () => {
    const t = bc();
    const at = (a: number, b: number) => show(must(clearFrames(t, rects(t, 1, a, b), 0)).timeline.layers[1]!);
    expect(at(2, 6)).toBe('1-2R 3-6_ 7-9O 10-12B');
    expect(at(4, 5)).toBe('1-4R 5_ 6-9O 10-12B');
    expect(at(2, 3)).toBe('1-2R 3_ 4R 5-9O 10-12B');
    expect(at(11, 12)).toBe('1-4R 5-9O 10-11B 12_');
    expect(at(9, 12)).toBe('1-4R 5-9O 10-12_');
    expect(at(0, 12)).toBe('1-12_');
    // Faixa que passa do fim: só as de dentro.
    expect(at(10, 15)).toBe('1-4R 5-9O 10B 11-12_');
    // Duas faixas soltas: um keyframe vazio em cada.
    const two = { rows: { 'Layer 1': [{ start: 0, end: 1 }, { start: 6, end: 8 }] }, anchor: null, origin: 'timeline' as const };
    expect(show(must(clearFrames(t, two, 0)).timeline.layers[1]!)).toBe('1_ 2-4R 5-6O 7-8_ 9O 10-12B');
    // Várias camadas: cada uma por si; células, cursor e o resto não mudam.
    const block = must(clearFrames(t, rects(t, 0, 2, 4, 1, 2, 4), 3));
    expect(block.timeline.layers.map(show)).toEqual(['1-2O 3-4_ 5-6O 7-10B', '1-2R 3-4_ 5-9O 10-12B']);
    expect(block.cells).toEqual(rects(t, 0, 2, 4, 1, 2, 4));
    expect(block.frame).toBe(3);
    expect(block.stage).toBe('none');
    // Só além do fim ou sem células: nada.
    expect(clearFrames(t, rects(t, 1, 12, 14), 0)).toBeNull();
    expect(clearFrames(t, null, 0)).toBeNull();
  });

  it('selectAllFrames: 0 até o fim da linha do tempo em todas as linhas, também além do fim das curtas, cursor e camada atual iguais, âncora null', () => {
    const t = tl(folder('F'), layer('Layer 2', [[10, O]], { parentId: 'F' }), layer('Layer 1', [[12, R]]));
    const layers = singleLayer(2);
    const pick = selectAllFrames(t, layers, 5);
    expect(cellList(t, pick.cells)).toEqual([0, 0, 12, 1, 0, 12, 2, 0, 12]);
    expect(pick.cells!.anchor).toBeNull();
    expect(pick.layers).toBe(layers);
    expect(pick.frame).toBe(5);
    expect(selectAllFrames(tl(layer('A', [])), layers, 0).cells).toBeNull();
  });
});

describe('reverseFrames', () => {
  it('reverseFrames: trechos tocados inteiros em ordem inversa com duração, conteúdo e rótulo, keyframe vazio como os outros, além do fim não conta, cada camada por si, duas vezes volta; um trecho por camada null', () => {
    const t = bc();
    const at = (...flat: number[]) => must(reverseFrames(t, rects(t, ...flat), 0)).timeline;
    expect(show(at(1, 0, 12).layers[1]!)).toBe('1-3B 4-8O 9-12R');
    expect(show(at(1, 1, 10).layers[1]!)).toBe('1-3B 4-8O 9-12R');
    expect(show(at(1, 0, 9).layers[1]!)).toBe('1-5O 6-9R 10-12B');
    expect(show(at(1, 2, 7).layers[1]!)).toBe('1-5O 6-9R 10-12B');
    // Passa do fim (9-14): só O e B.
    expect(show(at(1, 8, 14).layers[1]!)).toBe('1-4R 5-7B 8-12O');
    // Cada camada por si, as duas de uma vez.
    const both = at(0, 0, 10, 1, 0, 12);
    expect(both.layers.map(show)).toEqual(['1-4B 5-10O', '1-3B 4-8O 9-12R']);
    // Duas vezes voltam ao original (toEqual: as durações e os conteúdos).
    const twice = must(reverseFrames(both, rects(both, 0, 0, 10, 1, 0, 12), 0)).timeline;
    expect(twice.layers).toEqual(t.layers);
    // Keyframe vazio inverte como os outros.
    const blank = tl(layer('A', [[2, O], [3, null], [5, R]]));
    expect(show(must(reverseFrames(blank, rects(blank, 0, 0, 10), 0)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9-10O');
    // Um trecho só (dentro de um trecho, ou uma célula): null; sem células: null.
    expect(reverseFrames(t, rects(t, 1, 0, 4), 0)).toBeNull();
    expect(reverseFrames(t, rects(t, 1, 4, 5), 0)).toBeNull();
    expect(reverseFrames(t, rects(t, 1, 10, 14), 0)).toBeNull();
    expect(reverseFrames(t, null, 0)).toBeNull();
    // Camada com um trecho tocado não muda (a de cima), a outra sim.
    const mix = must(reverseFrames(t, rects(t, 0, 0, 3, 1, 0, 12), 0)).timeline;
    expect(mix.layers[0]).toBe(t.layers[0]);
    const r = must(reverseFrames(t, rects(t, 1, 0, 12), 7));
    expect(r.stage).toBe('none');
    expect(r.frame).toBe(7);
  });
});

describe('rótulos', () => {
  const labeled = (): Timeline => {
    let t = bc();
    t = setKeyframeLabel(t, 1, 0, { name: 'alpha', type: 'name' });
    t = setKeyframeLabel(t, 1, 4, { name: 'beta', type: 'comment' });
    t = setKeyframeLabel(t, 0, 6, { name: 'delta', type: 'anchor' });
    return t;
  };

  it('labelField e editFrameLabel: o rótulo é do keyframe (qualquer célula do trecho), Comment com //, // digitado vira Comment, vazio apaga, repetido aceito, Type sem rótulo desabilitado, faixa de dois keyframes não grava, o mesmo rótulo não grava', () => {
    const t = labeled();
    expect(show(t.layers[1]!)).toBe('1-4R[n:alpha] 5-9O[c:beta] 10-12B');
    // Qualquer célula do trecho mostra o rótulo do keyframe.
    expect(labelField(t, rects(t, 1, 2, 3))).toEqual({ text: 'alpha', type: 'name', keyframes: 1, typeEnabled: true });
    expect(labelField(t, rects(t, 1, 5, 7))).toEqual({ text: '//beta', type: 'comment', keyframes: 1, typeEnabled: true });
    expect(labelField(t, rects(t, 0, 6, 7))).toMatchObject({ text: 'delta', type: 'anchor' });
    // Sem rótulo: Name vazio e o Type desabilitado.
    expect(labelField(t, rects(t, 1, 10, 11))).toEqual({ text: '', type: 'name', keyframes: 1, typeEnabled: false });
    // Faixa que toca dois keyframes: o rótulo comum ou vazio; não edita.
    expect(labelField(t, rects(t, 1, 2, 7))).toEqual({ text: '', type: 'name', keyframes: 2, typeEnabled: false });
    // Célula de pasta: o campo desabilita (0 keyframes); além do fim: sem a seção.
    const f = tl(folder('F'), layer('A', [[6, O]], { parentId: 'F' }));
    expect(labelField(f, rects(f, 0, 0, 3))).toMatchObject({ keyframes: 0, typeEnabled: false });
    expect(labelField(t, rects(t, 1, 14, 15))).toBeNull();
    expect(labelField(t, null)).toBeNull();

    const edit = (cells: CellSelection, e: Parameters<typeof editFrameLabel>[3]) => editFrameLabel(t, cells, 6, e);
    const labels = (r: { timeline: Timeline } | null) => (r ? r.timeline.layers[1]!.keyframes.map((k) => (k.label ? `${k.label.type}:${k.label.name}` : '-')) : null);
    // Name novo num quadro comum: vai para o keyframe; stage 'keep', células e cursor iguais.
    const named = must(edit(rects(t, 1, 2, 3), { kind: 'text', text: 'omega' }));
    expect(labels(named)).toEqual(['name:omega', 'comment:beta', '-']);
    expect(named.stage).toBe('keep');
    expect(named.frame).toBe(6);
    expect(named.cells).toEqual(rects(t, 1, 2, 3));
    // "//x" vira Comment; sem "//" um Comment vira Name; vazio ou "//" apagam.
    expect(labels(edit(rects(t, 1, 0, 1), { kind: 'text', text: '//nota' }))).toEqual(['comment:nota', 'comment:beta', '-']);
    expect(labels(edit(rects(t, 1, 4, 5), { kind: 'text', text: 'beta2' }))).toEqual(['name:alpha', 'name:beta2', '-']);
    expect(labels(edit(rects(t, 1, 4, 5), { kind: 'text', text: '' }))).toEqual(['name:alpha', '-', '-']);
    expect(labels(edit(rects(t, 1, 4, 5), { kind: 'text', text: '//' }))).toEqual(['name:alpha', '-', '-']);
    // Repetido (noutro keyframe ou camada): aceito.
    expect(labels(edit(rects(t, 1, 10, 11), { kind: 'text', text: 'alpha' }))).toEqual(['name:alpha', 'comment:beta', 'name:alpha']);
    // Type: só com rótulo; o mesmo Type não grava.
    expect(labels(edit(rects(t, 1, 0, 1), { kind: 'type', type: 'anchor' }))).toEqual(['anchor:alpha', 'comment:beta', '-']);
    expect(edit(rects(t, 1, 10, 11), { kind: 'type', type: 'anchor' })).toBeNull();
    expect(edit(rects(t, 1, 0, 1), { kind: 'type', type: 'name' })).toBeNull();
    // O mesmo texto de antes não grava.
    expect(edit(rects(t, 1, 0, 1), { kind: 'text', text: 'alpha' })).toBeNull();
    expect(edit(rects(t, 1, 10, 11), { kind: 'text', text: '' })).toBeNull();
    // Faixa de dois keyframes e célula de pasta: nada.
    expect(edit(rects(t, 1, 2, 7), { kind: 'text', text: 'x' })).toBeNull();
    expect(edit(rects(t, 1, 2, 7), { kind: 'type', type: 'anchor' })).toBeNull();
    expect(editFrameLabel(f, rects(f, 0, 0, 3), 0, { kind: 'text', text: 'x' })).toBeNull();
    // Nunca `label: undefined`: o keyframe sem rótulo não tem a chave.
    expect(Object.keys(named.timeline.layers[1]!.keyframes[2]!)).not.toContain('label');
    expect(Object.keys(must(edit(rects(t, 1, 4, 5), { kind: 'text', text: '' })).timeline.layers[1]!.keyframes[1]!)).not.toContain('label');
    // labelFromText.
    expect(labelFromText('//x', 'name')).toEqual({ name: 'x', type: 'comment' });
    expect(labelFromText('x', 'comment')).toEqual({ name: 'x', type: 'name' });
    expect(labelFromText('x', 'anchor')).toEqual({ name: 'x', type: 'anchor' });
    expect(labelFromText('', 'name')).toBeNull();
    expect(labelFromText('//', 'comment')).toBeNull();
  });

  it('rótulo com os comandos: colar leva (duas vezes na camada), o vazio de Cut e Clear não tem, o que sobra leva só se o keyframe original saiu, colar numa célula sobre keyframe rotulado apaga, Reverse leva cada um', () => {
    const t = labeled();
    const l1 = (tt: Timeline) => show(tt.layers[1]!);
    // Colar leva o rótulo: o keyframe aparece duas vezes.
    const row = must(copyFrames(t, rects(t, 1, 0, 5)));
    expect(row.rows.map(showKeys)).toEqual(['1-4R[n:alpha] 5O[c:beta]']);
    expect(l1(pasted(t, rects(t, 1, 14, 15), row).result.timeline)).toBe('1-4R[n:alpha] 5-9O[c:beta] 10-14B 15-18R[n:alpha] 19O[c:beta]');
    // Copiar do meio de um trecho rotulado: a cópia leva o rótulo (o pedaço é o único daquele keyframe no clipboard).
    expect(copyFrames(t, rects(t, 1, 2, 4))!.rows.map(showKeys)).toEqual(['1-2R[n:alpha]']);
    // Cortar o trecho do keyframe inteiro: o vazio não tem rótulo; colado depois o keyframe volta com ele.
    const cut = must(cutFrames(t, rects(t, 1, 4, 9), 4));
    expect(l1(cut.result.timeline)).toBe('1-4R[n:alpha] 5-9_ 10-12B');
    expect(l1(pasted(cut.result.timeline, rects(cut.result.timeline, 1, 19, 20), cut.clipboard).result.timeline)).toBe('1-4R[n:alpha] 5-9_ 10-19B 20-24O[c:beta]');
    // Limpar o keyframe sozinho (5): o que sobra do trecho leva o rótulo, porque o original saiu (clear5).
    expect(l1(must(clearFrames(t, rects(t, 1, 4, 5), 0)).timeline)).toBe('1-4R[n:alpha] 5_ 6-9O[c:beta] 10-12B');
    // Limpar de 3 a 6: o R fica com o rótulo (o original ficou) e o O criado vem sem... mas o O original saiu: leva o dele (clear3-6).
    expect(l1(must(clearFrames(t, rects(t, 1, 2, 6), 0)).timeline)).toBe('1-2R[n:alpha] 3-6_ 7-9O[c:beta] 10-12B');
    // Limpar só um quadro comum do meio de um trecho: o original fica com o rótulo e o novo vem sem (clear3).
    expect(l1(must(clearFrames(t, rects(t, 1, 2, 3), 0)).timeline)).toBe('1-2R[n:alpha] 3_ 4R 5-9O[c:beta] 10-12B');
    expect(l1(must(clearFrames(t, rects(t, 1, 6, 7), 0)).timeline)).toBe('1-4R[n:alpha] 5-6O[c:beta] 7_ 8-9O 10-12B');
    // Colar numa célula só sobre keyframe rotulado: o rótulo some com o keyframe.
    const plain = must(copyFrames(bc(), rects(bc(), 1, 9, 10)));
    expect(l1(pasted(t, rects(t, 1, 4, 5), plain).result.timeline)).not.toContain('beta');
    // Várias células que tiram o keyframe: o rótulo some (o do que sobra anda só se o original saiu: cut1-2).
    expect(l1(must(cutFrames(t, rects(t, 1, 0, 2), 0)).result.timeline)).toBe('1-2_ 3-4R[n:alpha] 5-9O[c:beta] 10-12B');
    // Reverse leva cada rótulo com o seu keyframe (rev1-10).
    expect(l1(must(reverseFrames(t, rects(t, 1, 0, 12), 0)).timeline)).toBe('1-3B 4-8O[c:beta] 9-12R[n:alpha]');
  });
});

/** O estado do App, para os planos. */
function stateOf(t: Timeline, o: Partial<FramesStageState> = {}): FramesStageState {
  return {
    doc: docOf(t),
    selection: null,
    subselection: null,
    pen: null,
    scope: null,
    layers: singleLayer(t.layers.length - 1),
    parked: [],
    frame: 0,
    cells: null,
    ...o,
  };
}

describe('menus e planos', () => {
  it('frameMenuEnabled: sem seleção, quadro comum, keyframe, além do fim, faixa e bloco, com e sem clipboard, pasta; Motion, Create Motion Tween e Actions nunca', () => {
    const t = bc();
    const always = ['Insert Frame', 'Insert Keyframe', 'Insert Blank Keyframe', 'Convert to Keyframes', 'Convert to Blank Keyframes', 'Select All Frames'];
    const on = (cells: CellSelection | null, clip: boolean) => [...frameMenuEnabled(t, cells, clip)].sort();
    const set = (...items: string[]) => [...always, ...items].sort();
    const common = ['Remove Frames', 'Cut Frames', 'Copy Frames', 'Clear Frames', 'Create Shape Tween', 'Create Classic Tween'];
    expect(on(null, true)).toEqual(set('Remove Frames'));
    expect(on(rects(t, 1, 2, 3), true)).toEqual(set(...common, 'Paste Frames'));
    expect(on(rects(t, 1, 2, 3), false)).toEqual(set(...common));
    expect(on(rects(t, 1, 4, 5), false)).toEqual(set(...common, 'Clear Keyframe'));
    expect(on(rects(t, 1, 14, 15), true)).toEqual(set('Paste Frames'));
    expect(on(rects(t, 1, 14, 15), false)).toEqual(set());
    expect(on(rects(t, 1, 0, 10), false)).toEqual(set(...common, 'Clear Keyframe', 'Reverse Frames', 'Synchronize Symbols'));
    expect(on(rects(t, 0, 0, 10, 1, 0, 10), true)).toContain('Reverse Frames');
    // Um trecho só (1-4) e uma célula: Reverse desabilitado.
    expect(on(rects(t, 1, 0, 4), true)).not.toContain('Reverse Frames');
    // Pasta: Cut, Copy e Clear não (só pasta); Paste e Remove sim.
    const f = tl(folder('F'), layer('A', [[6, O]], { parentId: 'F' }));
    const onF = [...frameMenuEnabled(f, rects(f, 0, 0, 3), true)];
    expect(onF).toContain('Paste Frames');
    expect(onF).not.toContain('Copy Frames');
    // Nunca.
    for (const cells of [null, rects(t, 1, 2, 3), rects(t, 1, 0, 12)]) {
      for (const item of ['Create Motion Tween', 'Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...', 'Actions']) expect(on(cells, true)).not.toContain(item);
    }
    // O menu da célula na ordem do original, com separadores, e os inertes são só os que o original habilita e o Flush ainda não faz.
    expect(FRAME_CONTEXT_MENU.filter((x) => x !== 'separator')).toHaveLength(22);
    expect(FRAME_CONTEXT_MENU[0]).toBe('Create Motion Tween');
    expect(FRAME_CONTEXT_MENU.at(-1)).toBe('Actions');
    expect([...INERT_FRAME_MENU_ITEMS].sort()).toEqual([]);
    // Botão direito: dentro da seleção mantém tudo; fora seleciona só a célula.
    const range = rects(t, 1, 0, 10);
    expect(contextPressCell(t, range, singleLayer(1), { layer: 1, frame: 4 })).toBeNull();
    const out = must(contextPressCell(t, range, singleLayer(1), { layer: 1, frame: 11 }));
    expect(cellList(t, out.cells)).toEqual([1, 11, 12]);
    expect(out.frame).toBe(11);
  });

  it('planClipboardCommand e planFrameLabel: Copy grava sem mudar e mantém a seleção do palco, Paste/Cut/Clear/Reverse/Frame Property gravam, null e pasta não gravam nem soltam; o Desfazer devolve quadros, camadas, células e cursor e o clipboard fica', () => {
    const t = bc();
    const cells = rects(t, 1, 0, 5);
    const state = stateOf(t, { cells, frame: 2 });
    // Copy: o próprio estado, a mesma lista, stage 'keep', clipboard novo.
    const copy = must(planClipboardCommand(state, 'copyFrames', null));
    expect(copy).toMatchObject({ kind: 'step', action: 'frames.copy', released: state });
    if (copy.kind !== 'step') return;
    expect(copy.result.timeline).toBe(t);
    expect(copy.result.stage).toBe('keep');
    expect(copy.clipboard!.rows).toHaveLength(1);
    const after = applyFrames(copy.released, copy.result, copy.layers);
    expect(after.doc.timelines[0]).toBe(t);
    expect(after.cells).toBe(cells);
    // Sem células: nada (sem passo, sem soltar).
    expect(planClipboardCommand(stateOf(t), 'copyFrames', null)).toBeNull();
    expect(planClipboardCommand(stateOf(t), 'pasteFrames', copy.clipboard)).toBeNull();
    expect(planClipboardCommand(stateOf(t, { cells }), 'pasteFrames', null)).toBeNull();
    // Cada comando com o nome do History do original.
    const names: [string, ReturnType<typeof planClipboardCommand>][] = [
      ['Cut Frames', planClipboardCommand(state, 'cutFrames', null)],
      ['Paste Frames', planClipboardCommand(stateOf(t, { cells: rects(t, 1, 14, 15) }), 'pasteFrames', copy.clipboard)],
      ['Clear Frames', planClipboardCommand(state, 'clearFrames', copy.clipboard)],
      ['Reverse Frames', planClipboardCommand(stateOf(t, { cells: rects(t, 1, 0, 12) }), 'reverseFrames', null)],
    ];
    for (const [name, plan] of names) {
      expect(plan, name).toMatchObject({ kind: 'step' });
      expect(plan?.kind === 'step' && stepRecord(plan.action).name, name).toBe(name);
    }
    // Cut guarda o clipboard novo; Clear e Reverse guardam o de antes.
    const cut = names[0]![1]!;
    expect(cut.kind === 'step' && cut.clipboard).not.toBe(copy.clipboard);
    const clear = names[2]![1]!;
    expect(clear.kind === 'step' && clear.clipboard).toBe(copy.clipboard);
    // Paste numa linha de pasta: o aviso, nada gravado.
    const f = tl(folder('F'), layer('A', [[6, O]], { parentId: 'F' }));
    expect(planClipboardCommand(stateOf(f, { cells: rects(f, 0, 0, 1) }), 'pasteFrames', copy.clipboard)).toEqual({ kind: 'folder' });
    // Reverse com o item desabilitado (um trecho só): null.
    expect(planClipboardCommand(stateOf(t, { cells: rects(t, 1, 0, 4) }), 'reverseFrames', null)).toBeNull();
    // Paste que cria camada: a seleção de linhas é a da nova.
    const two: FramesClipboard = { rows: [...copy.clipboard!.rows, ...copy.clipboard!.rows] };
    const made = must(planClipboardCommand(stateOf(t, { cells: rects(t, 1, 14, 15), frame: 3 }), 'pasteFrames', two));
    expect(made.kind === 'step' && made.layers).toEqual(singleLayer(2));
    // O Desfazer devolve quadros, camadas, células e cursor de antes; o clipboard (do programa) não faz parte do histórico.
    if (made.kind !== 'step') return;
    const before = stateOf(t, { cells: rects(t, 1, 14, 15), frame: 3 });
    let h = emptyHistory<FramesStageState>();
    h = record(h, before, stepRecord(made.action));
    const done = applyFrames(made.released, made.result, made.layers);
    expect(done.doc.timelines[0]!.layers).toHaveLength(3);
    const undone = undo(h, done)!;
    expect(undone.present.doc.timelines[0]).toBe(t);
    expect(undone.present.cells).toEqual(before.cells);
    expect(undone.present.frame).toBe(3);

    // Frame Property: um passo do rótulo, stage 'keep'; sem mudança, null.
    const labelState = stateOf(t, { cells: rects(t, 1, 0, 1) });
    const label = must(planFrameLabel(labelState, { kind: 'text', text: 'oi' }));
    expect(stepRecord(label.action).name).toBe('Frame Property');
    expect(label.released).toBe(labelState);
    expect(label.result.stage).toBe('keep');
    expect(planFrameLabel(labelState, { kind: 'type', type: 'anchor' })).toBeNull();
  });
});

describe('Paste e ciclos de símbolos', () => {
  // Symbol 1 (oval), Symbol 2 (contém uma instância de Symbol 1) e Symbol 3 (retângulo, sem relação); a cena fica só com a instância de Symbol 2.
  const scene = buildSymbolScene([
    ['oval', [60, 60, 180, 150], '#ff0000', '#000000'], ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'],
    ['symbol', 'graphic', '', 'top left'], ['deselect'],
    ['rect', [250, 250, 320, 310], '#00ff00', '#000000'], ['selectrect', [240, 240, 330, 320]], ['symbol', 'graphic', '', 'top left'],
    ['delete'],
  ]);
  const t = scene.doc.timelines[0]!;
  const copied = (): FramesClipboard => {
    const state = stateOf(t, { doc: scene.doc, layers: singleLayer(0), cells: rects(t, 0, 0, 1) });
    const plan = must(planClipboardCommand(state, 'copyFrames', null));
    return plan.kind === 'step' ? plan.clipboard! : (null as never);
  };
  const paste = (host: string | null) => {
    const state = stateOf(t, { doc: scene.doc, layers: singleLayer(0), cells: rects(t, 0, 3, 4), frame: 3 });
    return planClipboardCommand(state, 'pasteFrames', copied(), host);
  };

  it('o clipboard leva a instância de Symbol 2 (que contém Symbol 1) e Symbol 3 existe na Library', () => {
    expect(copied().rows[0]![0]!.elements.map((e) => e.instance?.symbolId)).toEqual(['sym-2']);
    expect((scene.doc.library ?? []).map((i) => i.id)).toEqual(['sym-1', 'sym-2', 'sym-3']);
  });

  it('Paste dentro de um símbolo: instância dele mesmo ou de um que o contém dá o aviso cycle, sem passo', () => {
    expect(paste('sym-2')).toEqual({ kind: 'cycle' });
    expect(paste('sym-1')).toEqual({ kind: 'cycle' });
  });

  it('Paste sem host (cena) ou num símbolo sem relação cola normalmente', () => {
    for (const host of [null, 'sym-3']) {
      const plan = must(paste(host));
      expect(plan.kind).toBe('step');
      if (plan.kind === 'step') expect(plan.action).toBe('frames.paste');
    }
  });
});

describe('reverseFrames com Classic Tween', () => {
  const INST = [['rect', [100, 100, 200, 160], '#3366cc', null], ['selectall'], ['symbol', 'graphic', 'Box', 'top left'], ['insertKeyframe', 20], ['selectall'], ['move', 200, 50], ['deselect'], ['frame', 1]];
  const rangeOf = (t: Timeline, a: number, b: number) => ({ rows: { [t.layers[0]!.id]: [{ start: a, end: b }] }, anchor: null, origin: 'timeline' as const });
  const custom = { single: true, curves: { all: [[0, 0], [0.1, 0.5], [0.3, 0.9], [0.5, 0.6], [0.7, 0.5], [0.8, 0.2], [1, 1]] as const } };

  it('1–20 inverte os keyframes, troca o sinal do Ease, espelha o Custom Ease e troca CW por CCW', () => {
    const t = buildSymbolScene([...INST, ['ctween', 1, { ease: 50, rotate: 'clockwise', times: 1 }]]).doc.timelines[0]!;
    const withCustom = { ...t, layers: [{ ...t.layers[0]!, keyframes: t.layers[0]!.keyframes.map((k, i) => (i === 0 ? { ...k, classic: { ...k.classic!, customEase: custom as never } } : k)) }] };
    const r = reverseFrames(withCustom, rangeOf(withCustom, 0, 20), 0)!;
    const keys = r.timeline.layers[0]!.keyframes;
    expect(keys[0]).toMatchObject({ tween: 'classic', ease: -50, classic: { rotate: 'ccw', times: 1 } });
    expect(keys[0]!.elements[0]!.matrix!.tx).toBe(300);
    expect(keys[0]!.classic!.customEase!.curves.all![1]![0]).toBeCloseTo(0.2, 9);
    expect(keys[0]!.classic!.customEase!.curves.all![1]![1]).toBeCloseTo(0.8, 9);
    const back = reverseFrames(r.timeline, rangeOf(r.timeline, 0, 20), 0)!;
    expect(back.timeline.layers[0]!.keyframes[0]).toMatchObject({ ease: 50, classic: { rotate: 'cw' } });
  });

  it('Reverse só dentro do trecho não muda nada (já exige dois trechos)', () => {
    const t = buildSymbolScene([...INST, ['ctween', 1]]).doc.timelines[0]!;
    expect(reverseFrames(t, rangeOf(t, 4, 15), 0)).toBeNull();
  });
});

describe('Synchronize Symbols', () => {
  const sym: SymbolItem = { id: 'g', name: 'G', symbolType: 'graphic', timeline: { name: 'G', layers: [{ ...createLayer(1), keyframes: [blankKeyframe(0, 5)] }] } };
  const inst = (over: Partial<InstanceRef> = {}): FrameElement => ({ kind: 'group', shape: { edges: [] }, elements: [], instance: { symbolId: 'g', type: 'graphic', ...over } });
  /** Uma camada de instâncias do símbolo G: [duração, tween?] por keyframe, todas em Loop. */
  const syncLayer = (name: string, durations: number[], tween: 'classic' | 'none' = 'classic', o: Partial<Layer> = {}): Layer => {
    let start = 0;
    const keyframes = durations.map((duration, i) => {
      const k: Keyframe = { ...blankKeyframe(start, duration), elements: [inst()] };
      start += duration;
      return tween === 'classic' && i < durations.length - 1 ? withTweenPart(k, { tween: 'classic', classic: { ...FACTORY_CLASSIC, sync: false } }) : k;
    });
    return { ...createLayer(1), id: name, name, keyframes, ...o };
  };
  const firsts = (l: Layer) => l.keyframes.map((k) => k.elements[0]!.instance!.firstFrame ?? 0);

  it('pares dentro do intervalo tocado, várias camadas numa linha só, null sem mudança (sem passo)', () => {
    const t = tl(syncLayer('A', [7, 7, 7]), syncLayer('B', [3, 3]), syncLayer('C', [4], 'none'));
    const out = must(synchronizeSymbols(t, rects(t, 0, 0, 21, 1, 0, 6, 2, 0, 4), 4, [sym]));
    // A: 0 -> 2 -> 4; B: 0 -> 3; C tem um trecho só e não entra.
    expect(firsts(out.timeline.layers[0]!)).toEqual([0, 2, 4]);
    expect(firsts(out.timeline.layers[1]!)).toEqual([0, 3]);
    expect(out.timeline.layers[2]).toBe(t.layers[2]);
    expect(out).toMatchObject({ frame: 4, stage: 'content' });
    expect(out.cells).toEqual(rects(t, 0, 0, 21, 1, 0, 6, 2, 0, 4));
    // Só os trechos tocados: a faixa 5-9 toca o 1º e o 2º trecho; o 3º não muda.
    const part = must(synchronizeSymbols(t, rects(t, 0, 5, 10), 0, [sym]));
    expect(firsts(part.timeline.layers[0]!)).toEqual([0, 2, 0]);
    // Um trecho só (8-13 está dentro do 2º): nada.
    expect(synchronizeSymbols(t, rects(t, 0, 8, 13), 0, [sym])).toBeNull();
    // Segunda vez seguida: nada muda, sem passo.
    const again = out.timeline;
    expect(synchronizeSymbols(again, rects(again, 0, 0, 21, 1, 0, 6), 4, [sym])).toBeNull();
  });

  it('habilita nos dois menus com dois trechos e não com um (a mesma regra do Reverse Frames)', () => {
    const t = tl(syncLayer('A', [7, 7, 7]));
    const on = (cells: CellSelection | null) => frameMenuEnabled(t, cells, false).has('Synchronize Symbols');
    expect(on(null)).toBe(false);
    expect(on(rects(t, 0, 2, 3))).toBe(false);
    expect(on(rects(t, 0, 0, 7))).toBe(false);
    expect(on(rects(t, 0, 5, 9))).toBe(true);
    expect(on(rects(t, 0, 0, 21))).toBe(true);
  });

  it('planClipboardCommand synchronizeSymbols grava frames.synchronize (Undefined); null sem mudança; o Ctrl+Z devolve as instâncias', () => {
    const t = tl(syncLayer('A', [7, 7]));
    const doc: Doc = { ...docOf(t), library: [sym] };
    const state = stateOf(t, { doc, cells: rects(t, 0, 0, 14), frame: 3 });
    const plan = must(planClipboardCommand(state, 'synchronizeSymbols', null));
    expect(plan.kind).toBe('step');
    if (plan.kind !== 'step') return;
    expect(plan.action).toBe('frames.synchronize');
    expect(stepRecord(plan.action).name).toBe('Undefined');
    const after = applyFrames(plan.released, plan.result, plan.layers);
    expect(firsts(after.doc.timelines[0]!.layers[0]!)).toEqual([0, 2]);
    expect(after.cells).toEqual(state.cells);
    expect(after.frame).toBe(3);
    // O estado de antes não foi mexido.
    expect(firsts(state.doc.timelines[0]!.layers[0]!)).toEqual([0, 0]);
    // De novo no resultado: nada.
    expect(planClipboardCommand(after, 'synchronizeSymbols', null)).toBeNull();
    // Sem células: nada.
    expect(planClipboardCommand(stateOf(t, { doc }), 'synchronizeSymbols', null)).toBeNull();
  });
});

import { UNAVAILABLE as UNAVAILABLE_0214 } from './unavailable';
import { FRAME_CONTEXT_MENU as FRAME_MENU_0214, frameContextMenu as frameMenu0214 } from './frameClipboard';

describe('Ocultar o que o Flush não tem no menu da célula', () => {
  it('frameContextMenu sem Create Motion Tween, Motion e Actions; com tween Remove Tween fica', () => {
    const t = bc();
    const hidden = UNAVAILABLE_0214.frameMenuItems;
    const out = frameMenu0214(t, rects(t, 1, 2, 3), hidden);
    for (const h of hidden) expect(out).not.toContain(h);
    expect(out[0]).toBe('Create Shape Tween');
    expect(out).toEqual([
      'Create Shape Tween', 'Create Classic Tween', 'separator',
      'Insert Frame', 'Remove Frames', 'separator',
      'Insert Keyframe', 'Insert Blank Keyframe', 'Clear Keyframe', 'Convert to Keyframes', 'Convert to Blank Keyframes', 'separator',
      'Cut Frames', 'Copy Frames', 'Paste Frames', 'Clear Frames', 'Select All Frames', 'separator',
      'Reverse Frames', 'Synchronize Symbols',
    ]);
    const tweened: Timeline = { ...t, layers: [t.layers[0]!, { ...t.layers[1]!, keyframes: t.layers[1]!.keyframes.map((k, i) => (i === 0 ? withTweenPart(k, { tween: 'classic', classic: FACTORY_CLASSIC }) : k)) }] };
    const withTween = frameMenu0214(tweened, rects(tweened, 1, 0, 2), hidden);
    expect(withTween[0]).toBe('Remove Tween');
    expect(withTween).toEqual(['Remove Tween', ...out]);
  });
  it('sem hidden (ou vazio): a constante de hoje', () => {
    const t = bc();
    expect(frameMenu0214(t, null)).toBe(FRAME_MENU_0214);
    expect(frameMenu0214(t, null, new Set())).toBe(FRAME_MENU_0214);
  });
});

describe('o som do keyframe em Copy, Cut, Paste, Clear e Reverse', () => {
  const S: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', sync: 'start', repeat: 3 };
  const Z: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-2', sync: 'stream', repeat: 32767 };
  const withSounds = (l: Layer, ...sounds: (FrameSound | null)[]): Layer => ({ ...l, keyframes: l.keyframes.map((k, i) => withFrameSound(k, sounds[i] ?? null)) });
  const soundsOf = (l: Layer): (string | undefined)[] => l.keyframes.map((k) => k.sound?.mediaId);
  const pair = () => tl(withSounds(layer('Src', [[4, R], [6, O]]), S, Z), layer('Dst', [[12, null]]));

  it('Copy e Cut levam o som do keyframe e do quadro do meio; Paste o põe no destino e troca o de um keyframe que já existe', () => {
    const t = pair();
    const dst = (clip: FramesClipboard | null, at: number) => pasted(t, rects(t, 1, at, at + 1), clip, at, singleLayer(1)).result.timeline.layers[1]!;
    const key = dst(must(copyFrames(t, rects(t, 0, 0, 1))), 2);
    expect(key.keyframes.map((k) => [k.start, k.sound?.mediaId])).toEqual([[0, undefined], [2, 'media-1']]);
    // Um quadro do meio do trecho do segundo keyframe: o primeiro da linha é o trecho dele, com o som.
    expect(soundsOf(dst(must(copyFrames(t, rects(t, 0, 7, 8))), 2))).toEqual([undefined, 'media-2']);
    // Cut: o som sai com o keyframe e o 1º quadro fica sem som no resto do trecho; o colado leva o som.
    const cut = must(cutFrames(t, rects(t, 0, 0, 1), 0));
    expect(soundsOf(cut.result.timeline.layers[0]!)).toEqual([undefined, 'media-1', 'media-2']);
    expect(soundsOf(dst(cut.clipboard, 2))).toEqual([undefined, 'media-1']);
    // Colar sobre um keyframe com som troca o som dele.
    const over = tl(withSounds(layer('Src', [[4, R]]), S), withSounds(layer('Dst', [[1, null], [9, O]]), null, Z));
    const replaced = pasted(over, rects(over, 1, 0, 1), must(copyFrames(over, rects(over, 0, 0, 1))), 0, singleLayer(1)).result.timeline.layers[1]!;
    expect(soundsOf(replaced)).toEqual(['media-1', 'media-2']);
  });

  it('Clear Frames no meio deixa o keyframe seguinte sem som e no primeiro quadro deixa o som no resto', () => {
    const t = tl(withSounds(layer('L', [[5, R], [5, O]]), S, Z));
    const middle = must(clearFrames(t, rects(t, 0, 2, 3), 2)).timeline.layers[0]!;
    expect(soundsOf(middle)).toEqual(['media-1', undefined, undefined, 'media-2']);
    const second = must(clearFrames(t, rects(t, 0, 6, 7), 6)).timeline.layers[0]!;
    expect(soundsOf(second)).toEqual(['media-1', 'media-2', undefined, undefined]);
    const first = must(clearFrames(t, rects(t, 0, 0, 1), 0)).timeline.layers[0]!;
    expect(first.keyframes.map((k) => [k.start, k.sound?.mediaId])).toEqual([[0, undefined], [1, 'media-1'], [5, 'media-2']]);
  });

  it('Reverse Frames leva o som de cada keyframe, também o do trecho parado que sobra de um Shape Tween', () => {
    const t = tl(withSounds(layer('L', [[4, R], [6, O]]), S, Z));
    const rev = must(reverseFrames(t, rects(t, 0, 0, 10), 0)).timeline.layers[0]!;
    expect(rev.keyframes.map((k) => [k.start, k.sound?.mediaId])).toEqual([[0, 'media-2'], [6, 'media-1']]);
    // Shape Tween de K para K': depois de inverter, o trecho parado de K' (d' - 1 quadros) leva o rótulo e o som; o começo do tween, não.
    const shape = tl(withSounds({ ...layer('L', [[4, R], [6, O]]), keyframes: [withTweenPart({ ...blankKeyframe(0, 4), shape: R }, { tween: 'shape' }), { ...blankKeyframe(4, 6), shape: O }] }, S, Z));
    const back = must(reverseFrames(shape, rects(shape, 0, 0, 10), 0)).timeline.layers[0]!;
    expect(back.keyframes.map((k) => [k.start, k.tween, k.sound?.mediaId])).toEqual([[0, 'none', 'media-2'], [5, 'shape', undefined], [9, 'none', 'media-1']]);
  });
});
