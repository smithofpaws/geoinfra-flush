import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BRUSH_OPTIONS,
  ROUND_TIP_SIDES,
  brushStroke,
  brushSweep,
  paintArea,
  paintSelectedFills,
  parseSmoothing,
  smoothingFit,
  sweepHulls,
  tipBox,
  tipPolygon,
  type BrushOptions,
  type BrushTip,
} from './brush';
import { barBitmapFill } from './bitmapFill';
import type { FrameContent } from './document';
import { BRUSH_SIZES } from './freehand';
import { lineSeg, type Point, type Segment } from './geometry';
import { selectionBox, type FrameSelection } from './group';
import { driverPath, replayGroupScenario, type BrushUiLayout } from './groupScenario';
import { regionLocator } from './paint';
import { lift, moveSelection, partsAt } from './selection';
import { emptyShape, fillAt, fillLoops, lineShape, loopArea, mergeShapes, ovalShape, rectangleShape, sameFill, shapeBounds, shapeFaces, summarizeShape, type Edge, type Shape } from './shape';
import { rewriteInSweep, type SweepRules } from './sweep';
import { BRUSH_SHAPES, INITIAL_TOOL_OPTION_VALUES, type BrushMode } from './toolOptions';

/** Área com sinal do polígono (positiva = sentido horário na tela, como `loopArea`). */
const signedArea = (pts: readonly Point[]) => loopArea(pts.map((p, i) => lineSeg(p, pts[(i + 1) % pts.length]!)));
const boxOf = (pts: readonly Point[]) => ({
  w: Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])),
  h: Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1])),
});

describe('opções do Brush', () => {
  it('o padrão é o estado do original: Paint Normal, redonda, 2º tamanho, Smoothing 50', () => {
    expect(DEFAULT_BRUSH_OPTIONS).toEqual({ mode: 'normal', shape: 'round', size: BRUSH_SIZES[1], smoothing: 50 });
    // A área Options mostra os mesmos valores (a mesma fonte).
    expect(INITIAL_TOOL_OPTION_VALUES.brushMode).toBe(DEFAULT_BRUSH_OPTIONS.mode);
    expect(INITIAL_TOOL_OPTION_VALUES.brushShape).toBe(DEFAULT_BRUSH_OPTIONS.shape);
    expect(INITIAL_TOOL_OPTION_VALUES.brushSize).toBe(DEFAULT_BRUSH_OPTIONS.size);
  });
});

describe('pontas', () => {
  it('tipBox: a tabela de formas (3/8, diagonais 3:4, 1:1, 4:3) e maior dimensão = size', () => {
    const L = 16;
    const table: Record<(typeof BRUSH_SHAPES)[number], [number, number]> = {
      round: [L, L],
      tallEllipse: [(3 * L) / 8, L],
      wideEllipse: [L, (3 * L) / 8],
      square: [L, L],
      tallRectangle: [(3 * L) / 8, L],
      wideRectangle: [L, (3 * L) / 8],
      steepDiagonal: [(3 * L) / 4, L],
      diagonal45: [L, L],
      shallowDiagonal: [(4 * L) / 3, L],
    };
    for (const shape of BRUSH_SHAPES) expect(tipBox({ shape, size: L }), shape).toEqual(table[shape]);
    // A maior dimensão é o tamanho do menu (2i px de tela); a única que passa é a diagonal 3, de largura 4/3 da altura.
    for (const size of BRUSH_SIZES) {
      for (const shape of BRUSH_SHAPES) {
        const [w, h] = tipBox({ shape, size });
        expect(Math.max(w, h), `${shape} ${size}`).toBeCloseTo(shape === 'shallowDiagonal' ? (4 * size) / 3 : size, 9);
      }
    }
  });

  it('tipPolygon: o contorno cabe na caixa da ponta, é horário na tela, centrado, e escala com o pixel', () => {
    for (const shape of BRUSH_SHAPES) {
      for (const size of [2, 8, 16]) {
        const tip: BrushTip = { shape, size };
        const [w, h] = tipBox(tip);
        for (const pixel of [1, 0.5]) {
          const pts = tipPolygon(tip, pixel);
          const box = boxOf(pts);
          expect(box.w, `${shape} ${size} largura`).toBeCloseTo(w * pixel, 6);
          expect(box.h, `${shape} ${size} altura`).toBeCloseTo(h * pixel, 6);
          expect(signedArea(pts), `${shape} sentido`).toBeGreaterThan(0);
          const cx = (Math.max(...pts.map((p) => p[0])) + Math.min(...pts.map((p) => p[0]))) / 2;
          const cy = (Math.max(...pts.map((p) => p[1])) + Math.min(...pts.map((p) => p[1]))) / 2;
          expect(Math.hypot(cx, cy), `${shape} centro`).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('tipPolygon: quadrada e retângulos têm 4 cantos; redonda e elipses, ROUND_TIP_SIDES lados; diagonais, o paralelogramo de espessura L/8', () => {
    expect(ROUND_TIP_SIDES).toBeGreaterThanOrEqual(24);
    for (const shape of ['square', 'tallRectangle', 'wideRectangle'] as const) expect(tipPolygon({ shape, size: 8 }, 1), shape).toHaveLength(4);
    for (const shape of ['round', 'tallEllipse', 'wideEllipse'] as const) expect(tipPolygon({ shape, size: 8 }, 1), shape).toHaveLength(ROUND_TIP_SIDES);
    // O círculo de diâmetro 16: todos os vértices a 8 do centro; a área do polígono inscrito é quase a do círculo.
    const round = tipPolygon({ shape: 'round', size: 16 }, 1);
    for (const p of round) expect(Math.hypot(p[0], p[1])).toBeCloseTo(8, 9);
    expect(signedArea(round)).toBeGreaterThan(Math.PI * 64 * 0.99);
    // Diagonal 2 do tamanho 8 (L = 16, caixa 16 × 16): de baixo-esquerda para cima-direita, espessura horizontal 2.
    const diag = tipPolygon({ shape: 'diagonal45', size: 16 }, 1);
    expect(diag).toHaveLength(4);
    expect(signedArea(diag)).toBeCloseTo(16 * 2, 9);
    const key = (p: Point) => `${p[0]},${p[1]}`;
    expect(new Set(diag.map(key))).toEqual(new Set(['-8,8', '-6,8', '8,-8', '6,-8']));
  });
});

describe('sweepHulls', () => {
  const square = tipPolygon({ shape: 'square', size: 4 }, 1);

  it('um ponto só dá a própria ponta', () => {
    const hulls = sweepHulls([[10, 10]], square);
    expect(hulls).toHaveLength(1);
    expect(boxOf(hulls[0]!)).toEqual({ w: 4, h: 4 });
  });

  it('cada trecho dá o fecho das duas cópias da ponta (soma de Minkowski)', () => {
    const hulls = sweepHulls([[0, 0], [10, 0], [10, 10]], square);
    expect(hulls).toHaveLength(2);
    expect(boxOf(hulls[0]!)).toEqual({ w: 14, h: 4 });
    expect(signedArea(hulls[0]!)).toBeCloseTo(14 * 4, 9);
    // Na diagonal, o fecho de dois quadrados é um hexágono: 4 × 4 + 2 × (10 × 10 / ... ) = área 16 + 2·(4·10) = 96.
    const diagonal = sweepHulls([[0, 0], [10, 10]], square)[0]!;
    expect(diagonal).toHaveLength(6);
    expect(signedArea(diagonal)).toBeCloseTo(16 + 2 * 4 * 10, 9);
    // Os pontos de cada fecho vêm do centro de cada ponto da espinha mais a ponta.
    expect(hulls[1]!.every((p) => p[0] >= 8 - 1e-9 && p[0] <= 12 + 1e-9 && p[1] >= -2 - 1e-9 && p[1] <= 12 + 1e-9)).toBe(true);
  });

  it('o fecho não é arredondado: quem monta forma quantiza', () => {
    const hulls = sweepHulls([[0, 0], [0.001, 0.001]], tipPolygon({ shape: 'round', size: 3 }, 1));
    expect(hulls[0]!.some((p) => p[0] * 20 !== Math.round(p[0] * 20))).toBe(true);
  });
});

describe('Smoothing', () => {
  it('smoothingFit: valores dos cinco pontos, interpolação, sideTol só a partir de 75; parseSmoothing limita a 0..100 e recusa texto', () => {
    const at = (v: number) => smoothingFit(v);
    // Os cinco valores medidos viram uma tabela; entre eles a interpolação é linear.
    for (const v of [0, 25, 50, 75, 100]) expect(at(v), String(v)).toEqual(smoothingFit(v));
    const keys = ['step', 'average', 'centreTol'] as const;
    for (const key of keys) {
      for (const [lo, hi] of [[0, 25], [25, 50], [50, 75], [75, 100]]) {
        const mid = at((lo! + hi!) / 2)[key];
        expect(mid, `${key} entre ${lo} e ${hi}`).toBeCloseTo((at(lo!)[key] + at(hi!)[key]) / 2, 9);
      }
    }
    // Quanto mais Smoothing, mais o centro do caminho é média e mais tolerante a simplificação (nunca menos).
    for (let v = 0; v < 100; v += 5) {
      expect(at(v + 5).average).toBeGreaterThanOrEqual(at(v).average);
      expect(at(v + 5).centreTol).toBeGreaterThanOrEqual(at(v).centreTol);
    }
    // Os dois lados do contorno só se ajustam cada um por si de 75 em diante (largura variável); antes, saem do centro.
    for (const v of [0, 25, 50]) expect(at(v).sideTol, String(v)).toBeNull();
    expect(at(50).sideTol).toBeNull();
    expect(at(75).sideTol).not.toBeNull();
    expect(at(100).sideTol).not.toBeNull();
    expect(at(100).sideTol!).toBeGreaterThan(at(75).sideTol!);
    // Entre 50 e 75 ele cresce a partir de 0.
    expect(at(60).sideTol).not.toBeNull();
    expect(at(60).sideTol!).toBeGreaterThan(0);
    expect(at(60).sideTol!).toBeLessThan(at(75).sideTol!);
    expect(at(100).sideTol!).toBeGreaterThan(at(60).sideTol!);
    // Fora de 0..100 vale a ponta.
    expect(at(-10)).toEqual(at(0));
    expect(at(130)).toEqual(at(100));

    expect(parseSmoothing('75')).toBe(75);
    expect(parseSmoothing(' 40 ')).toBe(40);
    expect(parseSmoothing('0')).toBe(0);
    expect(parseSmoothing('150')).toBe(100);
    expect(parseSmoothing('-5')).toBe(0);
    expect(parseSmoothing('12.6')).toBe(13);
    expect(parseSmoothing('')).toBeNull();
    expect(parseSmoothing('   ')).toBeNull();
    expect(parseSmoothing('abc')).toBeNull();
    expect(parseSmoothing('7x')).toBeNull();
    expect(parseSmoothing('Infinity')).toBeNull();
  });
});

// ---------- Cenas sintéticas ----------

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const GREEN = { color: '#00cc00' };
const BLACK = { color: '#000000', thickness: 1 };

/** Os pontos de uma S de raio 30, de cima à direita até embaixo à esquerda, centrada em x = `cx`, a cada 4 px de mouse. */
const S_POINTS: Point[] = [
  [21, -51], [15, -56], [8, -59], [0, -60], [-8, -59], [-15, -56], [-21, -51], [-26, -45], [-29, -38], [-30, -30], [-29, -22], [-26, -15], [-21, -9], [-15, -4],
  [-8, -1], [0, 0], [8, 1], [15, 4], [21, 9], [26, 15], [29, 22], [30, 30], [29, 38], [26, 45], [21, 51], [15, 56], [8, 59], [0, 60], [-8, 59], [-15, 56], [-21, 51],
];
const sPath = (cx: number): Point[] => driverPath(S_POINTS.map(([x, y]): Point => [cx + x, 200 + y]));

/** Os dois desenhos: retângulo vermelho e oval azul, os dois com traço preto de 1 px. */
const scene = (): Shape =>
  mergeShapes(
    mergeShapes(emptyShape(), rectangleShape({ left: 100, top: 120, right: 220, bottom: 280 }, RED, BLACK)),
    ovalShape({ left: 300, top: 120, right: 420, bottom: 280 }, BLUE, BLACK),
  );
const round = (size = 8): BrushTip => ({ shape: 'round', size });
const band = (from: number, to: number): Point[] => driverPath([[from, 200], [to, 200]]);
const regions = (s: Shape, color: string) => summarizeShape(s).fills[color]?.regions ?? 0;
const area = (s: Shape, color: string) => summarizeShape(s).fills[color]?.area ?? 0;
/** Os cortes caem na grade de twips: a área de uma figura que a passada atravessou muda até ~1 px² (um corte em meio twip de 9 px de arco). */
const sameArea = (a: number, b: number) => Math.abs(a - b) < 2;
const strokeLength = (s: Shape) => Object.values(summarizeShape(s).strokes).reduce((sum, v) => sum + v.length, 0);
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
};
/** Tudo o que o teste compara entre dois desenhos: as regiões por cor, os traços (comprimento a 0,01) e o número de arestas. */
const signature = (s: Shape) => {
  const sum = summarizeShape(s);
  return { ...sum, strokes: Object.fromEntries(Object.entries(sum.strokes).map(([k, v]) => [k, { ...v, length: Math.round(v.length * 100) / 100 }])) };
};

describe('brushSweep', () => {
  it('brushSweep: clique com ponta ≤ 2 px de tela não pinta; diagonal 3 do tamanho 1 pinta; com pixel 0,5 a ponta fica com metade', () => {
    for (const shape of BRUSH_SHAPES) {
      const tip: BrushTip = { shape, size: BRUSH_SIZES[0] };
      // O clique do tamanho 1 (2 px): só a diagonal 3, de 2,67 × 2 px, deixa marca.
      expect(brushSweep([[100, 100]], tip, 50, RED, 1) !== null, shape).toBe(shape === 'shallowDiagonal');
    }
    // Clique é todo o caminho a menos de 0,5 px de tela do primeiro ponto; um arraste de 3 px pinta, e sem pontos não há nada.
    expect(brushSweep([[100, 100], [100.3, 100.2]], round(2), 50, RED, 1)).toBeNull();
    expect(brushSweep([[100, 100], [103, 100]], round(2), 50, RED, 1)).not.toBeNull();
    expect(brushSweep([], round(), 50, RED, 1)).toBeNull();
    // Com zoom de 200% (pixel 0,5) o tamanho de tela vale metade no desenho, e o limiar do clique também é de tela.
    const click = (tip: BrushTip, pixel: number) => shapeBounds(brushSweep([[100, 100]], tip, 50, RED, pixel)!)!;
    for (const shape of ['square', 'wideRectangle', 'round'] as const) {
      const [full, half] = [click({ shape, size: 8 }, 1), click({ shape, size: 8 }, 0.5)];
      expect(half.maxX - half.minX, `${shape} largura`).toBeCloseTo((full.maxX - full.minX) / 2, 1);
      expect(half.maxY - half.minY, `${shape} altura`).toBeCloseTo((full.maxY - full.minY) / 2, 1);
    }
    expect(brushSweep([[100, 100]], round(2), 50, RED, 0.5)).toBeNull();
    // A marca de um clique tem o fill dado, do lado de dentro, sem traço.
    const mark = brushSweep([[100, 100]], { shape: 'square', size: 8 }, 50, GREEN, 1)!;
    expect(mark.edges.every((e) => e.stroke === null && e.right?.color === GREEN.color && e.left === null)).toBe(true);
    expect(area(mark, GREEN.color)).toBeCloseTo(64, 3);
  });

  it('brushSweep: a S de cada forma com Smoothing 50 tem no máximo 80 arestas e uma região só, sem buraco', () => {
    for (const shape of BRUSH_SHAPES) {
      for (const size of [4, 16]) {
        const sweep = brushSweep(sPath(200), { shape, size }, 50, RED, 1)!;
        const label = `${shape} ${size}`;
        expect(sweep.edges.length, `${label}: arestas`).toBeLessThanOrEqual(80);
        const faces = shapeFaces(sweep);
        expect(faces, `${label}: regiões`).toHaveLength(1);
        expect(faces[0]!.loops, `${label}: buracos`).toHaveLength(1);
        // A área é a de uma faixa do comprimento do caminho: nem vazia nem de uma pincelada gorda demais.
        const [w, h] = tipBox({ shape, size });
        expect(faces[0]!.area, `${label}: área`).toBeGreaterThan(100 * Math.min(w, h) * 0.5);
        expect(faces[0]!.area, `${label}: área`).toBeLessThan(260 * Math.max(w, h) * 1.5);
      }
    }
  });

  it('brushSweep: os vértices vão para a grade de twips e a caixa da S (a 3,5 px) quase não depende do Smoothing', () => {
    for (const smoothing of [0, 50, 100]) {
      const sweep = brushSweep(sPath(200), { shape: 'diagonal45', size: 8 }, smoothing, RED, 1)!;
      for (const e of sweep.edges) for (const p of [e.seg.a, e.seg.b]) expect([p[0] * 20, p[1] * 20].every((v) => Math.abs(v - Math.round(v)) < 1e-6)).toBe(true);
    }
    const boxes = [0, 50, 100].map((smoothing) => shapeBounds(brushSweep(sPath(200), { shape: 'square', size: 8 }, smoothing, RED, 1)!)!);
    for (const b of boxes) {
      expect(Math.abs(b.minX - boxes[0]!.minX)).toBeLessThanOrEqual(3.5);
      expect(Math.abs(b.maxX - boxes[0]!.maxX)).toBeLessThanOrEqual(3.5);
    }
  });

  it('brushSweep devolve forma nova e não muda o que recebe', () => {
    const path = deepFreeze(sPath(200));
    const tip = deepFreeze({ shape: 'wideEllipse' as const, size: 8 });
    const a = brushSweep(path, tip, 50, deepFreeze({ color: '#ff0000' }), 1);
    const b = brushSweep(path, tip, 50, RED, 1);
    expect(a).toEqual(b);
  });
});

describe('brushSweep em qualquer direção', { timeout: 60_000 }, () => {
  /** Uma reta de ~40 px de tela centrada em (300, 300), no ângulo dado (graus, y para baixo), com as pontas em pixels inteiros de tela. */
  const line = (deg: number, pixel: number): [Point, Point] => {
    const [dx, dy] = [Math.round(Math.cos((deg * Math.PI) / 180) * 20) * pixel, Math.round(Math.sin((deg * Math.PI) / 180) * 20) * pixel];
    return [[300 - dx, 300 - dy], [300 + dx, 300 + dy]];
  };
  /** A varredura de uma reta é a soma de Minkowski dela com a ponta, convexa: a área é a do fecho da ponta no começo e no fim. */
  const hullArea = (tip: BrushTip, [a, b]: [Point, Point], pixel: number) => signedArea(sweepHulls([a, b], tipPolygon(tip, pixel))[0]!);
  const SHAPES = ['square', 'tallRectangle', 'wideRectangle', 'steepDiagonal', 'diagonal45', 'shallowDiagonal'] as const;
  const isDiagonal = (shape: string) => shape.endsWith('Diagonal') || shape === 'diagonal45';

  it('brushSweep: o rastro de uma reta de 0° a 345° (de 15 em 15) tem a área do fecho da ponta no começo e no fim, em qualquer zoom, forma e Smoothing', () => {
    // Na reta a 45° para cima à direita a grade do contorno tinha os cruzamentos todos em cima dos nós e a pincelada sumia (30 de 3.264 px²);
    // perto de 45° ela perdia pedaços. As pontas do mouse vão para pixels inteiros de tela, como no mouse de verdade (a 45° a reta é exata).
    const bad: string[] = [];
    for (const pixel of [1, 0.5, 4]) {
      for (const shape of SHAPES) {
        for (const size of [2, 8, 16]) {
          for (const smoothing of [0, 50]) {
            const tip: BrushTip = { shape, size };
            for (let deg = 0; deg < 360; deg += 15) {
              const ends = line(deg, pixel);
              const sweep = brushSweep(ends, tip, smoothing, RED, pixel);
              const ratio = (sweep ? area(sweep, RED.color) : 0) / hullArea(tip, ends, pixel);
              // As diagonais pequenas ficam mais grossas que o fecho de tipPolygon (a fatia nunca é mais fina que MIN_SLICE_SLANT).
              const wide = isDiagonal(shape) && size < 7;
              // Smoothing 0 segue o contorno quase sem ajuste (1 de erro em 10 no máximo). Com 50 o ajuste de curvas tira área das pontas finas
              // (até ~13% a 100% de zoom e ~45% a 200%, com a ponta de 2 px: diferença aceita do original); uma pincelada que some ou
              // perde um pedaço fica muito abaixo disso (a que sumia tinha 2% da área).
              const floor = smoothing === 0 ? 0.9 : pixel === 0.5 ? 0.5 : 0.8;
              if (ratio < floor || (!wide && ratio > 1.1)) bad.push(`${shape} ${size} s${smoothing} pixel ${pixel} ${deg}°: ${ratio.toFixed(2)}`);
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
  }, 60_000);

  it('brushSweep: a reta de baixo-esquerda para cima-direita a 45° (nos dois sentidos, com e sem os pontos do mouse real) pinta a pincelada inteira', () => {
    for (const shape of ['square', 'tallRectangle', 'diagonal45'] as const) {
      for (const smoothing of [0, 50]) {
        const tip: BrushTip = { shape, size: 16 };
        const want = hullArea(tip, [[300, 100], [100, 300]], 1);
        for (const ends of [[[300, 100], [100, 300]], [[100, 300], [300, 100]]] as [Point, Point][]) {
          for (const path of [ends, driverPath(ends)]) {
            const sweep = brushSweep(path, tip, smoothing, RED, 1);
            expect(area(sweep!, RED.color) / want, `${shape} s${smoothing}`).toBeGreaterThan(0.9);
            expect(area(sweep!, RED.color) / want, `${shape} s${smoothing}`).toBeLessThan(1.1);
          }
        }
      }
    }
  });
});

describe('brushSweep num traçado que se fecha e num caminho de ida e volta', () => {
  /** Um anel de 80 pontos de raio 40 centrado em (275, 200), fechado (o último ponto é o primeiro): o que o mouse faz ao desenhar um círculo. */
  const ring = (): Point[] => Array.from({ length: 81 }, (_, k): Point => [275 + 40 * Math.cos((2 * Math.PI * k) / 80), 200 + 40 * Math.sin((2 * Math.PI * k) / 80)]);
  /**
   * A área que a ponta cobre ao longo do caminho, por amostragem: pontos a cada 0,25 px que caem em algum fecho da ponta (`sweepHulls`). Não usa
   * a varredura do Brush nem a união de polígonos, que é o que se testa (a união de 80 fechos quase paralelos não se resolve de forma estável).
   */
  const hullUnionArea = (tip: BrushTip, path: readonly Point[]): number => {
    const step = 0.25;
    const hulls = sweepHulls(path, tipPolygon(tip, 1)).map((hull) => ({
      minX: Math.min(...hull.map((p) => p[0])),
      maxX: Math.max(...hull.map((p) => p[0])),
      edges: hull.map((p, i) => [p, hull[(i + 1) % hull.length]!] as const),
    }));
    const [x0, x1] = [Math.min(...hulls.map((h) => h.minX)), Math.max(...hulls.map((h) => h.maxX))];
    const ys = sweepHulls(path, tipPolygon(tip, 1)).flat().map((p) => p[1]);
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    let covered = 0;
    for (let y = y0 + step / 2; y < y1; y += step) {
      for (let x = x0 + step / 2; x < x1; x += step) {
        // Um fecho é horário na tela: o ponto está dentro quando fica à direita de todas as arestas.
        if (hulls.some((h) => h.minX <= x && x <= h.maxX && h.edges.every(([a, b]) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0))) covered++;
      }
    }
    return covered * step * step;
  };

  it('anel fechado com Smoothing 0, 25, 50, 75 e 100 (redonda, quadrada e diagonal 45°): uma região, o miolo vazio e a área do anel', () => {
    // O contorno de uma pincelada que se fecha tem um buraco, que `sweptContours` entrega no sentido contrário ao de fora. Com Smoothing 0 o laço
    // era remontado com a orientação forçada a horária e o buraco virava preenchimento: o miolo saía cheio (10.066 px² contra 1.012).
    const bad: string[] = [];
    for (const shape of ['round', 'square', 'diagonal45'] as const) {
      const tip: BrushTip = { shape, size: 4 };
      const want = hullUnionArea(tip, ring());
      for (const smoothing of [0, 25, 50, 75, 100]) {
        const label = `${shape} Smoothing ${smoothing}`;
        const sweep = brushSweep(ring(), tip, smoothing, RED, 1)!;
        const faces = shapeFaces(sweep);
        const got = area(sweep, RED.color);
        if (faces.length !== 1) bad.push(`${label}: ${faces.length} regiões`);
        if (faces.length === 1 && faces[0]!.loops.length !== 2) bad.push(`${label}: ${faces[0]!.loops.length} contornos em vez de 2 (fora e buraco)`);
        if (fillAt(sweep, [275, 200]) !== null) bad.push(`${label}: o miolo está preenchido`);
        if (fillAt(sweep, [275 + 40, 200]) === null || fillAt(sweep, [275, 200 - 40]) === null) bad.push(`${label}: o anel não passa pelo caminho`);
        if (Math.abs(got - want) > 0.1 * want) bad.push(`${label}: área ${got.toFixed(0)} contra ${want.toFixed(0)} do anel`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('anel fechado: outras pontas e outro zoom também mantêm o buraco (elipse em pé, retângulo deitado, diagonais; zoom de 200% e de 50%)', () => {
    const bad: string[] = [];
    for (const pixel of [0.5, 1, 2]) {
      const path = ring().map((p): Point => [275 + (p[0] - 275) * pixel, 200 + (p[1] - 200) * pixel]);
      for (const shape of ['tallEllipse', 'wideRectangle', 'steepDiagonal', 'shallowDiagonal'] as const) {
        for (const smoothing of [0, 50]) {
          const label = `${shape} Smoothing ${smoothing} pixel ${pixel}`;
          const sweep = brushSweep(path, { shape, size: 8 }, smoothing, RED, pixel)!;
          if (shapeFaces(sweep).length !== 1) bad.push(`${label}: ${shapeFaces(sweep).length} regiões`);
          if (fillAt(sweep, [275, 200]) !== null) bad.push(`${label}: o miolo está preenchido`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('ida e volta pela mesma linha: a pincelada cobre a ida inteira (o ponto de virada não é descartado), em qualquer Smoothing', () => {
    // `simplifyPath` mede a distância ao prolongamento da reta entre as pontas do trecho, e o ponto de virada fica sobre ela: saía do caminho e a
    // pincelada ficava só com a volta (o original pinta de 95,85 a 403,85).
    const cases: [Point[], number, BrushTip][] = [
      [[[150, 200], [400, 200], [100, 200]], 1, round(8)],
      [[[100, 200], [220, 200], [60, 200]], 1, { shape: 'square', size: 8 }],
      [[[288.5, 228], [291.5, 228], [288, 228]], 0.5, { shape: 'tallEllipse', size: 10 }],
      [[[200, 100], [200, 220], [200, 60]], 1, { shape: 'wideRectangle', size: 8 }],
    ];
    for (const smoothing of [0, 50, 100]) {
      for (const [path, pixel, tip] of cases) {
        const box = shapeBounds(brushSweep(path, tip, smoothing, RED, pixel)!)!;
        const [w, h] = tipBox(tip);
        const xs = path.map((p) => p[0]);
        const ys = path.map((p) => p[1]);
        const label = `Smoothing ${smoothing}, ${tip.shape} ${tip.size}, ${JSON.stringify(path)}`;
        // A caixa da ponta em todos os pontos do caminho; o ajuste das pontas tira pouco dela, e o Smoothing 100 (média de 2 amostras de cada lado do
        // caminho) mais um pouco na virada. A ida que sumia era de 3 a 250 px: muito além dessa folga.
        const tol = 0.5 + 0.2 * Math.min(w, h) * pixel + (smoothing === 100 ? 1.5 * pixel : 0);
        expect(box.minX, `${label} minX`).toBeLessThanOrEqual(Math.min(...xs) - (w * pixel) / 2 + tol);
        expect(box.maxX, `${label} maxX`).toBeGreaterThanOrEqual(Math.max(...xs) + (w * pixel) / 2 - tol);
        expect(box.minY, `${label} minY`).toBeLessThanOrEqual(Math.min(...ys) - (h * pixel) / 2 + tol);
        expect(box.maxY, `${label} maxY`).toBeGreaterThanOrEqual(Math.max(...ys) + (h * pixel) / 2 - tol);
      }
    }
  });
});

describe('Inside e Paint Selection cruzando a borda de uma curva', () => {
  /** Gerador pseudo-aleatório de semente fixa (mulberry32). */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const closed = (s: Shape) => fillLoops(s).every((f) => f.loops.every((loop) => loop.length > 2 && loop.at(-1)!.b[0] === loop[0]!.a[0] && loop.at(-1)!.b[1] === loop[0]!.a[1]));

  it('em 40 pinceladas de dentro do oval para fora, de qualquer ângulo, os lados de cada cor ficam em laços fechados e azul + verde é o oval inteiro', () => {
    // A amostra que diz de que lado da passada fica cada pedaço de aresta tem de ser tirada longe o bastante do pedaço já arredondado para
    // twips: a 0,004 px dele, numa curva, caía do outro lado da aresta de antes e o lado saía com a cor errada (laços abertos).
    const base = scene();
    const oval = area(base, BLUE.color);
    const next = random(20261026);
    const bad: string[] = [];
    for (let k = 0; k < 40; k++) {
      const inner = next() * 2 * Math.PI;
      const outer = next() * 2 * Math.PI;
      const from: Point = [360 + Math.cos(inner) * 60 * 0.6 * next(), 200 + Math.sin(inner) * 80 * 0.6 * next()];
      const to: Point = [360 + Math.cos(outer) * 60 * (1.3 + next() * 0.5), 200 + Math.sin(outer) * 80 * (1.3 + next() * 0.5)];
      const content: FrameContent = { shape: base, elements: [] };
      const sel: FrameSelection = { lifted: lift(base, partsAt(base, [360, 200], 3, false)!), groups: [] };
      for (const mode of ['inside', 'selection'] as const) {
        const edit = brushStroke(content, sel, [from, to], { mode, shape: 'round', size: 8, smoothing: 50 }, GREEN, 1, false);
        const label = `#${k} ${mode} (${from.map(Math.round)}) -> (${to.map(Math.round)})`;
        if (!edit) {
          bad.push(`${label}: nada pintado`);
          continue;
        }
        const shape = edit.content.shape;
        if (!closed(shape)) bad.push(`${label}: laço de preenchimento aberto`);
        if (edit.selection && !closed(edit.selection.lifted.floating)) bad.push(`${label}: laço aberto na seleção que sobrou`);
        if (!sameArea(area(shape, BLUE.color) + area(shape, GREEN.color), oval)) bad.push(`${label}: azul + verde ${(area(shape, BLUE.color) + area(shape, GREEN.color)).toFixed(0)} em vez de ${oval.toFixed(0)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('modos sobre cenas sintéticas', () => {
  const base = scene();
  const out = brushSweep(band(50, 480), round(), 50, GREEN, 1)!;
  const inside = brushSweep(band(160, 480), round(), 50, GREEN, 1)!;

  it('paintArea fills/behind/inside, paintSelectedFills e brushStroke em cenas sintéticas: onde pinta, traços inteiros, região de partida, seleção solta ou mantida, null quando nada muda', () => {
    // Fills: pinta preenchimentos e vazio; os traços ficam inteiros (o mesmo comprimento) e cada trecho entre traços é uma região verde só.
    const fills = paintArea(base, out, 'fills', [50, 200], GREEN)!;
    expect(regions(fills, GREEN.color)).toBe(5);
    expect(regions(fills, RED.color)).toBe(2);
    expect(regions(fills, BLUE.color)).toBe(2);
    expect(strokeLength(fills)).toBeCloseTo(strokeLength(base), 1);
    expect(area(fills, RED.color) + area(fills, BLUE.color)).toBeLessThan(area(base, RED.color) + area(base, BLUE.color));

    // Behind: só o vazio (antes do retângulo, entre as figuras e depois do oval); as figuras ficam como estavam.
    const behind = paintArea(base, out, 'behind', [50, 200], GREEN)!;
    expect(regions(behind, GREEN.color)).toBe(3);
    expect(sameArea(area(behind, RED.color), area(base, RED.color))).toBe(true);
    expect(sameArea(area(behind, BLUE.color), area(base, BLUE.color))).toBe(true);
    expect(strokeLength(behind)).toBeCloseTo(strokeLength(base), 1);

    // Inside: só a região onde a passada começa. No retângulo, só o retângulo; no vazio, o mesmo que o Behind (o vazio conta como região).
    const inRed = paintArea(base, inside, 'inside', [160, 200], GREEN)!;
    expect(regions(inRed, GREEN.color)).toBe(1);
    expect(sameArea(area(inRed, BLUE.color), area(base, BLUE.color))).toBe(true);
    const inEmpty = paintArea(base, out, 'inside', [50, 200], GREEN)!;
    expect(signature(inEmpty)).toEqual(signature(behind));
    const leftwards = brushSweep(band(360, 50), round(), 50, GREEN, 1)!;
    const inOval = paintArea(base, leftwards, 'inside', [360, 200], GREEN)!;
    expect(regions(inOval, GREEN.color)).toBe(1);
    expect(sameArea(area(inOval, RED.color), area(base, RED.color))).toBe(true);

    // Nada para pintar: Behind sobre o preenchimento; e pintar com a cor que já está lá não muda nada.
    const solid = brushSweep(band(120, 200), round(), 50, GREEN, 1)!;
    expect(paintArea(base, solid, 'behind', [120, 200], GREEN)).toBeNull();
    expect(paintArea(base, brushSweep(band(120, 200), round(), 50, RED, 1)!, 'fills', [120, 200], RED)).toBeNull();

    // Paint Selection: só o preenchimento selecionado (o do oval), os traços do oval ficam, a seleção que sobra não tem a tinta nova.
    const oval = lift(base, partsAt(base, [360, 200], 3, false)!);
    const selected = paintSelectedFills(oval, out, GREEN)!;
    expect(regions(selected.original, GREEN.color)).toBe(1);
    expect(sameArea(area(selected.original, RED.color), area(base, RED.color))).toBe(true);
    expect(strokeLength(selected.original)).toBeCloseTo(strokeLength(base), 1);
    expect(selected.dx).toBe(0);
    expect(selected.dy).toBe(0);
    expect(regions(selected.floating, GREEN.color)).toBe(0);
    expect(regions(selected.floating, BLUE.color)).toBe(2);
    expect(selected.floating.edges.some((e) => e.stroke)).toBe(false);
    // Passada que não encosta no selecionado: nada pintado.
    expect(paintSelectedFills(oval, brushSweep(band(50, 90), round(), 50, GREEN, 1)!, GREEN)).toBeNull();
    // Selecionado movido: pinta onde ele aparece.
    const moved = moveSelection(oval, 0, 60);
    const movedBand = brushSweep(band(300, 420).map(([x, y]): Point => [x, y + 60]), round(), 50, GREEN, 1)!;
    const movedPaint = paintSelectedFills(moved, movedBand, GREEN)!;
    expect(regions(movedPaint.original, GREEN.color)).toBe(1);
    expect(shapeBounds(movedPaint.original)!.maxY).toBeGreaterThan(300);
  });

  it('brushStroke: Normal funde por cima, Fills/Behind/Inside soltam a seleção, Selection a mantém e não seleciona a tinta; quadros sem forma ou sem seleção dão null onde é preciso', () => {
    const content: FrameContent = { shape: base, elements: [] };
    const sel: FrameSelection = { lifted: lift(base, partsAt(base, [360, 200], 3, false)!), groups: [] };
    const options = (mode: BrushMode): BrushOptions => ({ ...DEFAULT_BRUSH_OPTIONS, mode, size: 8 });
    const stroke = (mode: BrushMode, path: Point[], s: FrameSelection | null = sel, drawingObject = false) => brushStroke(content, s, path, options(mode), GREEN, 1, drawingObject);

    // Normal: por cima de tudo, os traços varridos somem; a seleção é solta.
    const normal = stroke('normal', band(50, 480))!;
    expect(normal.selection).toBeNull();
    expect(normal.drawingObject).toBe(false);
    expect(normal.content.shape).toEqual(mergeShapes(base, brushSweep(band(50, 480), round(), 50, GREEN, 1)!));
    expect(normal.content.elements).toBe(content.elements);
    // Normal com Object Drawing: Drawing Object novo por cima, selecionado, e o desenho solto fica intacto.
    const dobj = stroke('normal', band(50, 480), null, true)!;
    expect(dobj.drawingObject).toBe(true);
    expect(dobj.content.shape).toBe(base);
    expect(dobj.content.elements).toHaveLength(1);
    expect(dobj.content.elements[0]!.drawingObject).toBe(true);
    expect(dobj.selection!.groups).toEqual([0]);

    // Fills, Behind e Inside: soltam a seleção; com Object Drawing ligado pintam no solto do mesmo jeito.
    for (const mode of ['fills', 'behind', 'inside'] as const) {
      const painted = stroke(mode, band(50, 480))!;
      expect(painted.selection, mode).toBeNull();
      expect(painted.drawingObject, mode).toBe(false);
      expect(painted.content.shape, mode).not.toBe(base);
      expect(stroke(mode, band(50, 480), sel, true)!.content, mode).toEqual(painted.content);
    }
    // Paint Selection: mantém o que sobrou do selecionado e não a tinta nova; sem seleção, ou sem parte solta, nada muda.
    const selection = stroke('selection', band(50, 480))!;
    expect(selection.selection!.groups).toEqual([]);
    expect(regions(selection.selection!.lifted.floating, GREEN.color)).toBe(0);
    expect(regions(selection.selection!.lifted.floating, BLUE.color)).toBe(2);
    expect(selection.content.shape).toBe(selection.selection!.lifted.original);
    expect(stroke('selection', band(50, 480), null)).toBeNull();
    expect(stroke('selection', band(50, 480), { lifted: lift(base, { fills: new Set(), strokes: new Set() }), groups: [0] })).toBeNull();
    // Os grupos selecionados ficam na seleção do Paint Selection.
    const withGroup = stroke('selection', band(50, 480), { ...sel, groups: [0] })!;
    expect(withGroup.selection!.groups).toEqual([0]);
    // Nada a pintar: Behind sobre o preenchimento, clique do tamanho 1.
    expect(brushStroke(content, null, band(120, 200), options('behind'), GREEN, 1, false)).toBeNull();
    expect(brushStroke(content, null, [[300, 100]], { ...options('normal'), size: 2 }, GREEN, 1, false)).toBeNull();
    // Com a parte solta movida, ela é fundida onde está antes de pintar (como ao desenhar com qualquer ferramenta).
    const movedSel: FrameSelection = { lifted: moveSelection(sel.lifted, 0, 60), groups: [] };
    const afterMove = stroke('behind', band(50, 480), movedSel)!;
    expect(shapeBounds(afterMove.content.shape)!.maxY).toBeGreaterThan(300);
  });

  it('Paint Selection com ponta quadrada e Smoothing 75 (o roteiro do e2e): o que sobra do selecionado são laços fechados, as duas metades inteiras do oval', () => {
    // A borda da faixa não é reta nem cai na grade de twips: os pedaços de aresta cortados ficam um pouco fora da curva de antes e o corte de
    // baixo, um pouco dentro da faixa. A amostra a 0,004 px dessas arestas errava o lado e a seleção ficava sem arestas (laços abertos).
    const content: FrameContent = { shape: scene(), elements: [] };
    const sel: FrameSelection = { lifted: lift(content.shape, partsAt(content.shape, [360, 200], 3, false)!), groups: [] };
    const edit = brushStroke(content, sel, band(60, 500), { mode: 'selection', shape: 'square', size: 8, smoothing: 75 }, GREEN, 1, false)!;
    const floating = edit.selection!.lifted.floating;
    const blue = fillLoops(floating).filter((f) => f.fill.color === BLUE.color).flatMap((f) => f.loops);
    expect(blue).toHaveLength(2);
    for (const loop of blue) {
      expect(loop.length).toBeGreaterThan(2);
      expect(loop.at(-1)!.b).toEqual(loop[0]!.a);
    }
    // Nenhum azul do oval ficou de fora da seleção, e a tinta nova não entrou nela.
    expect(sameArea(area(floating, BLUE.color), area(edit.content.shape, BLUE.color))).toBe(true);
    expect(regions(floating, GREEN.color)).toBe(0);
  });

  it('as funções do Brush devolvem formas e seleções novas e não mudam o que recebem', () => {
    const frozen = deepFreeze(scene());
    const sweepIn = deepFreeze(brushSweep(band(50, 480), round(), 50, GREEN, 1)!);
    const selection = deepFreeze({ lifted: lift(frozen, partsAt(frozen, [360, 200], 3, false)!), groups: [] as number[] });
    const content = deepFreeze({ shape: frozen, elements: [] });
    for (const mode of ['fills', 'behind', 'inside'] as const) expect(() => paintArea(frozen, sweepIn, mode, [160, 200], GREEN)).not.toThrow();
    expect(() => paintSelectedFills(selection.lifted, sweepIn, GREEN)).not.toThrow();
    expect(() => rewriteInSweep(frozen, sweepIn, { side: (_, current) => current, stroke: () => true })).not.toThrow();
    for (const mode of ['normal', 'fills', 'behind', 'selection', 'inside'] as const) {
      expect(() => brushStroke(content, selection, band(50, 480), { ...DEFAULT_BRUSH_OPTIONS, mode }, GREEN, 1, mode === 'normal')).not.toThrow();
    }
  });
});

describe('rewriteInSweep', () => {
  it('pinta os lados vazios dentro da passada e devolve null quando nada muda', () => {
    const sweep = brushSweep(band(40, 480), round(), 50, GREEN, 1)!;
    // Um traço solto (sem preenchimento nenhum): a passada preenche os dois lados dele e o traço fica inteiro.
    const line = mergeShapes(emptyShape(), lineShape([200, 100], [200, 300], BLACK));
    const painted = rewriteInSweep(line, sweep, { side: (_, current) => current ?? GREEN, stroke: () => false })!;
    expect(regions(painted, GREEN.color)).toBe(2);
    expect(strokeLength(painted)).toBeCloseTo(200, 3);
    // As regras que não mudam nada: null.
    expect(rewriteInSweep(line, sweep, { side: (_, current) => current, stroke: () => false })).toBeNull();
    // Uma aresta cortada pela passada em que nenhum pedaço mudou volta inteira: o oval que a passada atravessa sem pintá-lo (só o retângulo,
    // onde ela começa, é pintado) fica com os 8 trechos de sempre, e o retângulo, que mudou, com os traços divididos.
    const both = scene();
    const locate = regionLocator(both);
    const from = locate([160, 200]);
    const through = brushSweep(band(160, 480), round(), 50, GREEN, 1)!;
    const rules: SweepRules = { side: (sample, current) => (locate(sample) === from ? GREEN : current), stroke: () => false };
    const kept = rewriteInSweep(both, through, { ...rules, restoreUntouched: true })!;
    const ovalStrokes = (s: Shape) => s.edges.filter((e) => e.stroke && e.seg.a[0] > 290 && e.seg.b[0] > 290);
    expect(ovalStrokes(kept)).toHaveLength(8);
    const byStart = (a: Segment, b: Segment) => a.a[0] - b.a[0] || a.a[1] - b.a[1] || a.b[0] - b.b[0] || a.b[1] - b.b[1];
    expect(ovalStrokes(kept).map((e) => e.seg).sort(byStart)).toEqual(ovalStrokes(both).map((e) => e.seg).sort(byStart));
    expect(regions(kept, GREEN.color)).toBe(1);
    // Sem `restoreUntouched` a aresta do oval cortada pela passada fica em pedaços.
    const cut = rewriteInSweep(both, through, rules)!;
    expect(ovalStrokes(cut).length).toBeGreaterThan(8);
    expect(regions(cut, GREEN.color)).toBe(1);
    expect(Math.abs(area(cut, GREEN.color) - area(kept, GREEN.color))).toBeLessThan(2);
  });

  it('o contorno com dois trechos na mesma reta pinta o lado de dentro, em qualquer ordem das arestas da passada', () => {
    // O corte leva os cruzamentos à grade de twips e o `joinCollinear` junta dois pedaços do contorno que caem na mesma reta, e pode juntá-los virados (o lado de dentro passa a ser o esquerdo).
    const under = rectangleShape({ left: 0, top: 0, right: 40, bottom: 40 }, BLUE, null);
    const side = (a: Point, b: Point): Edge => ({ seg: lineSeg(a, b), left: null, right: GREEN, stroke: null });
    const sweepWith = (leftSide: readonly Edge[]): Shape => ({ edges: [side([10, 10], [30, 10]), side([30, 10], [30, 30]), side([30, 30], [10, 30]), ...leftSide] });
    const lowerFirst = [side([10, 30], [10, 20]), side([10, 20], [10, 10])];
    for (const [name, sweep] of [['a de baixo primeiro', sweepWith(lowerFirst)], ['a de cima primeiro', sweepWith([...lowerFirst].reverse())]] as const) {
      const painted = rewriteInSweep(under, sweep, { side: (_, current) => (sameFill(current, BLUE) ? GREEN : current), stroke: () => false })!;
      expect(area(painted, GREEN.color), name).toBeCloseTo(400, 6);
      expect(regions(painted, GREEN.color), name).toBe(1);
      expect(area(painted, BLUE.color), name).toBeCloseTo(1200, 6);
      const loop = fillLoops(painted).flatMap((f) => f.loops).filter((l) => l.length > 0);
      for (const l of loop) expect(l.at(-1)!.b, name).toEqual(l[0]!.a);
    }
  });

  it('só o Brush liga `restoreUntouched`: no Paint Inside o oval que a passada atravessa sem pintar fica com os 8 trechos', () => {
    const both = scene();
    const painted = paintArea(both, brushSweep(band(160, 480), round(), 50, GREEN, 1)!, 'inside', [160, 200], GREEN)!;
    expect(painted.edges.filter((e) => e.stroke && e.seg.a[0] > 290 && e.seg.b[0] > 290)).toHaveLength(8);
  });
});

// ----------: um passo de Desfazer por pincelada ----------

/** Onde ficam os menus do Brush numa janela inventada (só o replay os usa: cada ponto é um botão ou um item). */
const LAYOUT: BrushUiLayout = {
  menus: {
    mode: { button: [1, 1], items: Array.from({ length: 5 }, (_, k): Point => [10 + k, 1]) },
    size: { button: [1, 2], items: Array.from({ length: 8 }, (_, k): Point => [10 + k, 2]) },
    shape: { button: [1, 3], items: Array.from({ length: 9 }, (_, k): Point => [10 + k, 3]) },
  },
  smoothing: [1, 4],
};
const MODE_ITEMS: Record<BrushMode, number> = { normal: 0, fills: 1, behind: 2, selection: 3, inside: 4 };
const chooseMode = (mode: BrushMode) => [{ clickWindow: [1, 1] }, { clickWindow: [10 + MODE_ITEMS[mode], 1] }];
const chooseSize = (i: number) => [{ clickWindow: [1, 2] }, { clickWindow: [10 + i, 2] }];
const UNDO = { key: 'Z', ctrl: true };
const stroke = (y: number, from = 50, to = 480) => ({ path: [[from, y], [to, y]] });

/** A com o roteiro dado (ferramenta Brush de tamanho 4 e verde); o que sobra: o desenho no fim, a seleção antes de soltá-la e as passadas. */
function play(actions: Record<string, unknown>[], selectOval = false) {
  const replay = replayGroupScenario(
    {
      steps: [['rect', [100, 120, 220, 280], '#ff0000', '#000000'], ['oval', [300, 120, 420, 280], '#0000ff', '#000000']],
      toolbar: { fill: '#00cc00', stroke: '#000000' },
      actions: [...(selectOval ? [{ key: 'V' }, { click: [360, 200] }] : []), { key: 'B' }, ...chooseSize(3), ...actions],
    },
    { brush: LAYOUT },
  );
  const sel = replay.selection;
  return {
    shape: signature(replay.content.shape),
    selection: sel && { box: selectionBox({ shape: replay.content.shape, elements: [] }, sel), floating: signature(sel.lifted.floating), groups: sel.groups },
    passes: replay.brushPasses,
  };
}

describe('Desfazer', () => {
  it('uma pincelada = um passo de Desfazer em cada modo: duas pinceladas e um Ctrl+Z voltam ao desenho e à seleção depois da primeira; dois Ctrl+Z ao começo (replayGroupScenario)', () => {
    for (const mode of ['normal', 'fills', 'behind', 'selection', 'inside'] as const) {
      // O oval selecionado antes (o Paint Selection precisa dele; nos outros ele é só solto pela pincelada, que também é desfeita).
      const select = true;
      const first = play([...chooseMode(mode), stroke(200)], select);
      const second = play([...chooseMode(mode), stroke(200), stroke(250, 340, 480)], select);
      const none = play([...chooseMode(mode)], select);
      expect(second.shape, `${mode}: a segunda pincelada muda o desenho`).not.toEqual(first.shape);
      expect(play([...chooseMode(mode), stroke(200), stroke(250, 340, 480), UNDO], select), `${mode}: um Ctrl+Z`).toEqual({ ...first, passes: second.passes });
      expect(play([...chooseMode(mode), stroke(200), stroke(250, 340, 480), UNDO, UNDO], select), `${mode}: dois Ctrl+Z`).toEqual({ ...none, passes: second.passes });
      // Refazer (Ctrl+Y) devolve a pincelada.
      expect(play([...chooseMode(mode), stroke(200), stroke(250, 340, 480), UNDO, { key: 'Y', ctrl: true }], select), `${mode}: refazer`).toEqual(second);
    }
  });

  it('pincelada que não muda nada não grava passo: Paint Selection sem seleção, Paint Behind sobre preenchimento, clique do tamanho 1 (brushStroke null; o Ctrl+Z seguinte desfaz a pincelada anterior)', () => {
    const start = play([]);
    // Uma pincelada de verdade, e depois uma que não muda nada: o Ctrl+Z desfaz a de verdade (e só ela).
    const nothingBut = (real: Record<string, unknown>[], noop: Record<string, unknown>[]) => play([...real, ...noop, UNDO]);
    // Paint Selection sem seleção (o Normal soltou a do oval, se houvesse).
    expect(nothingBut([...chooseMode('normal'), stroke(200)], [...chooseMode('selection'), stroke(250)]).shape).toEqual(start.shape);
    // Paint Behind sobre o que já é preenchimento (dentro do retângulo, de um lado ao outro).
    expect(nothingBut([...chooseMode('normal'), stroke(200, 110, 210)], [...chooseMode('behind'), stroke(250, 110, 210)]).shape).toEqual(start.shape);
    // Clique do tamanho 1: a ponta de 2 px de tela não deixa marca.
    expect(nothingBut([...chooseMode('normal'), stroke(200)], [...chooseSize(0), { click: [50, 50] }]).shape).toEqual(start.shape);
    // E o que nada mudou não aparece como passada que pintou: as passadas contam as três (a opção em uso em cada uma).
    expect(play([...chooseMode('normal'), stroke(200), ...chooseMode('selection'), stroke(250)]).passes.map((p) => p.mode)).toEqual(['normal', 'selection']);
  });

  it('as opções do Brush escolhidas pelos menus valem nas pinceladas seguintes: modo, tamanho e forma; o Smoothing pelo campo', () => {
    const smoothing = (text: string) => [{ clickWindow: [1, 4] }, ...[...text].map((key) => ({ key })), { key: '\r' }];
    const passes = play([
      ...chooseMode('behind'),
      ...chooseSize(7),
      { clickWindow: [1, 3] },
      { clickWindow: [10 + 5, 3] },
      ...smoothing('75'),
      stroke(250, 340, 480),
      ...smoothing('x'),
      stroke(250, 340, 480),
      ...smoothing('250'),
      stroke(250, 340, 480),
    ]).passes;
    expect(passes.map((p) => [p.mode, p.size, p.shape, p.smoothing])).toEqual([
      ['behind', 16, 'wideRectangle', 75],
      ['behind', 16, 'wideRectangle', 75],
      ['behind', 16, 'wideRectangle', 100],
    ]);
  });
});

describe('a pincelada com bitmap', () => {
  const fill = barBitmapFill({ mediaId: 'media-1', width: 120, height: 80 });
  const tip: BrushTip = { shape: 'round', size: BRUSH_SIZES[1]! };
  const matrices = (s: Shape) => [...new Set(s.edges.flatMap((e) => (e.right?.bitmap ? [JSON.stringify(e.right.bitmap.matrix)] : [])))];

  it('a pincelada com bitmap fica centrada na origem do palco', () => {
    const path: Point[] = [[400, 300], [460, 330]];
    const sweep = brushSweep(path, tip, 50, fill, 1)!;
    expect(matrices(sweep)).toEqual([JSON.stringify({ a: 1, b: 0, c: 0, d: 1, tx: -60, ty: -40 })]);
    // Onde se pinta não muda a matriz (outro lugar, outra ponta, um clique).
    expect(matrices(brushSweep([[10, 10], [20, 40]], tip, 50, fill, 1)!)).toEqual(matrices(sweep));
    expect(matrices(brushSweep([[200, 200]], tip, 50, fill, 1)!)).toEqual(matrices(sweep));
    // O Lock Fill vale: a matriz travada dividida por 20.
    const locked = brushSweep(path, tip, 50, fill, 1, { a: 20, b: 0, c: 0, d: 20, tx: 45, ty: 40 })!;
    expect(matrices(locked)).toEqual([JSON.stringify({ a: 1, b: 0, c: 0, d: 1, tx: 45, ty: 40 })]);
    // O gradiente segue como antes: ajustado à caixa da própria pincelada.
    expect(matrices(sweep).length).toBe(1);
  });
});
