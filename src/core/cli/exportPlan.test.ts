import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, drawOnLayer, FACTORY_FRAME_SOUND, type Doc } from '../document';
import { EXPORT_ALERTS, FACTORY_EXPORT_PREFS, type ExportPrefs } from '../exportDialog';
import { runFileTool, videoUnavailableText, type McpFileEnv, type McpFilePlan } from '../mcp/files';
import { openDoc, worldOf } from '../mcp/mcpFixtures';
import { publishSettingsOf } from '../publish';
import { screensDocument } from '../screensScenario';
import { rectangleShape } from '../shape';
import type { CliFormat } from './args';
import { cliFileWarnings, cliWarningLines, figurePdfHtml, planCliExport, type CliExportEnv, type CliExportPlan } from './exportPlan';

const env = (over: Partial<CliExportEnv> = {}): CliExportEnv => ({ exportPrefs: FACTORY_EXPORT_PREFS, videoFormats: ['mp4', 'webm'], slideNumber: false, player: '/* player */', ...over });
const mcpEnv = (e: CliExportEnv): McpFileEnv => ({ busy: null, fileBusy: false, exporting: false, platform: 'linux', exportPrefs: e.exportPrefs, videoFormats: e.videoFormats, slideNumber: e.slideNumber });

/** Um documento com um retângulo (o Minimum Image Area deixa de ser o padrão) e 5 quadros. */
function drawn(): Doc {
  const base = createDocument('a');
  const layer = base.timelines[0]!.layers[0]!;
  const withFrames: Doc = { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...layer, keyframes: [blankKeyframe(0, 5)] }] }] };
  return drawOnLayer(withFrames, 0, 0, rectangleShape({ left: 10, top: 20, right: 210, bottom: 120 }, { color: '#ff0000' }, null));
}
const plan = (doc: Doc, format: CliFormat, e = env(), output = `/out/saida.${format === 'jpeg' ? 'jpg' : format}`, frame = 1): CliExportPlan => {
  const r = planCliExport(doc, { output, format, frame }, e);
  if (!r.ok) throw new Error(r.message);
  return r.plan;
};
const message = (doc: Doc, format: CliFormat, e = env(), frame = 1, output = `/out/saida.${format}`): string => {
  const r = planCliExport(doc, { output, format, frame }, e);
  if (r.ok) throw new Error('esperava erro');
  return r.message;
};
const mcp = <K extends McpFilePlan['kind']>(doc: Doc, e: CliExportEnv, tool: string, args: Record<string, unknown>, kind: K): Extract<McpFilePlan, { kind: K }> => {
  const r = runFileTool(worldOf([openDoc(1, doc)]), mcpEnv(e), tool, args);
  if (r === null || !r.ok) throw new Error(r === null ? 'não é ferramenta' : r.message);
  expect(r.value.kind).toBe(kind);
  return r.value as Extract<McpFilePlan, { kind: K }>;
};

const REMEMBERED: ExportPrefs = {
  ...FACTORY_EXPORT_PREFS,
  png: { resolution: 144, include: 'full', colors: 'bit8', filter: 'paeth', interlaced: true, smooth: false, dither: true },
  jpeg: { resolution: 96, include: 'full', quality: 80, progressive: true },
  gif: { resolution: 36, colors: 64, interlace: true, transparent: false, smooth: true, dither: false, animation: 5 },
  video: { width: 200, quality: 70 },
  html: { fitToWindow: false, includeSound: false },
};

describe('planCliExport', () => {
  it('png e jpeg pedem o mesmo que o export_image sem opções', () => {
    for (const e of [env(), env({ exportPrefs: REMEMBERED })]) {
      for (const [format, file] of [['png', 'a.png'], ['jpeg', 'a.jpg'], ['svg', 'a.svg'], ['dxf', 'a.dxf']] as const) {
        const doc = drawn();
        for (const frame of [1, 3]) {
          const p = plan(doc, format, e, `/out/${file}`, frame);
          const m = mcp(doc, e, 'export_image', { path: `/out/${file}`, frame }, 'image');
          expect(p.job, `${file} quadro ${frame}`).toEqual({ kind: 'image', doc, source: m.source, request: m.request });
          expect(p.pdfPage).toBeUndefined();
        }
      }
    }
    // As opções lembradas valem, o Filter do PNG é sempre None.
    expect(plan(drawn(), 'png', env({ exportPrefs: REMEMBERED })).job).toMatchObject({ request: { format: 'png', options: { resolution: 144, include: 'full', colors: 'bit8', filter: 'none', interlaced: true } } });
    expect(plan(drawn(), 'jpeg', env({ exportPrefs: REMEMBERED })).job).toMatchObject({ request: { format: 'jpeg', options: { resolution: 96, quality: 80 } } });
    // O quadro N é o índice N − 1 da primeira cena.
    expect(plan(drawn(), 'png', env(), '/out/a.png', 4).job).toMatchObject({ source: { frame: 3 } });
  });

  it('gif, mp4, webm e swf pedem o mesmo que o export_movie sem opções', () => {
    for (const e of [env(), env({ exportPrefs: REMEMBERED })]) {
      const doc = drawn();
      const gif = mcp(doc, e, 'export_movie', { path: '/out/a.gif' }, 'movie');
      expect(gif.request.format).toBe('gif');
      expect(plan(doc, 'gif', e).job).toEqual({ kind: 'gif', doc, options: (gif.request as { options: unknown }).options });
      for (const format of ['mp4', 'webm'] as const) {
        const m = mcp(doc, e, 'export_movie', { path: `/out/a.${format}` }, 'movie');
        const request = m.request as { format: string; size: { width: number; height: number }; quality: number; sound: 'disable' | 'mono' | 'stereo' };
        expect(plan(doc, format, e).job, format).toEqual({ kind: 'video', doc, format, size: request.size, quality: request.quality, sound: request.sound });
      }
      expect(mcp(doc, e, 'export_movie', { path: '/out/a.swf' }, 'movie').request).toEqual({ format: 'swf' });
      expect(plan(doc, 'swf', e).job).toEqual({ kind: 'swf', doc, settings: publishSettingsOf(doc), deviceFaces: false });
    }
    // O tamanho do vídeo vem da Width lembrada (200 de 550 x 400 = 145) e o GIF da Resolution lembrada.
    expect(plan(drawn(), 'webm', env({ exportPrefs: REMEMBERED })).job).toMatchObject({ size: { width: 200, height: 145 }, quality: 70 });
    expect(plan(drawn(), 'gif', env({ exportPrefs: REMEMBERED })).job).toMatchObject({ options: { resolution: 36, colors: 64, animation: 5 } });
  });

  it('html pede o mesmo que o export_html sem opções', () => {
    for (const e of [env(), env({ exportPrefs: REMEMBERED, slideNumber: true })]) {
      const doc = drawn();
      const m = mcp(doc, e, 'export_html', { path: '/out/Aula 02.html' }, 'html');
      const p = plan(doc, 'html', e, '/out/Aula 02.html');
      expect(p.job).toEqual({ kind: 'html', doc, options: m.options, player: '/* player */' });
      expect(p.job).toMatchObject({ options: { title: 'Aula 02' } });
    }
    expect(plan(drawn(), 'html', env({ exportPrefs: REMEMBERED }), 'C:\\pasta\\x.htm').job).toMatchObject({ options: { title: 'x', fitToWindow: false } });
  });

  it('pdf exporta o SVG do quadro numa folha do tamanho do palco', () => {
    const doc = { ...drawn(), width: 320, height: 200 };
    const p = plan(doc, 'pdf', env(), '/out/a.pdf', 2);
    expect(p.job).toMatchObject({ kind: 'image', request: { format: 'svg' }, source: { frame: 1 } });
    expect(p.pdfPage).toEqual({ width: 320, height: 200 });
    expect(p.job).toEqual(plan(doc, 'svg', env(), '/out/a.svg', 2).job);
  });

  it('quadro fora da Timeline é erro com o intervalo', () => {
    const doc = drawn();
    expect(message(doc, 'png', env(), 6)).toBe('Frame 6 is outside the timeline (1 to 5).');
    expect(message(doc, 'pdf', env(), 6)).toBe('Frame 6 is outside the timeline (1 to 5).');
    expect(message(doc, 'svg', env(), 7)).toBe('Frame 7 is outside the timeline (1 to 5).');
    expect(planCliExport(doc, { output: '/o/a.png', format: 'png', frame: 5 }, env()).ok).toBe(true);
    // O documento de um quadro só aceita o 1; o 2 já é erro.
    expect(message(createDocument('b'), 'png', env(), 2)).toBe('Frame 2 is outside the timeline (1 to 1).');
    expect(planCliExport(createDocument('b'), { output: '/o/a.png', format: 'png', frame: 1 }, env()).ok).toBe(true);
    // O quadro só vale para as imagens de um quadro: o filme sai inteiro.
    expect(planCliExport(doc, { output: '/o/a.gif', format: 'gif', frame: 99 }, env()).ok).toBe(true);
  });

  it('vídeo que o computador não codifica é erro', () => {
    expect(message(drawn(), 'mp4', env({ videoFormats: ['webm'] }))).toBe(videoUnavailableText('mp4', ['webm']));
    expect(message(drawn(), 'mp4', env({ videoFormats: ['webm'] }))).toBe('This computer cannot encode MP4 video. Use WebM, GIF or SWF.');
    expect(message(drawn(), 'webm', env({ videoFormats: [] }))).toBe('This computer cannot encode WebM video. Use GIF or SWF.');
    expect(planCliExport(drawn(), { output: '/o/a.gif', format: 'gif', frame: 1 }, env({ videoFormats: [] })).ok).toBe(true);
  });

  it('imagem grande demais e Resolution fora da faixa são o aviso da janela', () => {
    const big: ExportPrefs = { ...FACTORY_EXPORT_PREFS, png: { ...FACTORY_EXPORT_PREFS.png, resolution: 1200, include: 'full' }, gif: { ...FACTORY_EXPORT_PREFS.gif, resolution: 1200 } };
    expect(message(drawn(), 'png', env({ exportPrefs: big }))).toBe(EXPORT_ALERTS.tooLarge);
    expect(message(drawn(), 'gif', env({ exportPrefs: big }))).toBe(EXPORT_ALERTS.tooLarge);
    const bad: ExportPrefs = { ...FACTORY_EXPORT_PREFS, png: { ...FACTORY_EXPORT_PREFS.png, resolution: 0 } };
    expect(message(drawn(), 'png', env({ exportPrefs: bad }))).toBe(EXPORT_ALERTS.resolution);
  });

  it('apresentação só exporta html', () => {
    const slides = screensDocument(1);
    for (const format of ['png', 'jpeg', 'svg', 'pdf', 'dxf', 'gif', 'swf', 'mp4', 'webm'] as const) expect(message(slides, format), format).toBe('This document has screens: only .html can be exported for it.');
    const p = plan(slides, 'html', env(), '/out/slides.html');
    expect(p.job).toMatchObject({ kind: 'html', options: { title: 'slides' } });
    const form = { ...slides, screens: { ...slides.screens!, screens: slides.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    expect(message(form, 'html')).toBe('This document is a screen application: it cannot be exported to HTML.');
  });

  it('não muda o documento recebido', () => {
    const doc = drawn();
    const before = JSON.stringify(doc);
    for (const format of ['png', 'jpeg', 'svg', 'pdf', 'dxf', 'gif', 'swf', 'mp4', 'webm', 'html'] as const) plan(doc, format);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe('figurePdfHtml', () => {
  it('figurePdfHtml: folha em pt, margem 0, svg esticado', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="550" height="400" viewBox="0 0 550 400"><g/></svg>\n';
    const html = figurePdfHtml(svg, 550, 400);
    expect(html).toContain('@page { size: 550pt 400pt; margin: 0; }');
    expect(html).toMatch(/svg \{[^}]*display: block;[^}]*width: 550pt;[^}]*height: 400pt;/);
    expect(html).toMatch(/html, body \{[^}]*margin: 0;/);
    expect(html).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="550" height="400" viewBox="0 0 550 400"><g/></svg>');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(figurePdfHtml('<?xml version="1.0"?>\n' + svg, 10.5, 20)).not.toContain('<?xml');
    expect(figurePdfHtml(svg, 10.5, 20)).toContain('size: 10.5pt 20pt');
    // Sem fundo: a figura é o SVG do Export Image, que também não tem.
    expect(html).not.toMatch(/background(-color)?:\s*(#|rgb|white)/i);
  });
});

describe('cliFileWarnings', () => {
  it('o que ficou de fora do arquivo, a fonte que falta e as linhas do Output viram um aviso por linha', () => {
    const lines = cliFileWarnings({
      notice: { text: '"a.fla" was opened without some of its content.', groups: [{ heading: 'Not supported by Flush:', items: ['ActionScript in 2 frames', '1 compiled clip'] }, { heading: 'Could not be read:', items: ['1 text field'] }] },
      missingFonts: ['ArialMT', 'Tahoma-Bold'],
      output: ['a.fla: 3 rectangle primitive(s) converted to Drawing Object(s).'],
    });
    expect(lines).toEqual([
      'Warning: "a.fla" was opened without some of its content. Not supported by Flush: ActionScript in 2 frames, 1 compiled clip. Could not be read: 1 text field.',
      'Warning: the font ArialMT is not installed; another font is used in its place.',
      'Warning: the font Tahoma-Bold is not installed; another font is used in its place.',
      'Warning: a.fla: 3 rectangle primitive(s) converted to Drawing Object(s).',
    ]);
  });

  it('um arquivo sem nada a avisar não leva linha nenhuma', () => {
    expect(cliFileWarnings({ notice: null, missingFonts: [], output: [] })).toEqual([]);
  });

  it('cliWarningLines põe o prefixo em cada linha do Output e não repete o de quem já o tem', () => {
    expect(cliWarningLines(['uma', 'Warning: duas'])).toEqual(['Warning: uma', 'Warning: duas']);
  });
});

describe('o som do vídeo', () => {
  it('o vídeo leva o som proposto', () => {
    const base = createDocument('a');
    const item = { kind: 'sound', id: 's', name: 's', rate: 1, bits: 8, stereo: false, sampleCount: 10, samples: new Uint8Array(10) } as const;
    const [layer] = base.timelines[0]!.layers;
    const keyframes = layer!.keyframes.map((k) => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 's' } }));
    const doc: Doc = { ...base, media: [item], timelines: [{ ...base.timelines[0]!, layers: [{ ...layer!, keyframes }] }] };
    expect(plan(doc, 'mp4').job).toMatchObject({ kind: 'video', sound: 'mono' });
    expect(plan(base, 'webm').job).toMatchObject({ sound: 'disable' });
  });
});
