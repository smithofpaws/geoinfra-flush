// O documento de estresse. Determinismo, .nfl byte a byte, gravar e reabrir, composição e o porte do médio e do grande.
import { describe, expect, it, vi } from 'vitest';
import { STRESS_SIZES, stressMidFrame, type StressParams } from './bench';
import { isInterpolatedFrame, keyframeAt, type Doc } from './document';
import { parseDocument, serializeDocument } from './nfl';
import { fillAt } from './shape';
import { cullEdgeDocument, midTweenFrame, seededRandom, stageFrameWork, stressClickPoint, stressDocument, stressEditVars, stressStats, stressStroke, stressUndoSteps, withFreshKeyframes } from './stress';

// Um documento por tamanho, gerado uma vez (o grande leva um segundo).
const cache = new Map<string, Doc>();
const make = (p: StressParams): Doc => {
  const key = JSON.stringify(p);
  if (!cache.has(key)) cache.set(key, stressDocument(p));
  return cache.get(key)!;
};
const tiny: StressParams = { layers: 8, shapes: 6, frames: 12, seed: 7 };

describe('seededRandom', () => {
  it('seededRandom: mesma semente, mesma sequência, em [0, 1)', () => {
    const a = seededRandom(135);
    const b = seededRandom(135);
    const seq = Array.from({ length: 50 }, () => a());
    expect(seq).toEqual(Array.from({ length: 50 }, () => b()));
    expect(seq.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(new Set(seq).size).toBe(50);
    expect(seededRandom(136)()).not.toBe(seq[0]);
  });
});

describe('stressDocument', () => {
  it('stressDocument: mesmos parâmetros dão o mesmo .nfl byte a byte', () => {
    for (const p of [STRESS_SIZES.medio, tiny]) expect(serializeDocument(stressDocument(p))).toBe(serializeDocument(stressDocument(p)));
  });

  it('stressDocument: outra semente muda o documento', () => {
    expect(serializeDocument(stressDocument({ ...tiny, seed: 8 }))).not.toBe(serializeDocument(stressDocument(tiny)));
  });

  it('stressDocument: gravar e reabrir dá o mesmo documento (médio e grande)', () => {
    for (const p of [STRESS_SIZES.medio, STRESS_SIZES.grande]) {
      const doc = make(p);
      const text = serializeDocument(doc);
      const back = parseDocument(text, doc.name);
      expect(back.ok).toBe(true);
      if (!back.ok) return;
      expect(back.doc).toEqual(doc);
      expect(serializeDocument(back.doc)).toBe(text);
    }
  });

  it('stressDocument: não chama Math.random', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random');
    });
    try {
      expect(() => stressDocument(tiny)).not.toThrow();
    } finally {
      spy.mockRestore();
    }
  });

  it('stressDocument: formas soltas fundidas com curvas, traço, sólido e gradiente; Drawing Objects; grupos; instâncias com Classic Tween; Shape Tween; texto', () => {
    const doc = make(STRESS_SIZES.medio);
    const s = stressStats(doc);
    expect(s.curvedEdges).toBeGreaterThan(0);
    expect(s.curvedEdges).toBeLessThan(s.edges);
    expect(s.strokedEdges).toBeGreaterThan(0);
    expect(s.solidFills).toBeGreaterThan(0);
    expect(s.gradientFills).toBeGreaterThan(0);
    expect(s.drawingObjects).toBeGreaterThan(0);
    expect(s.groups).toBeGreaterThan(0);
    expect(s.instances).toBeGreaterThan(0);
    expect(s.classicTweens).toBeGreaterThan(0);
    expect(s.shapeTweens).toBeGreaterThan(0);
    expect(s.texts).toBeGreaterThan(0);
    // Cada instância aponta para um símbolo da Library e carrega o conteúdo dele (resolveInstances).
    const ids = new Set((doc.library ?? []).map((i) => i.id));
    for (const k of doc.timelines[0]!.layers.flatMap((l) => l.keyframes)) {
      for (const e of k.elements) {
        if (!e.instance) continue;
        expect(ids.has(e.instance.symbolId)).toBe(true);
        expect(e.shape.edges.length).toBeGreaterThan(0);
      }
    }
    const layers = doc.timelines[0]!.layers;
    expect(layers.map((l) => l.layerType)).toEqual(expect.arrayContaining(['folder', 'mask', 'masked', 'normal']));
    expect(layers[0]!.name).toBe('Desenho');
    expect(layers.at(-1)!.name).toBe('Fundo');
    // As formas se cortam ao fundir: o Desenho tem mais arestas do que as 4 de um retângulo.
    expect(layers[0]!.keyframes[0]!.shape.edges.length).toBeGreaterThan(8);
  });

  it('stressDocument: pontos das formas soltas na grade de twips', () => {
    const onGrid = (v: number) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9;
    const doc = make(STRESS_SIZES.medio);
    for (const k of doc.timelines[0]!.layers.flatMap((l) => l.keyframes)) {
      for (const e of k.shape.edges) // Só os pontos de ancoragem: o controle de uma curva cortada pela fusão cai fora da grade, como no original.
      for (const p of [e.seg.a, e.seg.b]) expect(p.every(onGrid)).toBe(true);
    }
  });

  it('stressDocument: parâmetros fora da faixa dão erro', () => {
    expect(() => stressDocument({ ...tiny, layers: 3 })).toThrow(/layers/);
    expect(() => stressDocument({ ...tiny, shapes: 0 })).toThrow(/shapes/);
    expect(() => stressDocument({ ...tiny, frames: 1 })).toThrow(/frames/);
    expect(() => stressDocument({ ...tiny, seed: -1 })).toThrow(/seed/);
    expect(() => stressDocument({ ...tiny, seed: 1.5 })).toThrow(/seed/);
  });

  it('stressDocument: todas as camadas vão até o último quadro e há as camadas pedidas', () => {
    for (const p of [tiny, STRESS_SIZES.medio]) {
      const doc = make(p);
      const t = doc.timelines[0]!;
      expect(t.layers).toHaveLength(p.layers);
      for (const l of t.layers.filter((x) => x.layerType !== 'folder')) {
        const last = l.keyframes.at(-1)!;
        expect(last.start + last.duration).toBe(p.frames);
      }
      expect((doc.library ?? []).length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('STRESS_SIZES', () => {
  it('STRESS_SIZES: o médio tem o porte do Aula 02', () => {
    const s = stressStats(make(STRESS_SIZES.medio));
    expect(s.layers).toBe(15);
    expect(s.frames).toBe(35);
    expect(s.edges).toBeGreaterThanOrEqual(100);
    expect(s.edges).toBeLessThanOrEqual(400);
    expect(s.elements).toBeGreaterThanOrEqual(10);
    expect(s.elements).toBeLessThanOrEqual(40);
    expect(s.symbols).toBeGreaterThanOrEqual(2);
  });

  it('STRESS_SIZES: o grande tem cerca de 10× o conteúdo do médio', () => {
    const m = stressStats(make(STRESS_SIZES.medio));
    const g = stressStats(make(STRESS_SIZES.grande));
    expect(g.edges / m.edges).toBeGreaterThanOrEqual(8);
    expect(g.edges / m.edges).toBeLessThanOrEqual(12);
    expect(g.elements / m.elements).toBeGreaterThanOrEqual(8);
    expect(g.elements / m.elements).toBeLessThanOrEqual(12);
  });
});

describe('o que as medidas do core chamam', () => {
  it('midTweenFrame: Classic e Shape Tween no meio', () => {
    for (const p of [STRESS_SIZES.medio, STRESS_SIZES.grande]) {
      const doc = make(p);
      const mid = midTweenFrame(doc);
      expect(mid).toBe(stressMidFrame(p.frames));
      const t = doc.timelines[0]!;
      const during = (kind: 'classic' | 'shape') => t.layers.some((l) => keyframeAt(l, mid - 1)?.tween === kind && isInterpolatedFrame(l, mid - 1));
      expect(during('classic')).toBe(true);
      expect(during('shape')).toBe(true);
    }
    // Até com o mínimo de 4 camadas os dois tweens existem (vêm primeiro no padrão das camadas).
    expect(midTweenFrame(stressDocument({ ...tiny, layers: 4 }))).toBeGreaterThan(0);
  });

  it('stageFrameWork: monta o quadro do meio dos tweens', () => {
    const doc = make(STRESS_SIZES.medio);
    const drawn = stageFrameWork(withFreshKeyframes(doc), midTweenFrame(doc) - 1);
    // Todas as camadas com conteúdo no quadro, menos a pasta (14 linhas desenháveis).
    expect(drawn).toBeGreaterThanOrEqual(10);
    expect(drawn).toBeLessThanOrEqual(14);
  });

  it('withFreshKeyframes: mesmo conteúdo, Layer e Keyframe novos', () => {
    const doc = make(STRESS_SIZES.medio);
    const fresh = withFreshKeyframes(doc);
    expect(fresh).toEqual(doc);
    expect(fresh).not.toBe(doc);
    const a = doc.timelines[0]!.layers[0]!;
    const b = fresh.timelines[0]!.layers[0]!;
    expect(b).not.toBe(a);
    expect(b.keyframes[0]).not.toBe(a.keyframes[0]);
    expect(b.keyframes[0]!.shape).toBe(a.keyframes[0]!.shape);
  });

  it('stressStroke e stressClickPoint: determinísticos, dentro do palco e sobre desenho', () => {
    const doc = make(STRESS_SIZES.medio);
    const stroke = stressStroke(doc, 135);
    expect(stroke).toHaveLength(120);
    expect(stroke).toEqual(stressStroke(doc, 135));
    expect(stroke).not.toEqual(stressStroke(doc, 136));
    for (const [x, y] of stroke) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(doc.width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(doc.height);
    }
    const click = stressClickPoint(doc);
    expect(fillAt(doc.timelines[0]!.layers[0]!.keyframes[0]!.shape, click)).not.toBeNull();
  });
});

describe('stressEditVars', () => {
  it('stressEditVars: camada do meio com face no quadro 1, ponto dentro de face de outra cor, traço dentro do palco', () => {
    for (const params of [STRESS_SIZES.medio, STRESS_SIZES.grande]) {
      const doc = make(params);
      const vars = stressEditVars(doc);
      expect(vars).toEqual(stressEditVars(doc));
      const layers = doc.timelines[0]!.layers;
      const index = layers.findIndex((l) => l.name === vars.midLayer);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(vars.midLayer).toMatch(/^Formas [0-9]+$/);
      // Perto do meio da pilha.
      expect(Math.abs(index - (layers.length - 1) / 2)).toBeLessThanOrEqual(layers.length / 4);
      const fill = fillAt(keyframeAt(layers[index]!, 0)!.shape, [...vars.bucketPoint]);
      expect(fill).not.toBeNull();
      expect(fill!.color).not.toBe('#7b7b7b');
      expect(vars.editStroke).toHaveLength(20);
      for (const [x, y] of vars.editStroke) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(doc.width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(doc.height);
      }
      // O traço cruza a face do clique.
      expect(vars.editStroke.some(([x, y]) => Math.hypot(x - vars.bucketPoint[0], y - vars.bucketPoint[1]) < 12)).toBe(true);
    }
  });
});

describe('stressUndoSteps', () => {
  it('stressUndoSteps: quatro passos determinísticos que mudam só o quadro 1 da camada do meio', () => {
    for (const params of [STRESS_SIZES.medio, STRESS_SIZES.grande]) {
      const doc = make(params);
      const steps = stressUndoSteps(doc);
      expect(steps.map((s) => s.id)).toEqual(['passo-mover', 'passo-pintar', 'passo-apagar', 'passo-desenhar']);
      expect(stressUndoSteps(doc).map((s) => serializeDocument(s.after))).toEqual(steps.map((s) => serializeDocument(s.after)));
      const mid = doc.timelines[0]!.layers.findIndex((l) => l.name === stressEditVars(doc).midLayer);
      for (const s of steps) {
        expect(s.before).toBe(doc);
        expect(s.after).not.toBe(doc);
        const layers = s.after.timelines[0]!.layers;
        layers.forEach((l, i) => {
          if (i !== mid) expect(l).toBe(doc.timelines[0]!.layers[i]);
        });
        const keys = layers[mid]!.keyframes;
        keys.slice(1).forEach((k, i) => expect(k).toBe(doc.timelines[0]!.layers[mid]!.keyframes[i + 1]));
        expect(keys[0]!.shape).not.toBe(doc.timelines[0]!.layers[mid]!.keyframes[0]!.shape);
      }
    }
  });
});

describe('cullEdgeDocument', () => {
  it('cullEdgeDocument: determinístico, com filtros, Miter, Hairline, giro, texto, grupo, Drawing Object e máscara', () => {
    const doc = cullEdgeDocument();
    expect(serializeDocument(doc)).toBe(serializeDocument(cullEdgeDocument()));
    expect([doc.width, doc.height]).toEqual([550, 400]);
    const layers = doc.timelines[0]!.layers;
    const elements = layers.flatMap((l) => l.keyframes.flatMap((k) => k.elements));
    const filters = elements.flatMap((e) => e.instance?.filters ?? []).map((f) => f.name);
    expect(new Set(filters)).toEqual(new Set(['blur', 'glow', 'dropShadow']));
    expect(elements.some((e) => e.matrix && e.instance && e.matrix.b !== 0)).toBe(true);
    expect(elements.filter((e) => e.text?.textType === 'static').length).toBeGreaterThanOrEqual(2);
    expect(elements.filter((e) => e.text?.textType === 'dynamic' && e.text.border).length).toBeGreaterThanOrEqual(2);
    expect(elements.some((e) => e.drawingObject)).toBe(true);
    expect(elements.some((e) => !e.instance && !e.text && !e.drawingObject)).toBe(true);
    const strokes = layers.flatMap((l) => l.keyframes.flatMap((k) => k.shape.edges.map((e) => e.stroke))).filter((s) => !!s);
    expect(strokes.some((s) => s!.join === 'miter' && s!.thickness === 20 && s!.miterLimit === 10)).toBe(true);
    expect(strokes.some((s) => s!.join === 'round' && s!.thickness === 20)).toBe(true);
    expect(strokes.some((s) => s!.thickness === 0.05)).toBe(true);
    expect(layers.some((l) => l.layerType === 'mask')).toBe(true);
    expect(layers.some((l) => l.layerType === 'masked')).toBe(true);
    // As cópias longe: o desenho passa muito do palco.
    const xs = elements.map((e) => e.matrix?.tx ?? 0);
    expect(Math.max(...xs)).toBeGreaterThan(doc.width + 150);
    expect(parseDocument(serializeDocument(doc), 'borda').ok).toBe(true);
  });
});
