import { describe, expect, it } from 'vitest';
import { createDocument } from '../document';
import { exportPlan, exportSource } from '../exportImage';
import { buildSymbolScene } from '../symbolScenario';
import { editorOf, openDoc, worldOf } from './mcpFixtures';
import { planCapture } from './capture';
import { untitledFile } from '../session';

const ok = (r: ReturnType<typeof planCapture>) => {
  if (!r.ok) throw new Error(r.message);
  return r.value;
};

describe('MCP captura', () => {
  it('sem tamanho: Full Document Size a 72 dpi', () => {
    const doc = createDocument('a');
    const c = ok(planCapture(worldOf([openDoc(1, doc)]), {}));
    expect(c.plan).toEqual(exportPlan(exportSource(doc, null, 0), 'full', 72));
    expect(c.plan.width).toBe(550);
    expect(c.plan.height).toBe(400);
    expect(c.plan.pixel).toBe(1);
    expect(c.frame).toBe(1);
    expect(c.timeline).toEqual({ kind: 'scene', name: 'Scene 1' });
    expect(c.source.background).toBe('#ffffff');
  });

  it('só width mantém a proporção', () => {
    const c = ok(planCapture(worldOf([openDoc(1, createDocument('a'))]), { width: 275 }));
    expect([c.plan.width, c.plan.height]).toEqual([275, 200]);
    expect(c.plan.matrix).toMatchObject({ a: 0.5, d: 0.5, b: 0, c: 0, tx: 0, ty: 0 });
    expect(c.plan.pixel).toBe(2);
    const h = ok(planCapture(worldOf([openDoc(1, createDocument('a'))]), { height: 100 }));
    expect([h.plan.width, h.plan.height]).toEqual([138, 100]);
  });

  it('width e height cabem na caixa', () => {
    const c = ok(planCapture(worldOf([openDoc(1, createDocument('a'))]), { width: 1100, height: 400 }));
    expect([c.plan.width, c.plan.height]).toEqual([550, 400]);
    const d = ok(planCapture(worldOf([openDoc(1, createDocument('a'))]), { width: 100, height: 400 }));
    expect([d.plan.width, d.plan.height]).toEqual([100, 73]);
  });

  it('maior que 8000 é erro', () => {
    const big = { ...createDocument('a'), width: 9000, height: 6545 };
    const r = planCapture(worldOf([openDoc(1, big)]), {});
    expect(r).toEqual({ ok: false, message: 'The image would be 9000 x 6545 pixels; the limit is 8000.' });
    expect(planCapture(worldOf([openDoc(1, big)]), { width: 8000 }).ok).toBe(true);
    const tall = { ...createDocument('a'), width: 100, height: 9000 };
    expect(planCapture(worldOf([openDoc(1, tall)]), { width: 100 })).toEqual({ ok: false, message: 'The image would be 100 x 9000 pixels; the limit is 8000.' });
    expect(planCapture(worldOf([openDoc(1, big)]), { width: 4500 }).ok).toBe(true);
    expect(planCapture(worldOf([]), {})).toEqual({ ok: false, message: 'No document is open.' });
  });

  it('padrão: o quadro atual e o símbolo em edição, como exportSource', () => {
    const sc = buildSymbolScene([['rect', [0, 0, 100, 50], '#ff0000', null], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]);
    const base = editorOf(sc.doc, { frame: 0 });
    const inSymbol = { ...base, symbolLevels: [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }] as never };
    const c = ok(planCapture(worldOf([{ id: 1, file: untitledFile(1), editor: inSymbol }]), {}));
    expect(c.timeline).toEqual({ kind: 'symbol', name: 'Bola' });
    expect(c.source.timeline).toBe(sc.doc.library![0]!.timeline);
    const atFrame = ok(planCapture(worldOf([openDoc(1, sc.doc, { frame: 0 })]), {}));
    expect(atFrame.source.timeline).toBe(sc.doc.timelines[0]);
  });

  it('frame e scene pedidos', () => {
    const doc = createDocument('a');
    const t = doc.timelines[0]!;
    const layer = t.layers[0]!;
    const two = { ...doc, timelines: [{ ...t, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, duration: 4 }] }] }, { name: 'Intro', layers: t.layers }] };
    const w = worldOf([openDoc(1, two, { frame: 3 })]);
    const f = ok(planCapture(w, { frame: 2 }));
    expect(f.frame).toBe(2);
    expect(f.source.frame).toBe(1);
    const s = ok(planCapture(w, { scene: 'Intro' }));
    expect(s.timeline.name).toBe('Intro');
    expect(s.frame).toBe(1);
    expect(planCapture(w, { frame: 9 })).toEqual({ ok: false, message: 'Frame 9 is outside the timeline (1 to 4).' });
  });
});

describe('captura de documento de telas', () => {
  it('a tela atual vai ao deslocamento dela (a raiz do scr-gen em 275, 180)', async () => {
    const { screensDocument } = await import('../screensScenario');
    const c = ok(planCapture(worldOf([openDoc(1, screensDocument())]), {}));
    expect(c.plan.matrix).toMatchObject({ tx: 275, ty: 180 });
  });
});
