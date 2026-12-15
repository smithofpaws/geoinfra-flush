import { describe, expect, it } from 'vitest';
import { applyMatrix, rotateAbout, scaleAbout, type Matrix } from './affine';
import {
  alignDistortedBox,
  applyTransformCommand,
  beginGesture,
  ctrlDistortZone,
  distortSelection,
  envelopeAfterDrag,
  envelopeSelection,
  gestureAt,
  handleArrow,
  handleArrowAngle,
  looseEnvelopeView,
  handlePoints,
  resetPivot,
  setPivot,
  SHOWS_ORIGINAL_WHILE_DRAGGING,
  stepGesture,
  transformSelection,
  transformView,
  zoneAt,
  zoneMatrix,
  type BoxSide,
  type Corner,
  type HandleArrow,
  type TransformModifiers,
  type TransformZone,
} from './freeTransform';
import { quantize, type Point } from './geometry';
import type { FreeTransformMode } from './toolOptions';
import { floatingAtOffset, lift, marqueeSelect, partsAt, selectionChanged, type LiftedSelection, type Quad } from './selection';
import { mergeShapes, rectangleShape, shapeBounds, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const NONE = { shift: false, alt: false };
const rect = (): Shape => mergeShapes({ edges: [] }, rectangleShape({ left: 50, top: 50, right: 250, bottom: 150 }, RED, BLACK));
/** O retângulo 200x100 inteiro selecionado, como nos casos do original (retângulo de seleção em volta). */
const all = (): LiftedSelection => marqueeSelect(rect(), { left: 30, top: 30, right: 280, bottom: 180 });

const near = (p: Point, q: Point, tol = 1e-6) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
const expectPoint = (p: Point, q: Point, tol = 1e-6) => expect(near(p, q, tol), `${p} ≠ ${q}`).toBe(true);
const at = (m: Matrix, p: Point) => applyMatrix(m, p);
type Scalable = Extract<TransformZone, { kind: 'scale' | 'rotate' | 'skew' }>;
const matrix = (sel: LiftedSelection, zone: Scalable, delta: Point, mods = NONE, pixel = 1) => zoneMatrix(transformView(sel), zone, delta, mods, pixel);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

describe('caixa, alças e ponto', () => {
  it('caixa sem traço antes do primeiro arraste, 8 alças nos cantos e meios, ponto no centro', () => {
    const view = transformView(all());
    expect(view.box).toEqual([[50, 50], [250, 50], [250, 150], [50, 150]]);
    expect(view.pivot).toEqual([150, 100]);
    const h = handlePoints(view);
    expect(h.tl).toEqual([50, 50]);
    expect(h.t).toEqual([150, 50]);
    expect(h.r).toEqual([250, 100]);
    expect(h.b).toEqual([150, 150]);
    expect(h.l).toEqual([50, 100]);
    expect(h.br).toEqual([250, 150]);
  });

  it('depois do primeiro arraste a caixa ganha meia espessura do traço de cada lado', () => {
    const moved = gestureAt(beginGesture(all(), [150, 90], 1)!, [160, 90], NONE);
    expect(transformView(moved).box).toEqual([[59.5, 49.5], [260.5, 49.5], [260.5, 150.5], [59.5, 150.5]]);
    expect(transformView(moved).pivot).toEqual([160, 100]);
  });

  it('seleção nova começa no centro', () => {
    const sel = all();
    const g = setPivot(sel, [80, 70]);
    expect(transformView(g).pivot).toEqual([80, 70]);
    expect(transformView(lift(rect(), sel.parts)).pivot).toEqual([150, 100]);
  });

  it('caixa e transformação de seleção só de traços, só de preenchimento e cortada por marqueeSelect', () => {
    const s = rect();
    const fillOnly = lift(s, partsAt(s, [150, 100], 2, false)!);
    expect(transformView(fillOnly).box[2]).toEqual([250, 150]);
    const scaled = transformSelection(fillOnly, scaleBy(fillOnly, 2));
    expect(shapeBounds(scaled.floating)).toEqual({ minX: 50, minY: 50, maxX: 450, maxY: 250 });

    const strokeOnly = lift(s, partsAt(s, [150, 50], 2, false)!);
    expect(shapeBounds(strokeOnly.floating)).toEqual({ minX: 50, minY: 50, maxX: 250, maxY: 50 });
    // Só traço: a caixa tem altura zero antes do primeiro arraste; o canto escala só na horizontal.
    const m = matrix(strokeOnly, { kind: 'scale', handle: 'br' }, [50, 30]);
    expectPoint(at(m, [250, 50]), [300, 50]);

    const cut = marqueeSelect(s, { left: 100, top: 70, right: 200, bottom: 120 });
    const box = transformView(cut).box;
    expectPoint(box[0], [99.95, 69.95]);
    expectPoint(box[2], [200.05, 120.05]);
    const turned = applyTransformCommand(cut, 'Rotate 90° CW');
    expect(selectionChanged(turned)).toBe(true);
    expect(turned.floating.edges.length).toBeGreaterThan(0);
  });
});

const scaleBy = (sel: LiftedSelection, k: number): Matrix => {
  const [x, y] = transformView(sel).box[0];
  return { a: k, b: 0, c: 0, d: k, tx: x * (1 - k), ty: y * (1 - k) };
};

describe('escala', () => {
  const br: Scalable = { kind: 'scale', handle: 'br' };
  it('canto escala a partir do oposto; lado só um eixo; Shift usa o menor fator; Alt em torno do ponto; a espessura do traço não muda', () => {
    const sel = all();
    const corner = matrix(sel, br, [50, 30]);
    expectPoint(at(corner, [50, 50]), [50, 50]);
    expectPoint(at(corner, [250, 150]), [300, 180]);

    const side = matrix(sel, { kind: 'scale', handle: 'r' }, [50, 20]);
    expectPoint(at(side, [250, 150]), [300, 150]);
    expectPoint(at(side, [50, 150]), [50, 150]);

    // Shift: 1,25 (de 1,25 e 1,3) nos dois eixos.
    const shift = matrix(sel, br, [50, 30], { shift: true, alt: false });
    expectPoint(at(shift, [250, 150]), [300, 175]);
    // -80,+10: 0,6 e não 1,1.
    expectPoint(at(matrix(sel, br, [-80, 10], { shift: true, alt: false }), [250, 150]), [170, 110]);

    // Alt: o ponto de transformação fica parado e o canto oposto anda o mesmo para o outro lado.
    const alt = matrix(sel, br, [50, 30], { shift: false, alt: true });
    expectPoint(at(alt, [50, 50]), [0, 20]);
    expectPoint(at(alt, [250, 150]), [300, 180]);
    expectPoint(at(alt, [150, 100]), [150, 100]);

    const done = gestureAt(beginGesture(sel, [250, 150], 1)!, [300, 180], NONE);
    expect(done.floating.edges.every((e) => e.stroke?.thickness === 1)).toBe(true);
    expect(shapeBounds(done.floating)).toEqual({ minX: 50, minY: 50, maxX: 300, maxY: 180 });
  });

  it('alça além da oposta espelha e troca os preenchimentos de lado; nunca menos de 4 px de tela (2 px de palco a 200%)', () => {
    const sel = all();
    const right: Scalable = { kind: 'scale', handle: 'r' };
    // Até a borda oposta (ou 2 px antes): 4 px do lado de partida; 2 px além dela: espelhado com 4 px.
    expectPoint(at(matrix(sel, right, [-200, 0]), [250, 100]), [54, 100]);
    expectPoint(at(matrix(sel, right, [-198, 0]), [250, 100]), [54, 100]);
    expectPoint(at(matrix(sel, right, [-202, 0]), [250, 100]), [46, 100]);
    expectPoint(at(matrix(sel, right, [-210, 0]), [250, 100]), [40, 100]);
    // A 200% um pixel de tela vale meio pixel de palco: o mínimo é de 2 px de palco.
    expectPoint(at(matrix(sel, right, [-200, 0], NONE, 0.5), [250, 100]), [52, 100]);

    const mirrored = transformSelection(sel, matrix(sel, right, [-300, 0]));
    expect(mirrored.floating.edges.every((e) => e.left?.color === '#ff0000' && e.right === null)).toBe(true);
    expect(shapeBounds(mirrored.floating)).toEqual({ minX: -50, minY: 50, maxX: 50, maxY: 150 });
  });
});

describe('giro', () => {
  it('ângulo de (canto − centro) a (canto + deslocamento − centro), independe de onde o arraste começou; Shift em 45°; Alt no canto oposto', () => {
    const sel = all();
    const tr: Scalable = { kind: 'rotate', corner: 'tr' };
    // De (100, -50) a (128, -78) em torno de (150, 100): o ângulo exato entre os dois vetores.
    const degrees = ((Math.atan2(-78, 128) - Math.atan2(-50, 100)) * 180) / Math.PI;
    const m = matrix(sel, tr, [28, -28]);
    const exact = rotateAbout([150, 100], degrees);
    for (const p of [[50, 50], [250, 150], [250, 50]] as Point[]) expectPoint(at(m, p), at(exact, p), 1e-9);
    // Começar em outro lugar da zona dá o mesmo giro: só o deslocamento conta.
    const a = gestureAt(beginGesture(sel, [258, 42], 1)!, [286, 14], NONE);
    const b = gestureAt(beginGesture(sel, [265, 50], 1)!, [293, 22], NONE);
    expect(a.floating).toEqual(b.floating);

    // Shift: ~32,5° vai para 45°; ~5° volta a 0°.
    const shift = matrix(sel, tr, [11, 62], { shift: true, alt: false });
    expectPoint(at(shift, [250, 150]), at(rotateAbout([150, 100], 45), [250, 150]), 1e-9);
    const small = transformSelection(sel, matrix(sel, tr, [28, -28], { shift: true, alt: false }));
    expect(selectionChanged(small)).toBe(false);

    // Alt: gira em torno do canto oposto (50, 150), e o ângulo é medido nele.
    const alt = matrix(sel, tr, [30, -30], { shift: false, alt: true });
    expectPoint(at(alt, [50, 150]), [50, 150]);
    const expected = ((Math.atan2(-100 - 30, 200 + 30) - Math.atan2(-100, 200)) * 180) / Math.PI;
    expectPoint(at(alt, [250, 50]), at(rotateAbout([50, 150], expected), [250, 50]), 1e-9);
  });
});

describe('giro com o Snap to Objects', () => {
  const NO_SHIFT = { shift: false, alt: false };
  /** O arraste da alça do canto de cima à direita: o mouse desce 8 px de tela acima e à direita do canto (250,50). */
  const turn = (sel: LiftedSelection, delta: Point, mods = NO_SHIFT, rotationSnapPx = 0, pixel = 1) => {
    const start: Point = [250 + 8 * pixel, 50 - 8 * pixel];
    const g = beginGesture(sel, start, pixel)!;
    return gestureAt(g, [start[0] + delta[0], start[1] + delta[1]], mods, rotationSnapPx);
  };
  const exact = (sel: LiftedSelection, degrees: number) => transformSelection(sel, rotateAbout([150, 100], degrees)).floating;

  it('gestureAt com rotationSnapPx: 14° e 16° viram 15° exatos; com 0 o giro é o de antes; Shift continua em 45°', () => {
    const sel = all();
    // 14° (deslocamento 66,13) e 16° (34,25), a ~2,5 px da posição de 15°: vão para 15° exatos.
    expect(turn(sel, [66, 13], NO_SHIFT, 10).floating).toEqual(exact(sel, 15));
    expect(turn(sel, [34, 25], NO_SHIFT, 10).floating).toEqual(exact(sel, 15));
    // Sem o ímã (0) o giro é o livre de sempre.
    expect(turn(sel, [66, 13]).floating).not.toEqual(exact(sel, 15));
    expect(turn(sel, [66, 13], NO_SHIFT, 0).floating).toEqual(turn(sel, [66, 13]).floating);
    // A 10,14 px da posição de 15° (11° livres) não grudou.
    expect(turn(sel, [40, 11], NO_SHIFT, 10).floating).toEqual(turn(sel, [40, 11]).floating);
    // Com Shift o ângulo já é múltiplo de 45°: o ímã não muda nada.
    const shift = { shift: true, alt: false };
    expect(turn(sel, [11, 62], shift, 10).floating).toEqual(turn(sel, [11, 62], shift).floating);
  });

  it('o raio é de tela: a 200% o mesmo deslocamento (18 px de tela) não gruda e metade dele (9,2) gruda', () => {
    const sel = all();
    //  (perp 9,09 px do desenho, 18 de tela) e -12h (4,62 do desenho, 9,2 de tela).
    expect(turn(sel, [55, 9], NO_SHIFT, 10, 0.5).floating).toEqual(turn(sel, [55, 9], NO_SHIFT, 0, 0.5).floating);
    expect(turn(sel, [4, 24], NO_SHIFT, 10, 0.5).floating).toEqual(exact(sel, 15));
  });

  it('a seleção do começo não muda e o giro gruda também com o Alt (em torno do canto oposto)', () => {
    const sel = deepFreeze(all());
    const g = beginGesture(sel, [258, 42], 1)!;
    const alt = gestureAt(g, [288, 12], { shift: false, alt: true }, 10);
    expect(alt.transform?.reshaped).toBe(true);
    expect(sel.transform).toBeUndefined();
  });
});

describe('inclinação', () => {
  it('borda anda na direção dela e a oposta fica parada; com Alt em torno do ponto; caixa girada inclina no referencial dela', () => {
    const sel = all();
    const top: Scalable = { kind: 'skew', side: 't' };
    const m = matrix(sel, top, [40, 7]);
    expectPoint(at(m, [50, 50]), [90, 50]);
    expectPoint(at(m, [250, 50]), [290, 50]);
    expectPoint(at(m, [50, 150]), [50, 150]);
    const alt = matrix(sel, top, [40, 0], { shift: false, alt: true });
    expectPoint(at(alt, [50, 50]), [90, 50]);
    expectPoint(at(alt, [50, 150]), [10, 150]);
    expectPoint(at(alt, [150, 100]), [150, 100]);

    const right: Scalable = { kind: 'skew', side: 'r' };
    expectPoint(at(matrix(sel, right, [30, 30]), [250, 50]), [250, 80]);

    // Girada 90° no sentido horário, a borda "de cima" é a vertical da direita: inclina na vertical.
    const turned = applyTransformCommand(sel, 'Rotate 90° CW');
    const [tl] = transformView(turned).box;
    expectPoint(tl, [200.5, -0.5]);
    const turnedTop = matrix(turned, top, [5, 20]);
    expectPoint(at(turnedTop, tl), [tl[0], tl[1] + 20]);
    const [, , , bl] = transformView(turned).box;
    expectPoint(at(turnedTop, bl), bl);
  });
});

describe('mover e ponto de transformação', () => {
  it('o ponto acompanha a seleção movida e a escala; arrastado, vale para o giro seguinte; duplo clique volta ao centro da caixa vigente; seleção nova começa no centro', () => {
    const sel = all();
    // Mover por dentro: o ponto vai junto.
    const moved = gestureAt(beginGesture(sel, [100, 80], 1)!, [150, 110], NONE);
    expect([moved.dx, moved.dy]).toEqual([50, 30]);
    expect(transformView(moved).pivot).toEqual([200, 130]);

    // Escalar pelo canto: o ponto fica no centro da caixa nova.
    const scaled = gestureAt(beginGesture(sel, [250, 150], 1)!, [300, 180], NONE);
    expectPoint(transformView(scaled).pivot, [175, 115]);

    // Arrastar o ponto não mexe na forma; o giro seguinte usa o lugar novo.
    const pivoted = gestureAt(beginGesture(sel, [150, 100], 1)!, [80, 70], NONE);
    expect(pivoted.floating).toEqual(sel.floating);
    expect(transformView(pivoted).pivot).toEqual([80, 70]);
    const turned = gestureAt(beginGesture(pivoted, [258, 42], 1)!, [290, 20], NONE);
    expectPoint(transformView(turned).pivot, [80, 70], 0.05);

    // Duplo clique: de volta ao centro da caixa vigente (a de meia espessura, depois do primeiro arraste).
    expect(transformView(resetPivot(pivoted)).pivot).toEqual([150, 100]);
    const reset = resetPivot(scaled);
    expectPoint(transformView(reset).pivot, [175.0, 115.0], 0.01);
  });
});

describe('zonas', () => {
  it('zonas medidas em pixels de tela: o mesmo arraste em tela dá a mesma zona a 100% e a 200%', () => {
    const view = transformView(all());
    // Distâncias em pixels de tela a partir do canto superior direito (250, 50).
    const cases: [Point, TransformZone | null][] = [
      [[0, 0], { kind: 'scale', handle: 'tr' }],
      [[4, -4], { kind: 'scale', handle: 'tr' }],
      [[10, -10], { kind: 'rotate', corner: 'tr' }],
      [[15, -15], null],
      [[-3, 3], { kind: 'scale', handle: 'tr' }],
      [[-5, 5], { kind: 'skew', side: 't' }],
      [[-2, 10], { kind: 'skew', side: 'r' }],
      [[-8, 10], { kind: 'move' }],
    ];
    for (const [offset, expected] of cases) {
      for (const zoom of [1, 2]) {
        const p: Point = [250 + offset[0] / zoom, 50 + offset[1] / zoom];
        expect(zoneAt(view, p, 1 / zoom), `${offset} a ${zoom * 100}%`).toEqual(expected);
      }
    }
    // Alça de lado, ponto e borda de cima.
    expect(zoneAt(view, [257, 100], 1)).toEqual({ kind: 'scale', handle: 'r' });
    expect(zoneAt(view, [258, 100], 1)).toBeNull();
    expect(zoneAt(view, [157, 100], 1)).toEqual({ kind: 'pivot' });
    expect(zoneAt(view, [159, 100], 1)).toEqual({ kind: 'move' });
    expect(zoneAt(view, [100, 44], 1)).toEqual({ kind: 'skew', side: 't' });
    expect(zoneAt(view, [100, 43], 1)).toBeNull();
  });

  it('a caixa girada continua com as zonas no paralelogramo', () => {
    const turned = applyTransformCommand(all(), 'Rotate 90° CW');
    const view = transformView(turned);
    const h = handlePoints(view);
    expect(zoneAt(view, h.tl, 1)).toEqual({ kind: 'scale', handle: 'tl' });
    expect(zoneAt(view, [h.t[0], h.t[1] + 0.0], 1)).toEqual({ kind: 'scale', handle: 't' });
    expect(zoneAt(view, view.pivot, 1)).toEqual({ kind: 'pivot' });
  });
});

describe('gestos', () => {
  it('gestureAt parte sempre da seleção do começo; a original esmaecida só ao mover e girar', () => {
    const base = deepFreeze(all());
    const g = beginGesture(base, [250, 150], 1)!;
    const first = gestureAt(g, [400, 300], NONE);
    const last = gestureAt(g, [300, 180], NONE);
    // Só o ponto final conta: passar por outro antes não acumula erro.
    expect(last).toEqual(gestureAt(g, [300, 180], NONE));
    expect(first.floating).not.toEqual(last.floating);
    expect(g.base).toBe(base);
    expect(shapeBounds(base.floating)).toEqual({ minX: 50, minY: 50, maxX: 250, maxY: 150 });
    expect(base.transform).toBeUndefined();

    expect([...SHOWS_ORIGINAL_WHILE_DRAGGING].sort()).toEqual(['move', 'rotate']);
    expect(SHOWS_ORIGINAL_WHILE_DRAGGING.has('scale')).toBe(false);
    expect(SHOWS_ORIGINAL_WHILE_DRAGGING.has('skew')).toBe(false);
  });

  it('um clique fora de todas as zonas não começa gesto', () => {
    expect(beginGesture(all(), [500, 380], 1)).toBeNull();
  });
});

describe('Flip e Rotate 90°', () => {
  it('agem em torno do ponto de transformação e contam como seleção mudada', () => {
    const base = mergeShapes({ edges: [] }, rectangleShape({ left: 300, top: 200, right: 420, bottom: 260 }, RED, BLACK));
    const sel = marqueeSelect(base, { left: 280, top: 180, right: 440, bottom: 280 });
    const pivoted = setPivot(sel, [320, 210]);
    const cw = applyTransformCommand(pivoted, 'Rotate 90° CW');
    expect(shapeBounds(cw.floating)).toEqual({ minX: 270, minY: 190, maxX: 330, maxY: 310 });
    expect(selectionChanged(cw)).toBe(true);
    expect(shapeBounds(applyTransformCommand(pivoted, 'Flip Horizontal').floating)).toEqual({ minX: 220, minY: 200, maxX: 340, maxY: 260 });
    expect(shapeBounds(applyTransformCommand(pivoted, 'Flip Vertical').floating)).toEqual({ minX: 300, minY: 160, maxX: 420, maxY: 220 });
    expect(shapeBounds(applyTransformCommand(pivoted, 'Rotate 90° CCW').floating)).toEqual({ minX: 310, minY: 110, maxX: 370, maxY: 230 });
  });
});

describe('modos: zonas, Scale proporcional, Rotate and Skew, Distort', () => {
  /** W, H, X, Y como o painel Info (caixa sem traço, canto de cima à esquerda) da parte solta. */
  const info = (sel: LiftedSelection): number[] => {
    const b = shapeBounds(floatingAtOffset(sel))!;
    return [b.maxX - b.minX, b.maxY - b.minY, b.minX, b.minY].map((v) => Math.round(v * 10) / 10);
  };
  const drag = (sel: LiftedSelection, mode: FreeTransformMode | null, from: Point, delta: Point, mods: Partial<TransformModifiers> = {}) => {
    const m = { shift: false, alt: false, ...mods };
    const to: Point = [from[0] + delta[0], from[1] + delta[1]];
    const g = beginGesture(sel, from, 1, mode, m)!;
    return gestureAt(stepGesture(g, to, m), to, m);
  };

  it('zoneAt por modo: canto, fora, meio, faixa, dentro e ponto (tabela de ftm-modes)', () => {
    const view = transformView(all());
    const at = (mode: FreeTransformMode | null | undefined, p: Point) => zoneAt(view, p, 1, mode);
    const zones: [string, Point][] = [
      ['corner', [250, 50]], ['out', [258, 42]], ['midright', [250, 100]], ['midtop', [150, 50]], ['bandtop', [100, 50]], ['bandright', [250, 75]], ['inside', [100, 120]],
    ];
    const want: Record<string, Record<string, TransformZone | null>> = {
      rotateSkew: {
        corner: { kind: 'rotate', corner: 'tr' }, out: null, midright: { kind: 'skew', side: 'r' }, midtop: { kind: 'skew', side: 't' },
        bandtop: { kind: 'move' }, bandright: { kind: 'move' }, inside: { kind: 'move' },
      },
      scale: {
        corner: { kind: 'scale', handle: 'tr', proportional: true }, out: null, midright: { kind: 'scale', handle: 'r' }, midtop: { kind: 'scale', handle: 't' },
        bandtop: { kind: 'move' }, bandright: { kind: 'move' }, inside: { kind: 'move' },
      },
      distort: {
        corner: { kind: 'distort', handle: 'tr' }, out: null, midright: { kind: 'distort', handle: 'r' }, midtop: { kind: 'distort', handle: 't' },
        bandtop: { kind: 'move' }, bandright: { kind: 'move' }, inside: { kind: 'move' },
      },
    };
    for (const [mode, table] of Object.entries(want)) {
      for (const [name, p] of zones) expect(at(mode as FreeTransformMode, p), `${mode}/${name}`).toEqual(table[name]);
    }
    // O modo livre continua o: anel de giro, faixa que inclina; o Envelope tem as zonas próprias (teste abaixo).
    expect(at(null, [258, 42])).toEqual({ kind: 'rotate', corner: 'tr' });
    expect(at(undefined, [100, 50])).toEqual({ kind: 'skew', side: 't' });
    expect(at('envelope', [250, 50])).toEqual({ kind: 'envelope', handle: { kind: 'point', index: 2 } });
    // O ponto: nos dois primeiros modos arrasta o ponto; no Distort ele não existe (é só a zona de dentro).
    expect(at('rotateSkew', [150, 100])).toEqual({ kind: 'pivot' });
    expect(at('scale', [150, 100])).toEqual({ kind: 'pivot' });
    expect(at('distort', [150, 100])).toEqual({ kind: 'move' });
  });

  it('Scale: canto proporcional pelo menor fator, Shift tira a proporção, Alt em volta do ponto', () => {
    const sel = all();
    // ftm-modes: canto +30,-20: o menor fator (1,15) nos dois eixos, ancorado no canto de baixo à esquerda.
    expect(info(drag(sel, 'scale', [250, 50], [30, -20]))).toEqual([230, 115, 50, 35]);
    // Shift tira a proporção: escala livre, igual ao modo livre sem Shift.
    expect(info(drag(sel, 'scale', [250, 50], [30, -20], { shift: true }))).toEqual([230, 120, 50, 30]);
    expect(info(drag(sel, null, [250, 50], [30, -20]))).toEqual([230, 120, 50, 30]);
    // O modo livre com Shift continua proporcional.
    expect(info(drag(sel, null, [250, 50], [30, -20], { shift: true }))).toEqual([230, 115, 50, 35]);
    // Alt: proporcional em volta do ponto (1,3).
    expect(info(drag(sel, 'scale', [250, 50], [30, -20], { alt: true }))).toEqual([260, 130, 20, 35]);
    // O meio do lado escala um eixo, como no modo livre.
    expect(info(drag(sel, 'scale', [250, 100], [30, 15]))).toEqual([230, 100, 50, 50]);
    expect(info(drag(sel, 'scale', [150, 50], [30, -20]))).toEqual([200, 120, 50, 30]);
    expect(info(drag(sel, 'scale', [250, 100], [30, 15], { alt: true }))).toEqual([260, 100, 20, 50]);
  });

  it('Rotate and Skew: canto gira, Shift 45°, Alt canto oposto; meio inclina, Alt em volta do ponto', () => {
    const sel = all();
    const center: Point = [150, 100];
    // O canto gira como a zona de giro: o ângulo de (canto − centro) a (canto + deslocamento − centro).
    const turned = drag(sel, 'rotateSkew', [250, 50], [28, -28]);
    const degrees = ((Math.atan2(-78, 128) - Math.atan2(-50, 100)) * 180) / Math.PI;
    expect(turned.floating).toEqual(transformSelection(sel, rotateAbout(center, degrees)).floating);
    // Shift: ~22° vai a 0 e 45° é 45° (passos de 45°).
    expect(selectionChanged(drag(sel, 'rotateSkew', [250, 50], [30, 40], { shift: true }))).toBe(false);
    expect(drag(sel, 'rotateSkew', [250, 50], [11, 62], { shift: true }).floating).toEqual(transformSelection(sel, rotateAbout(center, 45)).floating);
    // Alt: em volta do canto oposto (50,150), que fica parado.
    const alt = drag(sel, 'rotateSkew', [250, 50], [30, 40], { alt: true });
    const expected = ((Math.atan2(-100 + 40, 200 + 30) - Math.atan2(-100, 200)) * 180) / Math.PI;
    expect(alt.floating).toEqual(transformSelection(sel, rotateAbout([50, 150], expected)).floating);
    // O meio do lado inclina aquele lado e o oposto fica (ftm-modes: o lado direito desce 15, a borda de cima anda 30).
    expect(info(drag(sel, 'rotateSkew', [250, 100], [30, 15]))).toEqual([200, 115, 50, 50]);
    expect(info(drag(sel, 'rotateSkew', [150, 50], [30, -20]))).toEqual([230, 100, 50, 50]);
    // Alt no meio: em volta do ponto (o lado oposto anda ao contrário).
    expect(info(drag(sel, 'rotateSkew', [250, 100], [30, 15], { alt: true }))).toEqual([200, 130, 50, 35]);
  });

  it('stepGesture recusa o movimento não convexo e volta a seguir o mouse', () => {
    const sel = deepFreeze(all());
    const m = { shift: false, alt: false };
    let g = beginGesture(sel, [250, 50], 1, 'distort', m)!;
    expect(g.zone).toEqual({ kind: 'distort', handle: 'tr' });
    expect(g.accepted).toBeUndefined();
    // Um passo válido: o deslocamento fica guardado e o gesto antigo não muda (imutável).
    const first = stepGesture(g, [252, 48], m);
    expect(first.accepted).toEqual([2, -2]);
    expect(g.accepted).toBeUndefined();
    g = first;
    // O canto em cima do vizinho (50,50), três cantos alinhados e além do oposto: recusados, vale o último aceito.
    for (const p of [[50, 50], [150, 100], [20, 180]] as Point[]) expect(stepGesture(g, p, m).accepted, JSON.stringify(p)).toEqual([2, -2]);
    // Volta a seguir o mouse num ponto válido, mesmo depois de ter passado por um inválido.
    expect(stepGesture(stepGesture(g, [20, 180], m), [200, 80], m).accepted).toEqual([-50, 30]);
    // Nos outros gestos o passo não faz nada.
    const scale = beginGesture(sel, [250, 50], 1, null, m)!;
    expect(stepGesture(scale, [300, 20], m)).toBe(scale);
    // Sem nenhum movimento aceito a seleção não muda.
    const refused = beginGesture(sel, [250, 50], 1, 'distort', m)!;
    expect(gestureAt(stepGesture(refused, [50, 50], m), [50, 50], m)).toBe(sel);
  });

  it('Ctrl no modo livre: alça vira Distort; Ctrl+Shift afunila', () => {
    const sel = all();
    const ctrl = { shift: false, alt: false, ctrl: true };
    expect(beginGesture(sel, [250, 50], 1, null, ctrl)!.zone).toEqual({ kind: 'distort', handle: 'tr' });
    expect(beginGesture(sel, [250, 100], 1, null, ctrl)!.zone).toEqual({ kind: 'distort', handle: 'r' });
    // O anel de giro, a faixa e o ponto não mudam com o Ctrl.
    expect(beginGesture(sel, [258, 42], 1, null, ctrl)!.zone).toEqual({ kind: 'rotate', corner: 'tr' });
    expect(beginGesture(sel, [100, 50], 1, null, ctrl)!.zone).toEqual({ kind: 'skew', side: 't' });
    expect(beginGesture(sel, [150, 100], 1, null, ctrl)!.zone).toEqual({ kind: 'pivot' });
    // Nos modos o Ctrl não troca a zona do modo.
    expect(beginGesture(sel, [250, 50], 1, 'scale', ctrl)!.zone).toEqual({ kind: 'scale', handle: 'tr', proportional: true });
    expect(ctrlDistortZone({ kind: 'scale', handle: 'r' }, false)).toEqual({ kind: 'scale', handle: 'r' });
    expect(ctrlDistortZone({ kind: 'move' }, true)).toEqual({ kind: 'move' });
    // O gesto com o Ctrl é o do Distort, com e sem Shift.
    const run = (mods: TransformModifiers) => {
      const g = stepGesture(beginGesture(sel, [250, 50], 1, null, mods)!, [290, 20], mods);
      return gestureAt(g, [290, 20], mods);
    };
    expect(run(ctrl).floating).toEqual(distortSelection(sel, 'tr', [40, -30], false).floating);
    expect(run({ ...ctrl, shift: true }).floating).toEqual(distortSelection(sel, 'tr', [40, -30], true).floating);
    expect(run({ ...ctrl, shift: true }).floating).not.toEqual(run(ctrl).floating);
  });

  it('distortSelection: a caixa vira o quadrilátero, o ponto vai pela projetiva, reshaped liga e applied não muda', () => {
    const sel = deepFreeze(all());
    const out = distortSelection(sel, 'tr', [40, -30], false);
    expect(out.transform!.reshaped).toBe(true);
    expect(out.transform!.applied).toBeUndefined();
    // Canto de cima à direita = alça mostrada (250,50) + deslocamento; os outros três, a caixa de meio traço.
    expect(out.transform!.box).toEqual([[49.5, 49.5], [290, 20], [250.5, 150.5], [49.5, 150.5]]);
    expect(selectionChanged(out)).toBe(true);
    // Dois Distort seguidos partem do quadrilátero (ftm-d-twice): a origem do segundo é a caixa do primeiro.
    const twice = distortSelection(out, 'bl', [-10, 10], false);
    expect(twice.transform!.box[1]).toEqual([290, 20]);
    expect(twice.transform!.box[3]).toEqual([out.transform!.box[3][0] - 10, out.transform!.box[3][1] + 10]);
  });

  it('alignDistortedBox: depois de Ctrl+Z/Ctrl+Y a caixa volta à alinhada; afins não mudam', () => {
    const sel = deepFreeze(all());
    const distorted = distortSelection(sel, 'tr', [40, -30], false);
    const aligned = alignDistortedBox(distorted);
    const b = shapeBounds(distorted.floating)!;
    expect(aligned.transform!.box).toEqual([[b.minX - 0.5, b.minY - 0.5], [b.maxX + 0.5, b.minY - 0.5], [b.maxX + 0.5, b.maxY + 0.5], [b.minX - 0.5, b.maxY + 0.5]]);
    expect(aligned.transform!.pivot).toEqual(quantize([(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]));
    // reshaped fica: soltar ainda funde.
    expect(aligned.transform!.reshaped).toBe(true);
    // Seleção sem arraste, escala e giro: o mesmo objeto.
    expect(alignDistortedBox(sel)).toBe(sel);
    const scaled = transformSelection(sel, scaleAbout([50, 150], 1.15, 1.15));
    expect(alignDistortedBox(scaled)).toBe(scaled);
    const rotated = transformSelection(sel, rotateAbout([150, 100], 30));
    expect(alignDistortedBox(rotated)).toBe(rotated);
  });
});

describe('Envelope', () => {
  const envelopeOf = (sel: LiftedSelection) => transformView(sel).envelope!;

  it('zoneAt com o Envelope: ponto, tangente, dentro = mover, fora = null, sem ponto de transformação; Ctrl não faz Distort', () => {
    const view = transformView(all());
    expect(zoneAt(view, [250, 50], 1, 'envelope')).toEqual({ kind: 'envelope', handle: { kind: 'point', index: 2 } });
    expect(zoneAt(view, [250, 100], 1, 'envelope')).toEqual({ kind: 'envelope', handle: { kind: 'point', index: 3 } });
    // Tangente a 1/3 do meio lado de cima: x = 50 + 200/3 / 2... (a das linhas: 83,33 em y = 50).
    expect(zoneAt(view, [83.33, 50], 1, 'envelope')).toEqual({ kind: 'envelope', handle: { kind: 'tangent', index: 0 } });
    // Dentro do contorno, longe de alças: mover; no lugar do ponto de transformação também (ele não existe).
    expect(zoneAt(view, [150, 100], 1, 'envelope')).toEqual({ kind: 'move' });
    expect(zoneAt(view, [120, 70], 1, 'envelope')).toEqual({ kind: 'move' });
    expect(zoneAt(view, [20, 20], 1, 'envelope')).toBeNull();
    expect(zoneAt(view, [258, 42], 1, 'envelope')).toBeNull();
    // Ctrl no Envelope: a zona do Envelope fica (só o modo livre faz o Distort).
    const g = beginGesture(all(), [250, 50], 1, 'envelope', { shift: false, alt: false, ctrl: true });
    expect(g?.zone.kind).toBe('envelope');
    expect(beginGesture(all(), [250, 50], 1, null, { shift: false, alt: false, ctrl: true })?.zone.kind).toBe('distort');
  });

  it('looseEnvelopeView: alças na caixa das linhas (cheio) e na com meio traço (só traço)', () => {
    const filled = looseEnvelopeView(all())!;
    expect(filled.shown.points[2]).toEqual([250, 50]);
    expect(filled.from.points[2]).toEqual([250.5, 49.5]);
    expect(filled.box).toEqual({ minX: 49.5, minY: 49.5, maxX: 250.5, maxY: 150.5 });
    const strokeOnly = marqueeSelect(mergeShapes({ edges: [] }, rectangleShape({ left: 50, top: 50, right: 250, bottom: 150 }, null, BLACK)), { left: 30, top: 30, right: 280, bottom: 180 });
    const lines = looseEnvelopeView(strokeOnly)!;
    expect(lines.shown.points[2]).toEqual([250.5, 49.5]);
    // Com dx, dy a vista anda junto.
    const moved = { ...all(), dx: 10, dy: 5 };
    expect(looseEnvelopeView(moved)!.shown.points[0]).toEqual([60, 55]);
  });

  it('envelopeSelection: o 2º arraste parte das alças do 1º e refaz da base; seleção nova ou forma mudada recomeça na caixa', () => {
    const first = envelopeSelection(all(), { kind: 'point', index: 2 }, [40, -30], false);
    expect(first).not.toBe(all());
    expect(first.transform?.reshaped).toBe(true);
    expect(first.transform?.envelope).toBeDefined();
    // O canto das linhas (250,50) + (40,-30).
    const view1 = envelopeOf(first);
    expect(view1.shown.points[2]).toEqual([290, 20]);
    // 2º arraste: o ponto do meio de baixo (índice 5) +0,+20; o canto de cima continua em (290,20) e a forma parte da base.
    const second = envelopeSelection(first, { kind: 'point', index: 5 }, [0, 20], false);
    expect(second.transform!.envelope!.base).toBe(first.transform!.envelope!.base);
    expect(second.transform!.envelope!.envelope.points[2]).toEqual([290, 20]);
    expect(second.transform!.envelope!.envelope.points[5]![1]).toBeCloseTo(view1.shown.points[5]![1] + 20, 9);
    // A forma mudada por outro gesto (escala) invalida a sessão: a caixa recomeça na forma deformada.
    const scaled = transformSelection(first, scaleAbout([0, 0], 2, 2));
    expect(envelopeOf(scaled).shown.points[0]).not.toEqual(view1.shown.points[0]);
    expect(scaled.transform?.envelope).toBeUndefined();
    // Deslocamento nulo: a mesma seleção.
    expect(envelopeSelection(all(), { kind: 'point', index: 2 }, [0, 0], false)).toEqual(all());
    // Não muta.
    const frozen = deepFreeze(all());
    expect(() => envelopeSelection(frozen, { kind: 'point', index: 2 }, [40, -30], false)).not.toThrow();
  });

  it('envelopeAfterDrag dá a prévia; gestureAt não muda a forma fora da zona envelope', () => {
    const sel = all();
    const view = envelopeOf(sel);
    const zone: TransformZone = { kind: 'envelope', handle: { kind: 'point', index: 2 } };
    const env = envelopeAfterDrag(view, zone, [250, 50], [290, 20], NONE)!;
    expect(env.points[2]).toEqual([290, 20]);
    expect(envelopeAfterDrag(view, { kind: 'move' }, [250, 50], [290, 20], NONE)).toBeNull();
    // A prévia não toca a seleção; o soltar (gestureAt) refaz a forma.
    const g = beginGesture(sel, [250, 50], 1, 'envelope')!;
    const done = gestureAt(g, [290, 20], NONE);
    expect(done.floating).not.toBe(sel.floating);
    expect(shapeBounds(done.floating)!.minY).toBeLessThan(25);
    // Mover continua mover no modo Envelope.
    const mover = beginGesture(sel, [150, 100], 1, 'envelope')!;
    expect(gestureAt(mover, [160, 110], NONE).floating).toBe(sel.floating);
  });

  it('alignDistortedBox tira a sessão do Envelope (Ctrl+Z / Ctrl+Y)', () => {
    const first = envelopeSelection(all(), { kind: 'point', index: 2 }, [40, -30], false);
    const aligned = alignDistortedBox(first);
    expect(aligned.transform?.envelope).toBeUndefined();
    expect(aligned.transform?.reshaped).toBe(true);
    expect(aligned.floating).toBe(first.floating);
  });
});

describe('seta das alças', () => {
  const HANDLES: readonly (Corner | BoxSide)[] = ['tl', 't', 'tr', 'r', 'br', 'b', 'bl', 'l'];
  const DIRECTIONS: readonly number[] = [0, 45, 90, 135];
  const arrows = (box: Quad): Record<Corner | BoxSide, HandleArrow> =>
    Object.fromEntries(HANDLES.map((h) => [h, handleArrow(box, h)])) as Record<Corner | BoxSide, HandleArrow>;
  const rectBox = (x: number, y: number, w: number, h: number): Quad => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const UPRIGHT = { tl: 45, t: 90, tr: 135, r: 0, br: 45, b: 90, bl: 135, l: 0 };
  /** A caixa 200 x 100 em (175,150) girada `deg` graus em torno do centro, como o giro da Free Transform. */
  const turned = (deg: number): Quad => rectBox(175, 150, 200, 100).map((p) => applyMatrix(rotateAbout([275, 200], deg), p)) as unknown as Quad;

  it('canto na diagonal em qualquer proporção, meio de lado na perpendicular', () => {
    for (const box of [rectBox(175, 150, 200, 100), rectBox(75, 180, 400, 40), rectBox(255, 20, 40, 400), rectBox(75, 180, 402, 17.35)]) {
      expect(arrows(box), JSON.stringify(box)).toEqual(UPRIGHT);
    }
    expect(arrows(rectBox(0, 0, 4, 4))).toEqual(UPRIGHT);
    expect(arrows(rectBox(0, 0, 1000, 2))).toEqual(UPRIGHT);
    // O ângulo exato do canto é o da diagonal de um quadrado, e o do meio de lado é o do eixo.
    const wide = rectBox(75, 180, 400, 40);
    expect(handleArrowAngle(wide, 'tl')).toBeCloseTo(45, 9);
    expect(handleArrowAngle(wide, 'tr')).toBeCloseTo(135, 9);
    expect(handleArrowAngle(wide, 'r')).toBeCloseTo(0, 9);
    expect(handleArrowAngle(wide, 't')).toBeCloseTo(90, 9);
  });

  it('caixa girada gira as setas de 45 em 45°', () => {
    const at30 = { tl: 90, t: 135, tr: 0, r: 45, br: 90, b: 135, bl: 0, l: 45 };
    const box = turned(30);
    expect(box[0][0]).toBeCloseTo(213.4, 1);
    expect(box[0][1]).toBeCloseTo(106.7, 1);
    expect(arrows(box)).toEqual(at30);
    expect(arrows(turned(20))).toEqual(UPRIGHT);
    expect(arrows(turned(25))).toEqual(at30);
    expect(arrows(turned(-30))).toEqual({ tl: 0, t: 45, tr: 90, r: 135, br: 0, b: 45, bl: 90, l: 135 });
    // Deitada a 90°, cada alça fica com a seta que a vizinha tinha.
    expect(arrows(turned(90))).toEqual({ tl: 135, t: 0, tr: 45, r: 90, br: 135, b: 0, bl: 45, l: 90 });
    // A seta é uma reta e não tem sentido: a 180° sai igual à caixa sem giro.
    expect(arrows(turned(180))).toEqual(UPRIGHT);
  });

  it('caixa espelhada dá a mesma seta no mesmo lugar', () => {
    const [tl, tr, br, bl] = turned(30);
    // Espelho na horizontal: a ordem anti-horária [tr, tl, bl, br] põe cada alça no ponto da tela da alça do outro lado.
    const mirrored: Quad = [tr, tl, bl, br];
    const sameH: Record<Corner | BoxSide, Corner | BoxSide> = { tl: 'tr', tr: 'tl', br: 'bl', bl: 'br', t: 't', b: 'b', l: 'r', r: 'l' };
    for (const h of HANDLES) expect(handleArrow(mirrored, h), `alça ${h}`).toBe(handleArrow(turned(30), sameH[h]));
    // Espelho na vertical: [bl, br, tr, tl].
    const flipped: Quad = [bl, br, tr, tl];
    const sameV: Record<Corner | BoxSide, Corner | BoxSide> = { tl: 'bl', bl: 'tl', tr: 'br', br: 'tr', t: 'b', b: 't', l: 'l', r: 'r' };
    for (const h of HANDLES) expect(handleArrow(flipped, h), `alça ${h}`).toBe(handleArrow(turned(30), sameV[h]));
  });

  it('caixa inclinada: meio pela perpendicular ao lado, canto pela bissetriz', () => {
    // Inclinação horizontal de 30°: o meio de cima fica vertical e o dos lados segue o lado inclinado.
    const horizontal: Quad = [[-228.45, 90], [-68.45, 90], [-91.55, 130], [-251.55, 130]];
    expect(arrows(horizontal)).toEqual({ tl: 45, t: 90, tr: 135, r: 45, br: 45, b: 90, bl: 135, l: 45 });
    expect(handleArrowAngle(horizontal, 'r')).toBeCloseTo(30, 1);
    // Inclinação vertical de 30°: o lado de cima está a 30° e os cantos continuam nas diagonais.
    const vertical: Quad = [[60, 136.18], [220, 43.82], [220, 83.82], [60, 176.18]];
    expect(arrows(vertical)).toEqual({ tl: 45, t: 45, tr: 135, r: 0, br: 45, b: 45, bl: 135, l: 0 });
  });

  it('na fronteira exata a seta fica no eixo', () => {
    // Inclinação horizontal de 45°: a bissetriz do canto cai em 67,5° e 157,5°, no meio de duas setas.
    const edge: Quad = [[80, 320], [240, 320], [200, 360], [40, 360]];
    expect(handleArrowAngle(edge, 'tl')).toBeCloseTo(67.5, 9);
    expect(handleArrowAngle(edge, 'tr')).toBeCloseTo(157.5, 9);
    expect(arrows(edge)).toMatchObject({ tl: 90, tr: 0, br: 90, bl: 0 });
    // Fora da fronteira vale a seta mais perto: o meio da direita acompanha o giro da caixa.
    expect(handleArrow(turned(22.3), 'r')).toBe(0);
    expect(handleArrow(turned(22.7), 'r')).toBe(45);
    expect(handleArrow(turned(67.3), 'r')).toBe(45);
    expect(handleArrow(turned(67.7), 'r')).toBe(90);
  });

  it('reta e ponto têm seta definida', () => {
    const lines: Quad[] = [
      [[100, 300], [400, 300], [400, 300], [100, 300]],
      [[480, 50], [480, 50], [480, 350], [480, 350]],
      [[7, 7], [7, 7], [7, 7], [7, 7]],
    ];
    for (const box of lines) {
      expect(arrows(box), JSON.stringify(box)).toEqual(UPRIGHT);
      for (const h of HANDLES) expect(Number.isFinite(handleArrowAngle(box, h)), `${h} de ${JSON.stringify(box)}`).toBe(true);
    }
  });

  it('no quadrilátero do Distort usa os lados de verdade', () => {
    // O trapézio largo: a direção do centro até a alça daria 0°, 90°, 0° e 0°.
    const trapezoid: Quad = [[0, 0], [400, 0], [380, 40], [20, 40]];
    expect(arrows(trapezoid)).toMatchObject({ tl: 45, t: 90, r: 45, bl: 135 });
    expect(handleArrowAngle(trapezoid, 'tl')).toBeCloseTo(31.7, 1);
    expect(handleArrowAngle(trapezoid, 'r')).toBeCloseTo(26.6, 1);
    expect(handleArrowAngle(trapezoid, 'bl')).toBeCloseTo(121.7, 1);
    // Triângulo e caixa achatada sobre si mesma: seta definida, sem NaN.
    const flat: Quad[] = [[[0, 0], [100, 0], [100, 0], [0, 50]], [[0, 0], [100, 0], [0, 0], [100, 0]], [[0, 0], [10, 10], [20, 20], [30, 30]]];
    for (const box of flat) for (const h of HANDLES) expect(DIRECTIONS, `${h} de ${JSON.stringify(box)}`).toContain(handleArrow(box, h));
  });

  it('não muta a caixa e devolve sempre uma das quatro direções', () => {
    const frozen = deepFreeze(turned(37));
    for (const h of HANDLES) expect(DIRECTIONS).toContain(handleArrow(frozen, h));
    for (let deg = 0; deg < 360; deg += 7) for (const h of HANDLES) expect(DIRECTIONS, `${deg}° ${h}`).toContain(handleArrow(turned(deg), h));
  });
});
