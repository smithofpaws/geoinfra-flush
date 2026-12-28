import { describe, expect, it } from 'vitest';
import { slideExportFrame, slideShowPlan } from '../slideshow';
import { createDocument } from '../document';
import { bufferShift, EXPORT_SCREEN_CHAIN, sampleAxis, type SampleLevel, type SampleView } from '../bitmapSampling';
import { exportPlan, exportSource } from '../exportImage';
import { screenStage } from '../screens';
import { screensDocument } from '../screensScenario';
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

describe('MCP captura de um documento de telas', () => {
  /** A apresentação com a raiz em x = 475,6 (fração fora da grade de 1/4) e a filha em 0,05, os dois eixos. */
  const withRoot = (root: number, child: number) => {
    const doc = screensDocument(2);
    return { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.id === 'screen-1' ? { ...s, matrix: { ...s.matrix, tx: root } } : s.id === 'screen-2' ? { ...s, matrix: { ...s.matrix, tx: child } } : s)) } };
  };

  it('a fonte leva as translações das telas, como o palco, porque a matriz do plano já soma a da tela atual', () => {
    const doc = withRoot(475.6, 0.05);
    const c = ok(planCapture(worldOf([openDoc(1, doc)]), {}));
    expect(c.source.screens).toEqual(screenStage(doc)!.sampling);
    expect(c.source.screens).toEqual({ x: [475.6, 0.05], y: [180, 40] });
    expect(c.plan.matrix.tx).toBeCloseTo(screenStage(doc)!.offset[0], 10);
    // A exportação (Export Image) fica na cadeia vazia: a timeline da tela nas coordenadas dela.
    expect(exportSource(doc, null, 0).screens).toEqual(EXPORT_SCREEN_CHAIN);
  });

  it('a posição do bitmap sem suavização na captura é a do palco (475,6 + 10,15 vai a 485,75) e o buffer do filtro anda até o pixel inteiro', () => {
    const doc = withRoot(475.6, 0);
    const c = ok(planCapture(worldOf([openDoc(1, doc)]), {}));
    const stage = screenStage(doc)!;
    const levels: SampleLevel[] = [{ scale: 1, t: 10.15, snap: true }];
    // A vista da captura (matriz do plano + a cadeia da fonte) e a do palco a 100%: a mesma conta.
    const captured: SampleView = { scale: c.plan.matrix.a, origin: c.plan.matrix.tx, screens: c.source.screens!.x };
    const staged: SampleView = { scale: 1, origin: stage.offset[0], screens: stage.sampling.x };
    expect(sampleAxis(captured, levels).at).toBeCloseTo(485.75, 10);
    expect(sampleAxis(captured, levels).at).toBeCloseTo(sampleAxis(staged, levels).at, 10);
    expect(bufferShift(captured, levels)).toBe(bufferShift(staged, levels));
    expect(bufferShift(captured, levels)).toBe(0.25);
    // Sem a cadeia (a regra de exportação): 475,6 + 10,0 = 485,6, fora da grade de 1/4.
    expect(sampleAxis({ ...captured, screens: EXPORT_SCREEN_CHAIN.x }, levels).at).toBeCloseTo(485.6, 10);
  });

  it('documento comum e símbolo em edição não levam a cadeia', () => {
    expect('screens' in ok(planCapture(worldOf([openDoc(1, createDocument('a'))]), {})).source).toBe(false);
    const doc = screensDocument(1);
    const sc = buildSymbolScene([['rect', [0, 0, 100, 50], '#ff0000', null], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]);
    const withScreens = { ...sc.doc, screens: doc.screens };
    const base = editorOf(withScreens, { frame: 0 });
    const inSymbol = { ...base, symbolLevels: [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }] as never };
    const s = ok(planCapture(worldOf([{ id: 1, file: untitledFile(1), editor: inSymbol }]), {}));
    expect(s.timeline.kind).toBe('symbol');
    expect('screens' in s.source).toBe(false);
  });
});

describe('capture_stage de um slide', () => {
  const doc = screensDocument();
  const world = () => worldOf([openDoc(1, doc)]);
  const plan = (args: Record<string, unknown>) => planCapture(world(), args);

  it('capture_stage com slide planeja o quadro que a página mostra, sem trocar o slide atual', () => {
    const out = plan({ slide: 'slide2a1' });
    if (!out.ok) throw new Error(out.message);
    const show = slideShowPlan(doc)!;
    expect(out.value.slide).toEqual(slideExportFrame(doc, show, 1, 0));
    expect(out.value.timeline).toEqual({ kind: 'slide', name: 'slide2a1' });
    expect(out.value.frame).toBe(1);
    expect(out.value.plan).toMatchObject({ width: doc.width, height: doc.height });
    expect(plan({ slide: 'slide2a1', width: 100 })).toMatchObject({ value: { plan: { width: 100 } } });
  });

  it('o quadro pedido vale na timeline daquele slide, e o padrão é o 1', () => {
    expect(plan({ slide: 'slide1', frame: 99 })).toEqual({ ok: false, message: expect.stringMatching(/^Frame 99 is outside the timeline \(1 to \d+\)\.$/) });
    expect(plan({ slide: 'slide1', frame: 1 })).toMatchObject({ value: { frame: 1 } });
  });

  it('sem slide o plano é o de antes, sem chave nova', () => {
    const out = plan({});
    if (!out.ok) throw new Error(out.message);
    expect(Object.keys(out.value)).toEqual(['source', 'plan', 'frame', 'timeline']);
  });

  it('slide com scene ou symbol, slide que não existe e documento sem slides são erro', () => {
    for (const extra of [{ scene: 'Scene 1' }, { symbol: 'x' }]) expect(plan({ slide: 'slide1', ...extra })).toEqual({ ok: false, message: 'Invalid arguments: slide cannot be combined with scene or symbol.' });
    expect(plan({ slide: 'nope' })).toMatchObject({ ok: false, message: expect.stringContaining('Slide "nope" does not exist') });
    expect(planCapture(worldOf([openDoc(1, createDocument('a'))]), { slide: 'a' })).toMatchObject({ ok: false, message: expect.stringContaining('has no slides') });
  });
});
