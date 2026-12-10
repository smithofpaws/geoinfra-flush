// O preenchimento de bitmap no modelo (identidade, transformação), o plano de desenho, o Color Effect e o esmaecido, e o .nfl hostil. O que o sucessor
// e o original pintam é conferido na comparação visual; a leitura do XFL tem teste próprio.
import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from './affine';
import { bitmapFillPlan, MISSING_BITMAP_FILL_COLOR, type BitmapPatch } from './bitmapFill';
import { applyColorEffects } from './colorEffect';
import { checkDocument } from './checkDocument';
import { createDocument, type Doc, type GroupElement } from './document';
import { fadeContent } from './editInPlace';
import { lineSeg, type Box } from './geometry';
import { parseDocument, serializeDocument } from './nfl';
import {
  bitmapFill,
  BITMAP_FILL_SAMPLE,
  mapBitmapFillIds,
  paintKey,
  paintLook,
  sameBitmapFill,
  sameFill,
  translateShape,
  transformShape,
  withBitmapRecolor,
  type BitmapFill,
  type Edge,
  type Fill,
  type Shape,
} from './shape';

const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const fill = (over: Partial<BitmapFill> = {}): Fill => bitmapFill({ mediaId: 'media-1', matrix: IDENTITY, ...over });
const rect = (f: Fill | null, x = 0, y = 0, w = 10, h = 10): Shape => {
  const p = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const;
  const edges: Edge[] = p.map((a, i) => ({ seg: lineSeg([...a], [...p[(i + 1) % 4]!]), left: null, right: f, stroke: null }));
  return { edges };
};
const bitmapOf = (s: Shape): BitmapFill => s.edges[0]!.right!.bitmap!;

describe('identidade do preenchimento de bitmap', () => {
  it('sameFill/paintKey/paintLook distinguem mediaId, matriz e clipped; recolor não conta', () => {
    const base = fill();
    expect(base.color).toBe(BITMAP_FILL_SAMPLE);
    expect(sameFill(base, fill())).toBe(true);
    expect(sameFill(base, fill({ mediaId: 'media-2' }))).toBe(false);
    expect(sameFill(base, fill({ matrix: M(2, 0, 0, 1, 0, 0) }))).toBe(false);
    expect(sameFill(base, fill({ clipped: true }))).toBe(false);
    expect(sameFill(base, fill({ recolor: { faded: true } }))).toBe(true);
    expect(sameFill(base, { color: BITMAP_FILL_SAMPLE })).toBe(false);
    expect(sameBitmapFill(undefined, undefined)).toBe(true);
    expect(paintKey(base)).toBe(paintKey(fill({ recolor: { faded: true } })));
    expect(paintKey(base)).not.toBe(paintKey(fill({ matrix: M(1, 0, 0, 1, 1, 0) })));
    expect(paintKey(base)).not.toBe(paintKey(fill({ clipped: true })));
    expect(paintKey(base)).not.toBe(paintKey({ color: BITMAP_FILL_SAMPLE }));
    // Sem a matriz o aspecto é o mesmo; repetição e item mudam o aspecto.
    expect(paintLook(base)).toBe(paintLook(fill({ matrix: M(3, 0, 0, 3, 5, 5) })));
    expect(paintLook(base)).not.toBe(paintLook(fill({ clipped: true })));
    expect(paintLook(base)).not.toBe(paintLook(fill({ mediaId: 'media-2' })));
  });

  it('translateShape e transformShape compõem a matriz do bitmap (um objeto por Fill)', () => {
    const f = fill({ matrix: M(2, 0, 0, 2, 1, 1) });
    const shape = rect(f);
    const moved = translateShape(shape, 10, 20);
    expect(bitmapOf(moved)).toMatchObject({ matrix: M(2, 0, 0, 2, 11, 21) });
    expect(new Set(moved.edges.map((e) => e.right)).size).toBe(1);
    const scaled = transformShape(shape, M(3, 0, 0, 3, 0, 0));
    expect(bitmapOf(scaled).matrix).toEqual(M(6, 0, 0, 6, 3, 3));
    // Sem bitmap a forma é a mesma (mapGradients sem terceiro argumento não mexe no bitmap).
    const solid = rect({ color: '#ff0000' });
    expect(translateShape(solid, 0, 0).edges[0]!.right).toBe(solid.edges[0]!.right);
  });

  it('withBitmapRecolor e mapBitmapFillIds: a mesma forma quando nada muda', () => {
    const shape = rect(fill());
    expect(bitmapOf(withBitmapRecolor(shape, { faded: true })).recolor).toEqual({ faded: true });
    const solid = rect({ color: '#ff0000' });
    expect(withBitmapRecolor(solid, { faded: true })).toBe(solid);
    expect(mapBitmapFillIds(shape, new Map([['media-1', 'media-9']])).edges[0]!.right!.bitmap!.mediaId).toBe('media-9');
    expect(mapBitmapFillIds(shape, new Map([['outro', 'x']]))).toBe(shape);
    expect(mapBitmapFillIds(shape, new Map([['media-1', 'media-1']]))).toBe(shape);
  });
});

describe('bitmapFillPlan', () => {
  const item = { width: 10, height: 8, smoothing: true as const };
  const region = (minX: number, minY: number, maxX: number, maxY: number): Box => ({ minX, minY, maxX, maxY });

  it('ausente = missing; det 0 ou não finito = none; repetido = tiled; suavização do item', () => {
    expect(bitmapFillPlan(bitmapOf(rect(fill())), undefined, region(0, 0, 5, 5))).toEqual({ kind: 'missing' });
    expect(bitmapFillPlan(bitmapOf(rect(fill({ matrix: M(0, 0, 0, 1, 0, 0) }))), item, region(0, 0, 5, 5))).toEqual({ kind: 'none' });
    expect(bitmapFillPlan(bitmapOf(rect(fill({ matrix: M(Number.NaN, 0, 0, 1, 0, 0) }))), item, region(0, 0, 5, 5))).toEqual({ kind: 'none' });
    expect(bitmapFillPlan(bitmapOf(rect(fill({ matrix: M(2, 0, 0, 2, 0, 0) }))), item, region(0, 0, 5, 5))).toEqual({ kind: 'tiled', matrix: M(2, 0, 0, 2, 0, 0), smooth: true });
    expect(bitmapFillPlan(bitmapOf(rect(fill())), { width: 2, height: 2 }, region(0, 0, 5, 5))).toMatchObject({ smooth: false });
    expect(MISSING_BITMAP_FILL_COLOR).toBe('#ff0000');
  });

  const covered = (patches: readonly BitmapPatch[]): Box => ({
    minX: Math.min(...patches.map((p) => p.dx)),
    minY: Math.min(...patches.map((p) => p.dy)),
    maxX: Math.max(...patches.map((p) => p.dx + p.dw)),
    maxY: Math.max(...patches.map((p) => p.dy + p.dh)),
  });

  it('não repetido = miolo + faixas + cantos que cobrem a região e nada vazio', () => {
    const clamped = bitmapOf(rect(fill({ clipped: true })));
    // Região dentro do bitmap: só o miolo.
    const inside = bitmapFillPlan(clamped, item, region(1, 1, 5, 5));
    expect(inside).toMatchObject({ kind: 'clamped' });
    if (inside.kind !== 'clamped') return;
    expect(inside.patches).toEqual([{ sx: 0, sy: 0, sw: 10, sh: 8, dx: 0, dy: 0, dw: 10, dh: 8 }]);
    // Região maior nos quatro lados: miolo, 4 faixas e 4 cantos.
    const around = bitmapFillPlan(clamped, item, region(-5, -4, 20, 12));
    if (around.kind !== 'clamped') throw new Error('esperado clamped');
    expect(around.patches).toHaveLength(9);
    expect(covered(around.patches)).toEqual(region(-5, -4, 20, 12));
    expect(around.patches.every((p) => p.sw > 0 && p.sh > 0 && p.dw > 0 && p.dh > 0)).toBe(true);
    // Só à direita: miolo e a faixa da última coluna, esticada.
    const right = bitmapFillPlan(clamped, item, region(2, 2, 14, 6));
    if (right.kind !== 'clamped') throw new Error('esperado clamped');
    expect(right.patches).toEqual([
      { sx: 0, sy: 0, sw: 10, sh: 8, dx: 0, dy: 0, dw: 10, dh: 8 },
      { sx: 9, sy: 0, sw: 1, sh: 8, dx: 10, dy: 0, dw: 4, dh: 8 },
    ]);
    // Com escala 2 e deslocamento, a região é levada por M⁻¹: a caixa 0..30 × 0..16 no bitmap de 10 × 8 → 0..15 × 0..8: nada fora.
    const scaled = bitmapOf(rect(fill({ clipped: true, matrix: M(2, 0, 0, 2, 0, 0) })));
    const plan = bitmapFillPlan(scaled, item, region(0, 0, 20, 16));
    if (plan.kind !== 'clamped') throw new Error('esperado clamped');
    expect(plan.patches).toHaveLength(1);
  });
});

describe('Color Effect e esmaecido', () => {
  const group = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [] });

  it('applyColorEffects põe recolor.transform no preenchimento de bitmap de dentro da instância; o esmaecido põe faded; sem efeito, a mesma forma', () => {
    const shape = rect(fill());
    const g = group(shape);
    const t = { mult: [256, 256, 256, 128] as const, add: [0, 0, 0, 0] as const };
    const [out] = applyColorEffects([g], t) as GroupElement[];
    expect(bitmapOf(out!.shape).recolor).toEqual({ transform: t });
    expect(out!.shape.edges[0]!.right!.color).toBe(BITMAP_FILL_SAMPLE);
    expect(applyColorEffects([g])[0]).toBe(g);
    const faded = fadeContent({ shape, elements: [] });
    expect(bitmapOf(faded.shape).recolor).toEqual({ faded: true });
    // Os dois juntos (o esmaecido vem depois do efeito).
    const both = fadeContent({ shape: out!.shape, elements: [] });
    expect(bitmapOf(both.shape).recolor).toEqual({ transform: t, faded: true });
    // A forma original não muda.
    expect(bitmapOf(shape).recolor).toBeUndefined();
  });
});

describe('.nfl com preenchimento de bitmap', () => {
  const docWith = (shape: Shape): Doc => {
    const d = createDocument('x');
    const t = d.timelines[0]!;
    const l = t.layers[0]!;
    return { ...d, timelines: [{ ...t, layers: [{ ...l, keyframes: [{ ...l.keyframes[0]!, shape }] }] }] };
  };
  const json = (f: Fill) => JSON.parse(serializeDocument(docWith(rect(f)))) as Record<string, unknown>;
  const find = (v: unknown, key: string, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
    if (Array.isArray(v)) v.forEach((x) => find(x, key, out));
    else if (v && typeof v === 'object') {
      if (key in v) out.push(v as Record<string, unknown>);
      Object.values(v).forEach((x) => find(x, key, out));
    }
    return out;
  };
  const reopen = (root: Record<string, unknown>) => parseDocument(JSON.stringify(root), 'x');

  it('grava mediaId, matriz e clipped (nunca recolor) e reabre igual', () => {
    const doc = docWith(rect(fill({ matrix: M(0.5, 0, 0, 0.5, 3, 4), clipped: true, recolor: { faded: true } })));
    const text = serializeDocument(doc);
    expect(text).not.toContain('recolor');
    expect(text).toContain('"bitmap"');
    const again = parseDocument(text, doc.name);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    const f = again.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges[0]!.right!;
    expect(f).toEqual({ color: BITMAP_FILL_SAMPLE, bitmap: { mediaId: 'media-1', matrix: M(0.5, 0, 0, 0.5, 3, 4), clipped: true } });
  });

  it('parseDocument recusa fill.bitmap com mediaId vazio, matriz de 5 números ou NaN, clipped false e bitmap em traço; sem a chave é o arquivo de antes', () => {
    const mutate = (change: (b: Record<string, unknown>) => void) => {
      const root = json(fill());
      change(find(root, 'bitmap')[0]!.bitmap as Record<string, unknown>);
      return reopen(root).ok;
    };
    expect(mutate(() => undefined)).toBe(true);
    expect(mutate((b) => void (b.mediaId = ''))).toBe(false);
    expect(mutate((b) => void (b.mediaId = 7))).toBe(false);
    expect(mutate((b) => void (b.matrix = [1, 0, 0, 1, 0]))).toBe(false);
    expect(mutate((b) => void (b.matrix = [1, 0, 0, 1, 0, null]))).toBe(false);
    expect(mutate((b) => void (b.clipped = false))).toBe(false);
    expect(mutate((b) => void (b.clipped = true))).toBe(true);
    // Junto de um gradiente.
    const both = json(fill());
    find(both, 'bitmap')[0]!.gradient = { type: 'linear' };
    expect(reopen(both).ok).toBe(false);
    // Bitmap num traço.
    const stroked = json({ color: '#ff0000' });
    const edge = find(stroked, 'stroke').find((e) => 'seg' in e || 'a' in e) ?? find(stroked, 'stroke')[0]!;
    edge.stroke = { color: '#000000', thickness: 1, bitmap: { mediaId: 'media-1', matrix: [1, 0, 0, 1, 0, 0] } };
    expect(reopen(stroked).ok).toBe(false);
    // Arquivo de antes: nenhuma chave `bitmap`.
    expect(serializeDocument(docWith(rect({ color: '#ff0000' })))).not.toContain('bitmap');
  });

  it('checkDocument vê o preenchimento de bitmap de cada forma; mediaId que não nomeia item não é erro (pinta vermelho)', () => {
    expect(checkDocument(docWith(rect(fill())), 5)).toEqual([]);
    expect(checkDocument(docWith(rect(fill({ mediaId: '' }))), 5).map((p) => p.rule)).toContain('bitmapFill');
    expect(checkDocument(docWith(rect({ ...fill(), gradient: undefined, bitmap: { mediaId: 'x', matrix: IDENTITY, clipped: false as unknown as true } })), 5).map((p) => p.rule)).toContain('bitmapFill');
  });
});
