import { describe, expect, it } from 'vitest';
import { checkAnimation, checkVideoFields, FACTORY_VIDEO_OPTIONS, openVideoFields, rememberVideo, setMaintainAspect, typeVideoHeight, typeVideoQuality, typeVideoWidth, EXPORT_ALERTS, FACTORY_GIF_OPTIONS, GIF_COLORS_LIST, rememberGif, rememberMovieTarget, dimensionText, EXPORT_IMAGE_TYPES, exportDialogFilters, FACTORY_EXPORT_PREFS, FACTORY_HTML_OPTIONS, folderOf, formatResolution, HTML_EXPORT_FILTERS, htmlTitleOf, proposedHtmlPath, rememberHtml, resolveHtmlPath, parseExportPrefs, proposedExportPath, rememberTarget, resolveExportPath, serializeExportPrefs, rememberSlideSeconds, checkSlideSeconds, minSlideSeconds, proposedSlideSeconds, imageFormatsFor, proposedImageFormat, slideDxfAlert } from './exportDialog';

describe('proposedExportPath e exportDialogFilters', () => {
  it('proposto primeiro, último formato salvo, PNG de fábrica', () => {
    expect(exportDialogFilters(FACTORY_EXPORT_PREFS.format)[0]!.extensions).toEqual(['png']);
    const filters = exportDialogFilters('jpeg');
    expect(filters.map((f) => f.extensions[0])).toEqual(['jpg', 'dxf', 'png', 'svg']);
    expect(exportDialogFilters('svg').map((f) => f.extensions[0])).toEqual(['svg', 'dxf', 'jpg', 'png']);
    expect(exportDialogFilters('dxf').map((f) => f.name)).toEqual(['AutoCAD DXF (*.dxf)', 'JPEG Image (*.jpg)', 'PNG (*.png)', 'SVG Image (*.svg)']);
    expect(EXPORT_IMAGE_TYPES).toHaveLength(4);
  });
  it('junta a pasta com o separador dela', () => {
    expect(proposedExportPath('a', 'C:\\x\\', 'jpeg')).toBe('C:\\x\\a.jpg');
    expect(proposedExportPath('Untitled-1', '/data/u', 'svg')).toBe('/data/u/Untitled-1.svg');
    // O .flu sai do nome proposto como o .nfl.
    expect(proposedExportPath('a.flu', null, 'png')).toBe('a.png');
    expect(folderOf('C:\\x\\y.png')).toBe('C:\\x');
    expect(folderOf('/a/b.png')).toBe('/a');
    expect(folderOf('b.png')).toBe('');
  });
});

describe('resolveExportPath', () => {
  it('.jpeg vale JPEG, extensão desconhecida recebe a do proposto', () => {
    expect(resolveExportPath('a.JPEG', 'png')).toEqual({ path: 'a.JPEG', format: 'jpeg' });
    expect(resolveExportPath('a.bmp', 'png')).toEqual({ path: 'a.bmp.png', format: 'png' });
    expect(resolveExportPath('C:\\p.q\\a', 'jpeg')).toEqual({ path: 'C:\\p.q\\a.jpg', format: 'jpeg' });
    expect(resolveExportPath('a.svg', 'png').format).toBe('svg');
  });
  it('.dxf vale DXF em qualquer caixa; sem extensão com DXF lembrado recebe .dxf', () => {
    expect(resolveExportPath('x.DXF', 'png')).toEqual({ path: 'x.DXF', format: 'dxf' });
    expect(resolveExportPath('x', 'dxf')).toEqual({ path: 'x.dxf', format: 'dxf' });
    expect(resolveExportPath('x.png', 'dxf').format).toBe('png');
    expect(proposedExportPath('desenho.fla', null, 'dxf')).toBe('desenho.dxf');
  });
});

describe('preferência', () => {
  it('rememberTarget grava pasta e formato mesmo sem OK', () => {
    const p = rememberTarget(FACTORY_EXPORT_PREFS, 'jpeg', 'D:\\out');
    expect([p.format, p.dir]).toEqual(['jpeg', 'D:\\out']);
    expect(p.png).toEqual(FACTORY_EXPORT_PREFS.png);
  });
  it('parseExportPrefs: ausente, JSON inválido e campo fora da faixa voltam à fábrica; serialize e parse ida e volta', () => {
    expect(parseExportPrefs(null)).toEqual(FACTORY_EXPORT_PREFS);
    expect(parseExportPrefs('{nada')).toEqual(FACTORY_EXPORT_PREFS);
    expect(parseExportPrefs('[]')).toEqual(FACTORY_EXPORT_PREFS);
    const odd = parseExportPrefs(JSON.stringify({ png: { resolution: 5000, colors: 'bit8', filter: 'x', smooth: 3 }, jpeg: { quality: 101, progressive: true }, format: 'gif', dir: '' }));
    expect(odd.png.resolution).toBe(72);
    expect(odd.png.colors).toBe('bit8');
    expect(odd.png.filter).toBe('none');
    expect(odd.png.smooth).toBe(true);
    expect([odd.jpeg.quality, odd.jpeg.progressive, odd.format, odd.dir]).toEqual([50, true, 'png', null]);
    const p = rememberTarget({ ...FACTORY_EXPORT_PREFS, png: { ...FACTORY_EXPORT_PREFS.png, resolution: 100.5, include: 'full' } }, 'svg', '/x');
    expect(parseExportPrefs(serializeExportPrefs(p))).toEqual(p);
    // O DXF lembrado volta como DXF; um formato desconhecido cai em PNG.
    const dxf = rememberTarget(FACTORY_EXPORT_PREFS, 'dxf', '/x');
    expect(parseExportPrefs(serializeExportPrefs(dxf)).format).toBe('dxf');
    expect(parseExportPrefs(JSON.stringify({ format: 'dwg' })).format).toBe('png');
  });
  it('parseExportPrefs: gif e movie ausentes, inválidos ou fora da faixa voltam à fábrica campo a campo; ida e volta pelo serialize', () => {
    expect(FACTORY_EXPORT_PREFS.gif).toEqual(FACTORY_GIF_OPTIONS);
    expect(FACTORY_EXPORT_PREFS.movie).toBe('swf');
    const odd = parseExportPrefs(JSON.stringify({ gif: { resolution: 0, colors: 5, interlace: true, transparent: 'sim', smooth: false, dither: true, animation: 30001 }, movie: 'avi' }));
    expect(odd.gif).toEqual({ ...FACTORY_GIF_OPTIONS, interlace: true, smooth: false, dither: true });
    expect(odd.movie).toBe('swf');
    const ok = parseExportPrefs(JSON.stringify({ gif: { resolution: 144, colors: 16, animation: 30000, transparent: true }, movie: 'gif' }));
    expect(ok.gif).toEqual({ ...FACTORY_GIF_OPTIONS, resolution: 144, colors: 16, animation: 30000, transparent: true });
    expect(ok.movie).toBe('gif');
    expect(parseExportPrefs(JSON.stringify({ gif: { animation: 2.5, colors: 'standard' } })).gif.animation).toBe(0);
    const p = rememberMovieTarget(rememberGif(FACTORY_EXPORT_PREFS, { resolution: 100.5, colors: 64, interlace: true, transparent: true, smooth: false, dither: true, animation: 7 }), 'gif', '/x');
    expect(parseExportPrefs(serializeExportPrefs(p))).toEqual(p);
    expect(parseExportPrefs(serializeExportPrefs(p)).png).toEqual(FACTORY_EXPORT_PREFS.png);
  });
  it('GIF_COLORS_LIST: os 8 itens na ordem do original', () => {
    expect(GIF_COLORS_LIST.map((i) => i.label)).toEqual(['4 colors', '8 colors', '16 colors', '32 colors', '64 colors', '128 colors', '256 colors', 'Standard colors']);
    expect(GIF_COLORS_LIST.map((i) => i.value)).toEqual([4, 8, 16, 32, 64, 128, 256, 'standard']);
  });
  it('checkAnimation: truncado, faixa 0-30000 (negativo e -0.5 avisam), vazio e texto pedem inteiro positivo, 30000 passa', () => {
    const ok = (t: string) => checkAnimation(t);
    expect(ok('0')).toEqual({ ok: true, animation: 0 });
    expect(ok('1')).toEqual({ ok: true, animation: 1 });
    expect(ok('2.5')).toEqual({ ok: true, animation: 2 });
    expect(ok(' 7 ')).toEqual({ ok: true, animation: 7 });
    expect(ok('30000')).toEqual({ ok: true, animation: 30000 });
    expect(ok('30000.9')).toEqual({ ok: true, animation: 30000 });
    for (const t of ['-1', '-0.5', '30001', '65535', '70000']) expect(ok(t)).toEqual({ ok: false, alert: EXPORT_ALERTS.animationRange });
    for (const t of ['', 'abc', '1e3', '1,5', '--1']) expect(ok(t)).toEqual({ ok: false, alert: EXPORT_ALERTS.animationInteger });
    expect(EXPORT_ALERTS.animationRange).toBe('Type a whole number from 0 to 30000.');
    expect(EXPORT_ALERTS.animationInteger).toBe('Type a positive whole number.');
  });
  it('rememberMovieTarget grava a pasta e o tipo, mantém o formato do Export Image e devolve o mesmo objeto sem mudança', () => {
    const p = rememberMovieTarget({ ...FACTORY_EXPORT_PREFS, format: 'svg' }, 'gif', 'D:\m');
    expect([p.movie, p.dir, p.format]).toEqual(['gif', 'D:\m', 'svg']);
    expect(rememberMovieTarget(p, 'gif', 'D:\m')).toBe(p);
    expect(rememberMovieTarget(p, 'swf', 'D:\m').movie).toBe('swf');
  });
  it('rememberGif guarda todos os campos e deixa o resto', () => {
    const o = { resolution: 144, colors: 16 as const, interlace: true, transparent: true, smooth: false, dither: true, animation: 3 };
    const p = rememberGif(FACTORY_EXPORT_PREFS, o);
    expect(p.gif).toEqual(o);
    expect(p.png).toEqual(FACTORY_EXPORT_PREFS.png);
  });
  it('dimensionText: 4 a 8000, null vira 4; formatResolution até 2 casas', () => {
    expect([dimensionText(1), dimensionText(550), dimensionText(9000), dimensionText(null), dimensionText(NaN)]).toEqual(['4', '550', '8000', '4', '4']);
    expect([formatResolution(36), formatResolution(39.2699), formatResolution(100.5), formatResolution(18)]).toEqual(['36', '39.27', '100.5', '18']);
  });
});

describe('janela de vídeo', () => {
  const doc = { width: 550, height: 400 };
  const open = () => openVideoFields(FACTORY_VIDEO_OPTIONS, doc);

  it('parseExportPrefs: video ausente, inválido ou fora da faixa volta à fábrica campo a campo; ida e volta pelo serialize', () => {
    expect(FACTORY_EXPORT_PREFS.video).toEqual({ width: 320, quality: 100 });
    expect(parseExportPrefs(JSON.stringify({})).video).toEqual(FACTORY_VIDEO_OPTIONS);
    expect(parseExportPrefs(JSON.stringify({ video: { width: 9, quality: 101 } })).video).toEqual(FACTORY_VIDEO_OPTIONS);
    expect(parseExportPrefs(JSON.stringify({ video: { width: 4001, quality: 20.5 } })).video).toEqual(FACTORY_VIDEO_OPTIONS);
    expect(parseExportPrefs(JSON.stringify({ video: { width: 640, quality: 'x' } })).video).toEqual({ width: 640, quality: 100 });
    const p = rememberVideo(FACTORY_EXPORT_PREFS, { width: 1920, quality: 30 });
    expect(parseExportPrefs(serializeExportPrefs(p))).toEqual(p);
  });

  it('movie aceita mp4 e webm', () => {
    for (const m of ['mp4', 'webm'] as const) expect(parseExportPrefs(serializeExportPrefs(rememberMovieTarget(FACTORY_EXPORT_PREFS, m, '/x'))).movie).toBe(m);
  });

  it('rememberVideo guarda Width e Quality e deixa o resto', () => {
    const p = rememberVideo(FACTORY_EXPORT_PREFS, { width: 640, quality: 10 });
    expect(p.video).toEqual({ width: 640, quality: 10 });
    expect(p.gif).toEqual(FACTORY_EXPORT_PREFS.gif);
  });

  it('openVideoFields: fábrica 320 x 233 em 550 x 400 e 320 x 160 em 200 x 100; a largura lembrada 1920 abre 1920 x 1396', () => {
    expect(open()).toEqual({ widthText: '320', heightText: '233', maintain: true, qualityText: '100' });
    expect(openVideoFields(FACTORY_VIDEO_OPTIONS, { width: 200, height: 100 }).heightText).toBe('160');
    expect(openVideoFields({ width: 1920, quality: 100 }, doc).heightText).toBe('1396');
  });

  it('typeVideoWidth e typeVideoHeight: inteiro mais perto nos dois sentidos; negativo, texto e vazio dão 0; sem Maintain só o próprio campo', () => {
    const w = (t: string) => typeVideoWidth(open(), t, doc).heightText;
    expect([w('275'), w('333'), w('551'), w('100.5'), w('abc'), w(''), w('-5')]).toEqual(['200', '242', '401', '73', '0', '0', '-4']);
    expect(typeVideoHeight(open(), '100', doc).widthText).toBe('138');
    expect(typeVideoHeight(open(), 'x', doc).widthText).toBe('0');
    const free = setMaintainAspect(open(), false, doc);
    const typed = typeVideoHeight(typeVideoWidth(free, '300', doc), '50', doc);
    expect([typed.widthText, typed.heightText, typed.maintain]).toEqual(['300', '50', false]);
    expect(setMaintainAspect(typed, true, doc)).toMatchObject({ widthText: '300', heightText: '218', maintain: true });
  });

  it('typeVideoQuality troca só o texto', () => {
    expect(typeVideoQuality(open(), '7')).toEqual({ ...open(), qualityText: '7' });
  });

  it('checkVideoFields: Width antes de Height antes de Quality; decimal cortado; Quality 101, -1 e abc com os avisos do Export JPEG', () => {
    const f = (over: Partial<ReturnType<typeof open>>) => ({ ...open(), ...over });
    expect(checkVideoFields(open(), 'webm')).toEqual({ ok: true, size: { width: 320, height: 233 }, quality: 100 });
    expect(checkVideoFields(f({ widthText: '100.5', heightText: '50' }), 'webm')).toMatchObject({ ok: true, size: { width: 100, height: 50 } });
    expect(checkVideoFields(f({ widthText: 'abc', heightText: '0' }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.videoInteger });
    for (const t of ['0', '-5', '9', '4001', '9000']) expect(checkVideoFields(f({ widthText: t }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.videoRange });
    expect(checkVideoFields(f({ heightText: 'x' }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.videoInteger });
    expect(checkVideoFields(f({ widthText: '10', heightText: '4000' }), 'webm').ok).toBe(true);
    expect(checkVideoFields(f({ widthText: '320', heightText: '5' }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.videoRange });
    expect(checkVideoFields(f({ qualityText: '101' }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.qualityRange });
    expect(checkVideoFields(f({ qualityText: '-1' }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.qualityRange });
    expect(checkVideoFields(f({ qualityText: 'abc' }), 'webm')).toEqual({ ok: false, alert: EXPORT_ALERTS.qualityInteger });
    expect(EXPORT_ALERTS.videoRange).toBe('Type a whole number from 10 to 4000.');
  });

  it('checkVideoFields MP4: 14 x 100, 4000 x 2910 e 4000 x 2353 dão mp4Size; 15 x 100, 16 x 16, 4000 x 2352 e 3072 x 3072 passam; WebM aceita 10 x 10 e 4000 x 4000', () => {
    const at = (w: number, h: number, format: 'mp4' | 'webm') => checkVideoFields({ widthText: String(w), heightText: String(h), maintain: false, qualityText: '100' }, format).ok;
    expect([at(14, 100, 'mp4'), at(4000, 2910, 'mp4'), at(4000, 2353, 'mp4')]).toEqual([false, false, false]);
    expect([at(15, 100, 'mp4'), at(16, 16, 'mp4'), at(4000, 2352, 'mp4'), at(3072, 3072, 'mp4')]).toEqual([true, true, true, true]);
    expect([at(10, 10, 'webm'), at(4000, 4000, 'webm')]).toEqual([true, true]);
    expect(checkVideoFields({ widthText: '14', heightText: '100', maintain: false, qualityText: '100' }, 'mp4')).toEqual({ ok: false, alert: EXPORT_ALERTS.mp4Size });
  });
});

describe('Export HTML Canvas', () => {
  it('Export HTML Canvas: nome proposto .html, extensão acrescentada, título = nome do arquivo, Fit to window lembrado (fábrica ligado)', () => {
    // O nome proposto: o do documento sem .nfl/.fla, na pasta das outras exportações.
    expect(proposedHtmlPath('Aula.fla', null)).toBe('Aula.html');
    // O documento .flu propõe Aula.html, não Aula.flu.html.
    expect(proposedHtmlPath('Aula.flu', null)).toBe('Aula.html');
    expect(proposedHtmlPath('Aula 02.nfl', 'D:\\out\\')).toBe('D:\\out\\Aula 02.html');
    expect(proposedHtmlPath('Untitled-1', '/data/x/')).toBe('/data/x/Untitled-1.html');
    // Sem .html nem .htm acrescenta .html; os dois, sem diferenciar maiúsculas, ficam como estão.
    expect(resolveHtmlPath('D:\\out\\A')).toBe('D:\\out\\A.html');
    expect(resolveHtmlPath('A.HTM')).toBe('A.HTM');
    expect(resolveHtmlPath('A.html')).toBe('A.html');
    expect(resolveHtmlPath('a.b\\c')).toBe('a.b\\c.html');
    expect(resolveHtmlPath('A.png')).toBe('A.png.html');
    // O título proposto é o nome do arquivo sem a extensão.
    expect(htmlTitleOf('D:\\out\\Aula 02.html')).toBe('Aula 02');
    expect(htmlTitleOf('/x/Aula.htm')).toBe('Aula');
    expect(htmlTitleOf('Aula.v2.HTML')).toBe('Aula.v2');
    // A janela de arquivo lista só HTML.
    expect(HTML_EXPORT_FILTERS).toEqual([{ name: 'HTML (*.html, *.htm)', extensions: ['html', 'htm'] }]);
    // Fit to window: de fábrica ligado, lembrado no OK, e arquivo de antes (sem a chave) ou inválido volta à fábrica.
    expect(FACTORY_HTML_OPTIONS).toEqual({ fitToWindow: true, includeSound: true });
    expect(FACTORY_EXPORT_PREFS.html).toEqual({ fitToWindow: true, includeSound: true });
    const off = rememberHtml(FACTORY_EXPORT_PREFS, { fitToWindow: false, includeSound: true });
    expect(off.html).toEqual({ fitToWindow: false, includeSound: true });
    expect(off.png).toBe(FACTORY_EXPORT_PREFS.png);
    expect(parseExportPrefs(serializeExportPrefs(off))).toEqual(off);
    expect(parseExportPrefs(JSON.stringify({ png: { resolution: 100 } })).html).toEqual({ fitToWindow: true, includeSound: true });
    expect(parseExportPrefs(JSON.stringify({ html: { fitToWindow: 'não' } })).html).toEqual({ fitToWindow: true, includeSound: true });
    expect(parseExportPrefs(JSON.stringify({ html: 3 })).html).toEqual({ fitToWindow: true, includeSound: true });
  });
});

it('a Include sound é lembrada e nasce ligada', () => {
  expect(parseExportPrefs(null).html.includeSound).toBe(true);
  expect(parseExportPrefs(JSON.stringify({ html: { fitToWindow: false } })).html).toEqual({ fitToWindow: false, includeSound: true });
  expect(parseExportPrefs(JSON.stringify({ html: { includeSound: 'x' } })).html.includeSound).toBe(true);
  const off = rememberHtml(FACTORY_EXPORT_PREFS, { fitToWindow: true, includeSound: false });
  expect(parseExportPrefs(serializeExportPrefs(off)).html.includeSound).toBe(false);
});


describe('o tempo por slide', () => {
  const remembered = (seconds: number) => rememberSlideSeconds(FACTORY_EXPORT_PREFS, seconds);

  it('5 de fábrica, lembrado, e arquivo sem o campo ou com valor inválido volta a 5', () => {
    expect(FACTORY_EXPORT_PREFS.slides.secondsPerSlide).toBe(5);
    expect(parseExportPrefs(serializeExportPrefs(remembered(2.5))).slides.secondsPerSlide).toBe(2.5);
    for (const raw of ['{}', '{"slides":{"secondsPerSlide":"3"}}', '{"slides":{"secondsPerSlide":0}}', '{"slides":{"secondsPerSlide":601}}']) {
      expect(parseExportPrefs(raw).slides.secondsPerSlide).toBe(5);
    }
  });

  it('0, negativo, vazio, texto, abaixo de um quadro e acima de 600 dão o aviso', () => {
    for (const text of ['0', '-1', '', 'abc', '1,5', '0.09', '600.5']) expect(checkSlideSeconds(text, 24).ok).toBe(false);
    expect(checkSlideSeconds(' 1.3 ', 24)).toEqual({ ok: true, seconds: 1.3 });
    expect(checkSlideSeconds('600', 24)).toEqual({ ok: true, seconds: 600 });
    expect(checkSlideSeconds('0.1', 24).ok).toBe(true);
    expect([24, 7, 1, 0.01].map(minSlideSeconds)).toEqual([0.1, 0.15, 1, 100]);
    expect(checkSlideSeconds('50', 0.01).ok).toBe(false);
  });

  it('a proposta sobe ao mínimo do fps', () => {
    expect(proposedSlideSeconds(remembered(0.1), 1)).toBe(1);
    expect(proposedSlideSeconds(remembered(5), 24)).toBe(5);
  });
});

describe('os tipos do Export Image num slide', () => {
  it('um slide não lista DXF: o lembrado cai para PNG e o .dxf digitado dá o aviso', () => {
    expect(imageFormatsFor(false)).toEqual(['png', 'jpeg', 'svg', 'dxf']);
    expect(imageFormatsFor(true)).toEqual(['png', 'jpeg', 'svg']);
    expect(proposedImageFormat('dxf', imageFormatsFor(true))).toBe('png');
    expect(proposedImageFormat('jpeg', imageFormatsFor(true))).toBe('jpeg');
    expect(proposedImageFormat('dxf', imageFormatsFor(false))).toBe('dxf');
    expect(exportDialogFilters('svg', imageFormatsFor(true)).map((f) => f.extensions[0])).toEqual(['svg', 'jpg', 'png']);
    expect(exportDialogFilters('png').map((f) => f.extensions[0])).toEqual(['png', 'dxf', 'jpg', 'svg']);
    expect(slideDxfAlert('C:\\a\\b.DXF')).toBe("A slide can't be exported as an AutoCAD DXF drawing. Choose PNG, JPEG or SVG.");
    expect(slideDxfAlert('C:\\a.dxf\\b.png')).toBeNull();
  });
});
