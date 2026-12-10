// A exportação do Export HTML Canvas: o Output (tamanho, quadros guardados e o que foi aproximado), as fontes só das faces usadas e os passos com gate.
import { describe, expect, it } from 'vitest';
import { createDocument, type BitmapItem, type Doc } from '../document';
import type { FontPayload } from '../exportJob';
import { resolveInstances } from '../symbol';
import { emptyShape } from '../shape';
import { buildTrueType } from '../text/fontBuilder';
import { sampleField, sampleRun, textElement } from '../text/fixtures';
import { layoutText } from '../text/layout';
import { parseFontFile, readFontFaces, type FontFaceInfo, type FontFile } from '../text/sfnt';
import type { FontEnvironment } from '../text/fonts';
import { embeddedFaceInfo, withEmbeddedFonts, type EmbeddedFont } from '../text/embeddedFonts';
import { buildHtmlMovie } from './build';
import { exportHtml, formatByteSize, HTML_APPROXIMATION_TEXT, HTML_PROGRESS_TITLE, htmlFontsOf, htmlOutputLines, htmlStepsTotal, type HtmlExportDeps } from './exportHtml';
import { at, clipDocument, documentOf, instance, key, layer, rect, stillDocument, symbol, timeline } from './htmlScenario';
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
    const { bytes, report } = await exportHtml(doc, { title: 'Aula 1', fitToWindow: true }, deps({ progress: (d, t) => progress.push([d, t]) }));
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
    const plain = await exportHtml(stillDocument(1), { title: 't', fitToWindow: false }, deps());
    expect(htmlOutputLines('a.html', plain.report)).toHaveLength(2);
    expect(htmlOutputLines('a.html', plain.report)[1]).toBe('a.html: 1 frame stored for 1 frame in 1 scene; 0 symbol frames, 1 path, 2 paints.');
    // O tamanho em texto.
    expect([0, 1, 512, 1023, 1024, 12595, 1048576, 3565158].map(formatByteSize)).toEqual(['0 bytes', '1 byte', '512 bytes', '1023 bytes', '1.0 KB', '12.3 KB', '1.0 MB', '3.4 MB']);
  });

  it('passos: o gate manda parar antes de um passo e não sai arquivo; os bitmaps usados entram uma vez cada', async () => {
    const doc = clipDocument(4);
    let calls = 0;
    const stopped = await exportHtml(doc, { title: 't', fitToWindow: true }, deps({ gate: () => (++calls > 3 ? 'stop' : 'go') }));
    expect(stopped.bytes).toBeNull();
    // Um bitmap usado duas vezes é pedido uma vez; o que a mídia diz (tamanho e Allow smoothing) vai nos dados.
    const item: BitmapItem = { kind: 'bitmap', id: 'media-1', name: 'b', width: 4, height: 3, compression: 'lossless', smoothing: true, data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(0) } };
    const bitmapElement = (x: number) => ({ kind: 'group' as const, shape: emptyShape(), elements: [], bitmap: { mediaId: 'media-1', width: 4, height: 3 }, matrix: { a: 1, b: 0, c: 0, d: 1, tx: x, ty: 0 } });
    const base = createDocument('t');
    const withMedia: Doc = resolveInstances({ ...base, media: [item], timelines: [timeline('Scene 1', layer(1, [key(0, 2, emptyShape(), [bitmapElement(0), bitmapElement(20)])]))] });
    let asked = 0;
    const out = await exportHtml(withMedia, { title: 't', fitToWindow: true }, deps({ bitmap: async () => (asked++, { mime: 'image/jpeg', bytes: new Uint8Array([9, 9]) }) }));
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
