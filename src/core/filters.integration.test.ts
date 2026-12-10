// Onde Filters e Blending encontram o resto do modelo — Color Effect e esmaecido como fronteira do raster, tipo da instância,
// Classic Tween (criar, espelhar, quadro do meio), o .nfl e as chaves que nunca ficam no documento.
import { describe, expect, it } from 'vitest';
import { classicFrameAt } from './classicTween';
import { applyColorEffects, colorTransformOf } from './colorEffect';
import { FACTORY_CLASSIC, blankKeyframe, createLayer, frameContentAt, withTweenPart, type Doc, type FrameElement, type InstanceRef, type Keyframe, type Layer } from './document';
import { fadeContent } from './editInPlace';
import { breakApartSelection } from './group';
import { applyStageFilterEdit, defaultFilter, type Filter, type FilterName } from './filters';
import { changeInstanceRef } from './instanceProps';
import { parseDocument, serializeDocument } from './nfl';
import { emptyShape, rectangleShape } from './shape';
import { buildSymbolScene } from './symbolScenario';
import { createClassicTween } from './tweenFrames';

const f = (name: FilterName, patch: Record<string, unknown> = {}): Filter => ({ ...defaultFilter(name), ...patch }) as Filter;
const names = (list: readonly Filter[] | undefined): string[] => (list ?? []).map((x) => x.name);
const box = rectangleShape({ left: 0, top: 0, right: 100, bottom: 60 }, { color: '#3366cc' }, null);

/** Uma instância Movie Clip do símbolo "s" com o conteúdo `box`. */
function mc(patch: Partial<InstanceRef> = {}, extra: Partial<FrameElement> = {}): FrameElement {
  return { kind: 'group', shape: box, elements: [], instance: { symbolId: 's', type: 'movieClip', ...patch }, ...extra };
}

describe('instância com filtros: o Color Effect vira post.color e o conteúdo não é recolorido pelo de fora', () => {
  it('o efeito da própria instância vai para post.color, depois dos filtros; o conteúdo fica o mesmo objeto', () => {
    const e = mc({ filters: [f('blur')], colorEffect: { style: 'alpha', alpha: 50 } });
    const [out] = applyColorEffects([e]);
    expect(out!.shape).toBe(e.shape);
    expect(out!.instance).not.toHaveProperty('colorEffect');
    expect(out!.instance!.post!.color).toEqual(colorTransformOf({ style: 'alpha', alpha: 50 }));
    // aplicar de novo não aplica duas vezes (já sem colorEffect, com o mesmo post)
    expect(applyColorEffects([out!])[0]!.instance!.post!.color).toEqual(out!.instance!.post!.color);
  });

  it('o efeito de um Graphic de fora vira post.color do filho filtrado, sem recolorir o conteúdo dele', () => {
    const child = mc({ blendMode: 'multiply' });
    const outer: FrameElement = { kind: 'group', shape: emptyShape(), elements: [child], instance: { symbolId: 'g', type: 'graphic', colorEffect: { style: 'tint', color: '#ff0000', percent: 50 } } };
    const [out] = applyColorEffects([outer]);
    const inner = out!.elements[0]!;
    expect(inner.shape).toBe(child.shape);
    expect(inner.instance!.post!.color).toEqual(colorTransformOf({ style: 'tint', color: '#ff0000', percent: 50 }));
  });

  it('sem filtro nem modo a instância continua recolorida como antes (sem post)', () => {
    const e = mc({ colorEffect: { style: 'brightness', brightness: 50 } });
    const [out] = applyColorEffects([e]);
    expect(out!.instance).not.toHaveProperty('post');
    expect(out!.shape).not.toBe(e.shape);
  });

  it('efeito neutro não deixa post vazio', () => {
    const [out] = applyColorEffects([mc({ filters: [f('glow')] })]);
    expect(out!.instance).not.toHaveProperty('post');
  });
});

describe('fadeContent marca post.fade na instância com filtros e não esmaece o conteúdo dela', () => {
  it('o conteúdo do raster fica; a instância sem filtros esmaece como antes', () => {
    const withFilter = mc({ filters: [f('dropShadow')] });
    const plain = mc();
    const faded = fadeContent({ shape: emptyShape(), elements: [withFilter, plain] });
    expect(faded.elements[0]!.shape).toBe(withFilter.shape);
    expect(faded.elements[0]!.instance!.post).toEqual({ fade: true });
    expect(faded.elements[1]!.shape).not.toBe(plain.shape);
    expect(faded.elements[1]!.instance).not.toHaveProperty('post');
  });

  it('o efeito de cor e o esmaecido ficam juntos no post, nessa ordem', () => {
    const e = mc({ filters: [f('blur')], colorEffect: { style: 'alpha', alpha: 20 } });
    const faded = fadeContent({ shape: emptyShape(), elements: [e] });
    expect(faded.elements[0]!.instance!.post).toEqual({ color: colorTransformOf({ style: 'alpha', alpha: 20 }), fade: true });
    expect(e.instance).not.toHaveProperty('post');
  });
});

describe('trocar o tipo tira filtros e Blending (Graphic) ou só os filtros (Button)', () => {
  const ref: InstanceRef = { symbolId: 's', type: 'movieClip', filters: [f('blur')], blendMode: 'multiply' };

  it('Graphic descarta os dois e voltar não os traz', () => {
    const g = changeInstanceRef(ref, { kind: 'type', type: 'graphic' });
    expect(g).not.toHaveProperty('filters');
    expect(g).not.toHaveProperty('blendMode');
    const back = changeInstanceRef(g, { kind: 'type', type: 'movieClip' });
    expect(back).toEqual({ symbolId: 's', type: 'movieClip' });
  });

  it('Button descarta só os filtros; o mesmo tipo devolve a mesma instância', () => {
    const b = changeInstanceRef(ref, { kind: 'type', type: 'button' });
    expect(b).not.toHaveProperty('filters');
    expect(b.blendMode).toBe('multiply');
    expect(changeInstanceRef(ref, { kind: 'type', type: 'movieClip' })).toBe(ref);
  });
});

// ---- Classic Tween ----

function layerOf(a: FrameElement, b: FrameElement, duration = 10, ease = 0): Layer {
  const start: Keyframe = withTweenPart(
    { start: 0, duration, tween: 'none', shape: emptyShape(), elements: [a] },
    { tween: 'classic', ...(ease ? { ease } : {}), classic: { ...FACTORY_CLASSIC } },
  );
  return { ...createLayer(1), keyframes: [start, { ...blankKeyframe(duration), elements: [b] }] };
}
const withM = (e: FrameElement): FrameElement => ({ ...e, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, pivot: [50, 30] });

describe('o quadro do meio do Classic Tween interpola os filtros e mantém o Blending da partida', () => {
  it('Blur 0 → 20: o quadro 3 de 10 vale 6 e o 6 vale 12; Inner, Quality e o modo ficam os da partida', () => {
    const a = withM(mc({ filters: [f('blur', { blurX: 0, blurY: 0 })], blendMode: 'multiply' }));
    const b = withM(mc({ filters: [f('blur', { blurX: 20, blurY: 20, quality: 'high' })], blendMode: 'screen' }));
    const layer = layerOf(a, b);
    const mid3 = classicFrameAt(layer, 3)!.shown.elements[0]!.instance!;
    expect(mid3.filters![0]).toMatchObject({ blurX: 6, blurY: 6, quality: 'low' });
    expect(mid3.blendMode).toBe('multiply');
    expect((classicFrameAt(layer, 6)!.shown.elements[0]!.instance!.filters![0] as { blurX: number }).blurX).toBeCloseTo(12, 5);
  });

  it('sem filtros nas duas pontas o quadro do meio não ganha a chave', () => {
    const mid = classicFrameAt(layerOf(withM(mc()), withM(mc())), 5)!.shown.elements[0]!.instance!;
    expect(mid).not.toHaveProperty('filters');
  });

  it('o Ease vale também para os filtros', () => {
    const a = withM(mc({ filters: [f('blur', { blurX: 0, blurY: 0 })] }));
    const b = withM(mc({ filters: [f('blur', { blurX: 20, blurY: 20 })] }));
    const eased = classicFrameAt(layerOf(a, b, 10, 100), 3)!.shown.elements[0]!.instance!.filters![0] as { blurX: number };
    expect(eased.blurX).toBeGreaterThan(6);
  });

  it('listas diferentes interpolam pela lista alinhada com neutros', () => {
    const a = withM(mc({ filters: [f('dropShadow')] }));
    const b = withM(mc({ filters: [f('glow')] }));
    const mid = classicFrameAt(layerOf(a, b), 5)!.shown.elements[0]!.instance!.filters!;
    expect(names(mid)).toEqual(['dropShadow', 'glow']);
    expect(mid[0]).toMatchObject({ blurX: 2.5 });
    expect(mid[1]).toMatchObject({ blurX: 2.5 });
  });
});

describe('Create Classic Tween iguala as listas e editar um keyframe espelha no outro', () => {
  const rects = (doc: Doc, start: number, end: number) => ({ rows: { [doc.timelines[0]!.layers[0]!.id]: [{ start, end }] }, anchor: null, origin: 'timeline' as const });
  const tween = (doc: Doc): Doc => createClassicTween(doc, rects(doc, 4, 5), 4)!.doc;
  const keys = (doc: Doc): readonly Keyframe[] => doc.timelines[0]!.layers[0]!.keyframes;
  const BASE: unknown[][] = [['rect', [100, 100, 200, 160], '#3366cc', null], ['selectall'], ['symbol', 'movie clip', 'Box', 'top left']];

  it('[DS, Glow] → [Glow, DS] ao criar vira [DS, Glow, DS0] → [DS0, Glow, DS]', () => {
    const doc = buildSymbolScene([
      ...BASE, ['filters', [['dropShadowFilter', {}], ['glowFilter', {}]]], ['insertKeyframe', 20],
      ['selectall'], ['filters', [['glowFilter', {}], ['dropShadowFilter', {}]]], ['frame', 1],
    ]).doc;
    const [a, b] = keys(tween(doc)).map((k) => k.elements[0]!.instance!.filters!);
    expect(names(a)).toEqual(['dropShadow', 'glow', 'dropShadow']);
    expect(names(b)).toEqual(['dropShadow', 'glow', 'dropShadow']);
    expect(a![2]).toMatchObject({ blurX: 0, strength: 0, distance: 0 });
    expect(b![0]).toMatchObject({ blurX: 0, strength: 0, distance: 0 });
  });

  it('já alinhadas, as listas ficam os mesmos objetos; sem filtros nada ganha a chave', () => {
    const doc = buildSymbolScene([...BASE, ['insertKeyframe', 20], ['frame', 1]]).doc;
    const made = tween(doc);
    expect(keys(made)[0]!.elements[0]!.instance).not.toHaveProperty('filters');
    expect(keys(made)[1]!.elements[0]!.instance).not.toHaveProperty('filters');
  });

  it('acrescentar na partida de um tween existente põe o neutro no fim da chegada; apagar tira o par; Remove All esvazia os dois', () => {
    const scene = buildSymbolScene([...BASE, ['insertKeyframe', 20], ['ctween', 1], ['frame', 1], ['selectall']]);
    const added = applyStageFilterEdit(scene.doc, scene.selection, { kind: 'add', name: 'blur' })!;
    expect(names(keys(added)[0]!.elements[0]!.instance!.filters)).toEqual(['blur']);
    expect(keys(added)[1]!.elements[0]!.instance!.filters![0]).toMatchObject({ name: 'blur', blurX: 0, blurY: 0 });
    const twice = applyStageFilterEdit(added, scene.selection, { kind: 'add', name: 'glow' })!;
    expect(names(keys(twice)[1]!.elements[0]!.instance!.filters)).toEqual(['blur', 'glow']);
    const removed = applyStageFilterEdit(twice, scene.selection, { kind: 'remove', index: 0 })!;
    expect(names(keys(removed)[0]!.elements[0]!.instance!.filters)).toEqual(['glow']);
    expect(names(keys(removed)[1]!.elements[0]!.instance!.filters)).toEqual(['glow']);
    const cleared = applyStageFilterEdit(twice, scene.selection, { kind: 'removeAll' })!;
    expect(keys(cleared)[1]!.elements[0]!.instance).not.toHaveProperty('filters');
  });

  it('um campo ou ligar e desligar não mexe no outro keyframe', () => {
    const scene = buildSymbolScene([...BASE, ['filters', [['blurFilter', {}]]], ['insertKeyframe', 20], ['ctween', 1], ['frame', 1], ['selectall']]);
    const edited = applyStageFilterEdit(scene.doc, scene.selection, { kind: 'field', index: 0, field: 'blurX', value: 30 })!;
    expect(keys(edited)[0]!.elements[0]!.instance!.filters![0]).toMatchObject({ blurX: 30 });
    expect(keys(edited)[1]!.elements[0]!.instance!.filters![0]).toMatchObject({ blurX: 5 });
    const off = applyStageFilterEdit(scene.doc, scene.selection, { kind: 'enable', index: 0, enabled: false })!;
    expect(keys(off)[1]!.elements[0]!.instance!.filters![0]!.enabled).toBe(true);
  });

  it('editar a chegada espelha na partida (nos dois sentidos)', () => {
    const scene = buildSymbolScene([...BASE, ['insertKeyframe', 20], ['ctween', 1], ['frame', 20], ['selectall']]);
    const added = applyStageFilterEdit(scene.doc, scene.selection, { kind: 'add', name: 'bevel' })!;
    expect(names(keys(added)[1]!.elements[0]!.instance!.filters)).toEqual(['bevel']);
    expect(keys(added)[0]!.elements[0]!.instance!.filters![0]).toMatchObject({ name: 'bevel', blurX: 0, strength: 0, distance: 0 });
  });
});

// ---- Arquivo ----

/** Todo objeto do JSON que é uma instância gravada. */
function instancesIn(json: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(json)) json.forEach((x) => instancesIn(x, out));
  else if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>;
    if (o.type === 'instance') out.push(o);
    Object.values(o).forEach((x) => instancesIn(x, out));
  }
  return out;
}

describe('o .nfl guarda filtros (os sete tipos, desligado, gradiente) e Blending', () => {
  const all: FilterName[] = ['dropShadow', 'blur', 'glow', 'bevel', 'gradientGlow', 'gradientBevel', 'adjustColor'];
  const filters = all.map((n, i) => f(n, i % 2 ? { enabled: false } : {}));
  const scene = buildSymbolScene([
    ['rect', [0, 0, 80, 60], '#3366cc', null], ['selectall'], ['symbol', 'movie clip', 'Alvo', 'top left'],
    ['filters', all.map((n) => [`${n}Filter`, {}])], ['blend', 'overlay'],
  ]);

  it('ida e volta mantém a lista, os desligados e o modo; o post nunca vai para o arquivo', () => {
    const base = scene.doc;
    const edited = applyStageFilterEdit(base, scene.selection, { kind: 'replace', filters })!;
    const text = serializeDocument(edited);
    expect(text).not.toContain('"post"');
    const r = parseDocument(text, 'x');
    if (!r.ok) throw new Error(r.error.message);
    const inst = r.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.instance!;
    expect(inst.filters).toEqual(filters);
    expect(inst.blendMode).toBe('overlay');
    expect(serializeDocument(r.doc)).toBe(text);
  });

  it('arquivo sem as chaves abre sem filtros e Normal; Graphic ignora as chaves', () => {
    const plain = buildSymbolScene([['rect', [0, 0, 80, 60], '#3366cc', null], ['selectall'], ['symbol', 'movie clip', 'Alvo', 'top left']]).doc;
    const text = serializeDocument(plain);
    const r = parseDocument(text, 'x');
    if (!r.ok) throw new Error(r.error.message);
    const inst = r.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.instance!;
    expect(inst).not.toHaveProperty('filters');
    expect(inst).not.toHaveProperty('blendMode');
    const json = JSON.parse(text);
    for (const i of instancesIn(json)) {
      i.behavior = 'graphic';
      i.filters = [filterJson()];
      i.blend = 'multiply';
    }
    const g = parseDocument(JSON.stringify(json), 'x');
    if (!g.ok) throw new Error(g.error.message);
    expect(g.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.instance).toEqual({ symbolId: expect.any(String), type: 'graphic' });
  });

  it('filtro desconhecido, campo fora da faixa ou modo desconhecido é arquivo danificado', () => {
    const text = serializeDocument(applyStageFilterEdit(scene.doc, scene.selection, { kind: 'replace', filters: [f('blur')] })!);
    const mutate = (fn: (i: Record<string, unknown>) => void): boolean => {
      const json = JSON.parse(text);
      instancesIn(json).forEach(fn);
      return parseDocument(JSON.stringify(json), 'x').ok;
    };
    expect(mutate(() => undefined)).toBe(true);
    expect(mutate((i) => ((i.filters as { name: string }[])[0]!.name = 'sepia'))).toBe(false);
    expect(mutate((i) => ((i.filters as { blurX: number }[])[0]!.blurX = 999))).toBe(false);
    expect(mutate((i) => ((i.filters as { quality: string }[])[0]!.quality = 'ultra'))).toBe(false);
    expect(mutate((i) => (i.blend = 'dissolve'))).toBe(false);
    expect(mutate((i) => (i.filters = 'x'))).toBe(false);
  });
});

function filterJson(): object {
  return { name: 'blur', enabled: true, blurX: 5, blurY: 5, quality: 'low' };
}

describe('Break Apart perde filtros e Blending; a instância de dentro mantém os dela; Swap e cópia mantêm', () => {
  const PALETTE: unknown[][] = [['rect', [0, 0, 80, 60], '#3366cc', null], ['selectrect', [-10, -10, 100, 70]], ['symbol', 'movie clip', 'Alvo', 'top left']];

  it('as formas saem sem nada; a de dentro continua com os filtros', () => {
    const plain = buildSymbolScene([...PALETTE, ['filters', [['blurFilter', {}]]], ['blend', 'multiply']]);
    const edit = breakApartSelection(frameContentAt(plain.doc, 0, 0)!, { lifted: plain.selection!.lifted, groups: plain.selection!.groups ?? [] })!;
    expect(edit.content.elements).toHaveLength(0);
    expect(edit.content.shape.edges.length).toBeGreaterThan(0);

    const nested = buildSymbolScene([
      ...PALETTE, ['filters', [['glowFilter', {}]]], ['deselect'], ['selectrect', [-10, -10, 100, 70]], ['symbol', 'movie clip', 'Fora', 'top left'], ['filters', [['blurFilter', {}]]],
    ]);
    const out = breakApartSelection(frameContentAt(nested.doc, 0, 0)!, { lifted: nested.selection!.lifted, groups: nested.selection!.groups ?? [] })!;
    expect(out.content.elements).toHaveLength(1);
    expect(names(out.content.elements[0]!.instance!.filters)).toEqual(['glow']);
  });

  it('copiar a instância (spread do InstanceRef) leva filtros e Blending', () => {
    const s = buildSymbolScene([...PALETTE, ['filters', [['blurFilter', {}]]], ['blend', 'screen']]);
    const ref = frameContentAt(s.doc, 0, 0)!.elements[0]!.instance!;
    expect({ ...ref, symbolId: 'outro' }).toMatchObject({ filters: [f('blur')], blendMode: 'screen' });
  });
});
