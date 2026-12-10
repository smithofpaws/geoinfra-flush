import { describe, expect, it } from 'vitest';
import { cubicPoint } from './cubic';
import {
  boxEnvelope,
  coonsPoint,
  dragEnvelope,
  envelopeCubics,
  envelopeHandleAt,
  envelopeShape,
  ENVELOPE_TOLERANCE_PX,
  insideEnvelope,
  sessionHolds,
  translateEnvelope,
  type Envelope,
} from './envelope';
import { distanceToSegment, type Box, type Point } from './geometry';
import { mergeShapes, rectangleShape, shapeFaces, type Shape } from './shape';

const BOX: Box = { minX: 49.5, minY: 49.5, maxX: 250.5, maxY: 150.5 };
const LINES: Box = { minX: 50, minY: 50, maxX: 250, maxY: 150 };
const rect = (): Shape => mergeShapes({ edges: [] }, rectangleShape({ left: 50, top: 50, right: 250, bottom: 150 }, { color: '#ff0000' }, { color: '#000000', thickness: 1 }));
const near = (p: Point, q: Point, tol = 1e-9) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;

describe('boxEnvelope', () => {
  it('boxEnvelope: tangentes a 1/3 e 2/3 de cada meio lado (x 83, 116,5, 183,5, 217)', () => {
    const env = boxEnvelope(BOX);
    expect(env.points).toHaveLength(8);
    expect(env.tangents).toHaveLength(16);
    expect([0, 1, 2, 3].map((k) => env.tangents[k]![0])).toEqual([83, 116.5, 183.5, 217]);
    expect(env.tangents[0]![1]).toBe(49.5);
    expect(env.tangents[4]![1]).toBeCloseTo(49.5 + 101 / 6 + 101 / 6 - 101 / 6, 6); // cúbica 2 (tr → r): 1/3 do meio lado
  });
});

describe('coonsPoint', () => {
  it('coonsPoint é a identidade com boxEnvelope e segue as cúbicas nas bordas', () => {
    const env = boxEnvelope(BOX);
    for (const p of [[49.5, 49.5], [100, 70], [250.5, 150.5], [150, 100], [200, 49.5]] as Point[]) expect(near(coonsPoint(BOX, env, p), p, 1e-9)).toBe(true);
    const bent: Envelope = dragEnvelope(env, env, { kind: 'point', index: 2 }, [40, -30], false);
    const cubics = envelopeCubics(bent);
    // Na borda de cima o ponto (u, 0) cai na cúbica 0 em 2u (u ≤ ½).
    const u = 0.25;
    expect(near(coonsPoint(BOX, bent, [BOX.minX + u * 201, BOX.minY]), cubicPoint(cubics[0]!, 2 * u), 1e-9)).toBe(true);
    // E o canto direito de baixo não se mexeu.
    expect(near(coonsPoint(BOX, bent, [250.5, 150.5]), [250.5, 150.5], 1e-9)).toBe(true);
    expect(near(coonsPoint(BOX, bent, [250.5, 49.5]), [290.5, 19.5], 1e-9)).toBe(true);
  });
});

describe('dragEnvelope', () => {
  const env = boxEnvelope(BOX);
  it('dragEnvelope: ponto leva as duas tangentes', () => {
    const out = dragEnvelope(env, env, { kind: 'point', index: 2 }, [40, -30], false);
    expect(out.points[2]).toEqual([290.5, 19.5]);
    expect(out.tangents[4]).toEqual([env.tangents[4]![0] + 40, env.tangents[4]![1] - 30]);
    expect(out.tangents[3]).toEqual([env.tangents[3]![0] + 40, env.tangents[3]![1] - 30]);
    expect(out.tangents[2]).toEqual(env.tangents[2]);
    expect(out.points[1]).toEqual(env.points[1]);
  });
  it('dragEnvelope: tangente de canto sozinha', () => {
    const out = dragEnvelope(env, env, { kind: 'tangent', index: 0 }, [0, -40], false);
    expect(out.tangents[0]).toEqual([83, 9.5]);
    expect(out.tangents.filter((t, i) => i !== 0 && t !== env.tangents[i])).toHaveLength(0);
  });
  it('dragEnvelope: tangente do meio leva a oposta alinhada com o próprio comprimento; Alt solta; Shift não muda', () => {
    // Ponto do meio de cima (índice 1): tangentes 2 (saída) e 1 (chegada).
    const plain = dragEnvelope(env, env, { kind: 'tangent', index: 2 }, [0, -30], false);
    const p = env.points[1]!;
    const a = [plain.tangents[2]![0] - p[0], plain.tangents[2]![1] - p[1]];
    const b = [plain.tangents[1]![0] - p[0], plain.tangents[1]![1] - p[1]];
    expect(a[0]! * b[1]! - a[1]! * b[0]!).toBeCloseTo(0, 9); // mesma reta
    expect(a[0]! * b[0]! + a[1]! * b[1]!).toBeLessThan(0); // sentido contrário
    expect(Math.hypot(b[0]!, b[1]!)).toBeCloseTo(33.5, 9); // o comprimento que tinha
    const alt = dragEnvelope(env, env, { kind: 'tangent', index: 2 }, [0, -30], true);
    expect(alt.tangents[1]).toEqual(env.tangents[1]);
    expect(alt.tangents[2]).toEqual(plain.tangents[2]);
  });
  it('dragEnvelope: não muta e usa shown para o ponto que se vê', () => {
    const shown = boxEnvelope({ minX: 50, minY: 50, maxX: 250, maxY: 150 });
    const out = dragEnvelope(env, shown, { kind: 'point', index: 2 }, [40, -30], false);
    expect(out.points[2]).toEqual([290, 20]);
    expect(env.points[2]).toEqual([250.5, 49.5]);
  });
});

describe('envelopeHandleAt', () => {
  it('envelopeHandleAt: alças de tamanho fixo na tela (pixel 1 e 0,5)', () => {
    const env = boxEnvelope(BOX);
    expect(envelopeHandleAt(env, [250.5 + 4, 49.5], 1)).toEqual({ kind: 'point', index: 2 });
    expect(envelopeHandleAt(env, [250.5 + 6, 49.5], 1)).toBeNull();
    expect(envelopeHandleAt(env, [250.5 + 2.4, 49.5], 0.5)).toEqual({ kind: 'point', index: 2 });
    expect(envelopeHandleAt(env, [250.5 + 3, 49.5], 0.5)).toBeNull();
    expect(envelopeHandleAt(env, [83, 49.5 + 2], 1)).toEqual({ kind: 'tangent', index: 0 });
  });
  it('envelopeHandleAt: empate vai para o ponto', () => {
    const env = boxEnvelope({ minX: 0, minY: 0, maxX: 0.6, maxY: 0.6 });
    expect(envelopeHandleAt(env, [0, 0], 1)).toEqual({ kind: 'point', index: 0 });
  });
  it('insideEnvelope e translateEnvelope', () => {
    const env = boxEnvelope(BOX);
    expect(insideEnvelope(env, [150, 100])).toBe(true);
    expect(insideEnvelope(env, [20, 20])).toBe(false);
    const t = translateEnvelope(env, 10, 5);
    expect(t.points[0]).toEqual([59.5, 54.5]);
    expect(insideEnvelope(t, [255, 100])).toBe(true);
  });
});

describe('envelopeShape', () => {
  const env0 = boxEnvelope(LINES);
  it('envelopeShape: arestas que não mudam ficam o mesmo objeto; pontas e controles no twip; não muta', () => {
    const shape = rect();
    const before = JSON.stringify(shape);
    const bent = dragEnvelope(env0, env0, { kind: 'point', index: 2 }, [40, -30], false);
    const out = envelopeShape(shape, LINES, bent);
    expect(JSON.stringify(shape)).toBe(before);
    expect(out).not.toBe(shape);
    // Os lados da esquerda e de baixo não mudam: o mesmo objeto.
    const kept = out.edges.filter((e) => shape.edges.includes(e));
    expect(kept.length).toBeGreaterThanOrEqual(2);
    for (const e of out.edges) for (const p of [e.seg.a, e.seg.b, e.seg.c]) {
      expect(Math.abs(p[0] * 20 - Math.round(p[0] * 20))).toBeLessThan(1e-6);
      expect(Math.abs(p[1] * 20 - Math.round(p[1] * 20))).toBeLessThan(1e-6);
    }
    // O canto vai ao ponto novo.
    expect(out.edges.some((e) => near(e.seg.a, [290, 20]) || near(e.seg.b, [290, 20]))).toBe(true);
  });
  it('envelopeShape: envelope reto devolve a mesma forma', () => {
    const shape = rect();
    expect(envelopeShape(shape, LINES, env0)).toBe(shape);
  });
  it('envelopeShape: cada peça a ≤ ENVELOPE_TOLERANCE_PX da imagem', () => {
    const bent = dragEnvelope(env0, env0, { kind: 'tangent', index: 0 }, [0, -40], false);
    const out = envelopeShape(rect(), LINES, bent);
    // Cada ponto da aresta de cima nova fica perto da cúbica 0 do Coons (borda u, v = 0).
    const top = out.edges.filter((e) => e.seg.a[1] < 60 && e.seg.b[1] < 60 && e.seg.a[0] >= 50 && e.seg.b[0] <= 150.1 && Math.abs(e.seg.a[0] - e.seg.b[0]) > 1);
    expect(top.length).toBeGreaterThan(1);
    const cubic = envelopeCubics(bent)[0]!;
    let worst = 0;
    for (let i = 0; i <= 40; i++) {
      const c = cubicPoint(cubic, i / 40);
      worst = Math.max(worst, Math.min(...top.map((e) => distanceToSegment(e.seg, c))));
    }
    expect(worst).toBeLessThanOrEqual(ENVELOPE_TOLERANCE_PX + 0.1);
  });
  it('envelopeShape: laço que passa da borda oposta fica sem preenchimento', () => {
    const bent = dragEnvelope(env0, env0, { kind: 'tangent', index: 0 }, [0, 250], false);
    const out = envelopeShape(rect(), LINES, bent);
    const faces = shapeFaces(out);
    // env-f-cross: a região grande e o triângulo da esquerda continuam vermelhos; o laço que passou da borda de baixo fica vazio.
    expect(faces.filter((f) => f.fill.color === '#ff0000')).toHaveLength(2);
  });
});

describe('sessionHolds', () => {
  it('só vale com os mesmos objetos na mesma ordem', () => {
    const a = {};
    const b = {};
    const s = { box: LINES, envelope: boxEnvelope(LINES), base: 1, after: [a, b] };
    expect(sessionHolds(s, [a, b])).toBe(true);
    expect(sessionHolds(s, [b, a])).toBe(false);
    expect(sessionHolds(s, [a])).toBe(false);
    expect(sessionHolds(undefined, [a])).toBe(false);
  });
});
