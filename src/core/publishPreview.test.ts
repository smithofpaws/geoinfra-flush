import { describe, expect, it } from 'vitest';
import { FACTORY_PUBLISH } from './publish';
import { previewContentType, previewCopyPaths, previewHref, previewHtml, previewRequest, publishPreviewMenu, publishPreviewOpens, RUFFLE_PREVIEW_SRC, PREVIEW_PLAYER_CONFIG } from './publishPreview';
import { openedFile, untitledFile } from './session';
import { publishHtml } from './publishHtml';

const only = (swf: boolean, html: boolean) => ({ ...FACTORY_PUBLISH, swf, html });

describe('publishPreview', () => {
  it('publishPreviewMenu: Default segue o HTML, senão o Flush; nenhum marcado deixa o Default desabilitado', () => {
    const factory = publishPreviewMenu(FACTORY_PUBLISH);
    expect(factory.map((i) => i.label)).toEqual(['Default - (HTML)', 'Flush', 'HTML', 'GIF', 'JPEG', 'PNG', 'Projector']);
    expect(factory.map((i) => i.enabled)).toEqual([true, true, true, false, false, false, false]);
    expect(factory.map((i) => i.shortcut)).toEqual(['F12', null, null, null, null, null, null]);
    const swf = publishPreviewMenu(only(true, false));
    expect(swf[0]).toMatchObject({ label: 'Default - (Flush)', enabled: true });
    expect(swf[2]!.enabled).toBe(false);
    const none = publishPreviewMenu(only(false, false));
    expect(none[0]).toMatchObject({ label: 'Default - (Flush)', enabled: false });
  });

  it('publishPreviewOpens: item desabilitado não abre nada', () => {
    expect(publishPreviewOpens('default', FACTORY_PUBLISH)).toBe('html');
    expect(publishPreviewOpens('default', only(true, false))).toBe('swf');
    expect(publishPreviewOpens('default', only(false, false))).toBeNull();
    expect(publishPreviewOpens('html', only(true, false))).toBeNull();
    expect(publishPreviewOpens('swf', only(false, true))).toBeNull();
    expect(publishPreviewOpens('gif', FACTORY_PUBLISH)).toBeNull();
  });

  it('previewHtml injeta PREVIEW_PLAYER_CONFIG com o publicPath', () => {
    expect(PREVIEW_PLAYER_CONFIG).toEqual({ autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false });
    const out = previewHtml('<head></head>');
    expect(out).toContain(`globalThis.RufflePlayer.config = ${JSON.stringify({ publicPath: '/ruffle/', autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false })};`);
  });

  it('previewHtml injeta o Ruffle antes de </head> e só isso; a página publicada continua sem Ruffle', () => {
    const page = '<html><head><title>x</title></head><body><p>oi</p></body></html>';
    const out = previewHtml(page);
    expect(out.indexOf('<script src="/ruffle/ruffle.js">')).toBeLessThan(out.indexOf('</head>'));
    expect(out).toContain('"/ruffle/"');
    const injected = out.slice(out.indexOf('<script>'), out.indexOf('</head>'));
    expect(out.replace(injected, '')).toBe(page);
    expect(previewHtml('<p>sem head</p>').endsWith('<p>sem head</p>')).toBe(true);
    expect(previewHtml('<p>x</p>', '/r/ruffle.js')).toContain('"/r/"');
    expect(RUFFLE_PREVIEW_SRC).toBe('/ruffle/ruffle.js');
    expect(publishHtml.toString()).not.toMatch(/ruffle/i);
  });

  it('previewCopyPaths: flush-preview/<chave> na temporária com os nomes do Publish', () => {
    const p = previewCopyPaths(openedFile('C:\\docs\\pp.nfl'), FACTORY_PUBLISH, 'C:\\Temp', '2');
    expect(p).toEqual({ dir: 'C:\\Temp\\flush-preview\\2', html: 'C:\\Temp\\flush-preview\\2\\pp.html', swf: 'C:\\Temp\\flush-preview\\2\\pp.swf' });
    const u = previewCopyPaths(untitledFile(3), { ...FACTORY_PUBLISH, htmlFileName: 'a.html', swfFileName: 'b.swf' }, '/tmp', '7');
    expect(u).toEqual({ dir: '/tmp/flush-preview/7', html: '/tmp/flush-preview/7/a.html', swf: '/tmp/flush-preview/7/b.swf' });
  });

  it('previewRequest recusa .., %2e%2e, \\, : e parte vazia; /ruffle/ e o resto', () => {
    expect(previewRequest('/ruffle/ruffle.js')).toEqual({ root: 'ruffle', parts: ['ruffle.js'] });
    expect(previewRequest('/2/pp%20x.html')).toEqual({ root: 'preview', parts: ['2', 'pp x.html'] });
    for (const bad of ['/', '/ruffle/', '/2/../x', '/2/%2e%2e/x', '/2/%2E%2E', '/2/a%5Cb', '/2/a%2Fb', '/2/C%3A', '/2//x', '/2/%00', '/2/%E0%A4%A', '/ruffle/./x', 'x']) {
      expect(previewRequest(bad), bad).toBeNull();
    }
  });

  it('previewHref codifica cada parte', () => {
    expect(previewHref(5000, ['2', 'pp x#.html'])).toBe('http://127.0.0.1:5000/2/pp%20x%23.html');
  });

  it('previewContentType', () => {
    expect(previewContentType('a.html')).toBe('text/html; charset=utf-8');
    expect(previewContentType('a.SWF')).toBe('application/x-shockwave-flash');
    expect(previewContentType('a.js')).toBe('text/javascript');
    expect(previewContentType('a.wasm')).toBe('application/wasm');
    expect(previewContentType('a.js.map')).toBe('application/json');
    expect(previewContentType('a.json')).toBe('application/json');
    expect(previewContentType('a.png')).toBe('application/octet-stream');
    expect(previewContentType('semponto')).toBe('application/octet-stream');
  });
});
