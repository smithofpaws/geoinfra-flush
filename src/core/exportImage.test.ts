import { describe, expect, it } from 'vitest';
import { EXPORT_SCREEN_CHAIN } from './bitmapSampling';
import { IDENTITY } from './affine';
import { createDocument, createLayer, drawOnLayer, setFrameContent, type Doc, type FrameContent, type Layer, type SymbolItem, type Timeline } from './document';
import { dxfFilterMargin } from './dxf/dxfFilterMargin';
import { defaultFilter } from './filters';
import type { FrameElement } from './document';
import { TEXT_TOOL_FACTORY, newTextField } from './text/textTool';
import type { FontEnvironment } from './text/fonts';
import { fieldBox } from './text/field';
import { emptyShape } from './shape';
import { exportAreaSizes, exportContentBox, exportFrameOf, exportMaskRoles, exportShownLayer, exportPixels, exportPlan, exportSource, exportTimeline, exportTooLarge, frameContentBox, IMAGE_CONTENT_BOX, imageFilterBox, layerFrameContentBox, symbolExportBox, timelineContentBox } from './exportImage';
import { applyDocumentProperties } from './documentProperties';
import { exportSvg } from './svgExport';
import { buildSymbolScene } from './symbolScenario';
import { hatchFill, ovalShape, rectangleShape } from './shape';
import { FACTORY_GUIDE_SETTINGS, setGuideSettings, setGuides, setRulers } from './guides';
import { screensDocument } from './screensScenario';
import { slideSource } from './slideshow';

const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };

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

  it('sem opções o campo e o filtro não contam; o DXF soma a margem do filtro e conta o campo; a imagem estica em pixels inteiros', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', null], ['all'], ['symbol', 'movieClip', 'Mc', 'top left']]);
    const base = scene.doc;
    const t0 = base.timelines[0]!;
    const layer = t0.layers[0]!;
    const frame = layer.keyframes[0]!;
    const instance = frame.elements[0]!;
    expect(instance.instance).toBeDefined();
    const sombra = defaultFilter('dropShadow');
    const withFilter = { ...instance, instance: { ...instance.instance!, filters: [sombra] } };
    const bitmap: FrameElement = { kind: 'group', shape: emptyShape(), elements: [], matrix: { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: 250 }, bitmap: { mediaId: 'm1', width: 40, height: 30 } };
    const campo = { ...newTextField(TEXT_TOOL_FACTORY, '#000000', NO_FONTS, [400, 20], [480, 60]), matrix: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 7 } } as FrameElement;
    const timeline = (elements: readonly FrameElement[]): Timeline => ({ ...t0, layers: [{ ...layer, keyframes: [{ ...frame, elements: [...elements] }, ...layer.keyframes.slice(1)] }] });
    const plain = timelineContentBox(timeline([instance]), base.library ?? [])!;
    // Sem opção: o filtro, o bitmap fora da origem e o campo de texto não mexem na caixa de sempre.
    const all = timeline([withFilter, bitmap, campo]);
    const untouched = timelineContentBox(all, base.library ?? [])!;
    expect(untouched.minX).toBeLessThanOrEqual(plain.minX);
    expect([untouched.minX, untouched.minY]).toEqual([plain.minX, plain.minY]);
    expect(untouched.maxX).toBe(340 > plain.maxX ? 340 : plain.maxX);
    // O DXF estica a caixa da instância pela margem de cada lado (a sombra cai para a direita e para baixo, então os lados não são iguais).
    const pad = dxfFilterMargin([sombra])!;
    expect(pad).toEqual({ left: 2, right: 8, top: 2, bottom: 8 });
    const stretched = timelineContentBox(timeline([withFilter]), base.library ?? [], { filters: 'dxf' })!;
    expect(stretched).toEqual({ minX: plain.minX - pad.left, minY: plain.minY - pad.top, maxX: plain.maxX + pad.right, maxY: plain.maxY + pad.bottom });
    expect(timelineContentBox(timeline([withFilter]), base.library ?? [], {})).toEqual(plain);
    // A imagem põe a margem sobre a caixa em pixels inteiros, com o canto 2 px para dentro: a sombra dá 110 x 110 a partir do canto da instância.
    expect(timelineContentBox(timeline([withFilter]), base.library ?? [], { filters: 'image' })).toEqual({ minX: plain.minX, minY: plain.minY, maxX: plain.minX + 110, maxY: plain.minY + 110 });
    // O bitmap entra pela caixa dele sem a posição: de (0, 0) até o tamanho.
    expect(timelineContentBox(timeline([bitmap]), [], { bitmapAtOrigin: true })).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 });
    expect(timelineContentBox(timeline([bitmap]), [])).toEqual({ minX: 300, minY: 250, maxX: 340, maxY: 280 });
    // O campo de texto só conta com texts, levado pela matriz.
    const fieldOnly = timeline([campo]);
    expect(timelineContentBox(fieldOnly, [])).toBeNull();
    const withText = timelineContentBox(fieldOnly, [], { texts: true })!;
    const raw = fieldBox(campo.text!);
    expect(withText).toEqual({ minX: raw.minX + 5, minY: raw.minY + 7, maxX: raw.maxX + 5, maxY: raw.maxY + 7 });
    // As opções do Minimum Image Area contam o campo.
    expect(timelineContentBox(fieldOnly, [], IMAGE_CONTENT_BOX)).toEqual(withText);
  });

  it('imageFilterBox: a margem do filtro sobre a caixa em pixels inteiros, com o canto 2 px para dentro', () => {
    type B = { minX: number; minY: number; maxX: number; maxY: number };
    const at = (minX: number, minY: number, maxX: number, maxY: number): B => ({ minX, minY, maxX, maxY });
    // [caixa sem filtro, margem (esq, topo, dir, base), tamanho, canto do elemento depois]
    const cases: [B, [number, number, number, number], number[], number[]][] = [
      [at(150, 150, 352, 198.7), [2, 2, 8, 8], [212, 58], [0, 0]],
      [at(150.5, 150.35, 352.5, 199.05), [2, 2, 8, 8], [212, 59], [0, 0]],
      [at(150, 150, 352, 198.7), [9, 9, 2, 2], [213, 59], [7, 7]],
      [at(150, 150, 352, 198.7), [5, 5, 5, 5], [212, 58], [3, 3]],
      [at(150, 150, 352, 198.7), [7, 7, 7, 7], [216, 62], [5, 5]],
      [at(150, 150, 350, 200), [2, 2, 8, 8], [210, 60], [0, 0]],
      [at(150, 150, 350, 200), [5, 5, 5, 5], [210, 60], [3, 3]],
    ];
    for (const [box, [left, top, right, bottom], size, corner] of cases) {
      const out = imageFilterBox(box, { left, top, right, bottom });
      expect([out.maxX - out.minX, out.maxY - out.minY]).toEqual(size);
      expect([box.minX - out.minX, box.minY - out.minY]).toEqual(corner);
    }
    // O pixel inteiro é o do twip mais perto: 351.9999999 de ponto flutuante não vira 351.
    const near = imageFilterBox(at(150, 150, 351.9999999, 198.7), { left: 2, top: 2, right: 8, bottom: 8 });
    expect(near.maxX - near.minX).toBe(212);
    // O canto não é arredondado e a caixa de entrada não muda.
    const input = at(150.5, 150.35, 352.5, 199.05);
    const frozen = { ...input };
    const out = imageFilterBox(input, { left: 2, top: 2, right: 8, bottom: 8 });
    expect([out.minX, out.minY]).toEqual([150.5, 150.35]);
    expect(input).toEqual(frozen);
  });

  it('o filtro dentro de um símbolo estica pela regra pedida e o memo do símbolo não mistura as regras', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', null], ['all'], ['symbol', 'movieClip', 'Mc', 'top left']]);
    const library = scene.doc.library!;
    const item = library[0]!;
    const sombra = defaultFilter('dropShadow');
    const campo = { ...newTextField(TEXT_TOOL_FACTORY, '#000000', NO_FONTS, [0, 0], [100, 40]), matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } } as FrameElement;
    const filtered = { ...campo, text: { ...campo.text!, filters: [sombra] } } as FrameElement;
    const layer = item.timeline.layers[0]!;
    const inner = { ...item, timeline: { ...item.timeline, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: emptyShape(), elements: [filtered] }, ...layer.keyframes.slice(1)] }] } };
    const outerFrame = scene.doc.timelines[0]!.layers[0]!.keyframes[0]!;
    // A instância na origem: a caixa do símbolo cai onde o símbolo a pôs.
    const instance = { ...outerFrame.elements[0]!, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } } as FrameElement;
    const t0 = scene.doc.timelines[0]!;
    const t: Timeline = { ...t0, layers: [{ ...t0.layers[0]!, keyframes: [{ ...outerFrame, shape: emptyShape(), elements: [instance] }] }] };
    const lib = [inner];
    const raw = fieldBox(campo.text!);
    const dxf = timelineContentBox(t, lib, { texts: true, filters: 'dxf' })!;
    const image = timelineContentBox(t, lib, { texts: true, filters: 'image' })!;
    const none = timelineContentBox(t, lib, { texts: true })!;
    // A mesma Library e as mesmas opções de texto: cada regra devolve a dela, nas duas ordens.
    expect([none.minX, none.minY, none.maxX, none.maxY]).toEqual([raw.minX, raw.minY, raw.maxX, raw.maxY]);
    expect([dxf.minX, dxf.minY, dxf.maxX, dxf.maxY]).toEqual([raw.minX - 2, raw.minY - 2, raw.maxX + 8, raw.maxY + 8]);
    expect(image).toEqual(imageFilterBox(raw, { left: 2, top: 2, right: 8, bottom: 8 }));
    expect(timelineContentBox(t, lib, { texts: true, filters: 'dxf' })).toEqual(dxf);
    expect(image).not.toEqual(dxf);
  });

  it('exportContentBox: um documento só com um campo de texto dá a caixa do campo, não a polegada', () => {
    const campo = { ...newTextField(TEXT_TOOL_FACTORY, '#000000', NO_FONTS, [40, 30], [200, 70]), matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 } } as FrameElement;
    const doc = createDocument();
    const t0 = doc.timelines[0]!;
    const layer = t0.layers[0]!;
    const withField: Doc = { ...doc, timelines: [{ ...t0, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [campo] }, ...layer.keyframes.slice(1)] }] }] };
    const raw = fieldBox(campo.text!);
    const source = exportSource(withField, null, 0);
    expect(exportContentBox(source)).toEqual({ minX: raw.minX + 10, minY: raw.minY + 20, maxX: raw.maxX + 10, maxY: raw.maxY + 20 });
    const sizes = exportAreaSizes(source).minimum;
    expect(sizes.w).toBeCloseTo(raw.maxX - raw.minX, 9);
    expect(sizes.h).toBeCloseTo(raw.maxY - raw.minY, 9);
    expect([sizes.w, sizes.h]).not.toEqual([72, 72]);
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

describe('exportSource de um documento de telas', () => {
  it('a fonte da tela atual de um documento de telas leva a regra das telas; a de um símbolo e a de um documento comum não', () => {
    const doc = screensDocument(1);
    expect(exportSource(doc, null, 0).screens).toEqual(EXPORT_SCREEN_CHAIN);
    // Documento comum: a chave nem existe (o toEqual dos testes de antes não muda).
    expect('screens' in exportSource(createDocument(), null, 0)).toBe(false);
    // Um símbolo em edição sai nas coordenadas dele, como num documento comum.
    const sym = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', 'movieClip', '', 'top left'], ['deselect']]).doc;
    const withScreens = { ...sym, screens: doc.screens };
    expect('screens' in exportSource(withScreens, sym.library![0]!.id, 0)).toBe(false);
    expect(exportSource(withScreens, null, 0).screens).toEqual(EXPORT_SCREEN_CHAIN);
    // Símbolo que não existe cai na cena: a regra das telas vale.
    expect(exportSource(withScreens, 'nada', 0).screens).toEqual(EXPORT_SCREEN_CHAIN);
  });
});

describe('exportFrameOf: o quadro do Export Image sem desenho', () => {
  it('exportFrameOf leva a marca da fonte', () => {
    const doc = screensDocument(1);
    expect(exportFrameOf(exportSource(doc, null, 0)).screens).toEqual(EXPORT_SCREEN_CHAIN);
    expect('screens' in exportFrameOf(exportSource(createDocument(), null, 0))).toBe(false);
  });

  it('o quadro de exportação leva a Library da fonte e as hachuras sem mudar', () => {
    const base = createDocument();
    const layer = base.timelines[0]!.layers[0]!;
    const tile: SymbolItem = {
      id: 'sym-1',
      name: 'Xadrez',
      symbolType: 'graphic',
      hatch: true,
      timeline: { name: 'Xadrez', layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: rectangleShape({ left: 0, top: 0, right: 8, bottom: 8 }, { color: '#00aa00' }, null) }] }] },
    };
    const shape = rectangleShape({ left: 10, top: 10, right: 90, bottom: 60 }, hatchFill({ source: { symbolId: 'sym-1' }, matrix: IDENTITY }), null);
    const doc: Doc = { ...setFrameContent(base, 0, 0, { shape, elements: [] }), library: [tile] };
    const source = exportSource(doc, null, 0);
    const frame = exportFrameOf(source);
    // O pintor abre a Library da fonte para desenhar a hachura de símbolo; o desenho solto é o do palco, sem cópia.
    expect(frame.library).toBe(source.library);
    expect(frame.library).toEqual(doc.library);
    expect((frame.layers[0] as FrameContent).shape).toBe(shape);
    // O mesmo quadro de novo dá os mesmos objetos e a mesma Library.
    expect(exportFrameOf(source).layers[0]).toBe(frame.layers[0]);
    expect(exportFrameOf(source).library).toBe(frame.library);
  });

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

describe('a caixa de um slide', () => {
  it('a caixa de um slide junta as telas que ele mostra, no lugar do palco, e vazio dá uma polegada', () => {
    const doc = screensDocument();
    const id = (name: string) => doc.screens!.screens.find((s) => s.name === name)!.id;
    // A raiz (0..550 x 0..40 no palco) e o slide1 (quadrado de 100 centrado em 250, 220).
    const slide1 = slideSource(doc, id('slide1'), 0)!;
    expect(exportContentBox(slide1)).toEqual({ minX: 0, minY: 0, maxX: 550, maxY: 270 });
    expect(exportPlan(slide1, 'minimum', 72)).toMatchObject({ width: 550, height: 270 });
    expect(exportPlan(slide1, 'full', 72)).toMatchObject({ width: 550, height: 400 });
    // A filha Slide da atual não aparece, então não conta.
    expect(exportContentBox(slideSource(doc, id('presentation'), 0)!)).toEqual({ minX: 0, minY: 0, maxX: 550, maxY: 40 });
    const empty = { ...doc, timelines: [{ name: 'vazia', layers: [] }], screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.timeline ? { ...s, timeline: { name: s.name, layers: [] } } : s)) } };
    const nothing = slideSource(empty, id('slide2b'), 0)!;
    expect(exportContentBox(nothing)).toBeNull();
    expect(exportPlan(nothing, 'minimum', 72)).toMatchObject({ width: 72, height: 72 });
  });
});
