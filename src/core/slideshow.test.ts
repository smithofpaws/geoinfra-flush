// As paradas e as telas mostradas de uma apresentação, o quadro de cada tela num tique e o que a página não faz.
import { describe, expect, it } from 'vitest';
import { deepFreeze } from './deepFreeze';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, type Doc, type Screen } from './document';
import { exportFrameOf, exportSource } from './exportImage';
import { key, layer, rect, textElement, timeline } from './htmlCanvas/htmlScenario';
import { newPresentation } from './screenEdit';
import { screenChain, screenMatrix } from './screenTree';
import { screensDocument } from './screensScenario';
import { htmlCanvasExportable, exportImageSource, slideExportFrame, slideFrameOf, slideShowNotes, slideSource, slideShowPlan, slideStopFrom, slideTextBoxes, slideViewFrame, testMovieKind } from './slideshow';
import { sampleField } from './text/fixtures';

const retype = (doc: Doc, f: (s: Screen) => Screen): Doc => ({ ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map(f) } });
const names = (doc: Doc, indexes: readonly number[]): string[] => indexes.map((i) => doc.screens!.screens[i]!.name);
const stopNames = (doc: Doc): string[] => names(doc, slideShowPlan(doc)!.stops);
const shownNames = (doc: Doc): string[][] => slideShowPlan(doc)!.shown.map((s) => names(doc, s));
const untyped = (name: string) => (s: Screen): Screen => (s.name === name ? { ...s, screenType: undefined, className: undefined } : s);

describe('o Test Movie e o começo da apresentação', () => {
  it('o Test Movie toca a apresentação pela página, o documento comum pelo SWF e o formulário não toca', () => {
    expect(testMovieKind(createDocument('comum'))).toBe('swf');
    expect(testMovieKind(screensDocument())).toBe('slides');
    expect(testMovieKind(retype(screensDocument(), (x) => (x.parent === null ? { ...x, screenType: 'Form', className: 'mx.screens.Form' } : x)))).toBeNull();
  });

  /** O nome da parada em que o começo cai a partir da tela `name`. */
  const startFrom = (doc: Doc, name: string | null): string => {
    const plan = slideShowPlan(doc)!;
    const id = name === null ? null : plan.screens.find((x) => x.name === name)!.id;
    return plan.screens[plan.stops[slideStopFrom(plan, id)]!]!.name;
  };

  it('o começo pela tela atual: a própria parada, a primeira folha de uma mãe, a primeira parada pela raiz, a seguinte depois de uma tela sem tipo, a última sem parada depois', () => {
    // presentation > slide1, slide2 > (slide2a > slide2a1, slide2b), tela_ação; paradas: slide1, slide2a1, slide2b, tela_ação.
    const doc = screensDocument();
    expect(startFrom(doc, 'slide2b')).toBe('slide2b');
    expect(startFrom(doc, 'slide1')).toBe('slide1');
    expect(startFrom(doc, 'tela_ação')).toBe('tela_ação');
    // A mãe começa pela primeira folha Slide dela, a raiz pela primeira parada.
    expect(startFrom(doc, 'slide2')).toBe('slide2a1');
    expect(startFrom(doc, 'slide2a')).toBe('slide2a1');
    expect(startFrom(doc, 'presentation')).toBe('slide1');
    // Sem tipo (a tela deixa de ser Slide): a parada seguinte na pré-ordem; sem parada depois, a última.
    const untypedB = retype(doc, untyped('slide2b'));
    expect(slideShowPlan(untypedB)!.stops.map((i) => untypedB.screens!.screens[i]!.name)).toEqual(['slide1', 'slide2a1', 'tela_ação']);
    expect(startFrom(untypedB, 'slide2b')).toBe('tela_ação');
    const untypedLast = retype(doc, untyped('tela_ação'));
    expect(startFrom(untypedLast, 'tela_ação')).toBe('slide2b');
    // Sem id ou com um id que não existe: a primeira parada.
    const plan = slideShowPlan(doc)!;
    expect(slideStopFrom(plan, null)).toBe(0);
    expect(slideStopFrom(plan, 'nao-existe')).toBe(0);
  });

  it('só a raiz: o começo é a raiz', () => {
    const root: Screen = { id: 'screen-1', name: 'presentation', parent: null, screenType: 'Slide', className: 'mx.screens.Slide', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, params: [] };
    const only: Doc = { ...createDocument('so-raiz'), screens: { sceneName: 'Scene 1', screens: [root] } };
    const plan = slideShowPlan(only)!;
    expect(slideStopFrom(plan, 'screen-1')).toBe(0);
    expect(slideStopFrom(plan, null)).toBe(0);
  });

  it('não muta o plano nem o documento', () => {
    const doc = screensDocument();
    deepFreeze(doc);
    const plan = slideShowPlan(doc)!;
    slideStopFrom(plan, 'screen-3');
    testMovieKind(doc);
    expect(slideShowPlan(doc)).toBe(plan);
  });
});

describe('as paradas da apresentação', () => {
  it('só as folhas Slide são paradas, na pré-ordem', () => {
    // presentation > slide1, slide2 > (slide2a > slide2a1, slide2b), tela_ação: as mães slide2 e slide2a não são paradas.
    expect(stopNames(screensDocument())).toEqual(['slide1', 'slide2a1', 'slide2b', 'tela_ação']);
  });

  it('só a raiz: a raiz é a parada', () => {
    const doc = createDocument('so-raiz');
    const root: Screen = { id: 'screen-1', name: 'presentation', parent: null, screenType: 'Slide', className: 'mx.screens.Slide', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, params: [] };
    const only: Doc = { ...doc, screens: { sceneName: 'Scene 1', screens: [root] } };
    const plan = slideShowPlan(only)!;
    expect(plan.stops).toEqual([0]);
    expect(plan.shown).toEqual([[0]]);
  });

  it('as mães e a raiz aparecem por baixo da parada', () => {
    const shown = shownNames(screensDocument());
    expect(shown[1]).toEqual(['presentation', 'slide2', 'slide2a', 'slide2a1']);
    expect(shown[2]).toEqual(['presentation', 'slide2', 'slide2b']);
  });

  it('as outras telas Slide ficam escondidas', () => {
    const shown = shownNames(screensDocument());
    expect(shown[0]).toEqual(['presentation', 'slide1']);
    // No tela_ação o slide2 inteiro some; no slide2b somem o slide2a e o slide2a1.
    expect(shown[3]).toEqual(['presentation', 'tela_ação']);
    expect(shown[2]).not.toContain('slide2a');
    expect(shown[2]).not.toContain('slide2a1');
  });

  it('tela sem tipo aparece em toda parada', () => {
    const doc = ['slide2', 'slide2a', 'slide2a1', 'slide2b', 'tela_ação'].reduce((d, n) => retype(d, untyped(n)), screensDocument());
    // Só a raiz e o slide1 têm tipo: a parada é o slide1 (o slide2 sem tipo não conta como Slide filha da raiz).
    expect(stopNames(doc)).toEqual(['slide1']);
    expect(shownNames(doc)[0]).toEqual(['presentation', 'slide1', 'slide2', 'slide2a', 'slide2a1', 'slide2b', 'tela_ação']);
  });

  it('slide vazio mostra só as mães', () => {
    const doc = screensDocument();
    const plan = slideShowPlan(doc)!;
    const stop = plan.stops.findIndex((i) => plan.screens[i]!.name === 'slide2b');
    const frame = slideExportFrame(doc, plan, stop, 0);
    expect(frame.screens).toHaveLength(3);
    const own = frame.screens[2]!.frame;
    expect(own.layers.every((l) => l === null || ('shape' in l && l.shape.edges.length + l.elements.length === 0))).toBe(true);
    // Cada uma das mães desenha o que tem.
    expect(frame.screens[0]!.frame.layers.some((l) => l !== null)).toBe(true);
    expect(frame.screens[1]!.frame.layers.some((l) => l !== null)).toBe(true);
  });

  it('formulário não tem apresentação', () => {
    const doc = retype(screensDocument(), (s) => (s.parent === null ? { ...s, screenType: 'Form', className: 'mx.screens.Form' } : s));
    expect(slideShowPlan(doc)).toBeNull();
    expect(htmlCanvasExportable(doc)).toBe(false);
    expect(slideShowNotes(doc)).toEqual({ scripts: 0, params: 0 });
  });

  it('sem telas não há apresentação e o documento comum é exportável', () => {
    const doc = createDocument('comum');
    expect(slideShowPlan(doc)).toBeNull();
    expect(htmlCanvasExportable(doc)).toBe(true);
  });

  it('a apresentação nova tem uma parada, o slide1', () => {
    const doc = newPresentation('nova', FACTORY_DOCUMENT_DEFAULTS);
    expect(stopNames(doc)).toEqual(['slide1']);
    expect(shownNames(doc)).toEqual([['presentation', 'slide1']]);
    expect(htmlCanvasExportable(doc)).toBe(true);
  });

  it('o parâmetro visible "false" esconde a tela e as filhas dela', () => {
    const doc = retype(screensDocument(), (s) => (s.name === 'slide2' ? { ...s, params: [...s.params, { name: 'visible', valueType: 'Boolean', value: 'false' }] } : s));
    expect(shownNames(doc)[1]).toEqual(['presentation']);
    expect(shownNames(doc)[3]).toEqual(['presentation', 'tela_ação']);
  });

  it('a mesma apresentação dá o mesmo plano (memo) e não é mutada', () => {
    const doc = screensDocument();
    deepFreeze(doc);
    expect(slideShowPlan(doc)).toBe(slideShowPlan(doc));
    expect(() => slideExportFrame(doc, slideShowPlan(doc)!, 1, 5)).not.toThrow();
  });
});

describe('o quadro de cada tela num tique', () => {
  const animated = (): Doc => {
    const slide1 = timeline('slide1', layer(1, [key(0, 1, rect(0, 0, 10, 10, '#ff0000')), key(1, 1, rect(20, 0, 30, 10, '#00ff00')), key(2, 1, rect(40, 0, 50, 10, '#0000ff'))]));
    const doc = screensDocument();
    return retype(doc, (s) => (s.name === 'slide1' ? { ...s, timeline: slide1 } : s));
  };

  it('cada tela toca a própria timeline em loop desde o tique 0', () => {
    const doc = animated();
    const plan = slideShowPlan(doc)!;
    const slide1 = doc.screens!.screens.find((s) => s.name === 'slide1')!.timeline!;
    for (const tick of [0, 1, 2, 3, 4, 5, 6]) {
      const own = slideExportFrame(doc, plan, 0, tick).screens[1]!.frame;
      const expected = exportFrameOf({ timeline: slide1, frame: tick % 3, library: [], width: doc.width, height: doc.height, background: doc.backgroundColor });
      // Os mesmos objetos de conteúdo que o pintor de exportação recebe para aquele quadro.
      expect(own.layers.length, `tick ${tick}`).toBe(expected.layers.length);
      expected.layers.forEach((l, i) => expect(own.layers[i], `tick ${tick}, linha ${i}`).toBe(l));
    }
  });

  it('a translação é a composta da tela e a cadeia é a do documento', () => {
    const doc = screensDocument();
    const plan = slideShowPlan(doc)!;
    const stop = plan.stops.findIndex((i) => plan.screens[i]!.name === 'slide2a1');
    const frame = slideExportFrame(doc, plan, stop, 0);
    expect(frame.screens.map((s) => [s.matrix.tx, s.matrix.ty])).toEqual([[275, 180], [225, 165], [215, 165], [175, 175]]);
    frame.screens.forEach((s, k) => {
      const screen = plan.screens[plan.shown[stop]![k]!]!;
      expect(s.matrix).toMatchObject({ a: 1, b: 0, c: 0, d: 1, tx: screenMatrix(doc, screen.id).tx, ty: screenMatrix(doc, screen.id).ty });
      expect(s.frame.screens).toEqual(screenChain(doc, screen.id));
    });
    expect(frame.screens[3]!.frame.screens).toEqual({ x: [275, -50, -10, -40], y: [180, -15, 0, 10] });
  });

  it('uma parada que não existe lança', () => {
    const doc = screensDocument();
    const plan = slideShowPlan(doc)!;
    expect(() => slideExportFrame(doc, plan, 9, 0)).toThrow(RangeError);
    expect(() => slideExportFrame(doc, plan, -1, 0)).toThrow(RangeError);
    expect(() => slideTextBoxes(doc, plan, 9)).toThrow(RangeError);
  });
});

describe('as caixas de texto e o que a página não faz', () => {
  it('as caixas dos campos das telas da parada, no palco', () => {
    const field = sampleField({ textType: 'dynamic' });
    const slide1 = timeline('slide1', layer(1, [key(0, 1, undefined, [textElement(field)])]));
    const doc = retype(screensDocument(), (s) => (s.name === 'slide1' ? { ...s, timeline: slide1 } : s));
    const plan = slideShowPlan(doc)!;
    const boxes = slideTextBoxes(doc, plan, 0);
    expect(boxes).toHaveLength(1);
    // slide1 fica em (250, 220) no palco: a caixa do campo parte da translação da tela.
    expect(boxes[0]!.minX).toBeGreaterThanOrEqual(250 - 10);
    expect(boxes[0]!.minY).toBeGreaterThanOrEqual(220 - 10);
    // A parada seguinte não mostra o slide1.
    expect(slideTextBoxes(doc, plan, 1)).toEqual([]);
  });

  it('a apresentação de fábrica não tem script nem parâmetro fora dos de fábrica', () => {
    expect(slideShowNotes(screensDocument())).toEqual({ scripts: 0, params: 0 });
  });

  it('script de tela e parâmetros fora da fábrica contam telas, uma vez cada', () => {
    const set = (name: string, value: string | readonly string[], listIndex?: number) => (s: Screen): Screen => ({
      ...s,
      params: s.params.map((p) => (p.name === name ? { ...p, value, ...(listIndex === undefined ? {} : { listIndex }) } : p)),
    });
    let doc = retype(screensDocument(), (s) => (s.name === 'slide1' ? { ...s, script: 'stop();' } : s));
    doc = retype(doc, (s) => (s.name === 'slide2' ? set('autoKeyNav', ['true', 'false', 'inherit'], 1)(s) : s));
    doc = retype(doc, (s) => (s.name === 'slide2a' ? set('overlayChildren', 'true')(set('playHidden', 'false')(s)) : s));
    // autoKeyNav "true" age como inherit: não conta.
    doc = retype(doc, (s) => (s.name === 'slide2b' ? set('autoKeyNav', ['true', 'false', 'inherit'], 0)(s) : s));
    // Script só com espaço não faz nada.
    doc = retype(doc, (s) => (s.name === 'tela_ação' ? { ...s, script: '  \n' } : s));
    expect(slideShowNotes(doc)).toEqual({ scripts: 1, params: 2 });
  });
});

describe('o quadro de um slide qualquer', () => {
  it('numa parada o quadro é o da página; numa mãe e na raiz são elas, as mães e as telas sem tipo', () => {
    const doc = screensDocument();
    const plan = slideShowPlan(doc)!;
    const id = (name: string) => plan.screens.find((s) => s.name === name)!.id;
    expect(slideViewFrame(doc, plan, id('slide2a1'), 0)).toEqual(slideExportFrame(doc, plan, 1, 0));
    expect(slideViewFrame(doc, plan, id('slide2a'), 0)!.screens).toHaveLength(3);
    expect(slideViewFrame(doc, plan, id('presentation'), 0)!.screens).toHaveLength(1);
    expect(slideViewFrame(doc, plan, 'nope', 0)).toBeNull();
  });
});

describe('o slide como fonte do Export Image', () => {
  const idOf = (doc: Doc, name: string): string => doc.screens!.screens.find((x) => x.name === name)!.id;
  const partNames = (doc: Doc, name: string): string[] => {
    const source = slideSource(doc, idOf(doc, name), 0)!;
    return source.slide!.map((p) => doc.screens!.screens.find((x) => screenMatrix(doc, x.id).tx === p.matrix.tx && screenMatrix(doc, x.id).ty === p.matrix.ty)!.name);
  };

  it('a fonte de um slide leva a raiz, as mães e ele, de baixo para cima, no lugar e no quadro da página', () => {
    const doc = screensDocument();
    deepFreeze(doc);
    const plan = slideShowPlan(doc)!;
    for (const screen of plan.screens) {
      for (let tick = 0; tick <= 3; tick++) {
        const source = slideSource(doc, screen.id, tick)!;
        expect(slideFrameOf(source.slide!)).toEqual(slideViewFrame(doc, plan, screen.id, tick));
        expect(source).toMatchObject({ width: 550, height: 400, background: doc.backgroundColor });
        for (const part of source.slide!) {
          // Uma Library só para todas as partes, e as timelines são as do documento (o clone do Worker não as leva duas vezes).
          expect(part.source.library).toBe(source.library);
          expect(part.source.slide).toBeUndefined();
          expect([...doc.timelines, ...doc.screens!.screens.map((s) => s.timeline)]).toContain(part.source.timeline);
        }
      }
    }
    expect(partNames(doc, 'slide2a1')).toEqual(['presentation', 'slide2', 'slide2a', 'slide2a1']);
    expect(slideSource(doc, 'nao-existe', 0)).toBeNull();
    expect(slideSource(createDocument('comum'), 'screen-1', 0)).toBeNull();
  });

  it('o Export Image pega o slide atual, o símbolo em edição ou a cena', () => {
    const doc = screensDocument(2);
    expect(exportImageSource(doc, null, 0)).toEqual(slideSource(doc, idOf(doc, 'slide1'), 0));
    const sym = { id: 'sym-1', name: 'sym', symbolType: 'graphic' as const, timeline: timeline('sym', layer(1, [key(0, 1, rect(0, 0, 10, 10))])) };
    const withSymbol: Doc = { ...doc, library: [sym] };
    expect(exportImageSource(withSymbol, 'sym-1', 0)).toEqual(exportSource(withSymbol, 'sym-1', 0));
    expect(exportImageSource(withSymbol, 'sym-1', 0).slide).toBeUndefined();
    // Um símbolo que não existe conta como nenhum.
    expect(exportImageSource(doc, 'sumiu', 0).slide).toHaveLength(2);
    const plain = createDocument('comum');
    expect(exportImageSource(plain, null, 3)).toEqual(exportSource(plain, null, 3));
    const form = retype(doc, (x) => (x.parent === null ? { ...x, screenType: 'Form' } : x));
    expect(exportImageSource(form, null, 0)).toEqual(exportSource(form, null, 0));
  });

  it('a fonte de um slide só com a raiz, vazio, na raiz, numa tela sem tipo e com visible falso', () => {
    const root: Screen = { id: 'screen-1', name: 'presentation', parent: null, screenType: 'Slide', className: 'mx.screens.Slide', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, params: [] };
    const only: Doc = { ...createDocument('so-raiz'), screens: { sceneName: 'Scene 1', screens: [root] } };
    expect(slideSource(only, 'screen-1', 0)!.slide).toHaveLength(1);
    const doc = screensDocument();
    // Vazio: as mães continuam.
    expect(partNames(doc, 'slide2b')).toEqual(['presentation', 'slide2', 'slide2b']);
    // A raiz atual não leva nenhuma filha Slide.
    expect(partNames(doc, 'presentation')).toEqual(['presentation']);
    const free = retype(doc, untyped('tela_ação'));
    expect(partNames(free, 'presentation')).toEqual(['presentation', 'tela_ação']);
    expect(partNames(free, 'slide1')).toEqual(['presentation', 'slide1', 'tela_ação']);
    // Escondida: ela e as de dentro saem, também quando é a atual.
    const hidden = retype(doc, (x) => (x.name === 'slide2' ? { ...x, params: [{ name: 'visible', valueType: 'Boolean', value: 'false' }] } : x));
    expect(partNames(hidden, 'slide2a1')).toEqual(['presentation']);
  });
});

describe('Hide Screen', () => {
  it('a marca Hide Screen não muda paradas, página, som nem imagem do slide', () => {
    const doc = screensDocument();
    const off = retype(doc, (s) => ({ ...s, hidden: false }));
    const plan = slideShowPlan(doc)!;
    const unmarked = slideShowPlan(off)!;
    expect([unmarked.stops, unmarked.shown]).toEqual([plan.stops, plan.shown]);
    plan.stops.forEach((_, stop) => {
      expect(slideExportFrame(off, slideShowPlan(off)!, stop, 0)).toEqual(slideExportFrame(doc, plan, stop, 0));
      expect(slideTextBoxes(off, plan, stop)).toEqual(slideTextBoxes(doc, plan, stop));
    });
    expect(exportImageSource(off, null, 0)).toEqual(exportImageSource(doc, null, 0));
  });
});
