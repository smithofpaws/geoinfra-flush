import { describe, expect, it } from 'vitest';
import { createDocument, createLayer, drawOnLayer, type Doc, type Layer, type Timeline } from './document';
import { exportAreaSizes, exportContentBox, exportFrameOf, exportMaskRoles, exportShownLayer, exportPixels, exportPlan, exportSource, exportTimeline, exportTooLarge, frameContentBox, layerFrameContentBox, symbolExportBox, timelineContentBox } from './exportImage';
import { applyDocumentProperties } from './documentProperties';
import { exportSvg } from './svgExport';
import { buildSymbolScene } from './symbolScenario';
import { ovalShape, rectangleShape } from './shape';
import { FACTORY_GUIDE_SETTINGS, setGuideSettings, setGuides, setRulers } from './guides';

const withRect = (box: [number, number, number, number], stroke: { color: string; thickness: number } | null = null): Doc =>
  drawOnLayer(createDocument(), 0, 0, rectangleShape({ left: box[0], top: box[1], right: box[2], bottom: box[3] }, { color: '#3366cc' }, stroke));

describe('exportPixels', () => {
  it('arredonda o ,5 para cima em twips e nunca dá 0', () => {
    expect(exportPixels(701.5 / 2, 144)).toBe(702); // 701,5 exato
    expect(exportPixels(100.35, 72)).toBe(100);
    expect(exportPixels(0, 72)).toBe(1);
    expect(exportPixels(0.2, 72)).toBe(1);
    expect(exportPixels(550, 100.5)).toBe(768);
    expect(exportPixels(550, 1200)).toBe(9167);
  });
});

describe('exportPlan', () => {
  it('Full escala dpi/72 e o pixel é 72/dpi', () => {
    const src = exportSource(createDocument(), null, 0);
    const plan = exportPlan(src, 'full', 144);
    expect([plan.width, plan.height, plan.matrix.a, plan.matrix.d, plan.pixel]).toEqual([1100, 800, 2, 2, 0.5]);
  });
  it('Full com palco decimal estica o desenho ao tamanho inteiro da imagem', () => {
    const src = { ...exportSource(createDocument(), null, 0), width: 397.85, height: 133.45 };
    const plan = exportPlan(src, 'full', 72);
    expect([plan.width, plan.height]).toEqual([398, 133]);
    expect(plan.matrix.a * 397.85).toBeCloseTo(398, 9);
    expect(plan.matrix.d * 133.45).toBeCloseTo(133, 9);
  });
  it('Minimum põe a caixa inteira nos W x H, esticada', () => {
    const src = exportSource(withRect([10.25, 10.5, 110.6, 60.85]), null, 0);
    const plan = exportPlan(src, 'minimum', 72);
    expect([plan.width, plan.height]).toEqual([100, 50]);
    // A origem da caixa vai para (0, 0) e o canto de baixo para (W, H).
    expect(plan.matrix.a * 10.25 + plan.matrix.tx).toBeCloseTo(0, 9);
    expect(plan.matrix.a * 110.6 + plan.matrix.tx).toBeCloseTo(100, 9);
    expect(plan.matrix.d * 60.85 + plan.matrix.ty).toBeCloseTo(50, 9);
  });
  it('vazio = 1 polegada', () => {
    const src = exportSource(createDocument(), null, 0);
    expect(exportAreaSizes(src).minimum).toEqual({ w: 72, h: 72 });
    const p72 = exportPlan(src, 'minimum', 72);
    const p144 = exportPlan(src, 'minimum', 144);
    expect([p72.width, p72.height, p144.width, p144.height]).toEqual([72, 72, 144, 144]);
  });
  it('exportTooLarge acima de 8000 num lado', () => {
    const src = exportSource(createDocument(), null, 0);
    expect(exportTooLarge(exportPlan(src, 'full', 1100))).toBe(true);
    expect(exportTooLarge(exportPlan(src, 'full', 1000))).toBe(false); // 7639 x 5556
  });
});

describe('caixa do Minimum', () => {
  it('forma com traço leva meio traço de cada lado', () => {
    const src = exportSource(withRect([10, 10, 110, 60], { color: '#000000', thickness: 4 }), null, 0);
    expect(exportContentBox(src)).toEqual({ minX: 8, minY: 8, maxX: 112, maxY: 62 });
  });
  it('camada escondida entra e Guide não', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', null], ['layer'], ['rect', [10, 10, 60, 60], '#ff9900', null], ['hide', 0], ['layer'], ['rect', [400, 300, 500, 380], '#20a040', null]]);
    const t = scene.doc.timelines[0]!;
    const guided = { ...scene.doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, layerType: 'guide' as const } : l)) }] };
    expect(exportContentBox(exportSource(guided, null, 0))).toEqual({ minX: 10, minY: 10, maxX: 200, maxY: 200 });
  });
  it('symbolExportBox: todos os quadros do símbolo', () => {
    const scene = buildSymbolScene([['rect', [20, 20, 120, 70], '#3366cc', null], ['selectrect', [10, 10, 130, 80]], ['symbol', 'graphic', 'R', 'top left']]);
    const item = scene.doc.library![0]!;
    expect(symbolExportBox(item, scene.doc.library!)).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 50 });
    // O 2º quadro do símbolo, com um oval mais baixo, estica a caixa.
    const second = { ...item.timeline.layers[0]!.keyframes[0]!, start: 1, duration: 1, shape: ovalShape({ left: 0, top: 60, right: 40, bottom: 100 }, { color: '#ff0000' }, null), elements: [] };
    const taller = { ...item, timeline: { ...item.timeline, layers: [{ ...item.timeline.layers[0]!, keyframes: [item.timeline.layers[0]!.keyframes[0]!, second] }] } };
    expect(symbolExportBox(taller, scene.doc.library!)!.maxY).toBe(100);
  });
});

describe('o que sai', () => {
  it('exportMaskRoles: máscara escondida e destravada corta, máscara sem mascaradas continua plain, mesma Timeline dá o mesmo array', () => {
    const base = createLayer(1);
    const mk = (o: Partial<Layer>): Layer => ({ ...base, ...o });
    const t: Timeline = {
      name: 'Scene 1',
      layers: [
        mk({ id: 'M', layerType: 'mask', visible: false, locked: false }),
        mk({ id: 'A', layerType: 'masked', parentId: 'M', locked: false }),
        mk({ id: 'N', layerType: 'mask', locked: false }),
      ],
    };
    const e = exportTimeline(t);
    const roles = exportMaskRoles(e);
    expect(roles.map((r) => r.kind)).toEqual(['hidden', 'clipped', 'plain']);
    expect(exportMaskRoles(e)).toBe(roles);
  });
  it('exportTimeline: Guide some, contorno sai preenchido, Mask e Masked travadas; mesma Timeline, mesmo objeto', () => {
    const t = createDocument().timelines[0]!;
    const layers = [
      { ...t.layers[0]!, layerType: 'guide' as const },
      { ...t.layers[0]!, id: 'b', outline: true },
      { ...t.layers[0]!, id: 'c', layerType: 'mask' as const },
    ];
    const out = exportTimeline({ ...t, layers });
    expect(out.layers.map((l) => [l.visible, l.outline, l.locked])).toEqual([[false, false, false], [true, false, false], [true, false, true]]);
    const same = { ...t, layers };
    expect(exportTimeline(same)).toBe(exportTimeline(same));
    // Sem nada a mudar a própria Timeline volta.
    expect(exportTimeline(t)).toBe(t);
  });

  it('exportSource, exportContentBox, exportPlan e exportSvg não mudam o documento (toEqual ao clone) e devolvem a mesma fonte para o mesmo documento', () => {
    const doc = withRect([10, 10, 110, 60], { color: '#000000', thickness: 2 });
    const before = structuredClone(doc);
    const a = exportSource(doc, null, 0);
    exportContentBox(a);
    exportPlan(a, 'minimum', 100);
    exportSvg(a);
    expect(doc).toEqual(before);
    expect(exportSource(doc, null, 0).timeline).toBe(a.timeline);
  });

  it('exportSource pega o símbolo de hostSymbol sem a parte linear da vista; símbolo inexistente cai na cena', () => {
    const scene = buildSymbolScene([['rect', [20, 20, 120, 70], '#3366cc', null], ['selectrect', [10, 10, 130, 80]], ['symbol', 'graphic', 'R', 'top left']]);
    const item = scene.doc.library![0]!;
    expect(exportSource(scene.doc, item.id, 3).timeline).toBe(item.timeline);
    expect(exportSource(scene.doc, item.id, 3).frame).toBe(3);
    expect(exportSource(scene.doc, 'nada', 0).timeline).toBe(scene.doc.timelines[0]);
    expect(exportSource(scene.doc, null, 0).background).toBe('#ffffff');
  });
});

describe('Document Properties nas exportações', () => {
  it('exportSource/exportPlan usam o tamanho novo (Full Document Size 300 × 200)', () => {
    const doc = applyDocumentProperties(createDocument(), { width: 300, height: 200 });
    const source = exportSource(doc, null, 0);
    expect([source.width, source.height]).toEqual([300, 200]);
    const plan = exportPlan(source, 'full', 72);
    expect([plan.width, plan.height]).toEqual([300, 200]);
    // Tamanho com decimais no twip: arredonda como o Export Image (300.7 → 301 a 72 dpi).
    expect(exportPlan(exportSource({ ...doc, width: 300.7 }, null, 0), 'full', 72).width).toBe(301);
  });

  it('o PNG de 24 bit sem alfa sai com o fundo novo (o fundo da fonte é o do documento)', () => {
    const doc = applyDocumentProperties(createDocument(), { backgroundColor: '#336699cc' });
    expect(exportSource(doc, null, 0).background).toBe('#336699');
  });

  it('timelineContentBox: skipHidden tira a camada escondida da caixa; sem a opção ela entra', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', null], ['layer'], ['rect', [400, 300, 500, 380], '#20a040', null], ['hide', 0]]);
    const t = scene.doc.timelines[0]!;
    expect(timelineContentBox(t, [])).toEqual({ minX: 100, minY: 100, maxX: 500, maxY: 380 });
    expect(timelineContentBox(t, [], { skipHidden: true })).toEqual({ minX: 100, minY: 100, maxX: 200, maxY: 200 });
  });

  it('frameContentBox: só o quadro, meio traço, camada escondida e Guide entram, pasta não', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', '#000000', 4], ['layer'], ['rect', [400, 300, 500, 380], '#20a040', null], ['hide', 0], ['layer'], ['rect', [10, 10, 60, 60], '#ff9900', null], ['folder', 1]]);
    const t = scene.doc.timelines[0]!;
    // Todas as camadas com conteúdo contam (a escondida também), com meio traço; a pasta não tem conteúdo.
    expect(frameContentBox(t, 0, [])).not.toBeNull();
    const guided = { ...t, layers: t.layers.map((l, i) => (i === t.layers.length - 1 ? { ...l, layerType: 'guide' as const } : l)) };
    const all = frameContentBox(guided, 0, [])!;
    expect(all.minX).toBeLessThanOrEqual(10);
    expect(all.maxX).toBeGreaterThanOrEqual(500);
    // Fora do tamanho da Timeline o quadro não tem nada.
    expect(frameContentBox({ ...t, layers: [] }, 0, [])).toBeNull();
  });

  it('layerFrameContentBox: caixa com meio traço de uma camada, escondida inclusive', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', '#000000', 4], ['layer'], ['rect', [400, 300, 500, 380], '#20a040', null], ['hide', 0], ['layer'], ['folder', 1]]);
    const t = scene.doc.timelines[0]!;
    const boxes = t.layers.map((l, i) => ({ name: l.layerType, hidden: !l.visible, box: layerFrameContentBox(t, i, 0, []) }));
    const withStroke = boxes.find((b) => b.box && b.box.minX < 100)!;
    // Meio traço de 4: 2 de cada lado.
    expect(withStroke.box).toEqual({ minX: 98, minY: 98, maxX: 202, maxY: 202 });
    const hidden = boxes.find((b) => b.hidden && b.box)!;
    expect(hidden.box).toEqual({ minX: 400, minY: 300, maxX: 500, maxY: 380 });
    // Pasta e quadro fora da camada: null.
    expect(boxes.find((b) => b.name === 'folder')!.box).toBeNull();
    expect(layerFrameContentBox(t, 0, 500, [])).toBeNull();
    expect(layerFrameContentBox(t, 99, 0, [])).toBeNull();
  });

  it('frameContentBox: a matriz de place leva a caixa (símbolo isolado: o deslocamento do registro)', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', '#000000', 4]]);
    const t = scene.doc.timelines[0]!;
    const here = frameContentBox(t, 0, [])!;
    const moved = frameContentBox(t, 0, [], { a: 1, b: 0, c: 0, d: 1, tx: 275, ty: 200 })!;
    expect([moved.minX, moved.minY, moved.maxX, moved.maxY]).toEqual([here.minX + 275, here.minY + 200, here.maxX + 275, here.maxY + 200]);
    expect([here.minX, here.minY, here.maxX, here.maxY]).toEqual([98, 98, 202, 202]);
  });
});

describe('réguas e guias não saem na exportação', () => {
  it('PNG igual com e sem guias e réguas: a fonte, a caixa, o plano e o SVG não mudam', () => {
    const plain = withRect([10, 10, 110, 60], { color: '#000000', thickness: 2 });
    let guided = setGuides(plain, { kind: 'scene' }, [{ direction: 'horizontal', at: 150 }, { direction: 'vertical', at: 200 }]);
    guided = setGuideSettings(setRulers(guided, true), { ...FACTORY_GUIDE_SETTINGS, color: '#ff0000', lock: true });
    const a = exportSource(plain, null, 0);
    const b = exportSource(guided, null, 0);
    expect(b.width).toBe(a.width);
    expect(exportContentBox(b)).toEqual(exportContentBox(a));
    for (const area of ['full', 'minimum'] as const) expect(exportPlan(b, area, 72)).toEqual(exportPlan(a, area, 72));
    expect(exportSvg(b)).toBe(exportSvg(a));
    // As guias de um símbolo também ficam fora: a fonte de um símbolo é a Timeline dele sem as guias na imagem.
    expect(exportTimeline(b.timeline).layers).toEqual(exportTimeline(a.timeline).layers);
  });
});

describe('exportSource com scene', () => {
  const two = (): Doc => {
    const a = withRect([10, 10, 60, 60]);
    const b = withRect([200, 100, 400, 160]);
    return { ...a, timelines: [a.timelines[0]!, { ...b.timelines[0]!, name: 'Scene 2' }] };
  };

  it('exportSource com scene: a Timeline da cena pedida; na edição de símbolo o símbolo', () => {
    const doc = two();
    expect(exportSource(doc, null, 0).timeline).toBe(doc.timelines[0]);
    expect(exportSource(doc, null, 3, 1).timeline).toBe(doc.timelines[1]);
    expect(exportSource(doc, null, 3, 1).frame).toBe(3);
    // Cena fora da lista: a primeira.
    expect(exportSource(doc, null, 0, 7).timeline).toBe(doc.timelines[0]);
    // O Minimum Image Area conta só a cena atual (241 x 61 na Scene 2, outra caixa na Scene 1).
    const plan = (scene: number) => exportPlan(exportSource(doc, null, 0, scene), 'minimum', 72);
    expect([plan(0).width, plan(0).height]).toEqual([50, 50]);
    expect([plan(1).width, plan(1).height]).toEqual([200, 60]);
    // Na edição de símbolo, a cena não conta: sai o símbolo.
    const sym = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', 'movieClip', '', 'top left'], ['deselect']]).doc;
    const id = sym.library![0]!.id;
    expect(exportSource({ ...sym, timelines: [sym.timelines[0]!, sym.timelines[0]!] }, id, 0, 1).timeline).toBe(sym.library![0]!.timeline);
  });
});

describe('exportFrameOf: o quadro do Export Image sem desenho', () => {
  it('exportFrameOf: o que cada linha pinta, os papéis e o corte de cada máscara usada; pasta, escondida, Guide e máscara travada não pintam', () => {
    const doc = createDocument();
    const red = { color: '#ff0000' };
    const withLayer = (layer: Layer, ...rest: Layer[]): Timeline => ({ name: 'Scene 1', layers: [layer, ...rest] });
    const rectLayer = (name: string, o: Partial<Layer>, box: [number, number, number, number]): Layer => ({
      ...createLayer(1),
      id: name,
      name,
      ...o,
      keyframes: [{ ...createLayer(1).keyframes[0]!, duration: 3, shape: rectangleShape({ left: box[0], top: box[1], right: box[2], bottom: box[3] }, red, null) }],
    });
    const t = withLayer(
      rectLayer('Top', {}, [0, 0, 10, 10]),
      rectLayer('Hid', { visible: false }, [20, 0, 30, 10]),
      rectLayer('Guide', { layerType: 'guide' }, [40, 0, 50, 10]),
      rectLayer('Mask', { layerType: 'mask', locked: true }, [0, 0, 60, 60]),
      rectLayer('Masked', { layerType: 'masked', parentId: 'Mask', locked: true }, [5, 5, 100, 100]),
    );
    const source = { ...exportSource({ ...doc, timelines: [t] }, null, 1) };
    const frame = exportFrameOf(source);
    const exported = exportTimeline(t);
    expect(frame.roles).toBe(exportMaskRoles(exported));
    expect(frame.layers).toHaveLength(5);
    expect(frame.layers[0]).toBe(exportShownLayer(exported, 0, 1, source.library));
    expect([frame.layers[1], frame.layers[2]]).toEqual([null, null]);
    // A máscara travada com a mascarada travada: o papel é 'hidden', ela não pinta; o corte dela vale para a de baixo.
    expect(frame.roles[3]).toEqual({ kind: 'hidden' });
    expect(frame.layers[3]).toBeNull();
    expect(frame.layers[4]).not.toBeNull();
    expect([...frame.clips.keys()]).toEqual([3]);
    expect(frame.clips.get(3)!.parts).toHaveLength(1);
    // Mesmo documento, mesmo quadro: os mesmos objetos (os memos do palco), nada muda no documento.
    expect(exportFrameOf(source).layers[0]).toBe(frame.layers[0]);
  });
});
