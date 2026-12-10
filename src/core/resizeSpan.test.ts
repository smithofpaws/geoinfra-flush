// Resize Span: Ctrl+arrastar a ponta de um trecho. Os quadros abaixo são "a partir de 1" como o original os mostra; as contas vêm de
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, createLayer, withTweenPart, type Doc, type Keyframe, type Layer, type Timeline } from './document';
import { cellList, releaseForFrames, type FramesStageState } from './frames';
import { singleLayer } from './layers';
import { planResizeSpan, resizeHandleAt, resizeSpan } from './resizeSpan';
import { rectangleShape, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const SHAPES: Shape[] = [0, 1, 2, 3, 4].map((i) => rectangleShape({ left: 10 * i, top: 10, right: 10 * i + 8, bottom: 50 }, RED, BLACK));

/** Uma camada de teste: o id é o nome; `spec` = [duração, forma | null, tween?] de cada keyframe. */
const layer = (name: string, spec: [number, Shape | null, ('shape' | 'classic')?][], o: Partial<Layer> = {}): Layer => {
  let start = 0;
  const keyframes: Keyframe[] = spec.map(([duration, shape, tween]) => {
    const k: Keyframe = { ...blankKeyframe(start, duration), ...(shape ? { shape } : {}) };
    start += duration;
    return tween ? withTweenPart(k, { tween }) : k;
  });
  return { ...createLayer(1), id: name, name, keyframes, ...o };
};
const folder = (name: string, o: Partial<Layer> = {}): Layer => layer(name, [], { layerType: 'folder', ...o });
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });

/** "1-4 5 6-10 11-20e": os keyframes de uma camada (quadros a partir de 1; "e" = vazio; "t" = com tween). */
const show = (l: Layer): string =>
  l.keyframes
    .map((k) => `${k.start + 1 === k.start + k.duration ? k.start + 1 : `${k.start + 1}-${k.start + k.duration}`}${k.shape.edges.length === 0 && k.elements.length === 0 ? 'e' : ''}${k.tween !== 'none' ? 't' : ''}`)
    .join(' ');

/** A camada 0 com keyframes 1-4, 5, 6-10, 11-20 (a cena do original). */
const span1 = () => tl(layer('Layer 1', [[4, SHAPES[0]!], [1, SHAPES[1]!], [5, SHAPES[2]!], [10, SHAPES[3]!]]));
/** Resize Span de (0, from) a (0, to), quadros a partir de 1. */
const drag = (t: Timeline, from: number, to: number) => resizeSpan(t, singleLayer(0), { layer: 0, frame: from - 1 }, { layer: 0, frame: to - 1 });
const resizedLayer = (r: ReturnType<typeof resizeSpan>, index = 0): string => {
  if (r.kind !== 'resized') throw new Error(`não redimensionou: ${r.kind}`);
  return show(r.result.timeline.layers[index]!);
};

describe('resizeHandleAt: onde o Ctrl+arrastar redimensiona', () => {
  it('fim, keyframe, keyframe de 1 quadro, meio, além do fim e pasta', () => {
    const t = tl(folder('Folder 1'), layer('Layer 1', [[4, SHAPES[0]!], [1, SHAPES[1]!], [5, SHAPES[2]!], [10, SHAPES[3]!]], { parentId: null }));
    const at = (frame: number, layerIndex = 1) => resizeHandleAt(t, { layer: layerIndex, frame: frame - 1 });
    expect(at(4)).toBe('end'); // último quadro de 1-4
    expect(at(1)).toBe('start'); // o keyframe 1 também
    expect(at(6)).toBe('start');
    expect(at(10)).toBe('end');
    expect(at(20)).toBe('end');
    expect(at(5)).toBeNull(); // keyframe de um quadro só
    expect(at(8)).toBeNull(); // quadro do meio
    expect(at(25)).toBeNull(); // além do fim da camada
    expect(at(10, 0)).toBeNull(); // linha de pasta
    expect(resizeHandleAt(t, { layer: 9, frame: 0 })).toBeNull();
  });
});

describe('resizeSpan: o fim do trecho', () => {
  it('para a direita empurra o seguinte até 1 quadro e não cresce a camada', () => {
    expect(resizedLayer(drag(span1(), 10, 25))).toBe('1-4 5 6-19 20');
    expect(resizedLayer(drag(span1(), 10, 13))).toBe('1-4 5 6-13 14-20');
    // O seguinte já de 1 quadro: nada muda.
    expect(drag(span1(), 4, 6).kind).toBe('pick');
  });

  it('do último trecho cresce e encurta a camada', () => {
    expect(resizedLayer(drag(span1(), 20, 30))).toBe('1-4 5 6-10 11-30');
    expect(resizedLayer(drag(span1(), 20, 8))).toBe('1-4 5 6-10 11');
  });

  it('para a esquerda deixa keyframe vazio, ou puxa a chegada do tween', () => {
    expect(resizedLayer(drag(span1(), 10, 7))).toBe('1-4 5 6-7 8-10e 11-20');
    expect(resizedLayer(drag(span1(), 10, 1))).toBe('1-4 5 6 7-10e 11-20');
    const shape = tl(layer('Layer 1', [[10, SHAPES[0]!, 'shape'], [10, SHAPES[1]!]]));
    expect(resizedLayer(drag(shape, 10, 7))).toBe('1-7t 8-20');
    expect(resizedLayer(drag(shape, 10, 13))).toBe('1-13t 14-20');
    const classic = tl(layer('Layer 1', [[10, SHAPES[0]!, 'classic'], [10, SHAPES[1]!]]));
    expect(resizedLayer(drag(classic, 10, 7))).toBe('1-7t 8-20');
  });
});

describe('resizeSpan: o keyframe do trecho', () => {
  it('para a direita deixa vazio, ou estica o tween de antes', () => {
    expect(resizedLayer(drag(span1(), 11, 25))).toBe('1-4 5 6-10 11-19e 20');
    expect(resizedLayer(drag(span1(), 1, 3))).toBe('1-2e 3-4 5 6-10 11-20');
    // P sem tween não estica; com tween (K é a chegada) estica até o quadro antes.
    const shape = tl(layer('Layer 1', [[10, SHAPES[0]!, 'shape'], [10, SHAPES[1]!]]));
    expect(resizedLayer(drag(shape, 11, 13))).toBe('1-12t 13-20');
    const first = tl(layer('Layer 1', [[10, SHAPES[0]!, 'shape'], [10, SHAPES[1]!]]));
    expect(resizedLayer(drag(first, 1, 3))).toBe('1-2e 3-10t 11-20');
  });

  it('para a esquerda encolhe o de antes até 1 quadro', () => {
    expect(resizedLayer(drag(span1(), 11, 8))).toBe('1-4 5 6-7 8-20');
    expect(resizedLayer(drag(span1(), 11, 1))).toBe('1-4 5 6 7-20');
    // Sem trecho de antes, ou com ele de 1 quadro: nada muda.
    expect(drag(span1(), 1, 1).kind).toBe('pick');
    expect(drag(tl(layer('Layer 1', [[1, SHAPES[0]!], [5, SHAPES[1]!]])), 2, 1).kind).toBe('pick');
  });

  it('não passa do último quadro do próprio trecho', () => {
    expect(resizedLayer(drag(span1(), 6, 40))).toBe('1-4 5 6-9e 10 11-20');
  });
});

describe('resizeSpan: a seleção e o resultado', () => {
  it('depois de mudar: só a célula da alça na posição nova, âncora nela, cursor e atual na camada apertada', () => {
    const t = tl(layer('Layer 2', [[10, SHAPES[4]!]]), ...span1().layers);
    const r = resizeSpan(t, singleLayer(0), { layer: 1, frame: 9 }, { layer: 0, frame: 24 });
    if (r.kind !== 'resized') throw new Error('esperava resized');
    // e' = 19 (o que sobra de espaço): a célula 19 (a partir de 1) = índice 18, não o 25 solto.
    expect(cellList(r.result.timeline, r.result.cells)).toEqual([1, 18, 19]);
    expect(r.result.cells?.anchor).toEqual({ layerId: 'Layer 1', frame: 18 });
    expect(r.result.frame).toBe(18);
    expect(r.result.stage).toBe('content');
    expect(r.layers).toEqual({ current: 1, selected: [1] });
    // O keyframe levado para a direita: a posição nova (s'), não a solta.
    const k = drag(span1(), 11, 25);
    if (k.kind !== 'resized') throw new Error('esperava resized');
    expect(k.result.frame).toBe(19);
  });

  it('só a camada apertada muda (===) e o keyframe movido mantém rótulo e tween', () => {
    const labeled = layer('Layer 1', [[10, SHAPES[0]!, 'classic'], [10, SHAPES[1]!]]);
    labeled.keyframes[1] = { ...labeled.keyframes[1]!, label: { type: 'name', name: 'fim' } };
    labeled.keyframes[0] = { ...labeled.keyframes[0]!, ease: 40 };
    const other = layer('Layer 2', [[10, SHAPES[2]!]]);
    const t = tl(other, labeled);
    const r = resizeSpan(t, singleLayer(1), { layer: 1, frame: 10 }, { layer: 1, frame: 12 });
    if (r.kind !== 'resized') throw new Error('esperava resized');
    expect(r.result.timeline.layers[0]).toBe(other);
    const [a, b] = r.result.timeline.layers[1]!.keyframes;
    expect(a).toMatchObject({ start: 0, duration: 12, tween: 'classic', ease: 40 });
    expect(b).toMatchObject({ start: 12, duration: 8, label: { type: 'name', name: 'fim' } });
    expect(b!.shape).toBe(SHAPES[1]);
    // A lista original não foi mexida.
    expect(labeled.keyframes[0]!.duration).toBe(10);
    // Camada com keyframes contíguos desde 0.
    let at = 0;
    for (const k of r.result.timeline.layers[1]!.keyframes) {
      expect(k.start).toBe(at);
      at += k.duration;
    }
  });

  it('camada travada e escondida também muda; a camada é a do aperto mesmo soltando em outra', () => {
    const t = tl(layer('Layer 1', [[10, SHAPES[0]!], [10, SHAPES[1]!]], { locked: true, visible: false }), layer('Layer 2', [[20, SHAPES[2]!]]));
    const r = resizeSpan(t, singleLayer(0), { layer: 0, frame: 9 }, { layer: 1, frame: 12 });
    expect(resizedLayer(r)).toBe('1-13 14-20');
  });
});

describe('resizeSpan: sem mudança e fora da alça viram pick', () => {
  it('quadro do meio, keyframe de 1 quadro e pasta só selecionam o intervalo', () => {
    const middle = drag(span1(), 8, 11);
    if (middle.kind !== 'pick') throw new Error('esperava pick');
    expect(cellList(span1(), middle.pick.cells)).toEqual([0, 7, 11]);
    expect(middle.pick.frame).toBe(10);
    const one = drag(span1(), 5, 7);
    if (one.kind !== 'pick') throw new Error('esperava pick');
    expect(cellList(span1(), one.pick.cells)).toEqual([0, 4, 7]);

    const t = tl(folder('Folder 1', { expanded: false }), layer('Layer 2', [[10, SHAPES[0]!], [10, SHAPES[1]!]], { parentId: 'Folder 1' }), layer('Layer 1', [[10, SHAPES[2]!], [10, SHAPES[3]!]], { parentId: 'Folder 1' }));
    const closed = resizeSpan(t, singleLayer(0), { layer: 0, frame: 9 }, { layer: 0, frame: 12 });
    if (closed.kind !== 'pick') throw new Error('esperava pick');
    expect(cellList(t, closed.pick.cells)).toEqual([0, 9, 13, 1, 9, 13, 2, 9, 13]);
  });

  it('numa alça sem mudança a seleção é só a célula apertada', () => {
    const r = drag(span1(), 4, 6);
    if (r.kind !== 'pick') throw new Error('esperava pick');
    expect(cellList(span1(), r.pick.cells)).toEqual([0, 3, 4]);
    expect(r.pick.frame).toBe(3);
    // Soltar na própria célula também não muda nada.
    expect(drag(span1(), 10, 10).kind).toBe('pick');
  });
});

describe('planResizeSpan: com o estado já solto', () => {
  const state = (t: Timeline): FramesStageState => {
    const doc: Doc = { ...createDocument(), timelines: [t] };
    return { doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 9, cells: null };
  };

  it('devolve a ação Resize Span, o estado solto e o resultado; ou o pick', () => {
    const s = state(span1());
    const plan = planResizeSpan(s, { layer: 0, frame: 9 }, { layer: 0, frame: 12 });
    expect(plan.kind).toBe('resized');
    if (plan.kind !== 'resized') return;
    expect(plan.action).toBe('frames.resizeSpan');
    expect(plan.released).toEqual(releaseForFrames(s));
    expect(show(plan.result.timeline.layers[0]!)).toBe('1-4 5 6-13 14-20');
    expect(planResizeSpan(s, { layer: 0, frame: 7 }, { layer: 0, frame: 9 }).kind).toBe('pick');
  });
});
