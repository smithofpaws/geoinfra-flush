import { describe, expect, it } from 'vitest';
import { barBitmapFill } from './bitmapFill';
import type { FrameContent } from './document';
import { paintContent } from './drawingObject';
import { emptyHistory, record, undo } from './history';
import { eyedropper, inkBottle, paintBucket, pixelPickColor, regionLocator } from './paint';
import { emptyShape, fillAt, lineShape, mergeShapes, ovalShape, rectangleShape, summarizeShape, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };
const GREEN_INK = { color: '#00ff00', thickness: 1 };
const R = { left: 50, top: 50, right: 250, bottom: 150 };

const draw = (...shapes: Shape[]) => shapes.reduce(mergeShapes, emptyShape());
const area = (s: Shape, color: string) => summarizeShape(s).fills[color]?.area ?? 0;

describe('paintBucket', () => {
  it('preenche um retângulo só de traço e não faz nada fora dele', () => {
    const s = draw(rectangleShape(R, null, BLACK));
    expect(paintBucket(s, [300, 100], RED)).toBeNull();
    const painted = paintBucket(s, [150, 100], RED)!;
    expect(area(painted, RED.color)).toBeCloseTo(200 * 100, 3);
    expect(summarizeShape(painted).strokes[BLACK.color]!.edges).toBe(4);
  });

  it('troca a cor de um preenchimento e devolve a mesma forma se a cor já é essa', () => {
    const s = draw(rectangleShape(R, RED, BLACK));
    expect(paintBucket(s, [150, 100], RED)).toBe(s);
    const painted = paintBucket(s, [150, 100], BLUE)!;
    expect(area(painted, BLUE.color)).toBeCloseTo(20000, 3);
    expect(area(painted, RED.color)).toBe(0);
  });

  it('pinta só um lado de uma linha que corta o preenchimento', () => {
    const s = draw(rectangleShape(R, RED, BLACK), lineShape([150, 30], [150, 170], BLACK));
    const painted = paintBucket(s, [100, 100], BLUE)!;
    expect(area(painted, BLUE.color)).toBeCloseTo(100 * 100, 3);
    expect(area(painted, RED.color)).toBeCloseTo(100 * 100, 3);
  });

  it('une regiões vizinhas sem traço quando ficam da mesma cor', () => {
    const s = draw(rectangleShape(R, RED, null), rectangleShape({ left: 150, top: 50, right: 250, bottom: 150 }, BLUE, null));
    const painted = paintBucket(s, [200, 100], RED)!;
    expect(summarizeShape(painted).fills[RED.color]).toEqual({ area: expect.closeTo(20000, 3), regions: 1 });
    expect(painted.edges.length).toBe(4);
  });

  it('respeita buracos: o anel em volta de um oval e o próprio oval', () => {
    const s = draw(rectangleShape(R, null, BLACK), ovalShape({ left: 120, top: 70, right: 180, bottom: 130 }, null, BLACK));
    const oval = area(draw(ovalShape({ left: 120, top: 70, right: 180, bottom: 130 }, RED, null)), RED.color);
    expect(area(paintBucket(s, [70, 100], RED)!, RED.color)).toBeCloseTo(20000 - oval, 3);
    expect(area(paintBucket(s, [150, 100], RED)!, RED.color)).toBeCloseTo(oval, 3);
  });

  it('uma linha solta dentro da região fica com a cor nova dos dois lados', () => {
    const s = draw(rectangleShape(R, null, BLACK), lineShape([100, 80], [200, 120], BLACK));
    const painted = paintBucket(s, [70, 70], RED)!;
    expect(area(painted, RED.color)).toBeCloseTo(20000, 3);
    const line = painted.edges.find((e) => e.seg.a[0] === 100 || e.seg.b[0] === 100)!;
    expect([line.left?.color, line.right?.color]).toEqual([RED.color, RED.color]);
  });
});

describe('inkBottle', () => {
  it('num preenchimento sem traço, põe traço em toda a borda', () => {
    const s = draw(rectangleShape(R, RED, null));
    const inked = inkBottle(s, [150, 100], GREEN_INK, 2)!;
    expect(summarizeShape(inked).strokes[GREEN_INK.color]).toEqual({ length: expect.closeTo(600, 3), edges: 4 });
    expect(inkBottle(inked, [150, 100], GREEN_INK, 2)).toBe(inked);
    expect(inkBottle(s, [300, 100], GREEN_INK, 2)).toBeNull();
  });

  it('num traço, troca todos os traços ligados (os quatro lados do retângulo)', () => {
    const s = draw(rectangleShape(R, RED, BLACK));
    const inked = inkBottle(s, [150, 50], GREEN_INK, 2)!;
    expect(summarizeShape(inked).strokes[GREEN_INK.color]!.edges).toBe(4);
    expect(summarizeShape(inked).strokes[BLACK.color]).toBeUndefined();
  });

  it('para onde a cor do traço muda', () => {
    const s = draw(rectangleShape(R, RED, BLACK));
    // Lado de cima vermelho, os outros três pretos.
    const oneRed = { edges: s.edges.map((e) => (e.seg.a[1] === 50 && e.seg.b[1] === 50 ? { ...e, stroke: { color: '#ff0000', thickness: 1 } } : e)) };
    // Clicar num lado preto muda só os três pretos; clicar no vermelho, só o vermelho.
    expect(summarizeShape(inkBottle(oneRed, [250, 100], GREEN_INK, 2)!).strokes).toEqual({
      '#ff0000': { length: expect.closeTo(200, 3), edges: 1 },
      [GREEN_INK.color]: { length: expect.closeTo(400, 3), edges: 3 },
    });
    expect(summarizeShape(inkBottle(oneRed, [150, 50], GREEN_INK, 2)!).strokes[BLACK.color]!.edges).toBe(3);
  });

  it('para onde a espessura do traço muda (como o original: o roteiro de ações ink-thickness)', () => {
    const s = draw(rectangleShape(R, RED, BLACK));
    const thickTop = { edges: s.edges.map((e) => (e.seg.a[1] === 50 && e.seg.b[1] === 50 ? { ...e, stroke: { ...BLACK, thickness: 3 } } : e)) };
    const inked = inkBottle(thickTop, [250, 100], GREEN_INK, 2)!;
    expect(summarizeShape(inked).strokes[GREEN_INK.color]!.edges).toBe(3);
    expect(inked.edges.find((e) => e.seg.a[1] === 50 && e.seg.b[1] === 50)!.stroke).toEqual({ ...BLACK, thickness: 3 });
  });

  it('numa linha que cruza o retângulo, para no cruzamento', () => {
    const s = draw(rectangleShape(R, RED, BLACK), lineShape([200, 100], [300, 60], BLACK));
    // Trecho de fora da linha: só ele muda.
    const outside = inkBottle(s, [275, 70], GREEN_INK, 2)!;
    expect(summarizeShape(outside).strokes[GREEN_INK.color]!.edges).toBe(1);
    expect(summarizeShape(outside).strokes[GREEN_INK.color]!.length).toBeCloseTo(Math.hypot(50, 20), 3);
    // Contorno do retângulo: muda inteiro, sem os trechos da linha.
    const border = inkBottle(s, [150, 50], GREEN_INK, 2)!;
    expect(summarizeShape(border).strokes[GREEN_INK.color]!.length).toBeCloseTo(600, 3);
    expect(summarizeShape(border).strokes[BLACK.color]!.edges).toBe(2);
  });
});

describe('eyedropper', () => {
  it('pega o traço perto da borda e o preenchimento no meio', () => {
    const s = draw(rectangleShape(R, RED, BLACK));
    expect(eyedropper(s, [150, 50.5], 2)).toEqual({ kind: 'stroke', stroke: BLACK });
    expect(eyedropper(s, [150, 100], 2)).toEqual({ kind: 'fill', fill: RED });
    expect(eyedropper(s, [400, 100], 2)).toBeNull();
  });
});

describe('pixelPickColor', () => {
  it('pixelPickColor: o pixel guardado com o alfa; sem alfa, opaco; alfa 0 vira #01010100', () => {
    // Com alfa: R, G, B como o item os guarda (já escurecidos pelo alfa) e o alfa guardado.
    expect(pixelPickColor([60, 60, 95, 132], true)).toBe('#3c3c5f84');
    expect(pixelPickColor([3, 5, 16, 34], true)).toBe('#03051022');
    // Opaco: sem o "ff" no fim, como toda cor do documento.
    expect(pixelPickColor([216, 23, 187, 255], true)).toBe('#d817bb');
    // Item sem alfa (lossless sem alfa, JPEG): o alfa do pixel não conta, a cor é opaca.
    expect(pixelPickColor([255, 0, 255, 17], false)).toBe('#ff00ff');
    expect(pixelPickColor([0, 200, 200, 0], false)).toBe('#00c8c8');
    // Pixel transparente: #010101 com alfa 0, seja qual for o RGB guardado.
    expect(pixelPickColor([0, 0, 0, 0], true)).toBe('#01010100');
    expect(pixelPickColor([9, 9, 9, 0], true)).toBe('#01010100');
  });
});

describe('regionLocator', () => {
  it('mesma chave dentro de uma região, "outside" fora de tudo, regiões divididas por traço são diferentes', () => {
    const split = draw(rectangleShape(R, RED, BLACK), lineShape([150, 40], [150, 160], BLACK));
    const at = regionLocator(split);
    expect(at([100, 100])).toBe(at([120, 70]));
    expect(at([200, 100])).toBe(at([240, 140]));
    expect(at([100, 100])).not.toBe(at([200, 100]));
    expect(at([400, 100])).toBe('outside');
    expect(at([150, 30])).toBe('outside');
  });

  it('o vão entre dois retângulos é "outside"; uma ilha dentro de um buraco é outra região', () => {
    const gap = draw(rectangleShape({ left: 0, top: 0, right: 90, bottom: 100 }, RED, BLACK), rectangleShape({ left: 110, top: 0, right: 200, bottom: 100 }, BLUE, BLACK));
    expect(regionLocator(gap)([100, 50])).toBe('outside');
    const donut = draw(rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, RED, BLACK), rectangleShape({ left: 20, top: 20, right: 80, bottom: 80 }, null, BLACK), rectangleShape({ left: 40, top: 40, right: 60, bottom: 60 }, BLUE, BLACK));
    const at = regionLocator(donut);
    expect(at([10, 10])).not.toBe(at([30, 30]));
    expect(at([30, 30])).not.toBe(at([50, 50]));
    expect(at([10, 10])).not.toBe('outside');
  });

  it('é calculado uma vez e serve para muitas amostras', () => {
    const at = regionLocator(draw(rectangleShape(R, RED, BLACK)));
    expect(at([100, 100])).toBe(at([101, 100]));
  });
});

// ---------- Gap Size ----------

const L = (a: [number, number], b: [number, number]): Shape => lineShape(a, b, BLACK);
/** Retângulo de 4 retas (25,30)-(95,90) com a falha de `from` a `to` no lado de cima. */
const gapBox = (from: number, to: number): Shape =>
  draw(L([25, 30], [25, 90]), L([95, 30], [95, 90]), L([25, 90], [95, 90]), L([25, 30], [from, 30]), L([to, 30], [95, 30]));
const unstroked = (s: Shape) => s.edges.filter((e) => !e.stroke);
const sameSegment = (e: Shape['edges'][number], a: [number, number], b: [number, number]) =>
  (e.seg.a[0] === a[0] && e.seg.a[1] === a[1] && e.seg.b[0] === b[0] && e.seg.b[1] === b[1]) ||
  (e.seg.a[0] === b[0] && e.seg.a[1] === b[1] && e.seg.b[0] === a[0] && e.seg.b[1] === a[1]);

describe('paintBucket com Gap Size', () => {
  it("Gap Size: Don't Close Gaps dá o mesmo de sem opções", () => {
    const open = gapBox(58, 62);
    expect(paintBucket(open, [60, 60], RED, { gap: 'none', pixel: 1 })).toBeNull();
    expect(paintBucket(open, [60, 60], RED)).toBeNull();
    const closed = draw(rectangleShape(R, null, BLACK), lineShape([100, 80], [200, 120], BLACK));
    expect(paintBucket(closed, [70, 70], RED, { gap: 'none', pixel: 1 })).toEqual(paintBucket(closed, [70, 70], RED));
    // Com uma opção de fechar mas sem passagem nenhuma o resultado é o de sempre.
    expect(paintBucket(closed, [70, 70], RED, { gap: 'large', pixel: 1 })).toEqual(paintBucket(closed, [70, 70], RED));
    expect(paintBucket(closed, [300, 70], RED, { gap: 'large', pixel: 1 })).toBeNull();
  });

  it('Gap Size: fecha e pinta; o fechamento fica com a cor dentro e nada fora', () => {
    const painted = paintBucket(gapBox(58, 62), [60, 60], RED, { gap: 'medium', pixel: 1 })!;
    expect(painted).not.toBeNull();
    expect(area(painted, RED.color)).toBeCloseTo(70 * 60, 3);
    expect(summarizeShape(painted).fills[RED.color]!.regions).toBe(1);
    const [closure] = unstroked(painted);
    expect(unstroked(painted)).toHaveLength(1);
    expect(sameSegment(closure!, [58, 30], [62, 30])).toBe(true);
    expect(closure!.seg.line).toBe(true);
    expect([closure!.left, closure!.right].filter((f) => f?.color === RED.color)).toHaveLength(1);
    expect([closure!.left, closure!.right].filter((f) => f === null)).toHaveLength(1);
    // Os traços continuam os cinco de antes (a falha é só um espaço entre duas pontas).
    expect(summarizeShape(painted).strokes[BLACK.color]!.edges).toBe(5);
  });

  it('Gap Size: região ainda aberta devolve null', () => {
    // 3 px em cima e 8 px à direita: com Medium a da direita continua aberta e nada muda.
    const s = draw(L([25, 30], [25, 90]), L([25, 90], [95, 90]), L([25, 30], [58, 30]), L([61, 30], [95, 30]), L([95, 30], [95, 56]), L([95, 64], [95, 90]));
    expect(paintBucket(s, [60, 60], RED, { gap: 'medium', pixel: 1 })).toBeNull();
    expect(paintBucket(s, [60, 60], RED, { gap: 'small', pixel: 1 })).toBeNull();
    const large = paintBucket(s, [60, 60], RED, { gap: 'large', pixel: 1 })!;
    expect(area(large, RED.color)).toBeCloseTo(70 * 60, 3);
    expect(unstroked(large)).toHaveLength(2);
  });

  it('Gap Size: só ficam os fechamentos da borda da região clicada', () => {
    // E15: um retângulo pequeno só de traço logo abaixo da falha (58 a 62). Fecham os cantos dele até o lado de cima; as
    // pontas da falha não se ligam (o bolso de cima, com a falha, é de fora).
    const s = draw(
      L([25, 30], [25, 90]),
      L([25, 90], [95, 90]),
      L([95, 30], [95, 90]),
      L([25, 30], [58, 30]),
      L([62, 30], [95, 30]),
      rectangleShape({ left: 55, top: 32, right: 65, bottom: 40 }, null, BLACK),
    );
    const painted = paintBucket(s, [40, 75], RED, { gap: 'medium', pixel: 1 })!;
    expect(painted).not.toBeNull();
    const closures = unstroked(painted);
    expect(closures).toHaveLength(2);
    expect(closures.some((e) => sameSegment(e, [55, 32], [55, 30]))).toBe(true);
    expect(closures.some((e) => sameSegment(e, [65, 32], [65, 30]))).toBe(true);
    // O retângulo pequeno e o bolso não ganham cor (a região clicada é o resto).
    expect(area(painted, RED.color)).toBeCloseTo(70 * 60 - 10 * 8 - 10 * 2, 3);
    // A mesma cena sem o retângulo pequeno fecha só ponta a ponta.
    const plain = paintBucket(gapBox(58, 62), [40, 75], RED, { gap: 'medium', pixel: 1 })!;
    expect(unstroked(plain)).toHaveLength(1);
  });

  it('Gap Size: reta solta perto da borda divide região já fechada', () => {
    // E6: uma reta solta sobe do lado de baixo e para a 3 px do de cima; o fechamento a leva até o lado de cima.
    const s = draw(rectangleShape({ left: 25, top: 150, right: 95, bottom: 210 }, null, BLACK), L([60, 210], [60, 153]));
    const left = paintBucket(s, [40, 180], RED, { gap: 'medium', pixel: 1 })!;
    expect(area(left, RED.color)).toBeCloseTo(35 * 60, 3);
    expect(unstroked(left)).toHaveLength(1);
    expect(sameSegment(unstroked(left)[0]!, [60, 150], [60, 153])).toBe(true);
    // Do outro lado, a metade da direita.
    expect(area(paintBucket(s, [80, 180], RED, { gap: 'medium', pixel: 1 })!, RED.color)).toBeCloseTo(35 * 60, 3);
    // Com 8 px de folga a reta não chega: com Medium (6) a região é uma só, com Large (10) divide.
    const far = draw(rectangleShape({ left: 25, top: 150, right: 95, bottom: 210 }, null, BLACK), L([60, 210], [60, 158]));
    expect(area(paintBucket(far, [40, 180], RED, { gap: 'medium', pixel: 1 })!, RED.color)).toBeCloseTo(70 * 60, 3);
    expect(area(paintBucket(far, [40, 180], RED, { gap: 'large', pixel: 1 })!, RED.color)).toBeCloseTo(35 * 60, 3);
  });

  it('Gap Size: região que já tem a cor devolve a mesma forma', () => {
    const filled = draw(rectangleShape({ left: 25, top: 150, right: 95, bottom: 210 }, RED, BLACK), L([60, 210], [60, 153]));
    expect(paintBucket(filled, [40, 180], RED, { gap: 'medium', pixel: 1 })).toBe(filled);
    // Uma região que o fechamento acabou de pintar, clicada de novo (agora fechada), também não muda.
    const once = paintBucket(gapBox(58, 62), [60, 60], RED, { gap: 'medium', pixel: 1 })!;
    expect(paintBucket(once, [60, 60], RED, { gap: 'medium', pixel: 1 })).toBe(once);
    // E com outra cor, só troca a cor (o fechamento já é uma aresta).
    const blue = paintBucket(once, [60, 60], BLUE, { gap: 'medium', pixel: 1 })!;
    expect(area(blue, BLUE.color)).toBeCloseTo(70 * 60, 3);
    expect(area(blue, RED.color)).toBe(0);
    expect(blue.edges).toHaveLength(once.edges.length);
  });

  it('Gap Size: o zoom muda o que fecha (pixel 0,5 e 2)', () => {
    const s = gapBox(58, 62);
    const at = (gap: 'small' | 'medium' | 'large', pixel: number) => paintBucket(s, [60, 60], RED, { gap, pixel });
    // A falha tem 4 px: a 100% fecha com Medium (6) e Large (10); a 200% o limite cai à metade e a 50% dobra.
    expect(at('medium', 1)).not.toBeNull();
    expect(at('medium', 0.5)).toBeNull();
    expect(at('large', 0.5)).not.toBeNull();
    expect(at('small', 1)).toBeNull();
    expect(at('small', 2)).toBeNull();
    expect(at('small', 2.5)).not.toBeNull();
    expect(at('medium', 2)).not.toBeNull();
  });

  it('um clique com Gap Size é uma mudança só (um passo); clique sem mudança ou em região aberta não grava passo', () => {
    const start: FrameContent = { shape: gapBox(58, 62), elements: [] };
    let present = start;
    let steps = emptyHistory<FrameContent>();
    // O que o StageArea faz: um passo de Desfazer por clique que muda o desenho.
    const click = (p: [number, number], gap: 'none' | 'small' | 'medium' | 'large') => {
      const r = paintContent(present, p, 2, (shape) => paintBucket(shape, p, RED, { gap, pixel: 1 }));
      if (r.kind !== 'painted' || !r.changed) return r.kind;
      steps = record(steps, present);
      present = r.content;
      return r.kind;
    };
    expect(click([60, 60], 'small')).toBe('none');
    expect(click([60, 60], 'none')).toBe('none');
    expect(steps.past).toHaveLength(0);
    expect(click([60, 60], 'medium')).toBe('painted');
    expect(steps.past).toHaveLength(1);
    expect(area(present.shape, RED.color)).toBeCloseTo(70 * 60, 3);
    // De novo na mesma região (agora fechada) e fora de tudo: sem passo.
    expect(click([60, 60], 'medium')).toBe('painted');
    expect(click([300, 300], 'medium')).toBe('none');
    expect(steps.past).toHaveLength(1);
    // O Desfazer devolve o contorno sem cor e sem fechamento.
    const back = undo(steps, present)!;
    expect(back.present).toBe(start);
    expect(unstroked(back.present.shape)).toHaveLength(0);
    expect(area(back.present.shape, RED.color)).toBe(0);
  });
});

describe('paintBucket com bitmap', () => {
  const AZULEJO = barBitmapFill({ mediaId: 'media-1', width: 120, height: 80 });
  const A = { left: 50, top: 40, right: 250, bottom: 160 };
  const matrixOf = (s: Shape, p: [number, number]) => fillAt(s, p)!.bitmap!.matrix;

  it('o balde com bitmap centra na caixa da região', () => {
    const s = draw(rectangleShape(A, { color: '#cccccc' }, BLACK));
    // Onde quer que seja o clique, o bitmap 1:1 fica no meio da caixa da região.
    for (const click of [[100, 70], [240, 150], [150, 100]] as const) {
      const painted = paintBucket(s, [...click], AZULEJO)!;
      expect(matrixOf(painted, [150, 100])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 90, ty: 60 });
      expect(painted.edges.every((e) => e.right?.bitmap?.mediaId === 'media-1')).toBe(true);
      // O traço fica como estava.
      expect(painted.edges.map((e) => e.stroke)).toEqual(s.edges.map((e) => e.stroke));
    }
    // Uma região de buraco: a caixa é a da borda de fora.
    const holed = draw(rectangleShape(A, { color: '#cccccc' }, BLACK), rectangleShape({ left: 100, top: 60, right: 150, bottom: 100 }, null, BLACK));
    expect(matrixOf(paintBucket(holed, [60, 50], AZULEJO)!, [60, 50])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 90, ty: 60 });
  });

  it('o mesmo bitmap com a mesma matriz não regrava e o movido recentra', () => {
    const s = draw(rectangleShape(A, { color: '#cccccc' }, BLACK));
    const painted = paintBucket(s, [100, 70], AZULEJO)!;
    expect(paintBucket(painted, [240, 150], AZULEJO)).toBe(painted);
    const movedFill = { ...AZULEJO, bitmap: { ...AZULEJO.bitmap!, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 70 } } };
    const moved: Shape = { edges: painted.edges.map((e) => ({ ...e, right: movedFill })) };
    const again = paintBucket(moved, [100, 70], AZULEJO)!;
    expect(again).not.toBe(moved);
    expect(matrixOf(again, [150, 100])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 90, ty: 60 });
    // Outro bitmap na mesma região troca e recentra.
    const faixas = barBitmapFill({ mediaId: 'media-2', width: 48, height: 96 });
    expect(matrixOf(paintBucket(painted, [100, 70], faixas)!, [150, 100])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 126, ty: 52 });
  });

  it('com o Lock Fill o bitmap vai com a matriz travada dividida por 20, sem centrar', () => {
    const s = draw(rectangleShape(A, { color: '#cccccc' }, BLACK));
    const lock = { a: 20, b: 0, c: 0, d: 20, tx: -59.999, ty: -39.999 };
    const painted = paintBucket(s, [100, 70], AZULEJO, { gap: 'none', pixel: 1, lock })!;
    expect(matrixOf(painted, [150, 100])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: -59.999, ty: -39.999 });
    // A identidade do Lock Fill: um pixel do bitmap por twip.
    const tiny = paintBucket(s, [100, 70], AZULEJO, { gap: 'none', pixel: 1, lock: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } })!;
    expect(matrixOf(tiny, [150, 100])).toEqual({ a: 1 / 20, b: 0, c: 0, d: 1 / 20, tx: 0, ty: 0 });
  });
});
