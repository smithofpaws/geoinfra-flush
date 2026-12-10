import { describe, expect, it } from 'vitest';
import { createDocument, frameContentAt, setFrameContent, type GroupElement, type InstanceRef } from './document';
import { groupsOnly, placeFrameSelection } from './group';
import { emptyShape } from './shape';
import type { TextField } from './text/field';
import { sampleField, textElement } from './text/fixtures';
import {
  ADD_FILTER_MENU,
  FILTER_FIELDS,
  FILTER_LABELS,
  alignFilterLists,
  applyStageBlend,
  applyStageFilterEdit,
  defaultFilter,
  displayView,
  editFilterList,
  filterEditStep,
  filterFieldText,
  filterFromJson,
  filterToJson,
  lerpFilterLists,
  lockedBlur,
  mirrorFilterEdit,
  neutralFilter,
  parseFilterField,
  scrubFilterField,
  selectedInstanceRefs,
  selectedTextFields,
  textFiltersView,
  applyStageTextFilterEdit,
  type Filter,
  type FilterName,
} from './filters';
import { rasterOf } from './filterRaster';
import { buildSymbolScene } from './symbolScenario';

const f = (name: FilterName): Filter => defaultFilter(name);
const names = (list: readonly Filter[]): string[] => list.map((x) => x.name);

const sceneOf = (type: string, ...more: unknown[][]) => buildSymbolScene([['rect', [0, 0, 80, 60], '#3366cc', null], ['selectrect', [-10, -10, 100, 70]], ['symbol', type, 'Alvo', 'top left'], ...more]);
const first = (s: ReturnType<typeof buildSymbolScene>): GroupElement => frameContentAt(s.doc, 0, 0)!.elements[0]!;

describe('menu e valores iniciais', () => {
  it('o menu do Add filter tem a ordem do original e cada filtro um rótulo e campos', () => {
    expect(ADD_FILTER_MENU).toEqual(['removeAll', 'enableAll', 'disableAll', 'separator', 'dropShadow', 'blur', 'glow', 'bevel', 'gradientGlow', 'gradientBevel', 'adjustColor']);
    expect(Object.values(FILTER_LABELS)).toEqual(['Drop Shadow', 'Blur', 'Glow', 'Bevel', 'Gradient Glow', 'Gradient Bevel', 'Adjust Color']);
    expect(FILTER_FIELDS.dropShadow.map((x) => x.label)).toEqual(['Blur X', 'Blur Y', 'Strength', 'Quality', 'Angle', 'Distance', 'Knockout', 'Inner shadow', 'Hide object', 'Color']);
    expect(FILTER_FIELDS.adjustColor.map((x) => x.field)).toEqual(['brightness', 'contrast', 'saturation', 'hue']);
  });

  it('cada filtro nasce com os valores do original e todos os campos explícitos', () => {
    expect(f('dropShadow')).toEqual({ name: 'dropShadow', enabled: true, blurX: 5, blurY: 5, strength: 100, quality: 'low', angle: 45, distance: 5, knockout: false, inner: false, hideObject: false, color: '#000000' });
    expect(f('glow')).toMatchObject({ color: '#ff0000' });
    expect(f('gradientGlow')).toMatchObject({ type: 'outer', stops: [{ color: '#ffffff00', position: 0 }, { color: '#000000', position: 255 }] });
    expect(f('gradientBevel')).toMatchObject({ type: 'inner', stops: [{ color: '#ffffff', position: 0 }, { color: '#ff000000', position: 128 }, { color: '#000000', position: 255 }] });
    expect(f('adjustColor')).toEqual({ name: 'adjustColor', enabled: true, brightness: 0, contrast: 0, saturation: 0, hue: 0 });
  });
});

describe('parseFilterField, scrubFilterField e filterFieldText por campo, nunca -0', () => {
  it('fora da faixa vai ao limite, texto vira 0, Strength corta os decimais e os outros guardam', () => {
    expect(parseFilterField('blurX', '300')).toBe(255);
    expect(parseFilterField('blurX', '-5')).toBe(0);
    expect(parseFilterField('blurX', 'abc')).toBe(0);
    expect(parseFilterField('blurX', '5,57')).toBe(5.57);
    expect(parseFilterField('strength', '50.7')).toBe(50);
    expect(parseFilterField('strength', '99,5')).toBe(99);
    expect(parseFilterField('strength', '30000')).toBe(25500);
    expect(parseFilterField('distance', '-300')).toBe(-255);
    expect(parseFilterField('angle', '400')).toBe(360);
    expect(parseFilterField('hue', '-200')).toBe(-180);
    expect(parseFilterField('brightness', '33.3')).toBe(33.3);
    expect(Object.is(parseFilterField('distance', '-0'), -0)).toBe(false);
    expect(Object.is(parseFilterField('strength', '-0.5'), -0)).toBe(false);
  });

  it('arrastar anda 1 por pixel com a mesma faixa e o mesmo corte', () => {
    expect(scrubFilterField('blurX', 12, 20)).toBe(32);
    expect(scrubFilterField('blurX', 12, -50)).toBe(0);
    expect(scrubFilterField('strength', 100, 30000)).toBe(25500);
  });

  it('o texto mostra inteiro sem casas e o resto com uma', () => {
    expect(filterFieldText(5)).toBe('5');
    expect(filterFieldText(5.57)).toBe('5.6');
    expect(filterFieldText(6.6667)).toBe('6.7');
    expect(filterFieldText(-0.01)).toBe('0');
  });
});

describe('lockedBlur', () => {
  it('mantém a proporção, de 0 vai ao valor novo, prende a 0–255 e desligado muda só um', () => {
    const a = lockedBlur(9, 5, 'blurX', 12, true);
    expect(a.blurX).toBe(12);
    expect(a.blurY).toBeCloseTo(6.6667, 4);
    expect(lockedBlur(0, 0, 'blurX', 5.5, true)).toEqual({ blurX: 5.5, blurY: 5.5 });
    expect(lockedBlur(10, 10, 'blurX', 500, true)).toEqual({ blurX: 255, blurY: 255 });
    expect(lockedBlur(9, 5, 'blurX', 12, false)).toEqual({ blurX: 12, blurY: 5 });
    expect(lockedBlur(9, 5, 'blurY', 10, true).blurX).toBeCloseTo(18, 5);
  });
});

describe('editFilterList: cada gesto, a mesma lista sem mudança, sem mutar', () => {
  const list = [f('dropShadow'), f('glow'), f('blur')];
  const frozen = JSON.stringify(list);

  it('acrescentar entra no fim; Remove All esvazia; apagar tira um', () => {
    expect(names(editFilterList(list, { kind: 'add', name: 'bevel' }))).toEqual(['dropShadow', 'glow', 'blur', 'bevel']);
    expect(editFilterList(list, { kind: 'removeAll' })).toEqual([]);
    expect(names(editFilterList(list, { kind: 'remove', index: 1 }))).toEqual(['dropShadow', 'blur']);
    expect(editFilterList(list, { kind: 'remove', index: 9 })).toBe(list);
    expect(JSON.stringify(list)).toBe(frozen);
  });

  it('ligar e desligar, Enable All e Disable All', () => {
    const off = editFilterList(list, { kind: 'enable', index: 0, enabled: false });
    expect(off.map((x) => x.enabled)).toEqual([false, true, true]);
    expect(editFilterList(off, { kind: 'enable', index: 0, enabled: false })).toBe(off);
    expect(editFilterList(list, { kind: 'enableAll', enabled: false }).every((x) => !x.enabled)).toBe(true);
    expect(editFilterList(list, { kind: 'enableAll', enabled: true })).toBe(list);
  });

  it('arrastar para reordenar: `to` é o índice final', () => {
    expect(names(editFilterList(list, { kind: 'move', from: 0, to: 2 }))).toEqual(['glow', 'blur', 'dropShadow']);
    expect(names(editFilterList(list, { kind: 'move', from: 2, to: 0 }))).toEqual(['blur', 'dropShadow', 'glow']);
    expect(editFilterList(list, { kind: 'move', from: 1, to: 1 })).toBe(list);
  });

  it('campo: faixa, Strength cortado, cadeado, cor canônica; o mesmo valor devolve a mesma lista', () => {
    const l1 = editFilterList(list, { kind: 'field', index: 0, field: 'strength', value: 50.7 });
    expect(l1[0]).toMatchObject({ strength: 50 });
    expect(editFilterList(l1, { kind: 'field', index: 0, field: 'strength', value: 50 })).toBe(l1);
    const l2 = editFilterList(list, { kind: 'field', index: 0, field: 'blurX', value: 10, locked: true });
    expect(l2[0]).toMatchObject({ blurX: 10, blurY: 10 });
    const l3 = editFilterList(list, { kind: 'field', index: 0, field: 'blurX', value: 10, locked: false });
    expect(l3[0]).toMatchObject({ blurX: 10, blurY: 5 });
    expect(editFilterList(list, { kind: 'field', index: 0, field: 'color', value: '#FF0000' })[0]).toMatchObject({ color: '#ff0000' });
    expect(editFilterList(list, { kind: 'field', index: 0, field: 'color', value: 'xyz' })).toBe(list);
    expect(editFilterList(list, { kind: 'field', index: 2, field: 'angle', value: 10 })).toBe(list);
    expect(editFilterList(list, { kind: 'touch' })).toBe(list);
  });

  it('Reset volta aos valores iniciais e mantém ligado ou desligado', () => {
    const changed = editFilterList(editFilterList(list, { kind: 'field', index: 0, field: 'blurX', value: 32 }), { kind: 'enable', index: 0, enabled: false });
    const reset = editFilterList(changed, { kind: 'reset', index: 0 });
    expect(reset[0]).toEqual({ ...f('dropShadow'), enabled: false });
    expect(editFilterList(list, { kind: 'reset', index: 0 })).toBe(list);
  });

  it('Paste insere no começo ou antes da linha, sem tirar nada; preset troca a lista', () => {
    const copied = [f('bevel')];
    expect(names(editFilterList(list, { kind: 'paste', at: 0, filters: copied }))).toEqual(['bevel', 'dropShadow', 'glow', 'blur']);
    expect(names(editFilterList(list, { kind: 'paste', at: 2, filters: copied }))).toEqual(['dropShadow', 'glow', 'bevel', 'blur']);
    expect(editFilterList(list, { kind: 'replace', filters: copied })).toEqual(copied);
    expect(editFilterList(list, { kind: 'replace', filters: list })).toBe(list);
  });
});

describe('filterEditStep: campo, Quality, caixa, cor, Reset e touch gravam duas linhas; o resto uma', () => {
  it('cada gesto tem a ação e o número de linhas', () => {
    expect(filterEditStep({ kind: 'add', name: 'blur' })).toEqual({ action: 'filters.add', lines: 1 });
    expect(filterEditStep({ kind: 'enable', index: 0, enabled: false })).toEqual({ action: 'filters.disable', lines: 1 });
    expect(filterEditStep({ kind: 'enable', index: 0, enabled: true })).toEqual({ action: 'filters.enable', lines: 1 });
    expect(filterEditStep({ kind: 'enableAll', enabled: false })).toEqual({ action: 'filters.disableAll', lines: 1 });
    expect(filterEditStep({ kind: 'move', from: 0, to: 1 })).toEqual({ action: 'filters.order', lines: 1 });
    expect(filterEditStep({ kind: 'replace', filters: [] })).toEqual({ action: 'filters.preset', lines: 1 });
    expect(filterEditStep({ kind: 'paste', at: 0, filters: [] })).toEqual({ action: 'filters.paste', lines: 1 });
    for (const e of [{ kind: 'field', index: 0, field: 'quality', value: 'high' }, { kind: 'reset', index: 0 }, { kind: 'touch' }] as const) {
      expect(filterEditStep(e)).toEqual({ action: 'filters.field', lines: 2 });
    }
  });
});

describe('alignFilterLists: subsequência comum, empate pela partida, neutros', () => {
  it('[DS, Glow] → [Glow, DS] vira [DS, Glow, DS0] → [DS0, Glow, DS]', () => {
    const r = alignFilterLists([f('dropShadow'), f('glow')], [f('glow'), f('dropShadow')]);
    expect(names(r.start)).toEqual(['dropShadow', 'glow', 'dropShadow']);
    expect(names(r.end)).toEqual(['dropShadow', 'glow', 'dropShadow']);
    expect(r.start[2]).toMatchObject({ blurX: 0, blurY: 0, strength: 0, distance: 0 });
    expect(r.end[0]).toMatchObject({ blurX: 0, strength: 0 });
    expect(r.start[0]).toEqual(f('dropShadow'));
  });

  it('[DS] → [Glow] vira [DS, Glow0] → [DS0, Glow]; listas iguais voltam as mesmas', () => {
    const r = alignFilterLists([f('dropShadow')], [f('glow')]);
    expect(names(r.start)).toEqual(['dropShadow', 'glow']);
    expect(r.start[1]).toMatchObject({ blurX: 0 });
    expect(r.end[0]).toMatchObject({ blurX: 0 });
    const same = [f('blur')];
    expect(alignFilterLists(same, same).start).toBe(same);
  });

  it('um lado vazio recebe os neutros do outro; neutro de Adjust Color zera os quatro', () => {
    const r = alignFilterLists([], [{ ...f('adjustColor'), hue: 30 } as Filter]);
    expect(r.start[0]).toEqual(f('adjustColor'));
    expect(neutralFilter({ ...defaultFilter('blur'), blurX: 20 } as Filter)).toMatchObject({ blurX: 0, blurY: 0 });
  });
});

describe('mirrorFilterEdit e lerpFilterLists', () => {
  it('o outro keyframe ganha a mesma estrutura com neutros; campo e ligar não mudam o outro', () => {
    const other = [f('dropShadow'), f('glow')];
    const after = editFilterList([f('dropShadow'), f('glow')], { kind: 'add', name: 'blur' });
    expect(names(mirrorFilterEdit(other, { kind: 'add', name: 'blur' }, after))).toEqual(['dropShadow', 'glow', 'blur']);
    expect(mirrorFilterEdit(other, { kind: 'remove', index: 0 }, [])).toEqual([other[1]]);
    expect(mirrorFilterEdit(other, { kind: 'removeAll' }, [])).toEqual([]);
    expect(names(mirrorFilterEdit(other, { kind: 'move', from: 0, to: 1 }, other))).toEqual(['glow', 'dropShadow']);
    expect(names(mirrorFilterEdit(other, { kind: 'paste', at: 1, filters: [f('bevel')] }, other))).toEqual(['dropShadow', 'bevel', 'glow']);
    expect(mirrorFilterEdit(other, { kind: 'field', index: 0, field: 'blurX', value: 9 }, other)).toBe(other);
    expect(mirrorFilterEdit(other, { kind: 'enable', index: 0, enabled: false }, other)).toBe(other);
    expect(names(mirrorFilterEdit(other, { kind: 'replace', filters: [f('blur')] }, [f('blur')]))).toEqual(['blur']);
  });

  it('o quadro do meio: números em linha reta, Blur 0 → 20 a 0,3 dá 6, cor por canal, o resto da partida', () => {
    const a = { ...f('blur'), blurX: 0, blurY: 0 } as Filter;
    const b = { ...f('blur'), blurX: 20, blurY: 20, quality: 'high' } as Filter;
    expect(lerpFilterLists([a], [b], 0.3)[0]).toMatchObject({ blurX: 6, blurY: 6, quality: 'low' });
    const c1 = { ...f('glow'), color: '#000000' } as Filter;
    const c2 = { ...f('glow'), color: '#ff000080', inner: true } as Filter;
    expect(lerpFilterLists([c1], [c2], 0.5)[0]).toMatchObject({ color: '#800000c0', inner: false });
    // listas diferentes: alinha antes
    expect(lerpFilterLists([f('blur')], [f('glow')], 0.5)).toHaveLength(2);
  });

  it('gradientes com o mesmo número de ponteiros interpolam; com outro número ficam os da partida', () => {
    const g1 = { ...f('gradientGlow'), stops: [{ color: '#000000', position: 0 }, { color: '#ffffff', position: 100 }] } as Filter;
    const g2 = { ...f('gradientGlow'), stops: [{ color: '#ffffff', position: 200 }, { color: '#000000', position: 255 }] } as Filter;
    expect((lerpFilterLists([g1], [g2], 0.5)[0] as { stops: unknown }).stops).toEqual([{ color: '#808080', position: 100 }, { color: '#808080', position: 178 }]);
    const three = { ...f('gradientGlow'), stops: [{ color: '#000000', position: 0 }, { color: '#ff0000', position: 50 }, { color: '#ffffff', position: 255 }] } as Filter;
    expect((lerpFilterLists([g1], [three], 1)[0] as { stops: unknown }).stops).toEqual((g1 as { stops: unknown }).stops);
  });
});

describe('JSON do arquivo e dos presets', () => {
  it('ida e volta dos sete tipos, inclusive desligado e gradiente', () => {
    const all = (['dropShadow', 'blur', 'glow', 'bevel', 'gradientGlow', 'gradientBevel', 'adjustColor'] as const).map((n) => ({ ...f(n), enabled: n !== 'blur' }) as Filter);
    for (const x of all) expect(filterFromJson(JSON.parse(JSON.stringify(filterToJson(x))))).toEqual(x);
    expect((filterToJson(f('gradientGlow')) as { stops: unknown }).stops).toEqual([['#ffffff00', 0], ['#000000', 255]]);
  });

  it('inválido vira null: nome, campo faltando, fora da faixa, cor ilegível, ponteiros', () => {
    expect(filterFromJson({ name: 'sepia', enabled: true })).toBeNull();
    expect(filterFromJson({ ...f('blur'), blurX: undefined })).toBeNull();
    expect(filterFromJson({ ...f('blur'), blurX: 300 })).toBeNull();
    expect(filterFromJson({ ...f('glow'), color: 'vermelho' })).toBeNull();
    expect(filterFromJson({ ...f('blur'), quality: 'ultra' })).toBeNull();
    expect(filterFromJson({ ...filterToJson(f('gradientGlow')), stops: [['#000000', 0]] })).toBeNull();
    expect(filterFromJson(null)).toBeNull();
    expect(filterFromJson([])).toBeNull();
  });
});

describe('rasterOf: vetor, skip fora do Layer e plano', () => {
  const inst = (over: Partial<InstanceRef>): GroupElement => ({ kind: 'group', shape: { edges: [] }, elements: [], instance: { symbolId: 's', type: 'movieClip', ...over } });
  it('sem filtro ligado e Normal desenha em vetor; Graphic e grupo também', () => {
    expect(rasterOf(inst({}), false)).toBeNull();
    expect(rasterOf(inst({ filters: [{ ...f('blur'), enabled: false }] }), false)).toBeNull();
    expect(rasterOf({ kind: 'group', shape: { edges: [] }, elements: [] }, false)).toBeNull();
    expect(rasterOf(inst({ type: 'graphic' }), false)).toBeNull();
  });

  it('Alpha e Erase fora de um Layer não desenham; dentro, o plano', () => {
    expect(rasterOf(inst({ blendMode: 'alpha' }), false)).toBe('skip');
    expect(rasterOf(inst({ blendMode: 'erase' }), false)).toBe('skip');
    expect(rasterOf(inst({ blendMode: 'alpha' }), true)).toEqual({ filters: [], blend: 'alpha' });
  });

  it('o plano leva só os filtros ligados, o modo e o post', () => {
    const plan = rasterOf(inst({ filters: [f('blur'), { ...f('glow'), enabled: false }], blendMode: 'multiply', post: { fade: true } }), false);
    expect(plan).toEqual({ filters: [f('blur')], blend: 'multiply', post: { fade: true } });
  });
});

describe('displayView e applyStageFilterEdit em várias camadas; null com forma ou Graphic na seleção', () => {
  it('uma instância Movie Clip: lista vazia e Normal; acrescentar e Desfazer pelo documento anterior', () => {
    const s = sceneOf('movie clip');
    expect(displayView(selectedInstanceRefs(s.doc, s.selection))).toEqual({ blend: 'normal', filters: [], cache: false });
    const next = applyStageFilterEdit(s.doc, s.selection, { kind: 'add', name: 'dropShadow' })!;
    expect(first({ ...s, doc: next }).instance?.filters).toEqual([f('dropShadow')]);
    expect(first(s).instance?.filters).toBeUndefined();
    // Remove All volta a chave sumida, nunca [] explícito
    const clean = applyStageFilterEdit(next, s.selection, { kind: 'removeAll' })!;
    expect(first({ ...s, doc: clean }).instance).not.toHaveProperty('filters');
    expect(applyStageFilterEdit(s.doc, s.selection, { kind: 'removeAll' })).toBe(s.doc);
  });

  it('Graphic não tem Display nem aceita filtros; forma solta na seleção devolve null', () => {
    const g = sceneOf('graphic');
    expect(displayView(selectedInstanceRefs(g.doc, g.selection))).toBeNull();
    expect(applyStageFilterEdit(g.doc, g.selection, { kind: 'add', name: 'blur' })).toBeNull();
    expect(applyStageBlend(g.doc, g.selection, 'multiply')).toBeNull();
    const loose = buildSymbolScene([['rect', [0, 0, 80, 60], '#3366cc', null], ['selectrect', [-10, -10, 100, 70]]]);
    expect(applyStageFilterEdit(loose.doc, loose.selection, { kind: 'add', name: 'blur' })).toBeNull();
    expect(applyStageFilterEdit(g.doc, null, { kind: 'add', name: 'blur' })).toBeNull();
  });

  it('Blending: grava o modo, o mesmo modo não grava, Normal tira a chave', () => {
    const s = sceneOf('movie clip');
    const m = applyStageBlend(s.doc, s.selection, 'multiply')!;
    expect(first({ ...s, doc: m }).instance?.blendMode).toBe('multiply');
    expect(applyStageBlend(m, s.selection, 'multiply')).toBeNull();
    const back = applyStageBlend(m, s.selection, 'normal')!;
    expect(first({ ...s, doc: back }).instance).not.toHaveProperty('blendMode');
  });

  it('duas instâncias com listas diferentes: lista vazia no painel; acrescentar deixa as duas só com a lista do painel', () => {
    const s = buildSymbolScene([
      ['rect', [0, 0, 80, 60], '#3366cc', null], ['selectrect', [-10, -10, 100, 70]], ['symbol', 'movie clip', 'A', 'top left'],
      ['filters', [['glowFilter', {}]]],
      ['deselect'],
      ['rect', [200, 0, 280, 60], '#ff9900', null], ['selectrect', [190, -10, 300, 70]], ['symbol', 'movie clip', 'B', 'top left'],
      ['selectall'],
    ]);
    const refs = selectedInstanceRefs(s.doc, s.selection);
    expect(refs).toHaveLength(2);
    expect(displayView(refs)).toMatchObject({ filters: null });
    const next = applyStageFilterEdit(s.doc, s.selection, { kind: 'add', name: 'blur' })!;
    const els = frameContentAt(next, 0, 0)!.elements;
    expect(els.map((e) => names(e.instance!.filters ?? []))).toEqual([['blur'], ['blur']]);
  });
});

describe('filtros no campo de texto', () => {
  const doc = (...fields: TextField[]) => {
    const els = fields.map((t) => textElement(t));
    const d = setFrameContent(createDocument('t.fla'), 0, 0, { shape: emptyShape(), elements: els });
    return { d, sel: placeFrameSelection({ layer: 0, frame: 0 }, groupsOnly(emptyShape(), els.map((_, i) => i))) };
  };
  it('textFiltersView: comum, diferentes, nenhum', () => {
    const a = sampleField({ filters: [f('blur')] });
    expect(textFiltersView([a, { ...a }])).toEqual([f('blur')]);
    expect(textFiltersView([a, sampleField()])).toBeNull();
    expect(textFiltersView([sampleField()])).toEqual([]);
  });
  it('selectedTextFields: os campos; [] com outra coisa na seleção', () => {
    const { d, sel } = doc(sampleField(), sampleField({ textType: 'dynamic' }));
    expect(selectedTextFields(d, sel)).toHaveLength(2);
    const s = sceneOf('movie clip');
    expect(selectedTextFields(s.doc, s.selection)).toEqual([]);
  });
  it('applyStageTextFilterEdit: Drop Shadow no campo, desfazer a chave vazia, sem mutar', () => {
    const { d, sel } = doc(sampleField());
    const before = JSON.stringify(d);
    const added = applyStageTextFilterEdit(d, sel, { kind: 'add', name: 'dropShadow' })!;
    expect(JSON.stringify(d)).toBe(before);
    const t = frameContentAt(added, 0, 0)!.elements[0]!.text!;
    expect(names(t.filters!)).toEqual(['dropShadow']);
    const removed = applyStageTextFilterEdit(added, sel, { kind: 'removeAll' })!;
    expect(frameContentAt(removed, 0, 0)!.elements[0]!.text).not.toHaveProperty('filters');
    // Sem mudança: o próprio documento.
    expect(applyStageTextFilterEdit(d, sel, { kind: 'removeAll' })).toBe(d);
    // Seleção com instância: null.
    const s = sceneOf('movie clip');
    expect(applyStageTextFilterEdit(s.doc, s.selection, { kind: 'add', name: 'blur' })).toBeNull();
  });
  it('rasterOf do campo com filtro: blend normal; sem filtro ligado, vetor', () => {
    const on = textElement(sampleField({ filters: [f('blur')] }));
    expect(rasterOf(on, false)).toEqual({ filters: [f('blur')], blend: 'normal' });
    expect(rasterOf(textElement(sampleField({ filters: [{ ...f('blur'), enabled: false }] })), false)).toBeNull();
    expect(rasterOf(textElement(sampleField()), false)).toBeNull();
  });
});
