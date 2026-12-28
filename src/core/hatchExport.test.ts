// A hachura nas exportações que não a têm: SVG, folha da impressão, DXF, SWF e a página do HTML Canvas recebem o vetor recortado; o relatório da conversão chega ao Output.
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { createDocument, createLayer, type Doc, type SymbolItem } from './document';
import { exportDxf } from './dxf/dxfExport';
import { FACTORY_EXPORT_PREFS } from './exportDialog';
import { exportSource, type ExportRequest } from './exportImage';
import { exportImageFile, type ImageExportDeps } from './exportImageFile';
import { convertHatchDocument, convertHatchSource, hatchOutputLines, HATCH_CONVERT_MAX_EDGES, type HatchConversionReport } from './hatchConvert';
import { buildHtmlMovie } from './htmlCanvas/build';
import { exportHtml } from './htmlCanvas/exportHtml';
import { runFileTool, type McpFileEnv, type McpFilePlan } from './mcp/files';
import { openDoc, worldOf } from './mcp/mcpFixtures';
import { FACTORY_PAGE_SETUP } from './pageSetup';
import { printPageSvg, printPlan } from './printLayout';
import { FACTORY_PUBLISH } from './publish';
import { hatchFill, rectangleShape, shapeFaces, type Shape } from './shape';
import { exportSwf, type SwfExportDeps } from './swfExport';
import { readSwf, type ReadShape } from './swfRead';
import type { FontEnvironment } from './text/fonts';
import { screensDocument } from './screensScenario';
import { slideSource } from './slideshow';
import { exportSvg } from './svgExport';

const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
const inflate = (d: Uint8Array): Uint8Array => new Uint8Array(inflateSync(d));
const deflate = async (d: Uint8Array): Promise<Uint8Array> => new Uint8Array(deflateSync(d));
const textOf = (bytes: Uint8Array | null): string => Buffer.from(bytes ?? new Uint8Array()).toString('latin1');
const RED = '#cc0000';

const hatched = (preset: 'horizontal' | 'grid' | 'dots', l: number, t: number, r: number, b: number, color = RED): Shape =>
  rectangleShape({ left: l, top: t, right: r, bottom: b }, hatchFill({ source: { preset }, matrix: IDENTITY, color }), null);
const symbolHatched = (symbolId: string, l: number, t: number, r: number, b: number): Shape =>
  rectangleShape({ left: l, top: t, right: r, bottom: b }, hatchFill({ source: { symbolId }, matrix: IDENTITY }), null);
const hatchSymbol = (id: string, shape: Shape): SymbolItem => {
  const layer = createLayer(1);
  return { id, name: id, symbolType: 'graphic', hatch: true, timeline: { name: id, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] } };
};
const docWith = (shape: Shape, library?: SymbolItem[]): Doc => {
  const d = createDocument('h');
  const layer = d.timelines[0]!.layers[0]!;
  return { ...d, ...(library ? { library } : {}), timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] }] };
};

const imageDeps = (over: Partial<ImageExportDeps> = {}): ImageExportDeps => ({
  render: () => {
    throw new Error('sem desenho em tela');
  },
  deflate,
  fonts: NO_FONTS,
  gate: () => 'go',
  progress: () => undefined,
  ...over,
});
const swfDeps = (over: Partial<SwfExportDeps> = {}): SwfExportDeps => ({
  fonts: NO_FONTS,
  pixels: async () => {
    throw new Error('sem bitmap');
  },
  deflate,
  gate: () => 'go',
  progress: () => undefined,
  ...over,
});
const svgOf = async (doc: Doc): Promise<string> => Buffer.from((await exportImageFile(exportSource(doc, null, 0), { format: 'svg' }, imageDeps()))!).toString('utf8');

describe('a hachura nas exportações em vetor', () => {
  const doc = docWith(hatched('horizontal', 20, 20, 120, 100));
  const pieces = shapeFaces(convertHatchDocument(doc).doc.timelines[0]!.layers[0]!.keyframes[0]!.shape);

  it('o SVG do pedido de imagem leva os pedaços, sem caminho invisível', async () => {
    const svg = await svgOf(doc);
    // Uma faixa de 1 px a cada 8 px dentro da região: 10 faixas (y de 20 a 100), cada uma um caminho de uma cor.
    expect(pieces).toHaveLength(10);
    expect(svg.match(/fill="#cc0000"/g)).toHaveLength(1);
    expect(svg).not.toMatch(/fill-opacity="0"|#00000000|fill="none"/);
    // O desenho em si: um caminho com um laço por faixa (um M e um Z por faixa).
    const d = /<path[^>]*fill="#cc0000"[^>]*d="([^"]*)"|<path[^>]*d="([^"]*)"[^>]*fill="#cc0000"/.exec(svg);
    const path = d?.[1] ?? d?.[2] ?? '';
    expect(path.match(/M/g)).toHaveLength(10);
  });

  it('a folha da impressão leva os mesmos pedaços do SVG', () => {
    const pages = printPlan(doc, { ...FACTORY_PAGE_SETUP, layout: 'actual', frames: 'first' });
    const sheet = printPageSvg(doc, pages[0]!, 0);
    expect(sheet).not.toMatch(/fill-opacity="0"|#00000000/);
    const mine = (sheet.match(/ d="[^"]*"/g) ?? []).filter((p) => p.includes('M'));
    expect(mine.some((p) => (p.match(/M/g) ?? []).length === 10)).toBe(true);
    // O documento sem hachura sai com o mesmo texto de antes (a conversão devolve a mesma fonte).
    const plain = docWith(rectangleShape({ left: 20, top: 20, right: 120, bottom: 100 }, { color: RED }, null));
    expect(convertHatchSource(exportSource(plain, null, 0)).source.timeline).toBe(exportSource(plain, null, 0).timeline);
  });

  it('o DXF leva o contorno de cada pedaço', () => {
    const text = textOf(exportDxf(exportSource(doc, null, 0), NO_FONTS));
    // Um POLYLINE por faixa (o arquivo grava todo preenchimento como o contorno), na cor mais próxima da tabela.
    expect(text.match(/\nPOLYLINE\r?\n/g)).toHaveLength(pieces.length);
    expect(text.match(/\nSEQEND\r?\n/g)).toHaveLength(pieces.length);
  });

  it('o SWF do pedido de exportação leva os pedaços', async () => {
    const made = await exportSwf(doc, FACTORY_PUBLISH, swfDeps());
    expect(made.bytes).not.toBeNull();
    const swf = readSwf(made.bytes!, inflate);
    const shapes = [...swf.definitions.values()].filter((d): d is ReadShape => d.kind === 'shape');
    expect(shapes.length).toBeGreaterThan(0);
    const fills = shapes.flatMap((s) => s.fillStyles.map((f) => f.color));
    expect(fills).toContain(RED);
    // Nenhum estilo de preenchimento invisível (a amostra da hachura) no arquivo.
    expect(fills.every((c) => c === RED)).toBe(true);
    // Sem pedido de relatório o resultado é o mesmo (o gancho só avisa).
    const again = await exportSwf(doc, FACTORY_PUBLISH, swfDeps({ onHatch: () => undefined }));
    expect(Buffer.from(again.bytes!).equals(Buffer.from(made.bytes!))).toBe(true);
  });

  it('o plano do MCP e o da interface pedem o mesmo trabalho e dão os mesmos bytes', async () => {
    const env: McpFileEnv = { busy: null, fileBusy: false, exporting: false, platform: 'win32', exportPrefs: FACTORY_EXPORT_PREFS, videoFormats: ['mp4', 'webm'], slideNumber: false };
    const world = worldOf([openDoc(1, doc)]);
    for (const [ext, format] of [['svg', 'svg'], ['dxf', 'dxf']] as const) {
      const planned = runFileTool(world, env, 'export_image', { path: `C:\\out\\h.${ext}` });
      if (!planned?.ok) throw new Error(planned && !planned.ok ? planned.message : 'sem plano');
      const plan = planned.value as Extract<McpFilePlan, { kind: 'image' }>;
      const request: ExportRequest = { format };
      expect(plan.request).toEqual(request);
      const viaMcp = await exportImageFile(plan.source, plan.request, imageDeps());
      const viaWindow = await exportImageFile(exportSource(doc, null, 0), request, imageDeps());
      expect(Buffer.from(viaMcp!).equals(Buffer.from(viaWindow!)), ext).toBe(true);
      expect(viaMcp!.length, ext).toBeGreaterThan(0);
    }
    // O tamanho que o plano do DXF diz é o da caixa dos pedaços, não a da região: as faixas vão de y 24 (a 1ª, múltiplo de 8) a 97 (a última de 1 px) e de x 20 a 120.
    const dxf = runFileTool(world, env, 'export_image', { path: 'C:\\out\\h.dxf' });
    if (!dxf?.ok) throw new Error('sem plano');
    const planned = dxf.value as Extract<McpFilePlan, { kind: 'image' }>;
    expect(planned.width).toBeCloseTo(100, 6);
    expect(planned.height).toBeCloseTo(73, 6);
  });
});

describe('a hachura na página do HTML Canvas', () => {
  it('a página HTML recebe a hachura de símbolo em formas e mantém as prontas', async () => {
    const tile = hatchSymbol('sym-h', rectangleShape({ left: 0, top: 0, right: 3, bottom: 3 }, { color: '#00aa00' }, null));
    const d = docWith(
      // A pronta (desenhada pela página) e a de símbolo (a página não tem a Library) na mesma forma.
      (() => {
        const a = hatched('horizontal', 10, 10, 60, 60);
        const b = symbolHatched('sym-h', 80, 10, 130, 60);
        return { edges: [...a.edges, ...b.edges] };
      })(),
      [tile],
    );
    const { movie } = buildHtmlMovie(d);
    const fills = movie.paints.flatMap((p) => ('fill' in p ? [p.fill] : []));
    // A pronta segue como hachura para a página desenhar; a de símbolo virou forma: cor do símbolo e nenhuma hachura de símbolo.
    expect(fills.some((f) => f.hatch && 'preset' in f.hatch.source)).toBe(true);
    expect(fills.some((f) => f.hatch && 'symbolId' in f.hatch.source)).toBe(false);
    expect(fills.some((f) => f.color === '#00aa00')).toBe(true);
    // O documento só com pronta: a mesma coisa que antes (nada convertido, mesmo objeto).
    const onlyPreset = docWith(hatched('grid', 10, 10, 60, 60));
    expect(convertHatchDocument(onlyPreset, 'symbol').doc).toBe(onlyPreset);
    // E o relatório sai pelo gancho antes do primeiro passo, com a conversão de escopo de símbolo.
    const seen: HatchConversionReport[] = [];
    const out = await exportHtml(d, { title: 't', fitToWindow: true, slideNumber: false, includeSound: true }, {
      fonts: NO_FONTS,
      payload: { catalog: [], mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [] },
      bitmap: async () => ({ mime: 'image/png', bytes: new Uint8Array([1]) }),
      player: '/* player */',
      gate: () => 'go',
      progress: () => undefined,
      onHatch: (r) => seen.push(r),
    });
    expect(out.bytes).not.toBeNull();
    expect(seen).toEqual([{ converted: 1, tweens: 0, dense: 0 }]);
  });
});

describe('a hachura densa no Output', () => {
  it('a hachura densa chega pelo onHatch e vira linha do Output', async () => {
    // Dots num retângulo enorme: mais células × arestas que o teto; a conta é a estimativa, sem montar nada.
    const side = Math.ceil(Math.sqrt(HATCH_CONVERT_MAX_EDGES / 8) + 1) * 8 * 2;
    const dense = docWith(hatched('dots', 0, 0, side, side));
    const seen: HatchConversionReport[] = [];
    const bytes = await exportImageFile(exportSource(dense, null, 0), { format: 'svg' }, imageDeps({ onHatch: (r) => seen.push(r) }));
    expect(bytes).not.toBeNull();
    expect(seen).toEqual([{ converted: 0, tweens: 0, dense: 1 }]);
    expect(hatchOutputLines('densa.svg', seen[0]!)).toEqual(['1 hatch fill in "densa.svg" had too many tiles to become shapes and stayed empty.']);
    // O mesmo pelo SWF.
    const swfSeen: HatchConversionReport[] = [];
    const made = await exportSwf(dense, FACTORY_PUBLISH, swfDeps({ onHatch: (r) => swfSeen.push(r) }));
    expect(made.bytes).not.toBeNull();
    expect(swfSeen).toEqual([{ converted: 0, tweens: 0, dense: 1 }]);
    // Documento sem hachura: o gancho nunca é chamado.
    const plain = docWith(rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: RED }, null));
    const none: HatchConversionReport[] = [];
    await exportImageFile(exportSource(plain, null, 0), { format: 'svg' }, imageDeps({ onHatch: (r) => none.push(r) }));
    await exportSwf(plain, FACTORY_PUBLISH, swfDeps({ onHatch: (r) => none.push(r) }));
    expect(none).toEqual([]);
  });

  it('com o arquivo já montado, o SWF não converte de novo nem chama o gancho', async () => {
    const d = docWith(hatched('horizontal', 0, 0, 40, 40));
    const first = await exportSwf(d, FACTORY_PUBLISH, swfDeps());
    const seen: HatchConversionReport[] = [];
    const again = await exportSwf(d, FACTORY_PUBLISH, swfDeps({ built: first.bytes!, onHatch: (r) => seen.push(r) }));
    expect(again.bytes).toBe(first.bytes);
    expect(seen).toEqual([]);
  });
});

describe('a hachura num slide', () => {
  it('o SVG de um slide leva os pedaços das telas e o aviso conta cada hachura uma vez', async () => {
    const art = hatchSymbol('h-1', rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: RED }, null));
    const layered = (shape: Shape) => ({ name: 't', layers: [{ ...createLayer(1), keyframes: [{ ...createLayer(1).keyframes[0]!, shape }] }] });
    const base = screensDocument(2);
    const doc: Doc = {
      ...base,
      library: [art],
      timelines: [layered(hatched('horizontal', -50, -50, 50, 50))],
      screens: { ...base.screens!, screens: base.screens!.screens.map((s, i) => (i === 0 ? { ...s, timeline: layered(symbolHatched('h-1', -100, -100, -80, -80)) } : s)) },
    };
    const source = slideSource(doc, base.screens!.screens[1]!.id, 0)!;
    const made = convertHatchSource(source);
    expect(made.report.converted).toBe(2);
    expect(convertHatchSource(source)).toBe(made);
    expect(made.source.slide).toHaveLength(2);
    expect(exportSvg(source)).toContain(RED);
    const reports: HatchConversionReport[] = [];
    await exportImageFile(source, { format: 'svg' }, { render: () => { throw new Error('sem tela'); }, deflate, fonts: NO_FONTS, gate: () => 'go', progress: () => undefined, onHatch: (r) => reports.push(r) });
    expect(reports).toEqual([made.report]);
    const plain = slideSource(screensDocument(), 'screen-2', 0)!;
    expect(convertHatchSource(plain).source).toBe(plain);
  });
});
