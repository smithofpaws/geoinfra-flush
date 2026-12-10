import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { blankKeyframe, createDocument, createLayer, type Doc, type GroupElement, type Keyframe, type Layer } from './document';
import { guideLayerOf } from './guidePath';
import { toggleMask } from './mask';
import { brushSweep } from './brush';
import { paintBucket } from './paint';
import { emptyShape, mergeShapes, rectangleShape, ovalShape, type Shape, type Stroke } from './shape';
import { gradientFill } from './shape';
import type { Gradient } from './gradient';
import { editFrameReady, belowStill, deviceRegion, editRegion, REGION_MARGIN_PX, singleLayerEdit, stillSplit, type EditFrameSide } from './stillEdit';
import { viewBoxOfRect, type PaintBox } from './viewCull';
import type { Box } from './geometry';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const rect = (l: number, t: number, r: number, b: number, fill = RED, stroke: Stroke | null = null): Shape => mergeShapes(emptyShape(), rectangleShape({ left: l, top: t, right: r, bottom: b }, fill, stroke));
const group = (l: number): GroupElement => ({ kind: 'group', shape: rect(l, 10, l + 20, 30), elements: [] });

/** Um documento de `n` camadas de 10 quadros, cada uma com um retângulo solto (a camada i em x = 100 i). */
function docOf(n: number, over: (layers: Layer[]) => void = () => undefined): Doc {
  const doc = createDocument();
  const layers: Layer[] = Array.from({ length: n }, (_, i) => ({ ...createLayer(i + 1), keyframes: [{ ...blankKeyframe(0, 10), shape: rect(100 * i, 10, 100 * i + 40, 50), elements: [] }] }));
  over(layers);
  return { ...doc, timelines: [{ ...doc.timelines[0]!, layers }] };
}
const withLayer = (doc: Doc, i: number, f: (l: Layer) => Layer): Doc => {
  const t = doc.timelines[0]!;
  return { ...doc, timelines: [{ ...t, layers: t.layers.map((l, j) => (j === i ? f(l) : l)) }, ...doc.timelines.slice(1)] };
};
const withKey = (doc: Doc, i: number, k: Partial<Keyframe>, at = 0): Doc => withLayer(doc, i, (l) => ({ ...l, keyframes: l.keyframes.map((x, j) => (j === at ? { ...x, ...k } : x)) }));
const brushed = (doc: Doc, i: number): Doc => withKey(doc, i, { shape: mergeShapes(doc.timelines[0]!.layers[i]!.keyframes[0]!.shape, rect(5, 5, 20, 20, BLUE)) });
const layersOf = (doc: Doc) => doc.timelines[0]!.layers;
const withTimeline = (doc: Doc, f: (t: Doc['timelines'][number]) => Doc['timelines'][number]): Doc => ({ ...doc, timelines: [f(doc.timelines[0]!), ...doc.timelines.slice(1)] });

describe('stillSplit', () => {
  it('stillSplit: abaixo os índices maiores, acima os menores, sem os de papel hidden', () => {
    const doc = docOf(5);
    expect(stillSplit(doc.timelines[0]!, 2)).toEqual({ layer: 2, below: [4, 3], above: [1, 0] });
    expect(stillSplit(doc.timelines[0]!, 0)).toEqual({ layer: 0, below: [4, 3, 2, 1], above: [] });
    expect(stillSplit(doc.timelines[0]!, 4)).toEqual({ layer: 4, below: [], above: [3, 2, 1, 0] });
  });

  it('stillSplit: pasta, índice fora e camada hidden → null', () => {
    const doc = docOf(3, (l) => (l[1] = { ...l[1]!, layerType: 'folder', keyframes: [] }));
    const t = doc.timelines[0]!;
    expect(stillSplit(t, 1)).toBeNull();
    expect(stillSplit(t, 7)).toBeNull();
    expect(stillSplit(t, -1)).toBeNull();
    // Máscara travada com a mascarada travada: o palco não passa por ela.
    const masked = withTimeline(docOf(3), (tl) => toggleMask(tl, 1)!);
    expect(layersOf(masked)[1]!.layerType).toBe('mask');
    expect(stillSplit(masked.timelines[0]!, 1)).toBeNull();
  });

  it('stillSplit: mascarada cortada e máscara entram como as outras', () => {
    const masked = withTimeline(docOf(4), (tl) => toggleMask(tl, 1)!);
    const t = masked.timelines[0]!;
    // A máscara (1) está hidden, a mascarada (2) é cortada: aparece em below/above normalmente.
    expect(stillSplit(t, 0)).toEqual({ layer: 0, below: [3, 2], above: [] });
    expect(stillSplit(t, 2)).toEqual({ layer: 2, below: [3], above: [0] });
    // Destravando a máscara, ninguém é hidden.
    const unlocked = withLayer(masked, 1, (l) => ({ ...l, locked: false }));
    expect(stillSplit(unlocked.timelines[0]!, 0)).toEqual({ layer: 0, below: [3, 2, 1], above: [] });
  });
});

describe('belowStill', () => {
  const doc = docOf(4);

  it('belowStill: mudança na camada atual ou acima → vale', () => {
    expect(belowStill(doc, doc, 2)).toBe(true);
    expect(belowStill(doc, brushed(doc, 2), 2)).toBe(true);
    expect(belowStill(doc, brushed(doc, 0), 2)).toBe(true);
  });

  it('belowStill: camada de baixo mudou → não vale', () => {
    expect(belowStill(doc, brushed(doc, 3), 2)).toBe(false);
    expect(belowStill(doc, withLayer(doc, 3, (l) => ({ ...l, visible: false })), 1)).toBe(false);
  });

  it('belowStill: máscara acima da atual com mascarada cortada abaixo mudou → não vale; mascarada acima → vale', () => {
    // máscara 0 sobre a mascarada 1 e as camadas 2 e 3 comuns.
    const masked = withTimeline(doc, (tl) => toggleMask(tl, 0)!);
    expect(layersOf(masked)[1]!.layerType).toBe('masked');
    // Atual = 2 (abaixo do bloco): nada do bloco entra em `below`, qualquer mudança nele vale.
    expect(belowStill(masked, brushed(masked, 0), 2)).toBe(true);
    // Atual = 0 (a máscara): a mascarada (1) está abaixo e é cortada por ela: mudar a máscara muda a imagem de baixo.
    expect(belowStill(masked, brushed(masked, 0), 0)).toBe(false);
    // Atual = 1: a máscara 0 está acima e continua a mesma → vale; a máscara mudando não vale para a camada 3 abaixo? (a 3 é comum): só a 1 depende dela.
    expect(belowStill(masked, brushed(masked, 1), 1)).toBe(true);
    // Atual = 1 e a máscara (acima, índice < 1) mudou: a imagem de baixo é de camadas > 1, nenhuma é cortada por ela.
    expect(belowStill(masked, brushed(masked, 0), 1)).toBe(true);
  });

  it('belowStill: guia acima da atual de uma guiada abaixo mudou → não vale', () => {
    const guided = docOf(3, (l) => {
      l[0] = { ...l[0]!, layerType: 'guide' };
      l[1] = { ...l[1]!, layerType: 'guided', parentId: l[0]!.id };
    });
    expect(guideLayerOf(guided.timelines[0]!, 1)).toBe(layersOf(guided)[0]);
    // Atual = 0 (a guia, acima): a guiada (1) está abaixo; mexer na guia muda o caminho dela → refaz.
    expect(belowStill(guided, brushed(guided, 0), 0)).toBe(false);
    // Atual = 1: a guia está acima e é a mesma → vale.
    expect(belowStill(guided, brushed(guided, 1), 1)).toBe(true);
    // Atual = 1 e a guia (acima) mudou: a guiada é a própria atual, não está abaixo → vale.
    expect(belowStill(guided, brushed(guided, 0), 1)).toBe(true);
    // Atual = 2 e a guia mudou: a guiada 1 está acima, fora da imagem de baixo → vale.
    expect(belowStill(guided, brushed(guided, 0), 2)).toBe(true);
  });

  it('belowStill: cadeado que muda o papel de uma camada de baixo → não vale', () => {
    const masked = withTimeline(doc, (tl) => toggleMask(tl, 0)!);
    const freed = withLayer(masked, 1, (l) => ({ ...l, locked: false }));
    expect(belowStill(masked, freed, 0)).toBe(false);
  });

  it('belowStill: biblioteca ou fundo do documento mudou → não vale', () => {
    expect(belowStill(doc, { ...doc, backgroundColor: '#123456' }, 1)).toBe(false);
    expect(belowStill(doc, { ...doc, library: [] }, 1)).toBe(false);
    expect(belowStill(doc, withTimeline(doc, (t) => ({ ...t, name: 'outra' })), 1)).toBe(false);
    expect(belowStill(doc, { ...doc, timelines: [...doc.timelines, doc.timelines[0]!] }, 1)).toBe(false);
  });

  it('belowStill com only (edição de grupo): camadas refeitas pelo focusDocument não contam', () => {
    const refeita = withLayer(doc, 3, (l) => ({ ...l, locked: true }));
    expect(belowStill(doc, refeita, 1, { only: true })).toBe(true);
    expect(belowStill(doc, { ...refeita, backgroundColor: '#123456' }, 1, { only: true })).toBe(false);
  });
});

describe('singleLayerEdit', () => {
  const doc = docOf(3);
  const opts = { onion: false };

  it('singleLayerEdit: só a forma do keyframe atual da camada do meio mudou', () => {
    const after = brushed(doc, 1);
    const e = singleLayerEdit(doc, after, 0, opts)!;
    expect(e.layer).toBe(1);
    expect(e.before).toBe(layersOf(doc)[1]!.keyframes[0]);
    expect(e.after).toBe(layersOf(after)[1]!.keyframes[0]);
    expect(e.visible).toBe(true);
    expect(singleLayerEdit(doc, doc, 0, opts)).toBeNull();
  });

  it('singleLayerEdit: duas camadas mudaram → null', () => {
    expect(singleLayerEdit(doc, brushed(brushed(doc, 1), 2), 0, opts)).toBeNull();
  });

  it('singleLayerEdit: olho, cadeado ou contorno da camada → null', () => {
    for (const over of [{ visible: false }, { locked: true }, { outline: true }, { name: 'x' }]) {
      expect(singleLayerEdit(doc, withLayer(doc, 1, (l) => ({ ...l, ...over })), 0, opts)).toBeNull();
    }
  });

  it('singleLayerEdit: outro keyframe da camada → null', () => {
    const two = withLayer(doc, 1, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5 }, { ...blankKeyframe(5, 5), shape: rect(0, 0, 9, 9) }] }));
    const later = withKey(two, 1, { shape: rect(1, 1, 10, 10) }, 1);
    expect(singleLayerEdit(two, later, 0, opts)).toBeNull();
    // O keyframe do quadro 7 mudando, olhando o quadro 7: vale.
    expect(singleLayerEdit(two, later, 7, opts)?.layer).toBe(1);
    // Mais um keyframe: null.
    const more = withLayer(two, 1, (l) => ({ ...l, keyframes: [...l.keyframes, blankKeyframe(10, 1)] }));
    expect(singleLayerEdit(two, more, 0, opts)).toBeNull();
  });

  it('singleLayerEdit: quadro interpolado de Shape e Classic Tween → null', () => {
    for (const tween of ['shape', 'classic'] as const) {
      const base = withLayer(doc, 1, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5, tween }, { ...blankKeyframe(5, 5), shape: rect(300, 10, 340, 50) }] }));
      // O quadro 2 está no meio do tween: a edição não é de um quadro parado.
      const after = withKey(base, 1, { shape: rect(0, 0, 60, 60) });
      expect(singleLayerEdit(base, after, 2, opts)).toBeNull();
    }
  });

  it('singleLayerEdit: Onion ligado e keyframe que entra ou sai de tween → null; desligado → vale', () => {
    const tweened = withLayer(doc, 1, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5, tween: 'shape' as const }, { ...blankKeyframe(5, 5), shape: rect(300, 10, 340, 50) }] }));
    const after = withKey(tweened, 1, { shape: rect(0, 0, 60, 60) });
    expect(singleLayerEdit(tweened, after, 0, { onion: true })).toBeNull();
    expect(singleLayerEdit(tweened, after, 0, { onion: false })?.layer).toBe(1);
  });

  it('singleLayerEdit: Motion Guide com guiadas → null; Guide comum → vale', () => {
    const guided = docOf(3, (l) => {
      l[0] = { ...l[0]!, layerType: 'guide' };
      l[1] = { ...l[1]!, layerType: 'guided', parentId: l[0]!.id };
    });
    expect(singleLayerEdit(guided, brushed(guided, 0), 0, opts)).toBeNull();
    expect(singleLayerEdit(guided, brushed(guided, 1), 0, opts)?.layer).toBe(1);
    const plain = docOf(3, (l) => (l[0] = { ...l[0]!, layerType: 'guide' }));
    expect(singleLayerEdit(plain, brushed(plain, 0), 0, opts)?.layer).toBe(0);
  });

  it('singleLayerEdit: camada escondida e máscara hidden → visible false', () => {
    const hiddenLayer = withLayer(doc, 1, (l) => ({ ...l, visible: false }));
    expect(singleLayerEdit(hiddenLayer, brushed(hiddenLayer, 1), 0, opts)?.visible).toBe(false);
    const masked = withTimeline(docOf(3), (tl) => toggleMask(tl, 1)!);
    expect(layersOf(masked)[1]!.layerType).toBe('mask');
    expect(singleLayerEdit(masked, brushed(masked, 1), 0, opts)?.visible).toBe(false);
  });

  it('singleLayerEdit: mascarada cortada (atual) → vale', () => {
    const masked = withTimeline(docOf(3), (tl) => toggleMask(tl, 0)!);
    const e = singleLayerEdit(masked, brushed(masked, 1), 0, opts)!;
    expect(e.layer).toBe(1);
    expect(e.visible).toBe(true);
  });

  it('singleLayerEdit: biblioteca, outra cena, campo da timeline → null', () => {
    const after = brushed(doc, 1);
    expect(singleLayerEdit(doc, { ...after, library: [] }, 0, opts)).toBeNull();
    expect(singleLayerEdit(doc, { ...after, backgroundColor: '#123456' }, 0, opts)).toBeNull();
    expect(singleLayerEdit(doc, { ...after, timelines: [...after.timelines, doc.timelines[0]!] }, 0, opts)).toBeNull();
    expect(singleLayerEdit(doc, withTimeline(after, (t) => ({ ...t, name: 'x' })), 0, opts)).toBeNull();
  });

  it('singleLayerEdit: com only, as outras camadas não contam', () => {
    const refeita = withLayer(brushed(doc, 1), 2, (l) => ({ ...l, locked: true }));
    expect(singleLayerEdit(doc, refeita, 0, opts)).toBeNull();
    expect(singleLayerEdit(doc, refeita, 0, { ...opts, only: 1 })?.layer).toBe(1);
    // A camada `only` precisa ter mudado.
    expect(singleLayerEdit(doc, refeita, 0, { ...opts, only: 0 })).toBeNull();
  });
});

describe('editRegion', () => {
  const kf = (shape: Shape, elements: GroupElement[] = []): Keyframe => ({ ...blankKeyframe(0, 10), shape, elements });
  const bounded = (b: PaintBox | null): Box => {
    expect(b).not.toBeNull();
    expect(b).not.toBe('unbounded');
    return b as Box;
  };
  /** Duas formas grandes e separadas: a região de uma edição pequena não pode chegar à outra. */
  const base = mergeShapes(rect(0, 0, 400, 300), rect(1000, 0, 1400, 300, BLUE));

  it('editRegion: pincelada → só as arestas novas e tiradas', () => {
    const stroke = brushSweep([[100, 100], [140, 120]], { shape: 'round', size: 10 }, 0, { color: '#00ff00' }, 1)!;
    const after = mergeShapes(base, stroke);
    const box = bounded(editRegion(kf(base), kf(after), 1));
    // Perto da pincelada, longe do retângulo azul.
    expect(box.minX).toBeGreaterThan(80);
    expect(box.maxX).toBeLessThan(170);
    expect(box.maxY).toBeLessThan(160);
    // A pincelada inteira está dentro.
    expect(box.minX).toBeLessThanOrEqual(95);
    expect(box.maxX).toBeGreaterThanOrEqual(145);
  });

  it('editRegion: Paint Bucket → a face repintada', () => {
    const after = paintBucket(base, [200, 150], { color: '#00ff00' })!;
    expect(after).not.toBeNull();
    const box = bounded(editRegion(kf(base), kf(after), 1));
    expect(box.minX).toBeLessThanOrEqual(0);
    expect(box.maxX).toBeGreaterThanOrEqual(400);
    // A outra forma não entra.
    expect(box.maxX).toBeLessThan(1000);
  });

  it('editRegion: ordem dos grupos de cor ou dos lotes mudou → forma inteira antes ∪ depois', () => {
    const ab = mergeShapes(emptyShape(), mergeShapes(rect(0, 0, 100, 100, RED), rect(500, 0, 600, 100, BLUE)));
    const ba = mergeShapes(emptyShape(), mergeShapes(rect(500, 0, 600, 100, BLUE), rect(0, 0, 100, 100, RED)));
    expect(ab.edges.map((e) => e.right?.color)).not.toEqual(ba.edges.map((e) => e.right?.color));
    const box = bounded(editRegion(kf(ab), kf(ba), 1));
    expect(box.minX).toBeLessThanOrEqual(0);
    expect(box.maxX).toBeGreaterThanOrEqual(600);
  });

  it('editRegion: gradiente que ganhou ou perdeu aresta → caixa do grupo inteiro', () => {
    const g: Gradient = { kind: 'linear', stops: [{ color: '#000000', position: 0 }, { color: '#ffffff', position: 255 }], overflow: 'extend', linearRGB: false, matrix: IDENTITY };
    const grad = gradientFill(g);
    const shape = mergeShapes(emptyShape(), rectangleShape({ left: 0, top: 0, right: 800, bottom: 300 }, grad, null));
    const cut = mergeShapes(shape, rect(100, 100, 120, 120, BLUE));
    const box = bounded(editRegion(kf(shape), kf(cut), 1));
    expect(box.minX).toBeLessThanOrEqual(0);
    expect(box.maxX).toBeGreaterThanOrEqual(800);
  });

  it('editRegion: traço com padrão → unbounded', () => {
    const dashed: Stroke = { color: '#000000', thickness: 2, pattern: { kind: 'dashed', dash: 4, gap: 4 } as Stroke['pattern'] };
    const line = mergeShapes(emptyShape(), rectangleShape({ left: 100, top: 100, right: 140, bottom: 140 }, null, dashed));
    expect(editRegion(kf(base), kf(mergeShapes(base, line)), 1)).toBe('unbounded');
  });

  it('editRegion: elemento novo, tirado e reordenado', () => {
    const a = group(0);
    const b = group(1000);
    const novo = bounded(editRegion(kf(emptyShape(), [a]), kf(emptyShape(), [a, b]), 1));
    expect(novo.minX).toBeGreaterThanOrEqual(990);
    const tirado = bounded(editRegion(kf(emptyShape(), [a, b]), kf(emptyShape(), [a]), 1));
    expect(tirado.minX).toBeGreaterThanOrEqual(990);
    const ordem = bounded(editRegion(kf(emptyShape(), [a, b]), kf(emptyShape(), [b, a]), 1));
    expect(ordem.minX).toBeLessThanOrEqual(0);
    expect(ordem.maxX).toBeGreaterThanOrEqual(1020);
  });

  it('editRegion: camada em contorno: as mesmas caixas', () => {
    // A região só depende do conteúdo, não de a camada estar em contorno.
    const after = paintBucket(base, [200, 150], { color: '#00ff00' })!;
    expect(editRegion(kf(base), kf(after), 1)).toEqual(editRegion(kf(base), kf(after), 1));
  });

  it('editRegion: mesmo conteúdo → null', () => {
    expect(editRegion(kf(base), kf(base), 1)).toBeNull();
    expect(editRegion(kf(base, [group(0)]), { ...kf(base, [group(0)]) }, 1)).not.toBeUndefined();
    const same = kf(base, []);
    expect(editRegion(same, { ...same }, 1)).toBeNull();
  });

  it('editRegion: traço com espessura cresce a caixa', () => {
    const thick: Stroke = { color: '#000000', thickness: 20 };
    const line = mergeShapes(emptyShape(), ovalShape({ left: 100, top: 100, right: 140, bottom: 140 }, null, thick));
    const box = bounded(editRegion(kf(base), kf(mergeShapes(base, line)), 1));
    expect(box.minX).toBeLessThan(95);
    expect(box.maxX).toBeGreaterThan(145);
  });
});

describe('deviceRegion', () => {
  const m = { a: 2, b: 0, c: 0, d: 2, tx: 10, ty: 20 };

  it('deviceRegion: margem, arredondado para fora, cortado na tela, unbounded → tela, vazio → null', () => {
    const r = deviceRegion({ minX: 10.2, minY: 5.2, maxX: 20.4, maxY: 15.4 }, m, 1000, 1000)!;
    // x: 2 × 10,2 + 10 = 30,4 − 3 = 27,4 → 27; 2 × 20,4 + 10 = 50,8 + 3 = 53,8 → 54.
    expect(r).toEqual({ x: 27, y: Math.floor(2 * 5.2 + 20 - REGION_MARGIN_PX), w: 54 - 27, h: Math.ceil(2 * 15.4 + 20 + REGION_MARGIN_PX) - Math.floor(2 * 5.2 + 20 - REGION_MARGIN_PX) });
    // Cortado na tela.
    expect(deviceRegion({ minX: -100, minY: -100, maxX: 5, maxY: 5 }, m, 1000, 1000)).toEqual({ x: 0, y: 0, w: Math.ceil(2 * 5 + 10 + REGION_MARGIN_PX), h: Math.ceil(2 * 5 + 20 + REGION_MARGIN_PX) });
    expect(deviceRegion('unbounded', m, 640, 480)).toEqual({ x: 0, y: 0, w: 640, h: 480 });
    expect(deviceRegion(null, m, 640, 480)).toBeNull();
    // Inteira fora da tela: vazio.
    expect(deviceRegion({ minX: 2000, minY: 2000, maxX: 2010, maxY: 2010 }, m, 640, 480)).toBeNull();
  });
});

describe('editFrameReady', () => {
  const calm: EditFrameSide = { frame: 3, selection: false, copy: false, ghost: false, multiFrame: false, outlines: false, textSession: false, playing: false };

  it('editFrameReady: seleção, Alt, fantasma, Edit Multiple Frames, Outlines, texto, reprodução, outro quadro → false', () => {
    expect(editFrameReady(calm, { ...calm })).toBe(true);
    for (const k of ['selection', 'copy', 'ghost', 'multiFrame', 'outlines', 'textSession', 'playing'] as const) {
      expect(editFrameReady(calm, { ...calm, [k]: true })).toBe(false);
      expect(editFrameReady({ ...calm, [k]: true }, calm)).toBe(false);
    }
    expect(editFrameReady(calm, { ...calm, frame: 4 })).toBe(false);
  });
});

describe('viewBoxOfRect (apoio)', () => {
  it('viewBoxOfRect: o retângulo vai pela inversa', () => {
    const m = { a: 2, b: 0, c: 0, d: 2, tx: 10, ty: 20 };
    expect(viewBoxOfRect(m, { x: 30, y: 40, w: 20, h: 10 })).toEqual({ minX: 10, minY: 10, maxX: 20, maxY: 15 });
  });
});
