import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ERASER_OPTIONS,
  ERASER_MODES,
  ERASER_TIPS,
  ERASER_TRAIL_COLOR,
  eraseAllOnLayers,
  eraseArea,
  eraserPass,
  eraserSweep,
  eraseSelectedFills,
  faucet,
  faucetClick,
  type EraserTip,
  type EraseTarget,
} from './eraser';
import { blankKeyframe, createDocument, createLayer, frameContentAt, type Doc, type GroupElement, type Layer } from './document';
import type { Point } from './geometry';
import { emptyHistory, record, undo } from './history';
import { commitSelection, floatingAtOffset, lift, moveSelection, partsAt, type LiftedSelection } from './selection';
import { emptyShape, fillLoops, lineShape, mergeShapes, ovalShape, rectangleShape, shapeBounds, summarizeShape, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };
const R = { left: 100, top: 100, right: 300, bottom: 200 };

const draw = (...shapes: Shape[]) => shapes.reduce(mergeShapes, emptyShape());
const round = (size: number): EraserTip => ({ kind: 'round', size });
const square = (size: number): EraserTip => ({ kind: 'square', size });
const area = (s: Shape, color: string) => summarizeShape(s).fills[color]?.area ?? 0;
const regions = (s: Shape, color: string) => summarizeShape(s).fills[color]?.regions ?? 0;
const strokeLength = (s: Shape) => Object.values(summarizeShape(s).strokes).reduce((sum, v) => sum + v.length, 0);
const strokedEdges = (s: Shape) => s.edges.filter((e) => e.stroke).length;

/** Pontos a cada 2 px ao longo do caminho, como o mouse mandaria. */
function path(corners: Point[], step = 2): Point[] {
  const out: Point[] = [corners[0]!];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1]!, corners[i]!];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

const sweepOf = (corners: Point[], tip = round(15), pixel = 1) => eraserSweep(path(corners), tip, pixel)!;
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
};

/** Nenhuma aresta sem traço com a mesma cor dos dois lados (inclusive null | null): nada solto. */
const noLooseEdges = (s: Shape) => s.edges.every((e) => e.stroke || (e.left?.color ?? null) !== (e.right?.color ?? null));
/** Os marcadores internos da chamada (traço do cortador, preenchimento da área) nunca ficam no resultado. */
const noMarkers = (s: Shape) => s.edges.every((e) => e.stroke?.color !== '#cut' && e.left?.color !== '#sweep' && e.right?.color !== '#sweep');

describe('opções da Eraser', () => {
  it('modos na ordem do flyout e dez pontas: redondas e depois quadradas', () => {
    expect(ERASER_MODES.map((m) => m.label)).toEqual(['Erase Normal', 'Erase Fills', 'Erase Lines', 'Erase Selected Fills', 'Erase Inside']);
    expect(ERASER_MODES.map((m) => m.mode)).toEqual(['normal', 'fills', 'lines', 'selectedFills', 'inside']);
    expect(ERASER_TIPS).toHaveLength(10);
    expect(ERASER_TIPS.slice(0, 5).every((t) => t.kind === 'round')).toBe(true);
    expect(ERASER_TIPS.slice(5).every((t) => t.kind === 'square')).toBe(true);
    expect(ERASER_TIPS.map((t) => t.size)).toEqual([5, 10, 15, 17.5, 20, 5, 10, 15, 17.5, 20]);
  });

  it('o padrão é Erase Normal, Faucet desligado e a redonda de 20', () => {
    expect(DEFAULT_ERASER_OPTIONS).toEqual({ mode: 'normal', tip: ERASER_TIPS[4], faucet: false });
  });

  it('ERASER_TRAIL_COLOR é branco e não depende da cor de fundo', () => {
    expect(ERASER_TRAIL_COLOR).toBe('#ffffff');
    // O rastro nunca olha para o documento: a constante não tem parâmetro.
    expect(typeof ERASER_TRAIL_COLOR).toBe('string');
  });
});

describe('eraserSweep', () => {
  it('eraserSweep: o tamanho é de tela (pixel = 1/zoom)', () => {
    const box = (tip: EraserTip, pixel: number) => {
      const b = shapeBounds(eraserSweep([[200, 150]], tip, pixel)!)!;
      return [b.maxX - b.minX, b.maxY - b.minY];
    };
    expect(box(round(20), 1)[0]).toBeCloseTo(20, 1);
    expect(box(round(20), 0.5)[0]).toBeCloseTo(10, 1);
    expect(box(round(15), 0.5)[1]).toBeCloseTo(7.5, 1);
    expect(box(square(15), 1)).toEqual([15, 15]);
    expect(box(square(20), 0.5)).toEqual([10, 10]);
  });

  it('um clique é a marca da ponta centrada no ponto; caminho vazio é null', () => {
    const b = shapeBounds(eraserSweep([[200, 150]], square(10))!)!;
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([195, 145, 205, 155]);
    const c = shapeBounds(eraserSweep([[200, 150]], round(10))!)!;
    expect((c.minX + c.maxX) / 2).toBeCloseTo(200, 1);
    expect((c.minY + c.maxY) / 2).toBeCloseTo(150, 1);
    expect(eraserSweep([], round(10))).toBeNull();
  });

  it('a ponta quadrada numa passada reta vira um retângulo de 4 retas', () => {
    const s = sweepOf([[100, 150], [200, 150]], square(10));
    expect(s.edges).toHaveLength(4);
    expect(s.edges.every((e) => e.seg.line)).toBe(true);
    const b = shapeBounds(s)!;
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([95, 145, 205, 155]);
  });

  it('a ponta quadrada numa diagonal é uma região só, sem arestas internas', () => {
    const s = sweepOf([[100, 100], [200, 160], [260, 120]], square(10));
    expect(regions(s, '#sweep')).toBe(1);
    expect(s.edges.every((e) => (e.left === null) !== (e.right === null))).toBe(true);
  });

  it('a ponta redonda numa passada reta tem as 2 retas do contorno', () => {
    const s = sweepOf([[100, 150], [200, 150]], round(15));
    expect(s.edges.filter((e) => e.seg.line)).toHaveLength(2);
  });
});

describe('eraseArea', () => {
  const rect = draw(rectangleShape(R, RED, BLACK));
  const through = sweepOf([[80, 150], [320, 150]]);

  it('Erase Normal: a passada que atravessa divide o preenchimento e corta o traço, sem traço nas arestas novas', () => {
    const r = eraseArea(rect, through, 'normal', [80, 150])!;
    expect(regions(r, RED.color)).toBe(2);
    expect(area(r, RED.color)).toBeCloseTo(200 * (50 - 7.5) + 200 * (50 - 7.5), 3);
    const cuts = r.edges.filter((e) => !e.stroke);
    expect(cuts).toHaveLength(2);
    expect(strokeLength(r)).toBeCloseTo(600 - 15 * 2, 3);
    expect(strokedEdges(r)).toBe(6);
    expect(noLooseEdges(r)).toBe(true);
    expect(noMarkers(r)).toBe(true);
  });

  it('Erase Normal: uma passada que não chega à borda abre um buraco', () => {
    const r = eraseArea(rect, sweepOf([[150, 150], [250, 150]]), 'normal', [150, 150])!;
    expect(regions(r, RED.color)).toBe(1);
    expect(area(r, RED.color)).toBeLessThan(20000 - 100 * 15);
    expect(strokeLength(r)).toBeCloseTo(600, 3);
    expect(r.edges.filter((e) => !e.stroke).every((e) => (e.left === null) !== (e.right === null))).toBe(true);
    expect(noMarkers(r)).toBe(true);
  });

  it('um clique apaga um ponto do formato da ponta', () => {
    const r = eraseArea(rect, eraserSweep([[200, 150]], round(15), 1)!, 'normal', [200, 150])!;
    expect(area(r, RED.color)).toBeCloseTo(20000 - Math.PI * 7.5 * 7.5, 0);
    const q = eraseArea(rect, eraserSweep([[200, 150]], square(10), 1)!, 'normal', [200, 150])!;
    expect(area(q, RED.color)).toBeCloseTo(20000 - 100, 3);
  });

  it('Erase Fills: só o preenchimento; os traços ficam inteiros, com vértice na borda da faixa', () => {
    const r = eraseArea(rect, through, 'fills', [80, 150])!;
    expect(regions(r, RED.color)).toBe(2);
    expect(strokeLength(r)).toBeCloseTo(600, 3);
    expect(strokedEdges(r)).toBe(8);
    expect(r.edges).toHaveLength(10);
  });

  it('Erase Lines: só os traços, cortados; o preenchimento fica uma região', () => {
    const r = eraseArea(rect, through, 'lines', [80, 150])!;
    expect(regions(r, RED.color)).toBe(1);
    expect(area(r, RED.color)).toBeCloseTo(20000, 3);
    expect(strokeLength(r)).toBeCloseTo(600 - 30, 3);
    expect(strokedEdges(r)).toBe(6);
    expect(r.edges).toHaveLength(8);
  });

  it('Erase Inside: só na região onde a passada começou; o traço do meio some, o do outro lado do vazio fica', () => {
    const two = draw(rectangleShape({ left: 100, top: 100, right: 200, bottom: 200 }, RED, BLACK), rectangleShape({ left: 200, top: 100, right: 300, bottom: 200 }, BLUE, BLACK));
    const sweep = sweepOf([[150, 150], [250, 150]]);
    const r = eraseArea(two, sweep, 'inside', [150, 150])!;
    expect(area(r, BLUE.color)).toBeCloseTo(100 * 100, 3);
    expect(area(r, RED.color)).toBeLessThan(10000 - 50 * 15 + 1);
    // O traço entre as duas cores sumiu no trecho coberto (o outro lado tinha preenchimento).
    const middle = r.edges.filter((e) => e.stroke && e.seg.line && e.seg.a[0] === 200 && e.seg.b[0] === 200);
    expect(middle.reduce((sum, e) => sum + Math.abs(e.seg.a[1] - e.seg.b[1]), 0)).toBeCloseTo(100 - 15, 3);
    // Começando no vazio, nenhum preenchimento sai, mas o traço de fora coberto some.
    const out = eraseArea(two, sweepOf([[80, 150], [250, 150]]), 'inside', [80, 150])!;
    expect(area(out, RED.color)).toBeCloseTo(10000, 3);
    expect(area(out, BLUE.color)).toBeCloseTo(10000, 3);
    expect(out.edges.some((e) => e.stroke && e.seg.a[0] === 100 && e.seg.b[0] === 100 && Math.min(e.seg.a[1], e.seg.b[1]) < 150 && Math.max(e.seg.a[1], e.seg.b[1]) > 150)).toBe(false);
  });

  it('Erase Inside: do outro lado vazio o traço fica; região, não cor (outra região da mesma cor fica)', () => {
    const gap = draw(rectangleShape({ left: 100, top: 100, right: 190, bottom: 200 }, RED, BLACK), rectangleShape({ left: 210, top: 100, right: 300, bottom: 200 }, BLUE, BLACK));
    const g = eraseArea(gap, sweepOf([[150, 150], [250, 150]]), 'inside', [150, 150])!;
    expect(strokeLength(g)).toBeCloseTo(strokeLength(gap), 3);
    expect(area(g, BLUE.color)).toBeCloseTo(90 * 100, 3);
    const same = draw(rectangleShape({ left: 100, top: 100, right: 190, bottom: 200 }, RED, BLACK), rectangleShape({ left: 210, top: 100, right: 300, bottom: 200 }, RED, BLACK));
    const s = eraseArea(same, sweepOf([[150, 150], [250, 150]]), 'inside', [150, 150])!;
    // Só o da esquerda perde a faixa (de x = 142,5 a 190); o da direita fica inteiro.
    expect(Math.abs(area(s, RED.color) - (2 * 9000 - 47.5 * 15))).toBeLessThan(30);
    expect(regions(s, RED.color)).toBe(2);
  });

  it('o contorno da passada sobre uma aresta com traço (Erase Fills) não apaga o traço', () => {
    const r = eraseArea(rect, sweepOf([[150, 107.5], [250, 107.5]], square(15)), 'fills', [150, 107.5])!;
    expect(strokeLength(r)).toBeCloseTo(600, 3);
  });

  it('passada no palco vazio ou só em área sem desenho: null', () => {
    expect(eraseArea(emptyShape(), through, 'normal', [80, 150])).toBeNull();
    expect(eraseArea(rect, sweepOf([[400, 300], [450, 300]]), 'normal', [400, 300])).toBeNull();
    expect(eraseArea(rect, sweepOf([[80, 250], [320, 250]]), 'fills', [80, 250])).toBeNull();
  });

  it('modo que não encontra o que apagar devolve null (Lines em área só de preenchimento)', () => {
    expect(eraseArea(rect, sweepOf([[150, 150], [250, 150]]), 'lines', [150, 150])).toBeNull();
    const fillOnly = draw(rectangleShape(R, RED, null));
    expect(eraseArea(fillOnly, through, 'lines', [80, 150])).toBeNull();
  });

  it('passada que começa e termina fora do palco apaga o que estiver sob ela', () => {
    const s = draw(rectangleShape({ left: -50, top: -50, right: 50, bottom: 50 }, RED, null));
    const r = eraseArea(s, sweepOf([[-80, 0], [80, 0]]), 'normal', [-80, 0])!;
    expect(area(r, RED.color)).toBeCloseTo(100 * 100 - 100 * 15, 3);
  });

  it('passada que cobre uma região inteira: a região some sem aresta solta', () => {
    const small = draw(rectangleShape({ left: 100, top: 100, right: 110, bottom: 110 }, RED, BLACK));
    const r = eraseArea(small, eraserSweep([[105, 105]], square(20), 1)!, 'normal', [105, 105])!;
    expect(r.edges).toHaveLength(0);
    const fillsOnly = eraseArea(small, eraserSweep([[105, 105]], square(20), 1)!, 'fills', [105, 105])!;
    expect(noLooseEdges(fillsOnly)).toBe(true);
    expect(strokeLength(fillsOnly)).toBeCloseTo(40, 3);
  });

  it('passada que cruza a si mesma sobre um oval com traço: sem aresta solta, traço curvo cortado', () => {
    const oval = draw(ovalShape({ left: 100, top: 100, right: 300, bottom: 200 }, RED, BLACK));
    const loop: Point[] = [[90, 140], [310, 140], [310, 160], [90, 160], [90, 140], [200, 90], [200, 210]];
    const r = eraseArea(oval, eraserSweep(path(loop), round(15), 1)!, 'normal', [90, 140])!;
    expect(noLooseEdges(r)).toBe(true);
    expect(noMarkers(r)).toBe(true);
    expect(r.edges.some((e) => e.stroke && !e.seg.line)).toBe(true);
    expect(strokeLength(r)).toBeLessThan(strokeLength(oval));
  });

  it('não muta a forma nem a área recebidas', () => {
    const shape = deepFreeze(draw(rectangleShape(R, RED, BLACK)));
    const sweep = deepFreeze(sweepOf([[80, 150], [320, 150]]));
    const before = JSON.stringify(shape);
    for (const mode of ['normal', 'fills', 'lines', 'inside'] as const) eraseArea(shape, sweep, mode, [80, 150]);
    expect(JSON.stringify(shape)).toBe(before);
  });
});

describe('eraseSelectedFills', () => {
  const two = draw(rectangleShape({ left: 100, top: 100, right: 190, bottom: 200 }, RED, BLACK), rectangleShape({ left: 210, top: 100, right: 300, bottom: 200 }, BLUE, BLACK));
  const select = (shape: Shape, p: Point, double = false) => lift(shape, partsAt(shape, p, 3, double)!);
  const through = sweepOf([[80, 150], [320, 150]]);

  it('só o preenchimento selecionado sai; os dois pedaços continuam selecionados', () => {
    const r = eraseSelectedFills(select(two, [145, 150]), through)!;
    expect(area(r.original, BLUE.color)).toBeCloseTo(90 * 100, 3);
    expect(regions(r.original, RED.color)).toBe(2);
    expect(r.dx).toBe(0);
    expect(regions(r.floating, RED.color)).toBe(2);
    expect(regions(r.floating, BLUE.color)).toBe(0);
    const b = shapeBounds(r.floating)!;
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([100, 100, 190, 200]);
    expect(strokedEdges(r.floating)).toBe(0);
  });

  it('traço selecionado fica e continua selecionado', () => {
    const r = eraseSelectedFills(select(two, [145, 150], true), through)!;
    expect(strokeLength(r.original)).toBeCloseTo(strokeLength(two), 3);
    expect(strokeLength(r.floating)).toBeCloseTo(380, 3);
    expect(regions(r.floating, RED.color)).toBe(2);
  });

  it('sem nada selecionado de preenchimento, ou fora da passada: null', () => {
    const strokeOnly = lift(two, partsAt(two, [100, 150], 3, false)!);
    expect(eraseSelectedFills(strokeOnly, through)).toBeNull();
    expect(eraseSelectedFills(select(two, [145, 150]), sweepOf([[80, 250], [320, 250]]))).toBeNull();
  });

  it('eraseSelectedFills: seleção movida apaga no lugar em que aparece', () => {
    const moved = moveSelection(select(two, [145, 150]), 0, 100);
    const r = eraseSelectedFills(moved, sweepOf([[80, 250], [320, 250]]))!;
    expect(regions(r.original, RED.color)).toBe(2);
    expect(area(r.original, RED.color)).toBeCloseTo(90 * 100 - 90 * 15, 3);
    expect(area(r.original, BLUE.color)).toBeCloseTo(90 * 100, 3);
    const b = shapeBounds(floatingAtOffset(r))!;
    expect([b.minY, b.maxY]).toEqual([200, 300]);
  });

  it('não muta a seleção recebida', () => {
    const sel = deepFreeze(select(two, [145, 150]));
    const before = JSON.stringify(sel, (_, v) => (v instanceof Set ? [...v] : v));
    eraseSelectedFills(sel, deepFreeze(through));
    expect(JSON.stringify(sel, (_, v) => (v instanceof Set ? [...v] : v))).toBe(before);
  });
});

describe('faucet', () => {
  const tol = 3;
  const rect = draw(rectangleShape(R, RED, BLACK));

  it('clique num preenchimento apaga a região inteira e os traços ficam', () => {
    const r = faucet(rect, [200, 150], tol)!;
    expect(regions(r, RED.color)).toBe(0);
    expect(strokeLength(r)).toBeCloseTo(600, 3);
    expect(r.edges).toHaveLength(4);
  });

  it('clique num lado do retângulo apaga os quatro lados e o preenchimento fica sem traço', () => {
    const r = faucet(rect, [200, 100], tol)!;
    expect(strokedEdges(r)).toBe(0);
    expect(area(r, RED.color)).toBeCloseTo(20000, 3);
  });

  it('clique num traço: a cadeia passa por cantos (L inteiro) e o oval inteiro', () => {
    const ell = draw(lineShape([100, 150], [200, 150], BLACK), lineShape([200, 150], [200, 250], BLACK));
    expect(faucet(ell, [150, 150], tol)!.edges).toHaveLength(0);
    const oval = draw(ovalShape({ left: 100, top: 100, right: 300, bottom: 200 }, RED, BLACK));
    const r = faucet(oval, [300, 150], tol)!;
    expect(strokedEdges(r)).toBe(0);
    expect(regions(r, RED.color)).toBe(1);
  });

  it('para no cruzamento, na junção em T e na troca de estilo', () => {
    const cross = draw(lineShape([100, 150], [300, 150], BLACK), lineShape([200, 50], [200, 250], BLACK));
    const c = faucet(cross, [150, 150], tol)!;
    // Some só o trecho de 100 a 200; a reta de 200 a 300 e os dois pedaços da vertical ficam.
    expect(c.edges).toHaveLength(3);
    expect(strokeLength(c)).toBeCloseTo(300, 3);
    const tee = draw(lineShape([100, 150], [300, 150], BLACK), lineShape([200, 150], [200, 250], BLACK));
    const t = faucet(tee, [200, 200], tol)!;
    expect(t.edges).toHaveLength(1);
    expect(t.edges[0]!.seg.a[0] + t.edges[0]!.seg.b[0]).toBe(400);
    const blue = { color: '#0000ff', thickness: 1 };
    const style = mergeShapes(rect, lineShape([100, 100], [300, 100], blue));
    const s = faucet(style, [100, 150], tol)!;
    expect(strokedEdges(s)).toBe(1);
    expect(s.edges.find((e) => e.stroke)!.stroke!.color).toBe('#0000ff');
  });

  it('arestas que sobram sem preenchimento e sem traço somem; no vazio nada muda', () => {
    expect(faucet(rect, [400, 300], tol)).toBeNull();
    expect(faucet(emptyShape(), [10, 10], tol)).toBeNull();
    const plain = draw(rectangleShape(R, RED, null));
    expect(faucet(plain, [200, 150], tol)!.edges).toHaveLength(0);
  });

  it('não muta a forma recebida', () => {
    const shape = deepFreeze(draw(rectangleShape(R, RED, BLACK)));
    const before = JSON.stringify(shape);
    faucet(shape, [200, 150], tol);
    faucet(shape, [200, 100], tol);
    expect(JSON.stringify(shape)).toBe(before);
  });
});

describe('apagar cruzando a borda de uma curva', () => {
  it('Inside e Erase Selected Fills em 40 passadas de dentro do oval para fora, de qualquer ângulo, deixam todos os laços de preenchimento fechados', () => {
    // As arestas do oval cortadas pela passada ficam até meio twip fora da curva de antes: a amostra que a regra compara com o desenho de
    // antes, a 0,004 px do pedaço, caía do outro lado da curva e o lado do pedaço saía com a região errada (laços abertos).
    const oval = ovalShape({ left: 300, top: 120, right: 420, bottom: 280 }, BLUE, BLACK);
    const base = draw(rectangleShape({ left: 100, top: 120, right: 220, bottom: 280 }, RED, BLACK), oval);
    const closed = (s: Shape) => fillLoops(s).every((f) => f.loops.every((loop) => loop.length > 2 && loop.at(-1)!.b[0] === loop[0]!.a[0] && loop.at(-1)!.b[1] === loop[0]!.a[1]));
    let seed = 20261026;
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const open: string[] = [];
    for (let k = 0; k < 40; k++) {
      const [inner, outer] = [next() * 2 * Math.PI, next() * 2 * Math.PI];
      const from: Point = [360 + Math.cos(inner) * 36 * next(), 200 + Math.sin(inner) * 48 * next()];
      const to: Point = [360 + Math.cos(outer) * 60 * (1.3 + next() * 0.5), 200 + Math.sin(outer) * 80 * (1.3 + next() * 0.5)];
      const tip = k % 2 === 0 ? round(8 + (k % 3) * 6) : square(8 + (k % 3) * 6);
      const sweep = eraserSweep([from, to], tip, 1)!;
      const inside = eraseArea(base, sweep, 'inside', from);
      const selected = eraseSelectedFills(lift(base, partsAt(base, [360, 200], 3, false)!), sweep);
      if (!inside || !closed(inside)) open.push(`#${k} inside ${tip.kind} ${tip.size}`);
      if (!selected || !closed(selected.original) || !closed(selected.floating)) open.push(`#${k} selectedFills ${tip.kind} ${tip.size}`);
    }
    expect(open).toEqual([]);
  });

  it('Inside começando no retângulo e atravessando o oval: a Eraser deixa o traço do oval cortado em pedaços (o resultado de antes do Brush; só o Brush o devolve inteiro)', () => {
    // O Brush devolve inteira a aresta que a passada corta sem mudar nada (`restoreUntouched` do Brush). Na Eraser não há
    //
    const base = draw(rectangleShape({ left: 100, top: 120, right: 220, bottom: 280 }, RED, BLACK), ovalShape({ left: 300, top: 120, right: 420, bottom: 280 }, BLUE, BLACK));
    const result = eraseArea(base, eraserSweep(path([[160, 200], [480, 200]]), round(15))!, 'inside', [160, 200])!;
    const ovalStrokes = (s: Shape) => s.edges.filter((e) => e.stroke && e.seg.a[0] > 290 && e.seg.b[0] > 290);
    expect(ovalStrokes(base)).toHaveLength(8);
    expect(ovalStrokes(result).length).toBeGreaterThan(8);
    // O oval não perde cor; os cortes caem na grade de twips e a área muda até ~1 px².
    expect(Math.abs(area(result, BLUE.color) - area(base, BLUE.color))).toBeLessThan(2);
  });
});

describe('eraserPass e faucetClick', () => {
  const rect = draw(rectangleShape(R, RED, BLACK));
  const target: EraseTarget = { shape: rect, selection: null };
  const options = { mode: 'normal', tip: round(15) } as const;

  it('uma passada é um passo: record + undo devolvem o desenho e a seleção de antes', () => {
    const sel = lift(rect, partsAt(rect, [200, 150], 3, false)!);
    const before = { shape: rect, selection: sel };
    const after = eraserPass(before, path([[80, 150], [320, 150]]), options, 1)!;
    expect(after.selection).toBeNull();
    expect(regions(after.shape, RED.color)).toBe(2);
    const h = record(emptyHistory<EraseTarget>(), before);
    const back = undo(h, after)!;
    expect(back.present).toBe(before);
    expect(back.present.shape).toBe(rect);
    expect(back.present.selection).toBe(sel);
  });

  it('passada que não apaga nada devolve null (palco vazio, área sem desenho, Selected Fills sem seleção)', () => {
    expect(eraserPass({ shape: emptyShape(), selection: null }, path([[80, 150], [320, 150]]), options, 1)).toBeNull();
    expect(eraserPass(target, path([[80, 300], [320, 300]]), options, 1)).toBeNull();
    expect(eraserPass(target, path([[80, 150], [320, 150]]), { mode: 'selectedFills', tip: round(15) }, 1)).toBeNull();
    expect(eraserPass(target, [], options, 1)).toBeNull();
  });

  it('Erase Normal com seleção levantada: solta a seleção só quando apaga', () => {
    const sel = moveSelection(lift(rect, partsAt(rect, [200, 150], 3, false)!), 0, 100);
    const t: EraseTarget = { shape: rect, selection: sel };
    const miss = eraserPass(t, path([[80, 400], [320, 400]]), options, 1);
    expect(miss).toBeNull();
    const hit = eraserPass(t, path([[80, 250], [320, 250]]), options, 1)!;
    expect(hit.selection).toBeNull();
    // O preenchimento movido (y de 200 a 300) foi solto no lugar novo e a faixa tirou 200 × 15.
    expect(area(hit.shape, RED.color)).toBeCloseTo(commitArea(sel) - 200 * 15, 3);
  });

  it('Erase Selected Fills pela passada: a seleção nova volta e o desenho é o original dela', () => {
    const two = draw(rectangleShape({ left: 100, top: 100, right: 190, bottom: 200 }, RED, BLACK), rectangleShape({ left: 210, top: 100, right: 300, bottom: 200 }, BLUE, BLACK));
    const sel = lift(two, partsAt(two, [145, 150], 3, false)!);
    const r = eraserPass({ shape: two, selection: sel }, path([[80, 150], [320, 150]]), { mode: 'selectedFills', tip: round(15) }, 1)!;
    expect(r.selection).not.toBeNull();
    expect(r.shape).toBe(r.selection!.original);
    expect(area(r.shape, BLUE.color)).toBeCloseTo(9000, 3);
  });

  it('o Shift (caminho já travado) apaga na horizontal; o pixel de tela vale na ponta', () => {
    const r = eraserPass(target, path([[80, 150], [320, 150]]), options, 0.5)!;
    // Com pixel 0,5 a ponta de 15 px de tela tem 7,5 px no desenho.
    expect(area(r.shape, RED.color)).toBeCloseTo(20000 - 200 * 7.5, 0);
  });

  it('clique do Faucet é um passo; no vazio devolve null', () => {
    const r = faucetClick(target, [200, 150], 3)!;
    expect(regions(r.shape, RED.color)).toBe(0);
    const h = record(emptyHistory<EraseTarget>(), target);
    expect(undo(h, r)!.present).toBe(target);
    expect(faucetClick(target, [400, 300], 3)).toBeNull();
  });

  it('Faucet com seleção levantada: solta a seleção (fundida no lugar) e apaga', () => {
    const sel = moveSelection(lift(rect, partsAt(rect, [200, 150], 3, false)!), 0, 100);
    const r = faucetClick({ shape: rect, selection: sel }, [200, 250], 3)!;
    expect(r.selection).toBeNull();
    expect(regions(r.shape, RED.color)).toBe(0);
  });

  it('eraserPass/faucetClick não mutam a entrada', () => {
    const sel = lift(rect, partsAt(rect, [200, 150], 3, false)!);
    const t = deepFreeze({ shape: rect, selection: sel });
    const snapshot = () => JSON.stringify(t, (_, v) => (v instanceof Set ? [...v] : v));
    const before = snapshot();
    for (const mode of ['normal', 'fills', 'lines', 'selectedFills', 'inside'] as const) eraserPass(t, path([[80, 150], [320, 150]]), { mode, tip: round(15) }, 1);
    faucetClick(t, [200, 150], 3);
    faucetClick(t, [200, 100], 3);
    expect(snapshot()).toBe(before);
  });
});

function commitArea(sel: LiftedSelection): number {
  return area(commitSelection(sel), RED.color);
}

describe('eraseAllOnLayers (duplo clique no botão)', () => {
  const rect = (x: number) => mergeShapes(emptyShape(), rectangleShape({ left: x, top: 10, right: x + 40, bottom: 50 }, RED, BLACK));
  const group = (x: number, drawingObject = false): GroupElement => ({ kind: 'group', shape: rect(x), elements: [], ...(drawingObject ? { drawingObject: true as const } : {}) });
  /** Camadas de cima para baixo; cada uma com forma solta e, se pedido, elementos. */
  const scene = (specs: { shape?: Shape; elements?: GroupElement[]; locked?: boolean; visible?: boolean; extra?: boolean }[]): Doc => {
    const base = createDocument();
    const layers = specs.map((spec, i): Layer => {
      const l = createLayer(i + 1);
      const k = { ...blankKeyframe(0, 10), shape: spec.shape ?? emptyShape(), elements: spec.elements ?? [] };
      return { ...l, locked: spec.locked ?? false, visible: spec.visible ?? true, keyframes: spec.extra ? [{ ...k, duration: 5 }, { ...blankKeyframe(5, 5), shape: rect(300) }] : [k] };
    });
    return { ...base, timelines: [{ ...base.timelines[0]!, layers }] };
  };
  const contentOf = (d: Doc, layer: number, frame = 0) => frameContentAt(d, layer, frame)!;

  it('apaga forma solta, grupos e Drawing Objects de toda camada visível e destravada', () => {
    const doc = scene([{ shape: rect(10), elements: [group(60), group(110, true)] }, { shape: rect(10) }, { elements: [group(10)] }]);
    const r = eraseAllOnLayers(doc, 0)!;
    expect(r).not.toBeNull();
    for (const i of [0, 1, 2]) {
      expect(contentOf(r.doc, i).shape.edges).toHaveLength(0);
      expect(contentOf(r.doc, i).elements).toHaveLength(0);
    }
    // O keyframe fica, vazio (não sai da Timeline).
    expect(r.doc.timelines[0]!.layers[0]!.keyframes).toHaveLength(1);
  });

  it('camadas travadas e escondidas ficam intactas, também a atual', () => {
    const doc = scene([{ shape: rect(10) }, { shape: rect(10), locked: true }, { shape: rect(10), visible: false }]);
    const r = eraseAllOnLayers(doc, 0)!;
    expect(contentOf(r.doc, 0).shape.edges).toHaveLength(0);
    expect(r.doc.timelines[0]!.layers[1]).toBe(doc.timelines[0]!.layers[1]);
    expect(r.doc.timelines[0]!.layers[2]).toBe(doc.timelines[0]!.layers[2]);
  });

  it('só o quadro atual: o keyframe do quadro fica, vazio; o de outro quadro não muda', () => {
    const doc = scene([{ shape: rect(10), extra: true }]);
    const r = eraseAllOnLayers(doc, 0)!;
    const keys = r.doc.timelines[0]!.layers[0]!.keyframes;
    expect(keys.map((k) => [k.start, k.shape.edges.length > 0])).toEqual([[0, false], [5, true]]);
    expect(keys[1]).toBe(doc.timelines[0]!.layers[0]!.keyframes[1]);
  });

  it('atual depois: a mais de baixo entre as que tinham grupo ou Drawing Object; só formas soltas → null', () => {
    const doc = scene([{ elements: [group(10)] }, { shape: rect(10) }, { elements: [group(10, true)] }, { shape: rect(10) }]);
    expect(eraseAllOnLayers(doc, 0)!.current).toBe(2);
    const loose = scene([{ shape: rect(10) }, { shape: rect(60) }]);
    expect(eraseAllOnLayers(loose, 0)!.current).toBeNull();
    // Grupo só na camada travada não conta.
    const locked = scene([{ shape: rect(10) }, { elements: [group(10)], locked: true }]);
    expect(eraseAllOnLayers(locked, 0)!.current).toBeNull();
  });

  it('nada a apagar (vazio, só travado ou escondido, sem keyframe no quadro, pasta) → null', () => {
    expect(eraseAllOnLayers(scene([{}, {}]), 0)).toBeNull();
    expect(eraseAllOnLayers(scene([{ shape: rect(10), locked: true }, { shape: rect(10), visible: false }]), 0)).toBeNull();
    expect(eraseAllOnLayers(scene([{ shape: rect(10) }]), 30)).toBeNull();
    const doc = scene([{ shape: rect(10) }]);
    const folder: Layer = { ...doc.timelines[0]!.layers[0]!, layerType: 'folder', keyframes: [] };
    expect(eraseAllOnLayers({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [folder] }] }, 0)).toBeNull();
  });

  it('não muta o documento recebido', () => {
    const doc = deepFreeze(scene([{ shape: rect(10), elements: [group(60)] }, { shape: rect(10), locked: true }]));
    expect(() => eraseAllOnLayers(doc, 0)).not.toThrow();
    expect(contentOf(doc, 0).shape.edges.length).toBeGreaterThan(0);
  });
});
