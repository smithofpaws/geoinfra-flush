// A exportação do Export HTML Canvas: o Output (tamanho, quadros guardados e o que foi aproximado), as fontes só das faces usadas e os passos com gate.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDocument, FACTORY_FRAME_SOUND, type BitmapItem, type Doc, type SoundItem } from '../document';
import type { FontPayload } from '../exportJob';
import { resolveInstances } from '../symbol';
import { emptyShape, rectangleShape } from '../shape';
import { buildTrueType } from '../text/fontBuilder';
import { sampleField, sampleRun, textElement } from '../text/fixtures';
import { layoutText } from '../text/layout';
import { parseFontFile, readFontFaces, type FontFaceInfo, type FontFile } from '../text/sfnt';
import type { FontEnvironment } from '../text/fonts';
import { embeddedFaceInfo, withEmbeddedFonts, type EmbeddedFont } from '../text/embeddedFonts';
import { buildHtmlMovie } from './build';
import { exportHtml, formatByteSize, HTML_APPROXIMATION_TEXT, HTML_PROGRESS_TITLE, htmlFontsOf, htmlOutputLines, htmlStepsTotal, htmlTestMovieLines, testMovieHtmlOptions, type HtmlExportDeps } from './exportHtml';
import { at, clipDocument, documentOf, instance, key, layer, nestedDocument, rect, slidesDocument, stillDocument, symbol, textDocument, timeline, tweenDocument } from './htmlScenario';
import { htmlFontPayload } from './pageFonts';
import { fromDataUri } from './dataUri';

const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
const NO_PAYLOAD: FontPayload = { catalog: [], mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [] };

const deps = (over: Partial<HtmlExportDeps> = {}): HtmlExportDeps => ({
  fonts: NO_FONTS,
  payload: NO_PAYLOAD,
  bitmap: async () => ({ mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) }),
  player: '/* player */',
  gate: () => 'go',
  progress: () => undefined,
  ...over,
});

/** Um documento que dispara as quatro aproximações: Input, link, Track as Menu Item e tween dentro de símbolo. */
function approximated(): Doc {
  const input = sampleField({ textType: 'input' });
  const link = sampleField({ runs: [sampleRun({ characters: 'link', url: 'https://example.com/' })] });
  const button = symbol('btn-m', 'button', layer(1, [key(0, 4, rect(0, 0, 9, 9))]));
  const tweened = symbol('mc-t', 'movieClip', layer(1, [key(0, 5, rect(0, 0, 9, 9), [], { tween: 'classic' }), key(5, 1, rect(0, 0, 9, 9))]));
  return documentOf(
    [
      timeline(
        'Scene 1',
        layer(1, [key(0, 3, emptyShape(), [textElement(input), textElement(link)])]),
        layer(2, [key(0, 3, emptyShape(), [instance('btn-m', 'button', at(0), { tracking: 'menuItem' }), instance('mc-t', 'movieClip', at(40))])]),
      ),
    ],
    [button, tweened],
  );
}

describe('exportHtml', () => {
  it('Output: tamanho, quadros guardados e o que foi aproximado (Input, link, menu item, tween dentro)', async () => {
    const doc = approximated();
    const before = JSON.stringify(doc);
    const progress: [number, number][] = [];
    const { bytes, report } = await exportHtml(doc, { title: 'Aula 1', fitToWindow: true, slideNumber: false, includeSound: true }, deps({ progress: (d, t) => progress.push([d, t]) }));
    expect(JSON.stringify(doc)).toBe(before);
    const text = new TextDecoder().decode(bytes!);
    expect(text.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(text).toContain('<title>Aula 1</title>');
    expect(text).toContain('/* player */');
    expect(report.bytes.total).toBe(bytes!.length);
    expect(report.bytes.player).toBe('/* player */'.length);
    expect(report.bytes.bitmaps + report.bytes.fonts + report.bytes.movie + report.bytes.player).toBe(bytes!.length);
    expect(report.approximations).toEqual({ inputText: 1, textLink: 1, menuItem: 1, innerTween: 1 });
    // O progresso anda e termina no total dos passos.
    const total = htmlStepsTotal(doc);
    expect(progress.at(-1)).toEqual([total, total]);
    expect(progress.every(([d, t], i) => t === total && d >= (progress[i - 1]?.[0] ?? 0))).toBe(true);
    expect(HTML_PROGRESS_TITLE).toBe('Exporting HTML Canvas');
    // As linhas do Output.
    const lines = htmlOutputLines('Aula.html', report);
    expect(lines).toHaveLength(2 + 4);
    expect(lines[0]).toBe(`Aula.html: written, ${formatByteSize(report.bytes.total)} (movie ${formatByteSize(report.bytes.movie)}, bitmaps 0 bytes, fonts 0 bytes, player ${formatByteSize(report.bytes.player)}).`);
    expect(report).toMatchObject({ storedFrames: 1, movieFrames: 3, symbolFrames: 10, paths: 2, paints: 1 });
    expect(lines[1]).toBe('Aula.html: 1 frame stored for 3 frames in 1 scene; 10 symbol frames, 2 paths, 1 paint.');
    expect(lines.slice(2)).toEqual([
      'Aula.html: 1 Input text field is drawn as static text.',
      'Aula.html: 1 text field has a link that does not open.',
      'Aula.html: 1 button tracked as menu item behaves as a button.',
      'Aula.html: 1 symbol with tweens inside shows its keyframes, as on the stage.',
    ]);
    // Plural das aproximações, e documento sem nenhuma só tem as duas linhas.
    expect(HTML_APPROXIMATION_TEXT.inputText(2)).toBe('2 Input text fields are drawn as static text.');
    expect(HTML_APPROXIMATION_TEXT.textLink(3)).toBe('3 text fields have links that do not open.');
    expect(HTML_APPROXIMATION_TEXT.menuItem(2)).toBe('2 buttons tracked as menu item behave as buttons.');
    expect(HTML_APPROXIMATION_TEXT.innerTween(2)).toBe('2 symbols with tweens inside show their keyframes, as on the stage.');
    const plain = await exportHtml(stillDocument(1), { title: 't', fitToWindow: false, slideNumber: false, includeSound: true }, deps());
    expect(htmlOutputLines('a.html', plain.report)).toHaveLength(2);
    expect(htmlOutputLines('a.html', plain.report)[1]).toBe('a.html: 1 frame stored for 1 frame in 1 scene; 0 symbol frames, 1 path, 2 paints.');
    // O tamanho em texto.
    expect([0, 1, 512, 1023, 1024, 12595, 1048576, 3565158].map(formatByteSize)).toEqual(['0 bytes', '1 byte', '512 bytes', '1023 bytes', '1.0 KB', '12.3 KB', '1.0 MB', '3.4 MB']);
  });

  it('passos: o gate manda parar antes de um passo e não sai arquivo; os bitmaps usados entram uma vez cada', async () => {
    const doc = clipDocument(4);
    let calls = 0;
    const stopped = await exportHtml(doc, { title: 't', fitToWindow: true, slideNumber: false, includeSound: true }, deps({ gate: () => (++calls > 3 ? 'stop' : 'go') }));
    expect(stopped.bytes).toBeNull();
    // Um bitmap usado duas vezes é pedido uma vez; o que a mídia diz (tamanho e Allow smoothing) vai nos dados.
    const item: BitmapItem = { kind: 'bitmap', id: 'media-1', name: 'b', width: 4, height: 3, compression: 'lossless', smoothing: true, data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(0) } };
    const bitmapElement = (x: number) => ({ kind: 'group' as const, shape: emptyShape(), elements: [], bitmap: { mediaId: 'media-1', width: 4, height: 3 }, matrix: { a: 1, b: 0, c: 0, d: 1, tx: x, ty: 0 } });
    const base = createDocument('t');
    const withMedia: Doc = resolveInstances({ ...base, media: [item], timelines: [timeline('Scene 1', layer(1, [key(0, 2, emptyShape(), [bitmapElement(0), bitmapElement(20)])]))] });
    let asked = 0;
    const out = await exportHtml(withMedia, { title: 't', fitToWindow: true, slideNumber: false, includeSound: true }, deps({ bitmap: async () => (asked++, { mime: 'image/jpeg', bytes: new Uint8Array([9, 9]) }) }));
    expect(asked).toBe(1);
    const data = JSON.parse(/<script type="application\/json" id="nf-movie">([\s\S]*?)<\/script>/.exec(new TextDecoder().decode(out.bytes!))![1]!);
    expect(data.bitmaps).toEqual([{ id: 'media-1', w: 4, h: 3, smooth: true, uri: 'data:image/jpeg;base64,CQk=' }]);
    expect(fromDataUri(data.bitmaps[0].uri)).toEqual({ mime: 'image/jpeg', bytes: new Uint8Array([9, 9]) });
    expect(out.report.bytes.bitmaps).toBe('data:image/jpeg;base64,CQk='.length);
    expect(htmlStepsTotal(withMedia)).toBe(2 + 1 + 1);
    // Os dados da página são os do build (mais os bitmaps, as fontes e o Fit).
    expect(data.scenes).toEqual(JSON.parse(JSON.stringify(buildHtmlMovie(withMedia).movie.scenes)));
    expect(data.fit).toBe(true);
    // O documento de um movie só (sem media) não tem bitmap algum.
    expect(createDocument().media).toBeUndefined();
  });
});

describe('fontes', () => {
  const arialR = buildTrueType({ family: 'Arial', style: 'Regular', postScript: 'ArialMT', selection: 0 });
  const arialB = buildTrueType({ family: 'Arial', style: 'Bold', postScript: 'Arial-BoldMT', selection: 32 });
  const georgia = buildTrueType({ family: 'Georgia', style: 'Regular', postScript: 'Georgia', selection: 0 });
  const infoOf = (bytes: Uint8Array, file: string): FontFaceInfo[] => readFontFaces((o, l) => bytes.subarray(o, o + l), bytes.length, file);
  const system = (list: readonly [Uint8Array, string][]): { env: FontEnvironment; payload: FontPayload } => {
    const files = new Map<string, FontFile>();
    const catalog: FontFaceInfo[] = [];
    const faces: { info: FontFaceInfo; bytes: Uint8Array }[] = [];
    for (const [bytes, file] of list) {
      for (const info of infoOf(bytes, file)) {
        catalog.push(info);
        files.set(`${info.file}#${info.index}`, parseFontFile(bytes, info.index, file)!);
        faces.push({ info, bytes });
      }
    }
    return { env: { catalog, files, mapping: [], defaultFont: '_sans' }, payload: { catalog, mapping: [], defaultFont: '_sans', defaultStyle: '', faces } };
  };
  const run = (family: string, postScript: string, characters = 'AB') => sampleRun({ face: family, postScript, characters });

  it('fontes: só as faces dos campos, mesmo layout com o catálogo reduzido, nenhum caminho do sistema na página', async () => {
    const { env, payload } = system([[arialR, 'C:\\Windows\\Fonts\\arial.ttf'], [arialB, 'C:\\Windows\\Fonts\\arialbd.ttf'], [georgia, 'C:\\Windows\\Fonts\\georgia.ttf']]);
    const fields = [sampleField({ runs: [run('Arial', 'ArialMT')] }), sampleField({ runs: [run('Georgia', 'Georgia', 'ABAB')] }), sampleField({ runs: [run('Arial', 'ArialMT', 'BA')] })];
    const fonts = htmlFontsOf(fields, env, payload, []);
    // Só as duas faces usadas (a Bold, que ninguém pede, fica de fora), cada uma uma vez.
    expect(fonts.faces.map((f) => f.info.postScript)).toEqual(['ArialMT', 'Georgia']);
    expect(fonts.faces.map((f) => f.info.file)).toEqual(['page-font:0', 'page-font:1']);
    expect(JSON.stringify(fonts)).not.toMatch(/Windows|\.ttf|C:/);
    expect(fromDataUri(fonts.faces[0]!.uri)!.bytes).toEqual(arialR);
    expect(fonts.embedded).toEqual([]);
    expect([fonts.mapping, fonts.defaultFont, fonts.defaultStyle]).toEqual([[], '_sans', '']);
    // A página monta o ambiente só com isso e o layout dos campos é o mesmo (as medidas das letras, do primeiro ao último trecho).
    const { payload: page, embedded } = htmlFontPayload(fonts);
    expect(page.catalog.map((f) => f.postScript)).toEqual(['ArialMT', 'Georgia']);
    const pageFiles = new Map<string, FontFile>();
    for (const { info, bytes } of page.faces) pageFiles.set(`${info.file}#${info.index}`, parseFontFile(bytes, info.index, info.file)!);
    const reduced = withEmbeddedFonts({ catalog: page.catalog, files: pageFiles, mapping: page.mapping, defaultFont: page.defaultFont, defaultStyle: page.defaultStyle }, embedded);
    // As chaves de arquivo das faces mudam (o caminho some da página); o resto do layout é igual.
    const named = (layout: unknown): string => JSON.stringify(layout).replace(/page-font:0#0|C:\\\\Windows\\\\Fonts\\\\arial\.ttf#0/g, 'arial').replace(/page-font:1#0|C:\\\\Windows\\\\Fonts\\\\georgia\.ttf#0/g, 'georgia');
    for (const field of fields) {
      expect(named(layoutText(field, reduced))).toBe(named(layoutText(field, env)));
      expect(named(layoutText(field, reduced))).toMatch(/arial|georgia/);
    }
  });

  it('fontes embutidas do documento e face que não se leu: a embutida vai pelos bytes dela, a ilegível fica no catálogo sem arquivo', () => {
    const { env, payload } = system([[arialR, 'arial.ttf']]);
    const embeddedFont: EmbeddedFont = { postScript: 'Georgia', family: 'Georgia', style: 'Regular', bytes: georgia };
    const withEmbedded = withEmbeddedFonts(env, [embeddedFont]);
    expect(embeddedFaceInfo(embeddedFont)).not.toBeNull();
    const fields = [sampleField({ runs: [run('Georgia', 'Georgia')] }), sampleField({ runs: [run('Arial', 'ArialMT')] })];
    const fonts = htmlFontsOf(fields, withEmbedded, payload, [embeddedFont]);
    expect(fonts.embedded).toHaveLength(1);
    expect(fonts.embedded[0]).toMatchObject({ postScript: 'Georgia', family: 'Georgia', style: 'Regular' });
    expect(fromDataUri(fonts.embedded[0]!.uri)!.bytes).toEqual(georgia);
    expect(fonts.faces.map((f) => f.info.postScript)).toEqual(['ArialMT']);
    // Sem os bytes no payload, a face fica no catálogo com a uri vazia e a página não a lê.
    const unreadable = htmlFontsOf(fields, withEmbedded, { ...payload, faces: [] }, [embeddedFont]);
    expect(unreadable.faces).toHaveLength(1);
    expect(unreadable.faces[0]!.uri).toBe('');
    const { payload: page, embedded } = htmlFontPayload(unreadable);
    expect(page.catalog).toHaveLength(1);
    expect(page.faces).toEqual([]);
    expect(embedded.map((f) => f.postScript)).toEqual(['Georgia']);
    // Campo sem texto de fonte nenhuma: nada a levar.
    expect(htmlFontsOf([], env, payload, [])).toMatchObject({ faces: [], embedded: [] });
    expect(textElement().text).toBeDefined();
  });
});

describe('exportHtml de uma apresentação', () => {
  const dataOf = (bytes: Uint8Array) => JSON.parse(/<script type="application\/json" id="nf-movie">([\s\S]*?)<\/script>/.exec(new TextDecoder().decode(bytes))![1]!);
  const options = (slideNumber: boolean) => ({ title: 'Aula', fitToWindow: true, slideNumber, includeSound: true });

  it('a apresentação sai num arquivo só, sem nada de fora', async () => {
    const doc = slidesDocument();
    const before = JSON.stringify(doc);
    const { bytes, report } = await exportHtml(doc, options(true), deps());
    expect(JSON.stringify(doc)).toBe(before);
    const html = new TextDecoder().decode(bytes!);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).not.toMatch(/\ssrc\s*=|\shref\s*=|url\(|<link|<iframe|<img/i);
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(report.slides).toEqual({ stops: 4, screens: 7 });
    const data = dataOf(bytes!);
    expect(data.slides.screens.map((x: { name: string }) => x.name)).toEqual(['presentation', 'slide1', 'slide2', 'slide2a', 'slide2a1', 'slide2b', 'tela_ação']);
    expect(data.scenes).toHaveLength(7);
  });

  it('a opção do número vai nos dados da apresentação', async () => {
    const doc = slidesDocument();
    expect(dataOf((await exportHtml(doc, options(true), deps())).bytes!).slides.number).toBe(true);
    const off = await exportHtml(doc, options(false), deps());
    expect(dataOf(off.bytes!).slides.number).toBe(false);
    expect(new TextDecoder().decode(off.bytes!)).not.toContain('nf-slide-number');
    // Um filme comum não tem slides, com a opção ligada ou não.
    expect(dataOf((await exportHtml(stillDocument(2), options(true), deps())).bytes!)).not.toHaveProperty('slides');
  });

  it('a página do Test Movie de uma apresentação é a do Export HTML Canvas com Fit to window, o número pela opção e a primeira parada', async () => {
    expect(testMovieHtmlOptions('tm-gen.swf', true, 0)).toEqual({ title: 'tm-gen.swf', fitToWindow: true, slideNumber: true, start: 0, includeSound: true, autoSound: true });
    expect(testMovieHtmlOptions('tm-gen.swf', false, 2)).toEqual({ title: 'tm-gen.swf', fitToWindow: true, slideNumber: false, start: 2, includeSound: true, autoSound: true });
    const doc = slidesDocument();
    const before = JSON.stringify(doc);
    for (const flush of [true, false]) {
      const { bytes } = await exportHtml(doc, testMovieHtmlOptions('tm-gen.swf', flush, 0), deps());
      const html = new TextDecoder().decode(bytes!);
      expect(html).toContain('<title>tm-gen.swf</title>');
      const data = dataOf(bytes!);
      // O número segue a opção do Flush; Fit to window sempre ligado (a tela cheia faz o slide crescer na proporção); a primeira parada (sem o dado).
      expect(data.slides.number).toBe(flush);
      expect(data.fit).toBe(true);
      expect(data.slides).not.toHaveProperty('start');
      expect(html.includes('nf-slide-number')).toBe(flush);
      // Nada de fora: o mesmo arquivo único, sem recurso externo.
      expect(html).not.toMatch(/\ssrc\s*=|\shref\s*=|url\(|<link|<iframe|<img/i);
    }
    expect(JSON.stringify(doc)).toBe(before);
    // Um filme comum não tem apresentação: a opção não muda nada.
    expect(dataOf((await exportHtml(stillDocument(2), testMovieHtmlOptions('t', true, 0), deps())).bytes!)).not.toHaveProperty('slides');
  });

  it('a parada do começo só vai nos dados quando não é a primeira', async () => {
    const doc = slidesDocument();
    const withStart = async (start: number | undefined) => dataOf((await exportHtml(doc, { ...options(true), ...(start === undefined ? {} : { start }) }, deps())).bytes!).slides;
    expect(await withStart(2)).toMatchObject({ start: 2, number: true });
    expect(await withStart(3)).toMatchObject({ start: 3 });
    expect(await withStart(0)).not.toHaveProperty('start');
    expect(await withStart(undefined)).not.toHaveProperty('start');
    // Preso às paradas (são 4): a página nunca leva uma parada que não existe.
    expect(await withStart(9)).toMatchObject({ start: 3 });
    expect(await withStart(-2)).not.toHaveProperty('start');
    // Sem apresentação, nada (nem a chave).
    expect(dataOf((await exportHtml(stillDocument(2), { ...options(true), start: 1 }, deps())).bytes!)).not.toHaveProperty('slides');
  });

  it('o Output do Test Movie da apresentação diz o que a página não faz, sem a linha do arquivo gravado', async () => {
    const base = slidesDocument();
    const doc: Doc = {
      ...base,
      screens: {
        ...base.screens!,
        screens: base.screens!.screens.map((x) =>
          x.name === 'slide1' ? { ...x, script: 'stop();' } : x.name === 'slide2' || x.name === 'slide2b' ? { ...x, params: x.params.map((p) => (p.name === 'overlayChildren' ? { ...p, value: 'true' } : p)) } : x,
        ),
      },
    };
    const { report } = await exportHtml(doc, testMovieHtmlOptions('tm-gen.swf', true, 0), deps());
    const lines = htmlTestMovieLines('tm-gen.swf', report);
    // Só as aproximações, na ordem do Export HTML Canvas, com o título da janela como nome; nem "written" nem a linha das teclas (o Test Movie não grava e as teclas são as da janela).
    expect(lines).toEqual(['tm-gen.swf: 1 screen has a script that does not run.', 'tm-gen.swf: 2 screens have settings other than the defaults; they play with the defaults.']);
    expect(lines).toEqual(htmlOutputLines('tm-gen.swf', report).filter((l) => !/: written,|frames? stored|slides?\. Right Arrow/.test(l)));
    // Sem nada a dizer, o Output não ganha linha.
    const plain = await exportHtml(slidesDocument(), testMovieHtmlOptions('tm-gen.swf', true, 0), deps());
    expect(htmlTestMovieLines('tm-gen.swf', plain.report)).toEqual([]);
  });

  it('os passos da apresentação contam as timelines de todas as telas', async () => {
    const doc = slidesDocument();
    // Os quadros das telas (1 + 3 + 1 + 1 + 4 + 1 + 1) mais o Movie Clip (4 quadros) e o Button (4), o bitmap e o último passo.
    expect(htmlStepsTotal(doc)).toBe(12 + 4 + 4 + 1 + 1);
    const progress: [number, number][] = [];
    await exportHtml(doc, options(false), deps({ progress: (d, t) => progress.push([d, t]) }));
    expect(progress.at(-1)).toEqual([htmlStepsTotal(doc), htmlStepsTotal(doc)]);
    expect(progress.every(([d, t], i) => t === htmlStepsTotal(doc) && (i === 0 || d >= progress[i - 1]![0]))).toBe(true);
  });

  it('os bitmaps das telas entram no arquivo', async () => {
    const doc = slidesDocument();
    // O bitmap está só na timeline guardada do slide2a1 (não é a tela atual): o arquivo o leva.
    expect(doc.timelines[0]!.layers.every((l) => l.keyframes.every((k) => k.elements.length === 0))).toBe(true);
    let asked = 0;
    const out = await exportHtml(doc, options(false), deps({ bitmap: async () => (asked++, { mime: 'image/png', bytes: new Uint8Array([7, 7]) }) }));
    expect(asked).toBe(1);
    const data = dataOf(out.bytes!);
    expect(data.bitmaps).toEqual([{ id: 'media-1', w: 4, h: 3, smooth: true, uri: expect.stringMatching(/^data:image\/png;base64,/) }]);
  });

  it('o Output conta os slides, as telas com script e as com parâmetros fora da fábrica', async () => {
    const base = slidesDocument();
    const doc: Doc = {
      ...base,
      screens: {
        ...base.screens!,
        screens: base.screens!.screens.map((s) =>
          s.name === 'slide1' ? { ...s, script: 'stop();' } : s.name === 'slide2' || s.name === 'slide2b' ? { ...s, params: s.params.map((p) => (p.name === 'overlayChildren' ? { ...p, value: 'true' } : p)) } : s,
        ),
      },
    };
    const { report } = await exportHtml(doc, options(true), deps());
    const lines = htmlOutputLines('Aula.html', report);
    expect(lines[1]).toMatch(/^Aula\.html: \d+ frames stored for 12 frames in 7 screens; /);
    expect(lines[2]).toBe('Aula.html: 4 slides. Right Arrow, Space or a click: next; Left Arrow: previous; Home and End: first and last; F: full screen.');
    expect(lines.slice(3)).toEqual(['Aula.html: 1 screen has a script that does not run.', 'Aula.html: 2 screens have settings other than the defaults; they play with the defaults.']);
    // Uma parada só e uma tela de cada: o singular.
    expect(HTML_APPROXIMATION_TEXT.screenScript(1)).toBe('1 screen has a script that does not run.');
    expect(HTML_APPROXIMATION_TEXT.screenScript(3)).toBe('3 screens have scripts that do not run.');
    expect(HTML_APPROXIMATION_TEXT.screenParams(1)).toBe('1 screen has settings other than the defaults; it plays with the defaults.');
    expect(htmlOutputLines('a.html', { ...report, slides: { stops: 1, screens: 1 }, scenes: 1, approximations: {} })[2]).toMatch(/^a\.html: 1 slide\. Right Arrow/);
    // Sem apresentação o Output é o de antes: as duas linhas e nenhuma de slides.
    const plain = await exportHtml(stillDocument(1), options(true), deps());
    expect(htmlOutputLines('a.html', plain.report)).toHaveLength(2);
  });
});

describe('pinturas com bitmap', () => {
  it('os bitmaps das pinturas entram na página e na contagem de passos', async () => {
    const item: BitmapItem = { kind: 'bitmap', id: 'media-1', name: 'b', width: 4, height: 3, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(0) } };
    const stroke = { color: '#00000000', thickness: 8, bitmap: { mediaId: 'media-1', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } } };
    const doc: Doc = { ...createDocument('t'), media: [item], timelines: [timeline('Scene 1', layer(1, [key(0, 2, rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, stroke))]))] };
    const out = await exportHtml(doc, { title: 't', fitToWindow: true, slideNumber: false, includeSound: true }, deps());
    const data = JSON.parse(/<script type="application\/json" id="nf-movie">([\s\S]*?)<\/script>/.exec(new TextDecoder().decode(out.bytes!))![1]!);
    expect(data.bitmaps.map((b: { id: string }) => b.id)).toEqual(['media-1']);
    expect(htmlStepsTotal(doc)).toBe(2 + 1 + 1);
  });
});

describe('o som na exportação', () => {
  const sounded = (): Doc => {
    const a: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 100, samples: new Uint8Array(200) };
    const keyOf = (sync: 'event' | 'stream') => ({ ...key(0, 2, rect(0, 0, 9, 9)), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync } });
    return resolveInstances({
      ...createDocument('teste'),
      media: [a],
      library: [symbol('mc', 'movieClip', layer(1, [keyOf('event')]))],
      timelines: [timeline('Scene 1', layer(1, [keyOf('stream')]), layer(2, [keyOf('event')]), layer(3, [key(0, 2, emptyShape(), [instance('mc', 'movieClip')])]))],
    });
  };
  const run = async (doc: Doc, includeSound: boolean) => {
    const { bytes, report } = await exportHtml(doc, { title: 't', fitToWindow: true, slideNumber: false, includeSound }, deps());
    return { text: new TextDecoder().decode(bytes!), report, lines: htmlOutputLines('a.html', report) };
  };

  it('sem Include sound a página não leva som nem fala dele', async () => {
    const off = await run(sounded(), false);
    expect(off.text).not.toContain('data:audio/');
    expect(off.lines.join('\n')).not.toMatch(/sound/i);
    expect([off.report.sounds, off.report.bytes.sounds]).toEqual([0, 0]);
  });

  it('as linhas do som no Output, no singular e no plural', async () => {
    const progress: [number, number][] = [];
    const doc = sounded();
    await exportHtml(doc, { title: 't', fitToWindow: true, slideNumber: false, includeSound: true }, deps({ progress: (d, t) => progress.push([d, t]) }));
    expect(progress.at(-1)).toEqual([htmlStepsTotal(doc, true), htmlStepsTotal(doc, true)]);
    expect(progress.every(([, t]) => t === htmlStepsTotal(doc, true))).toBe(true);
    expect(htmlStepsTotal(doc, true)).toBe(htmlStepsTotal(doc) + 1);
    const on = await run(doc, true);
    expect(on.text).toContain('data:audio/wav;base64,');
    expect(on.report.bytes.sounds).toBeGreaterThan(200);
    expect(on.lines[0]).toContain(`sounds ${formatByteSize(on.report.bytes.sounds)}, player`);
    expect(on.lines.slice(2)).toEqual([
      'a.html: 1 sound; it starts at the first click or key in the page.',
      'a.html: 1 stream sound does not follow the movie if the page stops or falls behind.',
    ]);
    expect([HTML_APPROXIMATION_TEXT.streamSound(2), HTML_APPROXIMATION_TEXT.innerSound(2), HTML_APPROXIMATION_TEXT.screenSound(1), HTML_APPROXIMATION_TEXT.screenSound(2)]).toEqual([
      '2 stream sounds do not follow the movie if the page stops or falls behind.',
      '2 symbols have sounds inside that do not play.',
      '1 screen has sounds that do not play.',
      '2 screens have sounds that do not play.',
    ]);
    expect(htmlOutputLines('a.html', { ...on.report, sounds: 2 })[2]).toBe('a.html: 2 sounds; they start at the first click or key in the page.');
  });

  it('o Output só conta os símbolos cujo som não toca', async () => {
    const doc = sounded();
    const still = resolveInstances({
      ...doc,
      library: [...doc.library!, symbol('g', 'graphic', doc.library![0]!.timeline.layers[0]!)],
      timelines: [timeline('Scene 1', layer(1, [key(0, 2, emptyShape(), [instance('mc', 'movieClip'), instance('g', 'graphic')])]))],
    });
    const on = await run(still, true);
    expect(on.lines.slice(2)).toEqual(['a.html: 1 sound; it starts at the first click or key in the page.', 'a.html: 1 symbol has sounds inside that do not play.']);
    expect(on.text).toContain('"clips":{"mc":');
  });

  it('sem som o Output é o de antes e a página não muda com a caixa', async () => {
    const still = stillDocument(3);
    const on = await run(still, true);
    expect(on.text).toBe((await run(still, false)).text);
    expect(on.lines).toHaveLength(2);
    expect(on.lines[0]).not.toContain('sounds');
  });
});

describe('a página de um documento sem som em Movie Clip', () => {
  /** Som na cena e num Button, nenhum em Movie Clip. */
  const rootAndButton = (): Doc => {
    const a: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 100, samples: new Uint8Array(200) };
    const sounded = (start: number, duration: number) => ({ ...key(start, duration, rect(0, 0, 9, 9)), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync: 'event' as const } });
    return resolveInstances({
      ...createDocument('teste'),
      media: [a],
      library: [symbol('btn', 'button', layer(1, [sounded(0, 4)])), symbol('mc', 'movieClip', layer(1, [key(0, 2, rect(0, 0, 9, 9))]))],
      timelines: [timeline('Scene 1', layer(1, [sounded(0, 2)]), layer(2, [key(0, 2, emptyShape(), [instance('btn', 'button'), instance('mc', 'movieClip', at(20))])]))],
    });
  };

  it('um documento sem som em Movie Clip dá a mesma página de antes', async () => {
    const docs: Record<string, Doc> = {
      parado: stillDocument(3),
      tween: tweenDocument(),
      clipe: clipDocument(),
      aninhado: nestedDocument(),
      texto: textDocument(),
      apresentacao: slidesDocument(),
      som: rootAndButton(),
    };
    const got: Record<string, string> = {};
    for (const [name, doc] of Object.entries(docs))
      for (const includeSound of [false, true]) {
        const { bytes } = await exportHtml(doc, { title: 't', fitToWindow: true, slideNumber: false, includeSound }, deps());
        got[`${name}${includeSound ? ' com som' : ''}`] = createHash('sha256').update(bytes!).digest('hex').slice(0, 16);
      }
    const same = (hash: string, name: string) => ({ [name]: hash, [`${name} com som`]: hash });
    expect(got).toEqual({
      ...same('8bba93bf33f82e47', 'parado'),
      ...same('c0278e57ec794643', 'tween'),
      ...same('7c8033555b68cf9b', 'clipe'),
      ...same('47acb73f4334435c', 'aninhado'),
      ...same('06eae08c29b0ddf3', 'texto'),
      ...same('4832ba850307107b', 'apresentacao'),
      som: 'dce41b7933a7c9bf',
      'som com som': 'f0cd9896823192af',
    });
  });
});
