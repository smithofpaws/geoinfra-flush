// Cache as bitmap das instâncias (document.ts, filters.ts, historyPanel.ts) e o .nfl (nfl.test.ts cobre o arquivo).
import { describe, expect, it } from 'vitest';
import type { InstanceRef } from './document';
import { applyStageCacheAsBitmap, cacheAsBitmapClick, displayView, selectedInstanceRefs } from './filters';
import { STEP_ACTIONS } from './historyPanel';
import { changeInstanceRef } from './instanceProps';
import { buildSymbolScene } from './symbolScenario';

const sceneOf = (type: string) => buildSymbolScene([['rect', [0, 0, 80, 60], '#3366cc', null], ['selectrect', [-10, -10, 100, 70]], ['symbol', type, 'Alvo', 'top left']]);
const twoOf = (a: string, b: string) =>
  buildSymbolScene([
    ['rect', [0, 0, 80, 60], '#3366cc', null],
    ['selectrect', [-10, -10, 100, 70]],
    ['symbol', a, 'A', 'top left'],
    ['deselect'],
    ['rect', [200, 0, 280, 60], '#cc3366', null],
    ['selectrect', [190, -10, 300, 70]],
    ['symbol', b, 'B', 'top left'],
    ['selectall'],
  ]);
const refs = (s: ReturnType<typeof sceneOf>) => selectedInstanceRefs(s.doc, s.selection);

describe('displayView.cache', () => {
  it('true, false, null', () => {
    const s = sceneOf('movie clip');
    expect(displayView(refs(s))!.cache).toBe(false);
    const on = applyStageCacheAsBitmap(s.doc, s.selection, true)!;
    expect(displayView(refs({ ...s, doc: on }))!.cache).toBe(true);
    const two = twoOf('movie clip', 'movie clip');
    expect(displayView(refs(two))!.cache).toBe(false);
  });
  it('instâncias com valores diferentes: null', () => {
    const base = { symbolId: 's', type: 'movieClip' as const } as unknown as InstanceRef;
    expect(displayView([{ ...base, cacheAsBitmap: true }, base])!.cache).toBeNull();
    expect(displayView([{ ...base, cacheAsBitmap: true }, { ...base, cacheAsBitmap: true }])!.cache).toBe(true);
  });
});

describe('cacheAsBitmapClick', () => {
  it('indeterminada ou desligada liga; ligada desliga', () => {
    expect(cacheAsBitmapClick(null)).toBe(true);
    expect(cacheAsBitmapClick(false)).toBe(true);
    expect(cacheAsBitmapClick(true)).toBe(false);
  });
});

describe('applyStageCacheAsBitmap', () => {
  it('liga e desliga sem deixar chave falsa; o mesmo valor não muda nada', () => {
    const s = sceneOf('movie clip');
    const on = applyStageCacheAsBitmap(s.doc, s.selection, true)!;
    expect(refs({ ...s, doc: on })[0]).toHaveProperty('cacheAsBitmap', true);
    expect(refs(s)[0]).not.toHaveProperty('cacheAsBitmap');
    expect(applyStageCacheAsBitmap(on, s.selection, true)).toBeNull();
    const off = applyStageCacheAsBitmap(on, s.selection, false)!;
    expect(refs({ ...s, doc: off })[0]).not.toHaveProperty('cacheAsBitmap');
    expect(applyStageCacheAsBitmap(s.doc, s.selection, false)).toBeNull();
  });
  it('null sem instância aceita ou sem seleção; ignora Graphic', () => {
    const g = sceneOf('graphic');
    expect(applyStageCacheAsBitmap(g.doc, g.selection, true)).toBeNull();
    expect(applyStageCacheAsBitmap(g.doc, null, true)).toBeNull();
    const mixed = twoOf('graphic', 'button');
    const next = applyStageCacheAsBitmap(mixed.doc, mixed.selection, true)!;
    const list = refs({ ...mixed, doc: next });
    expect(list.map((r) => [r.type, !!r.cacheAsBitmap])).toEqual([['graphic', false], ['button', true]]);
  });
  it('várias instâncias de valores diferentes: o clique liga todas, o próximo desliga todas', () => {
    const two = twoOf('movie clip', 'button');
    const first = applyStageCacheAsBitmap(two.doc, two.selection, true)!;
    const s1 = { ...two, doc: first };
    expect(refs(s1).map((r) => !!r.cacheAsBitmap)).toEqual([true, true]);
    const second = applyStageCacheAsBitmap(first, two.selection, cacheAsBitmapClick(displayView(refs(s1))!.cache))!;
    expect(refs({ ...two, doc: second }).map((r) => !!r.cacheAsBitmap)).toEqual([false, false]);
  });
});

describe('troca de tipo e o Cache as bitmap', () => {
  const on = { symbolId: 's', type: 'movieClip', cacheAsBitmap: true } as unknown as InstanceRef;
  it('Graphic e Button tiram a marca; Movie Clip a mantém', () => {
    expect(changeInstanceRef(on, { kind: 'type', type: 'graphic' })).not.toHaveProperty('cacheAsBitmap');
    expect(changeInstanceRef(on, { kind: 'type', type: 'button' })).not.toHaveProperty('cacheAsBitmap');
    const button = { ...on, type: 'button' } as InstanceRef;
    expect(changeInstanceRef(button, { kind: 'type', type: 'movieClip' })).toHaveProperty('cacheAsBitmap', true);
    expect(changeInstanceRef(changeInstanceRef(on, { kind: 'type', type: 'graphic' }), { kind: 'type', type: 'movieClip' })).not.toHaveProperty('cacheAsBitmap');
  });
});

describe('painel History', () => {
  it("STEP_ACTIONS['instance.cacheAsBitmap'] é 'Runtime Bitmap Caching'", () => {
    expect(STEP_ACTIONS['instance.cacheAsBitmap']).toBe('Runtime Bitmap Caching');
  });
});
