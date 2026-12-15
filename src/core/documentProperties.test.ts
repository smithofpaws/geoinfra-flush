import { describe, expect, it } from 'vitest';
import { createDocument, drawOnLayer, FACTORY_DOCUMENT_DEFAULTS, type DocumentDefaults, type Doc, type FrameElement } from './document';
import { defaultFilter } from './filters';
import { TEXT_TOOL_FACTORY, newTextField } from './text/textTool';
import type { FontEnvironment } from './text/fonts';
import {
  applyDocumentProperties,
  DOC_PROPS_CONTROLS,
  setDialogEmbedFonts,
  checkFrameRate,
  checkStageSize,
  confirmDocProps,
  contentsMatch,
  dialogDefaults,
  editDialogSize,
  formatDialogFps,
  formatElapsed,
  formatMeasure,
  formatMeasureNumber,
  formatPropertiesFps,
  formatRulerValue,
  formatSizeLine,
  formatTimelineFps,
  frameRateRecords,
  hotTextFrameRate,
  openDocPropsDialog,
  parseFrameRateText,
  parseMeasure,
  parseRulerValue,
  pickDialogMatch,
  roundFrameRate,
  scrollAfterResize,
  scrubFrameRate,
  selectDialogUnit,
  translateDocumentContent,
  truncToTwip,
  DOCPROPS_ALERTS,
} from './documentProperties';
import { rectangleShape, type Stroke } from './shape';
import { buildSymbolScene } from './symbolScenario';
import type { FramesStageState } from './frames';
import { documentForSaveInSymbol, enterSymbolIsolated, type SymbolSession } from './symbolEdit';
import { clampScroll } from './view';
import { FACTORY_PAGE_SETUP, setPageSetup } from './pageSetup';

const deepFreeze = <T,>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
};

const rect = (doc: Doc, box: [number, number, number, number], stroke: Stroke | null = null, layer = 0, frame = 0): Doc =>
  drawOnLayer(doc, layer, frame, rectangleShape({ left: box[0], top: box[1], right: box[2], bottom: box[3] }, { color: '#3366cc' }, stroke));
const black = (thickness: number): Stroke => ({ color: '#000000', thickness });
const FACTORY = FACTORY_DOCUMENT_DEFAULTS;

describe('truncToTwip', () => {
  it('truncToTwip: 300.99 → 300.95, 300.01 → 300, 300.05 → 300.05', () => {
    expect(truncToTwip(300.99)).toBe(300.95);
    expect(truncToTwip(300.01)).toBe(300);
    expect(truncToTwip(300.05)).toBe(300.05);
    expect(truncToTwip(300.7)).toBe(300.7);
    expect(truncToTwip(550.08)).toBe(550.05);
    expect(truncToTwip(2880)).toBe(2880);
  });
});

describe('parseMeasure', () => {
  it('parseMeasure: unidades, espaços, sufixo colado, vírgula e texto inválidos', () => {
    expect(parseMeasure('300', 'pixels')).toBe(300);
    expect(parseMeasure(' 320 ', 'pixels')).toBe(320);
    expect(parseMeasure('300px', 'pixels')).toBe(300);
    expect(parseMeasure('2 in', 'pixels')).toBe(144);
    expect(parseMeasure('5 cm', 'pixels')).toBe(142.5);
    expect(parseMeasure('50 mm', 'pixels')).toBe(142.5);
    expect(parseMeasure('100 pt', 'pixels')).toBe(100);
    expect(parseMeasure('1.5 IN', 'pixels')).toBe(108);
    expect(parseMeasure('7.64 "', 'pixels')).toBeCloseTo(550.08, 9);
    // Sem sufixo vale a unidade da janela.
    expect(parseMeasure('3', 'inches')).toBe(216);
    expect(parseMeasure('10', 'centimeters')).toBe(285);
    expect(parseMeasure('100 px', 'inches')).toBe(100);
    expect(parseMeasure('-5', 'pixels')).toBe(-5);
    expect(parseMeasure('.5', 'pixels')).toBe(0.5);
    for (const bad of ['', '  ', 'abc', 'x', '300,5', '1e3', '12 furlongs', '3 3', '--1', '5 cm cm']) expect(parseMeasure(bad, 'pixels'), bad).toBeNull();
  });
});

describe('checkStageSize', () => {
  it('checkStageSize: faixa 1–2880 testada antes de truncar; aviso de medida antes do de faixa', () => {
    expect(checkStageSize('300', 'pixels')).toEqual({ ok: true, px: 300 });
    expect(checkStageSize('300.99', 'pixels')).toEqual({ ok: true, px: 300.95 });
    expect(checkStageSize('2880', 'pixels')).toEqual({ ok: true, px: 2880 });
    expect(checkStageSize('1', 'pixels')).toEqual({ ok: true, px: 1 });
    expect(checkStageSize('2 in', 'pixels')).toEqual({ ok: true, px: 144 });
    const range = { ok: false, alert: 'Type a number from 1.00 to 2880.00 px.' };
    for (const t of ['0', '-5', '0.5', '2881', '3000', '99999']) expect(checkStageSize(t, 'pixels'), t).toEqual(range);
    // 2880.04 passaria a 2880.00 se truncasse antes: a faixa é testada no valor digitado.
    expect(checkStageSize('2880.04', 'pixels')).toEqual(range);
    expect(checkStageSize('abc', 'pixels')).toEqual({ ok: false, alert: 'This value is not a measurement.' });
    expect(checkStageSize('', 'pixels')).toEqual({ ok: false, alert: 'This value is not a measurement.' });
    expect(checkStageSize('300,5', 'pixels')).toEqual({ ok: false, alert: 'This value is not a measurement.' });
    // Em outra unidade o aviso dá a faixa convertida com 2 casas e o sufixo da unidade.
    expect(DOCPROPS_ALERTS.sizeRange('inches')).toBe('Type a number from 0.01 to 40.00 ".');
    expect(DOCPROPS_ALERTS.sizeRange('centimeters')).toBe('Type a number from 0.04 to 101.05 cm.');
    expect(checkStageSize('0', 'inches')).toEqual({ ok: false, alert: DOCPROPS_ALERTS.sizeRange('inches') });
  });
});

describe('formatMeasure e selectDialogUnit', () => {
  it('formatMeasure e selectDialogUnit: polegadas com \'"\', 2 casas, sem zeros', () => {
    expect(formatMeasureNumber(550)).toBe('550');
    expect(formatMeasureNumber(300.7)).toBe('300.7');
    expect(formatMeasureNumber(7.6388889)).toBe('7.64');
    expect(formatMeasureNumber(14.0456)).toBe('14.05');
    expect(formatMeasure(550, 'pixels')).toBe('550 px');
    expect(formatMeasure(550, 'inches')).toBe('7.64 "');
    expect(formatMeasure(550, 'inchesDecimal')).toBe('7.64 "');
    expect(formatMeasure(550, 'points')).toBe('550 pt');
    expect(formatMeasure(550.05, 'centimeters')).toBe('19.3 cm');
    expect(formatMeasure(400, 'millimeters')).toBe('140.35 mm');
    const d = openDocPropsDialog(createDocument(), FACTORY);
    const inches = selectDialogUnit(d, 'inches');
    expect([inches.widthText, inches.heightText, inches.unit]).toEqual(['7.64 "', '5.56 "', 'inches']);
    // A troca converte pelo TEXTO (passando pelo twip), não pelo valor do documento.
    const back = selectDialogUnit(inches, 'pixels');
    expect([back.widthText, back.heightText]).toEqual(['550.05 px', '400.3 px']);
    // Texto inválido fica como está.
    const broken = selectDialogUnit(editDialogSize(d, 'width', 'abc'), 'inches');
    expect(broken.widthText).toBe('abc');
    expect(broken.heightText).toBe('5.56 "');
  });
});

describe('formatRulerValue e parseRulerValue', () => {
  it('formatRulerValue e parseRulerValue: 2 e 3 casas, ida e volta', () => {
    expect(formatRulerValue(100, 'inches')).toBe('1.39');
    expect(formatRulerValue(200, 'inches', 3)).toBe('2.778');
    expect(formatRulerValue(100, 'centimeters')).toBe('3.51');
    expect(formatRulerValue(150, 'centimeters', 3)).toBe('5.263');
    expect(formatRulerValue(100, 'points')).toBe('100.00');
    expect(parseRulerValue('1.39', 'inches')).toBeCloseTo(100.08, 9);
    expect(parseRulerValue('2 in', 'pixels')).toBe(144);
    expect(parseRulerValue('3.5', 'centimeters')).toBe(99.75);
    expect(parseRulerValue('abc', 'inches')).toBeNull();
    expect(parseRulerValue('', 'pixels')).toBeNull();
  });
  it('formatSizeLine: "550 x 400 px", "300.7 x 400 px", noutra unidade o formato da janela', () => {
    expect(formatSizeLine(createDocument())).toBe('550 x 400 px');
    expect(formatSizeLine({ ...createDocument(), width: 300.7 })).toBe('300.7 x 400 px');
    expect(formatSizeLine({ ...createDocument(), rulerUnits: 'inches' })).toBe('7.64 x 5.56 "');
  });
});

describe('frame rate', () => {
  it('checkFrameRate: 0.01 e 120 aceitos, 0.009/121/-1 aviso de faixa, "abc" e vazio aviso de número, "24,5" = 24, 2 casas', () => {
    const ok = (t: string, fps: number) => expect(checkFrameRate(t), t).toEqual({ ok: true, fps });
    ok('12', 12);
    ok('0.01', 0.01);
    ok('120', 120);
    ok('0.5', 0.5);
    ok('12.345', 12.34);
    ok('12.346', 12.35);
    ok('24,5', 24);
    ok(' 12', 12);
    ok('29.99', 29.99);
    const range = { ok: false, alert: 'Type a number from 0.01 to 120.' };
    for (const t of ['0', '0.009', '-1', '120.5', '121', '1000']) expect(checkFrameRate(t), t).toEqual(range);
    const num = { ok: false, alert: 'Type a number.' };
    for (const t of ['abc', '', '  ', ',5']) expect(checkFrameRate(t), t).toEqual(num);
    expect(parseFrameRateText('24,5')).toBe(24);
    expect(parseFrameRateText('abc')).toBeNull();
    expect(roundFrameRate(12.345)).toBe(12.34);
    expect(roundFrameRate(12.346)).toBe(12.35);
  });

  it('hotTextFrameRate: 0 → 0.01, 200 → 120, "abc" → 0.01, 12.345 → 12.34', () => {
    expect(hotTextFrameRate('12')).toBe(12);
    expect(hotTextFrameRate('0')).toBe(0.01);
    expect(hotTextFrameRate('200')).toBe(120);
    expect(hotTextFrameRate('abc')).toBe(0.01);
    expect(hotTextFrameRate('')).toBe(0.01);
    expect(hotTextFrameRate('12.345')).toBe(12.34);
    expect(hotTextFrameRate('0.5')).toBe(0.5);
    expect(hotTextFrameRate('-3')).toBe(0.01);
  });

  it('frameRateRecords: Timeline grava sempre, Properties só com mudança', () => {
    expect(frameRateRecords('timeline', 24, 24)).toBe(true);
    expect(frameRateRecords('timeline', 0.01, 0.01)).toBe(true);
    expect(frameRateRecords('timeline', 24, 12)).toBe(true);
    expect(frameRateRecords('properties', 24, 24)).toBe(false);
    expect(frameRateRecords('properties', 24, 12)).toBe(true);
  });

  it('scrubFrameRate: direita e cima sobem, preso a 0.01–120', () => {
    expect(scrubFrameRate(24, 10, 0)).toBe(34);
    expect(scrubFrameRate(24, -10, 0)).toBe(14);
    expect(scrubFrameRate(24, 0, -20)).toBe(44);
    expect(scrubFrameRate(24, 0, 20)).toBe(4);
    expect(scrubFrameRate(24, 300, 0)).toBe(120);
    expect(scrubFrameRate(24, -600, 0)).toBe(0.01);
    expect(scrubFrameRate(24, 0, 0)).toBe(24);
    // Volta ao ponto de partida sem sobra (o arraste é função do início, não do passo anterior).
    expect(scrubFrameRate(12.34, 0, 0)).toBe(12);
  });

  it('formatos: Properties 2 casas, Timeline 1 casa + fps, janela sem zeros, formatElapsed', () => {
    expect(formatPropertiesFps(24)).toBe('24.00');
    expect(formatPropertiesFps(0.5)).toBe('0.50');
    expect(formatPropertiesFps(12.34)).toBe('12.34');
    expect(formatTimelineFps(24)).toBe('24.0fps');
    expect(formatTimelineFps(0.01)).toBe('0.0fps');
    expect(formatTimelineFps(29.99)).toBe('30.0fps');
    expect(formatTimelineFps(12.34)).toBe('12.3fps');
    expect(formatDialogFps(24)).toBe('24');
    expect(formatDialogFps(12.34)).toBe('12.34');
    expect(formatDialogFps(0.5)).toBe('0.5');
    // O quadro 24 do original é o índice 23: (n − 1) / fps.
    expect(formatElapsed(23, 12)).toBe('1.9s');
    expect(formatElapsed(23, 48)).toBe('0.5s');
    expect(formatElapsed(0, 24)).toBe('0.0s');
  });
});

describe('contentsMatch', () => {
  it('contentsMatch: meio traço, vazio null', () => {
    expect(contentsMatch(createDocument())).toBeNull();
    const withStroke = contentsMatch(rect(createDocument(), [100, 50, 300, 200], black(1)))!;
    expect([withStroke.width, withStroke.height, withStroke.offset]).toEqual([201, 151, [-99.5, -49.5]]);
    const bare = contentsMatch(rect(createDocument(), [100, 50, 300, 200]))!;
    expect([bare.width, bare.height, bare.offset]).toEqual([200, 150, [-100, -50]]);
    const thick = contentsMatch(rect(createDocument(), [100, 50, 300, 200], black(10)))!;
    expect([thick.width, thick.height, thick.offset]).toEqual([210, 160, [-95, -45]]);
    const negative = contentsMatch(rect(createDocument(), [-50, -30, 100, 80], black(1)))!;
    expect([negative.width, negative.height, negative.offset]).toEqual([151, 111, [50.5, 30.5]]);
    // Já na origem: nada anda (e o zero não é -0).
    const origin = contentsMatch(rect(createDocument(), [0, 0, 200, 150]))!;
    expect(origin.offset).toEqual([0, 0]);
    expect(Object.is(origin.offset[0], 0) && Object.is(origin.offset[1], 0)).toBe(true);
  });

  it('contentsMatch: escondida e Guide fora da caixa, dois quadros, várias cenas', () => {
    const scene = buildSymbolScene([['rect', [100, 50, 300, 200], '#3366cc', null], ['layer'], ['rect', [400, 300, 500, 350], '#20a040', null], ['hide', 0]]);
    // A camada de cima (índice 0) está escondida: só a de baixo conta.
    const hidden = contentsMatch(scene.doc)!;
    expect([hidden.width, hidden.height]).toEqual([200, 150]);
    const t = scene.doc.timelines[0]!;
    const guided = { ...scene.doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, visible: true, layerType: 'guide' as const } : l)) }] };
    const guide = contentsMatch(guided)!;
    expect([guide.width, guide.height]).toEqual([200, 150]);
    // Só uma camada Guide: sem conteúdo que conte.
    const onlyGuide = { ...guided, timelines: [{ ...t, layers: [{ ...guided.timelines[0]!.layers[0]! }] }] };
    expect(contentsMatch(onlyGuide)).toBeNull();
    // Várias cenas: a caixa é a união.
    const second = rect(createDocument(), [500, 350, 600, 400]).timelines[0]!;
    const two: Doc = { ...rect(createDocument(), [100, 50, 300, 200]), timelines: [rect(createDocument(), [100, 50, 300, 200]).timelines[0]!, { ...second, name: 'Scene 2' }] };
    const union = contentsMatch(two)!;
    expect([union.width, union.height, union.offset]).toEqual([500, 350, [-100, -50]]);
  });

  it('contentsMatch: dois keyframes e grupo transformado', () => {
    const scene = buildSymbolScene([['rect', [101, 50, 301, 200], '#3366cc', null]]);
    const doc = scene.doc;
    const layer = doc.timelines[0]!.layers[0]!;
    const k0 = layer.keyframes[0]!;
    const k1 = { ...k0, start: 4, duration: 1, shape: rectangleShape({ left: 400, top: 300, right: 500, bottom: 350 }, { color: '#ff0000' }, null) };
    const two: Doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...k0, duration: 4 }, k1] }] }] };
    const m = contentsMatch(two)!;
    expect([m.width, m.height, m.offset]).toEqual([399, 300, [-101, -50]]);
    // Grupo girado 45°: a caixa é a do grupo transformado, com o traço.
    const g = buildSymbolScene([['rect', [100, 100, 200, 200], '#3366cc', null], ['all'], ['group'], ['transform', 1, 1, 45]]);
    const gm = contentsMatch(g.doc)!;
    expect(gm.width).toBeGreaterThan(141);
    expect(gm.width).toBeLessThan(142);
  });
});

describe('contentsMatch com campo de texto', () => {
  const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
  // Um campo de área 198 x 44.7 em (152, 152): a caixa do campo (2 px de margem) é 150..352 x 150..198.7.
  const field = (filters: boolean): FrameElement => {
    const base = newTextField(TEXT_TOOL_FACTORY, '#000000', NO_FONTS, [0, 0], [100, 40]);
    const text = { ...base.text!, area: { minX: 0, minY: 0, maxX: 198, maxY: 44.7 }, ...(filters ? { filters: [defaultFilter('dropShadow')] } : {}) };
    return { ...base, text, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 152, ty: 152 } } as FrameElement;
  };
  const docWith = (elements: readonly FrameElement[]): Doc => {
    const doc = createDocument();
    const t0 = doc.timelines[0]!;
    const layer = t0.layers[0]!;
    return { ...doc, timelines: [{ ...t0, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [...elements] }, ...layer.keyframes.slice(1)] }] }] };
  };

  it('contentsMatch: um campo de texto sozinho habilita o Contents pela caixa do campo e o filtro do campo estica em pixels inteiros', () => {
    // Só o campo: o Contents deixa de ficar desabilitado e a caixa é a do campo (com a margem), sem arredondar o tamanho.
    const plain = contentsMatch(docWith([field(false)]))!;
    expect(plain).not.toBeNull();
    expect([plain.box.minX, plain.box.minY, plain.box.maxX, plain.box.maxY]).toEqual([150, 150, 352, 198.7]);
    expect(plain.width).toBe(202);
    expect(plain.height).toBeCloseTo(48.7, 9);
    expect(plain.offset).toEqual([-150, -150]);
    // Drop Shadow de fábrica: 212 x 58 inteiros, e o campo fica em (0, 0) depois de andar.
    const shadow = contentsMatch(docWith([field(true)]))!;
    expect([shadow.width, shadow.height, shadow.offset]).toEqual([212, 58, [-150, -150]]);
    // O campo à direita e abaixo de uma forma: a caixa é a união dos dois.
    const withShape = contentsMatch(rect(docWith([field(false)]), [100, 100, 200, 150]))!;
    expect([withShape.box.minX, withShape.box.minY, withShape.box.maxX]).toEqual([100, 100, 352]);
    expect(withShape.height).toBeCloseTo(98.7, 9);
  });
});

describe('janela sobre o documento, não sobre a vista', () => {
  const sessionOf = (steps: unknown[][]): SymbolSession => {
    const scene = buildSymbolScene(steps);
    const state: FramesStageState = { doc: scene.doc, selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null };
    return { root: scene.doc, levels: [], state, memory: new Map() };
  };

  it('openDocPropsDialog: com a seleção movida o Contents vale o documento inteiro (documentForSaveInSymbol), não o do quadro guardado', () => {
    const s = sessionOf([['rect', [100, 50, 300, 200], '#3366cc', null], ['selectrect', [90, 40, 310, 210]], ['move', 100, 0]]);
    // O documento guardado ainda tem a forma onde estava; a movida só entra ao soltar a seleção.
    expect(contentsMatch(s.state.doc)!.offset).toEqual([-100, -50]);
    const d = openDocPropsDialog(documentForSaveInSymbol(s), FACTORY);
    expect(d.contents).toMatchObject({ width: 200, height: 150, offset: [-200, -50] });
  });

  it('openDocPropsDialog: dentro de um símbolo o Contents é o da cena, não o do símbolo', () => {
    const s = sessionOf([['rect', [100, 50, 300, 200], '#3366cc', null], ['selectrect', [90, 40, 310, 210]], ['symbol', 'graphic', '', 'top left'], ['deselect'], ['rect', [400, 300, 450, 340], '#20a040', null]]);
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    // A vista é a Timeline do símbolo (200 x 150 de oval/retângulo); o documento é a cena com as duas formas.
    const view = openDocPropsDialog(entered.state.doc, FACTORY);
    const scene = openDocPropsDialog(documentForSaveInSymbol(entered), FACTORY);
    expect(scene.contents).toMatchObject({ width: 350, height: 290, offset: [-100, -50] });
    expect(view.contents).not.toEqual(scene.contents);
  });
});

describe('translateDocumentContent', () => {
  it('translateDocumentContent: escondida anda, Guide não, hints e instâncias andam, Library intacta, (0,0) devolve o mesmo objeto', () => {
    const scene = buildSymbolScene([['rect', [100, 50, 300, 200], '#3366cc', null], ['layer'], ['rect', [400, 300, 500, 350], '#20a040', null], ['hide', 0], ['layer'], ['rect', [10, 10, 60, 60], '#ff0000', null]]);
    const t = scene.doc.timelines[0]!;
    // Camadas (de cima para baixo): 0 vermelha (vira Guide), 1 verde escondida, 2 azul normal.
    const doc: Doc = { ...scene.doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, layerType: 'guide' as const } : l)) }] };
    expect(translateDocumentContent(doc, 0, 0)).toBe(doc);
    const moved = translateDocumentContent(doc, -99.5, -49.5);
    const first = (d: Doc, layer: number) => d.timelines[0]!.layers[layer]!.keyframes[0]!.shape.edges[0]!.seg.a;
    expect(first(moved, 1)).toEqual([400 - 99.5, 300 - 49.5]);
    expect(first(moved, 2)).toEqual([100 - 99.5, 50 - 49.5]);
    expect(first(moved, 0)).toEqual(first(doc, 0));
    // Não muta a entrada.
    deepFreeze(doc);
    expect(() => translateDocumentContent(doc, 5, 5)).not.toThrow();
  });

  it('translateDocumentContent: elementos, instâncias (matriz) e Library', () => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['all'], ['symbol', 'graphic', 'Symbol 1', 'top left'], ['rect', [200, 100, 260, 160], '#00ff00', null], ['selectrect', [190, 90, 270, 170]], ['group']]);
    const doc = scene.doc;
    const moved = translateDocumentContent(doc, 25, 15);
    expect(moved.library).toBe(doc.library);
    const els = doc.timelines[0]!.layers[0]!.keyframes[0]!.elements;
    const movedEls = moved.timelines[0]!.layers[0]!.keyframes[0]!.elements;
    expect(movedEls.length).toBe(els.length);
    const instance = els.findIndex((e) => e.instance);
    expect(instance).toBeGreaterThanOrEqual(0);
    expect(movedEls[instance]!.matrix!.tx).toBe((els[instance]!.matrix?.tx ?? 0) + 25);
    expect(movedEls[instance]!.matrix!.ty).toBe((els[instance]!.matrix?.ty ?? 0) + 15);
    expect(movedEls[instance]!.instance).toBe(els[instance]!.instance);
  });

  it('translateDocumentContent: os shape hints andam (start e end)', () => {
    const doc = rect(createDocument(), [100, 50, 300, 200]);
    const layer = doc.timelines[0]!.layers[0]!;
    const withHints: Doc = {
      ...doc,
      timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, tween: 'shape', hints: [{ start: [100, 50], end: [300, 200] }] }] }] }],
    };
    const moved = translateDocumentContent(withHints, -10, -5);
    expect(moved.timelines[0]!.layers[0]!.keyframes[0]!.hints).toEqual([{ start: [90, 45], end: [290, 195] }]);
  });
});

describe('applyDocumentProperties', () => {
  it('applyDocumentProperties: fundo opaco (alfa tirado), só o campo pedido muda', () => {
    const doc = createDocument();
    expect(applyDocumentProperties(doc, { backgroundColor: '#336699cc' }).backgroundColor).toBe('#336699');
    const same = applyDocumentProperties(doc, {});
    expect(same).toEqual(doc);
    const size = applyDocumentProperties(doc, { width: 300, height: 200 });
    expect([size.width, size.height, size.frameRate, size.backgroundColor]).toEqual([300, 200, 24, '#ffffff']);
    expect(applyDocumentProperties(doc, { frameRate: 12 }).frameRate).toBe(12);
    expect(applyDocumentProperties(doc, { rulerUnits: 'centimeters' }).rulerUnits).toBe('centimeters');
    expect('rulerUnits' in applyDocumentProperties({ ...doc, rulerUnits: 'points' }, { rulerUnits: 'pixels' })).toBe(false);
    expect(doc).toEqual(createDocument());
  });
  it('applyDocumentProperties: moveContent anda o conteúdo', () => {
    const doc = rect(createDocument(), [100, 50, 300, 200], black(1));
    const m = contentsMatch(doc)!;
    const next = applyDocumentProperties(doc, { width: m.width, height: m.height, moveContent: m.offset });
    expect(next.width).toBe(201);
    expect(contentsMatch(next)!.offset).toEqual([0, 0]);
  });
});

describe('janela', () => {
  it("openDocPropsDialog: '550 px', '400 px', Default marcado, Contents desabilitado sem conteúdo, fps '24', Pixels, fundo do documento", () => {
    const d = openDocPropsDialog(createDocument(), FACTORY);
    expect(d).toMatchObject({ widthText: '550 px', heightText: '400 px', match: 'default', contents: null, background: '#ffffff', fpsText: '24', fpsFallback: 24, unit: 'pixels' });
    const other = openDocPropsDialog({ ...createDocument(), width: 300, backgroundColor: '#336699', frameRate: 12.5, rulerUnits: 'points' }, FACTORY);
    expect(other).toMatchObject({ widthText: '300 pt', match: null, background: '#336699', fpsText: '12.5', fpsFallback: 12.5, unit: 'points' });
  });

  it('Match ao reabrir é calculado: Contents se o conteúdo já está na origem e o tamanho é o dele', () => {
    const doc = rect(createDocument(), [100, 50, 300, 200], black(1));
    expect(openDocPropsDialog(doc, FACTORY).match).toBe('default');
    expect(openDocPropsDialog(doc, FACTORY).contents).not.toBeNull();
    const m = contentsMatch(doc)!;
    const matched = applyDocumentProperties(doc, { width: m.width, height: m.height, moveContent: m.offset });
    expect(openDocPropsDialog(matched, FACTORY).match).toBe('contents');
    const resized = applyDocumentProperties(matched, { width: 300 });
    expect(openDocPropsDialog(resized, FACTORY).match).toBeNull();
  });

  it('Cancel: nenhuma função do modelo muda o documento (o documento só muda por applyDocumentProperties)', () => {
    const doc = deepFreeze(rect(createDocument(), [100, 50, 300, 200], black(1)));
    let d = openDocPropsDialog(doc, FACTORY);
    d = editDialogSize(d, 'width', '300');
    d = pickDialogMatch(d, 'contents', FACTORY);
    d = selectDialogUnit(d, 'inches');
    confirmDocProps(d);
    dialogDefaults(d);
    expect(doc.width).toBe(550);
    expect(doc.frameRate).toBe(24);
  });
});

describe('pickDialogMatch e editDialogSize', () => {
  const doc = rect(createDocument(), [100, 50, 300, 200], black(1));
  it('pickDialogMatch e editDialogSize: Default põe o padrão, Contents a caixa, Printer a área útil do Page Setup, digitar desmarca', () => {
    let d = openDocPropsDialog(doc, FACTORY);
    d = editDialogSize(d, 'width', '300');
    expect([d.widthText, d.match]).toEqual(['300', null]);
    const contents = pickDialogMatch(d, 'contents', FACTORY);
    expect([contents.widthText, contents.heightText, contents.match]).toEqual(['201 px', '151 px', 'contents']);
    const typed = editDialogSize(contents, 'height', '10');
    expect([typed.match, typed.widthText]).toEqual([null, '201 px']);
    const custom: DocumentDefaults = { ...FACTORY, width: 400, height: 300 };
    const def = pickDialogMatch(contents, 'default', custom);
    expect([def.widthText, def.heightText, def.match]).toEqual(['400 px', '300 px', 'default']);
    const printer = pickDialogMatch(d, 'printer', FACTORY);
    expect([printer.widthText, printer.heightText, printer.match]).toEqual(['559.3 px', '805.9 px', 'printer']);
    // Sem conteúdo o rádio Contents não faz nada.
    const empty = openDocPropsDialog(createDocument(), FACTORY);
    expect(pickDialogMatch(empty, 'contents', FACTORY)).toBe(empty);
    // Noutra unidade os campos levam o sufixo dela.
    const inches = pickDialogMatch(selectDialogUnit(d, 'inches'), 'contents', FACTORY);
    expect([inches.widthText, inches.heightText]).toEqual(['2.79 "', '2.1 "']);
  });
});

describe('confirmDocProps', () => {
  it('confirmDocProps leva o fundo escolhido na janela; Cancel não', () => {
    const doc = createDocument();
    let d = openDocPropsDialog(doc, FACTORY);
    d = { ...d, background: '#336699' };
    const r = confirmDocProps(d);
    expect(r).toEqual({ ok: true, change: { width: 550, height: 400, frameRate: 24, backgroundColor: '#336699', rulerUnits: 'pixels', embedFonts: false } });
    expect(doc.backgroundColor).toBe('#ffffff');
  });
  it('confirmDocProps grava rulerUnits; Pixels tira o campo; o OK grava o valor dos campos (550.05 × 400.3)', () => {
    let doc: Doc = createDocument();
    let d = selectDialogUnit(openDocPropsDialog(doc, FACTORY), 'inches');
    let r = confirmDocProps(d);
    expect(r.ok && r.change).toMatchObject({ width: 550.05, height: 400.3, rulerUnits: 'inches' });
    if (r.ok) doc = applyDocumentProperties(doc, r.change);
    expect(doc.rulerUnits).toBe('inches');
    d = selectDialogUnit(openDocPropsDialog(doc, FACTORY), 'pixels');
    r = confirmDocProps(d);
    expect(r.ok && r.change).toMatchObject({ rulerUnits: 'pixels' });
    if (r.ok) doc = applyDocumentProperties(doc, r.change);
    expect('rulerUnits' in doc).toBe(false);
  });
  it('confirmDocProps: o primeiro erro (largura, altura, fps) vira o aviso; a janela fica', () => {
    const d = openDocPropsDialog(createDocument(), FACTORY);
    const w = confirmDocProps({ ...editDialogSize(d, 'width', '0'), fpsText: '0' });
    expect(w).toMatchObject({ ok: false, alert: 'Type a number from 1.00 to 2880.00 px.' });
    expect(w.ok === false && w.dialog.widthText).toBe('0');
    const h = confirmDocProps({ ...editDialogSize(d, 'height', 'x'), fpsText: '0' });
    expect(h).toMatchObject({ ok: false, alert: 'This value is not a measurement.' });
    const f = confirmDocProps({ ...d, fpsText: '500', fpsFallback: 12 });
    expect(f).toMatchObject({ ok: false, alert: 'Type a number from 0.01 to 120.' });
    expect(f.ok === false && f.dialog.fpsText).toBe('12');
    const n = confirmDocProps({ ...d, fpsText: 'abc' });
    expect(n).toMatchObject({ ok: false, alert: 'Type a number.' });
    expect(n.ok === false && n.dialog.fpsText).toBe('abc');
  });
  it('confirmDocProps com Contents marcado leva moveContent; sem mudança de tamanho também grava', () => {
    const doc = rect(createDocument(), [100, 50, 300, 200], black(1));
    const d = pickDialogMatch(openDocPropsDialog(doc, FACTORY), 'contents', FACTORY);
    const r = confirmDocProps(d);
    expect(r.ok && r.change).toMatchObject({ width: 201, height: 151, moveContent: [-99.5, -49.5] });
    // Contents digitado por cima: não anda.
    const typed = confirmDocProps(editDialogSize(d, 'width', '300'));
    expect(typed.ok && 'moveContent' in typed.change).toBe(false);
    // Conteúdo que já começa em (0,0): nada a andar.
    const origin = rect(createDocument(), [0, 0, 200, 150]);
    const o = confirmDocProps(pickDialogMatch(openDocPropsDialog(origin, FACTORY), 'contents', FACTORY));
    expect(o.ok && 'moveContent' in o.change).toBe(false);
  });
});

describe('dialogDefaults', () => {
  it('dialogDefaults: valores da janela como padrão (mesma validação do OK)', () => {
    const d = { ...selectDialogUnit(openDocPropsDialog(createDocument(), FACTORY), 'points'), fpsText: '30', background: '#ff0000' };
    expect(dialogDefaults(editDialogSize(editDialogSize(d, 'width', '400'), 'height', '300'))).toEqual({
      ok: true,
      defaults: { width: 400, height: 300, frameRate: 30, backgroundColor: '#ff0000', rulerUnits: 'points', embedFonts: false },
    });
    expect(dialogDefaults(editDialogSize(d, 'width', '0'))).toMatchObject({ ok: false, alert: 'Type a number from 1.00 to 2880.00 pt.' });
  });
});

describe('scrollAfterResize', () => {
  it('scrollAfterResize: canto parado; preso à faixa nova quando o palco encolhe', () => {
    // Palco maior ou igual: a rolagem fica.
    expect(scrollAfterResize(354, 1283, 800, 1)).toBe(354);
    // Palco menor com a rolagem além da faixa nova: prende em [0, palco + 2·margem − vista].
    expect(scrollAfterResize(900, 1283, 300, 1)).toBe(clampScroll(900, 1283, 300, 1));
    expect(scrollAfterResize(900, 1283, 300, 1)).toBe(457);
    expect(scrollAfterResize(-5, 1283, 300, 1)).toBe(0);
  });
});

describe('não muta as entradas (deep-freeze)', () => {
  it('não muta as entradas (deep-freeze)', () => {
    const doc = deepFreeze(rect(createDocument(), [100, 50, 300, 200], black(1)));
    const defaults = deepFreeze({ ...FACTORY });
    const d = deepFreeze(openDocPropsDialog(doc, defaults));
    expect(() => {
      contentsMatch(doc);
      translateDocumentContent(doc, 1, 2);
      applyDocumentProperties(doc, { width: 300, moveContent: [1, 2], rulerUnits: 'inches', backgroundColor: '#123456aa' });
      selectDialogUnit(d, 'centimeters');
      pickDialogMatch(d, 'contents', defaults);
      pickDialogMatch(d, 'default', defaults);
      editDialogSize(d, 'width', '3');
      confirmDocProps(d);
      confirmDocProps({ ...d, fpsText: 'abc' });
      dialogDefaults(d);
    }).not.toThrow();
  });
});

describe('Match Printer', () => {
  it('pickDialogMatch Printer: área útil do Page Setup do documento, confirmDocProps sem moveContent; ao reabrir nenhum rádio Printer', () => {
    const doc = rect(createDocument(), [100, 50, 300, 200], black(1));
    const letterLand = setPageSetup(doc, { ...FACTORY_PAGE_SETUP, paper: 'Letter', orientation: 'landscape' });
    const d = pickDialogMatch(openDocPropsDialog(letterLand, FACTORY_DOCUMENT_DEFAULTS), 'printer', FACTORY_DOCUMENT_DEFAULTS);
    expect([d.widthText, d.heightText, d.match]).toEqual(['756 px', '576 px', 'printer']);
    const r = confirmDocProps(d);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.change.width).toBe(756);
      expect(r.change.height).toBe(576);
      expect('moveContent' in r.change).toBe(false);
      const applied = applyDocumentProperties(letterLand, r.change);
      const reopened = openDocPropsDialog(applied, FACTORY_DOCUMENT_DEFAULTS);
      expect(reopened.match).not.toBe('printer');
    }
  });
});

describe('Embed fonts na janela', () => {
  it('Embed fonts no OK põe e tira doc.embedFonts', () => {
    const doc = createDocument();
    const d = setDialogEmbedFonts(openDocPropsDialog(doc, FACTORY), true);
    expect(d.embedFonts).toBe(true);
    const r = confirmDocProps(d);
    if (!r.ok) throw new Error('OK');
    expect(r.change.embedFonts).toBe(true);
    const on = applyDocumentProperties(doc, r.change);
    expect(on.embedFonts).toBe(true);
    expect(doc.embedFonts).toBeUndefined();
    // A janela de um documento com a caixa ligada abre marcada; desmarcar tira o campo (nunca false explícito).
    const reopened = openDocPropsDialog(on, FACTORY);
    expect(reopened.embedFonts).toBe(true);
    const off = confirmDocProps(setDialogEmbedFonts(reopened, false));
    if (!off.ok) throw new Error('OK');
    expect('embedFonts' in applyDocumentProperties(on, off.change)).toBe(false);
    expect(DOC_PROPS_CONTROLS.map((c) => c.id).slice(8, 11)).toEqual(['rulerUnits', 'embedFonts', 'makeDefault']);
  });

  it('Make Default leva a caixa', () => {
    const d = setDialogEmbedFonts(openDocPropsDialog(createDocument(), FACTORY), true);
    const r = dialogDefaults(d);
    expect(r.ok && r.defaults.embedFonts).toBe(true);
    expect(createDocument('n.nfl', { ...FACTORY, embedFonts: true }).embedFonts).toBe(true);
    expect('embedFonts' in createDocument('n.nfl', FACTORY)).toBe(false);
  });
});
