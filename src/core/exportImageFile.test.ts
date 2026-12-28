// A regra do arquivo da imagem (PNG, JPEG, SVG e DXF) sem tela: o desenho entra por parâmetro. Os bytes sem parar são os do exportBytes de antes.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, createLayer, type Doc } from './document';
import { FACTORY_JPEG_OPTIONS, FACTORY_PNG_OPTIONS } from './exportDialog';
import { exportPlan, exportSource, type ExportPlan, type ExportRequest } from './exportImage';
import { exportDxf } from './dxf/dxfExport';
import { exportImageFile, imageStepsTotal, IMAGE_PROGRESS_TITLE, type ImageExportDeps } from './exportImageFile';
import { encodeJpeg } from './jpeg';
import { assemblePng, pngParts, type RgbaImage } from './png';
import { rectangleShape } from './shape';
import { exportSvg } from './svgExport';
import { screensDocument } from './screensScenario';
import { slideSource } from './slideshow';
import type { FontEnvironment } from './text/fonts';

const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d));
const same = (a: Uint8Array | null, b: Uint8Array): boolean => a !== null && Buffer.from(a).equals(Buffer.from(b));

const doc = (): Doc => {
  const d = createDocument('t');
  const layer = { ...createLayer(1), keyframes: [{ ...blankKeyframe(0, 1), shape: rectangleShape({ left: 10, top: 10, right: 60, bottom: 40 }, { color: '#ff0000' }, { color: '#000000', thickness: 2 }) }] };
  return { ...d, width: 80, height: 60, backgroundColor: '#336699', timelines: [{ ...d.timelines[0]!, layers: [layer] }] };
};
const source = () => exportSource(doc(), null, 0);

/** Um desenho falso: pixels determinados pelo plano e pelo fundo (null = transparente), com um registro do que foi pedido. */
function depsOf(over: Partial<ImageExportDeps> = {}): { deps: ImageExportDeps; calls: string[]; progress: [number, number][] } {
  const calls: string[] = [];
  const progress: [number, number][] = [];
  const deps: ImageExportDeps = {
    render: (plan: ExportPlan, background: string | null): RgbaImage => {
      calls.push(`render:${background ?? 'null'}`);
      return fakeImage(plan, background);
    },
    deflate: async (raw) => {
      calls.push('deflate');
      return deflate(raw);
    },
    fonts: NO_FONTS,
    gate: () => 'go',
    progress: (done, total) => progress.push([done, total]),
    ...over,
  };
  return { deps, calls, progress };
}
function fakeImage(plan: ExportPlan, background: string | null): RgbaImage {
  const data = new Uint8Array(plan.width * plan.height * 4);
  const bg = background ? [parseInt(background.slice(1, 3), 16), parseInt(background.slice(3, 5), 16), parseInt(background.slice(5, 7), 16), 255] : [0, 0, 0, 0];
  for (let i = 0; i < plan.width * plan.height; i++) {
    const x = i % plan.width;
    const inside = x > 3 && x < plan.width - 3 && Math.floor(i / plan.width) > 3;
    data.set(inside ? [200, (i * 7) & 255, 30, 255] : bg, i * 4);
  }
  return { width: plan.width, height: plan.height, data };
}

const png = (over: Partial<typeof FACTORY_PNG_OPTIONS> = {}): ExportRequest => ({ format: 'png', options: { ...FACTORY_PNG_OPTIONS, include: 'full', ...over } });
const jpegOptions = { ...FACTORY_JPEG_OPTIONS, include: 'full' as const, quality: 80, progressive: true };
const jpeg: ExportRequest = { format: 'jpeg', options: jpegOptions };
const svg: ExportRequest = { format: 'svg' };
const dxf: ExportRequest = { format: 'dxf' };

describe('exportImageFile', () => {
  it('o título da janela de progresso é o do Export Image, sem a marca', () => {
    expect(IMAGE_PROGRESS_TITLE).toBe('Exporting');
  });

  it('imageStepsTotal: PNG 3, JPEG 2, SVG e DXF 1', () => {
    expect(imageStepsTotal(png())).toBe(3);
    expect(imageStepsTotal(png({ colors: 'bit8', interlaced: true }))).toBe(3);
    expect(imageStepsTotal(jpeg)).toBe(2);
    expect(imageStepsTotal(svg)).toBe(1);
    expect(imageStepsTotal(dxf)).toBe(1);
  });

  it('exportImageFile sem parar dá os bytes de antes: PNG 24 bit, 24 bit com alfa (fundo null), 8 bit, JPEG sobre o fundo, SVG em UTF-8', async () => {
    const s = source();
    for (const colors of ['bit24', 'bit24alpha', 'bit8'] as const) {
      const o = { ...FACTORY_PNG_OPTIONS, include: 'full' as const, colors, filter: 'adaptive' as const, interlaced: colors === 'bit8' };
      const plan = exportPlan(s, o.include, o.resolution);
      const parts = pngParts(fakeImage(plan, colors === 'bit24alpha' ? null : s.background), { colors, filter: o.filter, interlaced: o.interlaced });
      const expected = assemblePng(parts.header, deflate(parts.scanlines));
      const d = depsOf();
      const got = await exportImageFile(s, { format: 'png', options: o }, d.deps);
      expect(same(got, expected), colors).toBe(true);
      // O fundo: o do documento, e nenhum no 24 bit com alfa.
      expect(d.calls[0]).toBe(colors === 'bit24alpha' ? 'render:null' : `render:${s.background}`);
    }
    const jplan = exportPlan(s, jpegOptions.include, jpegOptions.resolution);
    const jpegExpected = encodeJpeg(fakeImage(jplan, s.background), { quality: jpegOptions.quality, progressive: jpegOptions.progressive, dpi: jpegOptions.resolution });
    expect(same(await exportImageFile(s, jpeg, depsOf().deps), jpegExpected)).toBe(true);
    const text = await exportImageFile(s, svg, depsOf().deps);
    expect(same(text, new TextEncoder().encode(exportSvg(s, NO_FONTS)))).toBe(true);
    expect(new TextDecoder().decode(text!)).toContain('<svg');
  });

  it('o progresso: 1, 2 e 3 de 3 (PNG: desenhar, filtrar, comprimir); 1 e 2 de 2 (JPEG); 1 de 1 (SVG e DXF)', async () => {
    const run = async (r: ExportRequest) => {
      const d = depsOf();
      await exportImageFile(source(), r, d.deps);
      return d.progress;
    };
    expect(await run(png())).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(await run(jpeg)).toEqual([[1, 2], [2, 2]]);
    expect(await run(svg)).toEqual([[1, 1]]);
    expect(await run(dxf)).toEqual([[1, 1]]);
  });

  it('o DXF sai de exportDxf sem desenhar em tela nem comprimir, e o stop antes do passo não gera arquivo', async () => {
    const s = source();
    const d = depsOf();
    const got = await exportImageFile(s, dxf, d.deps);
    expect(same(got, exportDxf(s, NO_FONTS))).toBe(true);
    expect(d.calls).toEqual([]);
    expect(new TextDecoder('latin1').decode(got!)).toContain('POLYLINE');
    expect(await exportImageFile(s, dxf, depsOf({ gate: () => 'stop' }).deps)).toBeNull();
  });

  it('exportImageFile: stop antes do 1º passo não desenha; stop depois do desenho não codifica', async () => {
    for (const request of [png(), jpeg, svg, dxf]) {
      const first = depsOf({ gate: () => 'stop' });
      expect(await exportImageFile(source(), request, first.deps)).toBeNull();
      expect(first.calls).toEqual([]);
      expect(first.progress).toEqual([]);
    }
    // PNG: o stop no 2º gate (depois do desenho) não filtra nem comprime.
    let n = 0;
    const after = depsOf({ gate: () => (n++ < 1 ? 'go' : 'stop') });
    expect(await exportImageFile(source(), png(), after.deps)).toBeNull();
    expect(after.calls).toEqual(['render:null']);
    expect(after.progress).toEqual([[1, 3]]);
    // JPEG: o stop depois do desenho não codifica (nenhum 2º progresso).
    let m = 0;
    const jp = depsOf({ gate: () => (m++ < 1 ? 'go' : 'stop') });
    expect(await exportImageFile(source(), jpeg, jp.deps)).toBeNull();
    expect(jp.progress).toEqual([[1, 2]]);
    // PNG: o stop no 3º gate (antes de comprimir) não chama o deflate.
    let k = 0;
    const late = depsOf({ gate: () => (k++ < 2 ? 'go' : 'stop') });
    expect(await exportImageFile(source(), png(), late.deps)).toBeNull();
    expect(late.calls.includes('deflate')).toBe(false);
    expect(late.progress).toEqual([[1, 3], [2, 3]]);
  });

  it('o gate pendente deixa o passo parado até a resposta', async () => {
    let release!: (v: 'go' | 'stop') => void;
    const d = depsOf({ gate: () => new Promise((r) => (release = r)) });
    const waiting = exportImageFile(source(), jpeg, d.deps);
    await new Promise((r) => setTimeout(r, 10));
    expect(d.calls).toEqual([]);
    release('stop');
    expect(await waiting).toBeNull();
  });

  it('não muta a fonte', async () => {
    const s = source();
    const before = JSON.stringify(s);
    await exportImageFile(s, png(), depsOf().deps);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('um slide de apresentação', () => {
  it('um slide sai em PNG e JPEG com o plano da caixa dele e o fundo do documento', async () => {
    const slides = screensDocument();
    const slide = slideSource(slides, slides.screens!.screens[1]!.id, 0)!;
    for (const include of ['minimum', 'full'] as const) {
      const plan = exportPlan(slide, include, 72);
      for (const [request, background] of [
        [png({ include, colors: 'bit24' }), slides.backgroundColor],
        [png({ include, colors: 'bit24alpha' }), null],
        [{ format: 'jpeg', options: { ...jpegOptions, include } } as ExportRequest, slides.backgroundColor],
      ] as const) {
        const seen: [ExportPlan, string | null][] = [];
        const { deps } = depsOf({ render: (p, b) => (seen.push([p, b]), fakeImage(p, b)) });
        expect(await exportImageFile(slide, request, deps)).not.toBeNull();
        expect(seen).toEqual([[plan, background]]);
      }
    }
  });
});
