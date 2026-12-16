import { describe, expect, it } from 'vitest';
import { createDocument } from '../document';
import { fakeEnvironment } from '../text/fixtures';
import type { FontFaceInfo } from '../text/sfnt';
import { preferUserFaces, type FontLoadResult } from '../text/userFonts';
import { MCP_BUSY_TEXT } from './edit';
import { MCP_FILE_BUSY_TEXT } from './files';
import { fontFamilies, fontToolResult, runFontTool, type McpFontEnv, type McpFontFamily, type McpFontPlan } from './fonts';
import { createMcpHarness, type McpHarnessCall } from './harness';
import { editorOf } from './mcpFixtures';
import type { McpToolResult } from './protocol';
import type { McpOutcome } from './world';

const SYSTEM = 'C:\\Windows\\Fonts\\';
const DATA = 'D:\\ud\\fonts\\';
const face = (family: string, style: string, postScript: string, file: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => ({
  file, index: 0, family, style, postScript, fullName: `${family} ${style}`, bold: /Bold/.test(style), italic: /Italic/.test(style), outlines: 'truetype', ...over,
});
const sys = (family: string, style: string, postScript: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => face(family, style, postScript, `${SYSTEM}${postScript}.ttf`, over);
const usr = (family: string, style: string, postScript: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => face(family, style, postScript, `${DATA}${postScript}.ttf`, over);

const ARCHIVO = usr('Archivo Black', 'Regular', 'ArchivoBlack-Regular');
const SYSTEM_FACES: readonly FontFaceInfo[] = [
  sys('Arial', 'Regular', 'ArialMT'),
  sys('Arial', 'Bold', 'Arial-BoldMT'),
  sys('Arial', 'Italic', 'Arial-ItalicMT'),
  sys('Arial', 'Bold Italic', 'Arial-BoldItalicMT'),
  sys('Segoe UI Light', 'Regular', 'SegoeUI-Light', { typographicFamily: 'Segoe UI', typographicStyle: 'Light' }),
  sys('Segoe UI', 'Regular', 'SegoeUI'),
];
const DEVICE_KEYS = ['_sans', '_serif', '_typewriter', '_ゴシック', '_等幅'];
const STANDARD = ['Regular', 'Italic', 'Bold', 'Bold Italic'];

const env = (over: Partial<McpFontEnv> = {}): McpFontEnv => ({ busy: null, fileBusy: false, platform: 'win32', catalog: [], loaded: [], ...over });
const linux = (over: Partial<McpFontEnv> = {}) => env({ platform: 'linux', ...over });

/** O plano ok de uma chamada; erro vira exceção com a mensagem. */
function plan<K extends McpFontPlan['kind']>(r: McpOutcome<McpFontPlan> | null, kind: K): Extract<McpFontPlan, { kind: K }> {
  if (r === null) throw new Error('não é ferramenta de fonte');
  if (!r.ok) throw new Error(r.message);
  expect(r.value.kind).toBe(kind);
  return r.value as Extract<McpFontPlan, { kind: K }>;
}
const message = (r: McpOutcome<McpFontPlan> | null): string => {
  if (r === null || r.ok) throw new Error('esperava erro');
  return r.message;
};
const textOf = (r: McpToolResult): string => {
  const first = r.content[0];
  return first && first.type === 'text' ? first.text : '';
};
const structured = (r: McpToolResult): Record<string, unknown> => {
  expect(r.isError).not.toBe(true);
  expect(JSON.parse(textOf(r))).toEqual(r.structuredContent);
  return r.structuredContent!;
};
const names = (families: readonly McpFontFamily[], source?: McpFontFamily['source']): string[] => families.filter((f) => source === undefined || f.source === source).map((f) => f.family);

describe('list_fonts', () => {
  it('list_fonts devolve cada família com os estilos e a origem: instalada, carregada ou de dispositivo', () => {
    const catalog = preferUserFaces([ARCHIVO], SYSTEM_FACES);
    const families = fontFamilies(catalog, [ARCHIVO]);
    // A ordem é a da lista Family: as de dispositivo, depois as outras em ordem alfabética.
    expect(names(families)).toEqual([...DEVICE_KEYS, 'Archivo Black', 'Arial', 'Segoe UI']);
    for (const f of families.slice(0, 5)) expect(f).toEqual({ family: f.family, styles: STANDARD, source: 'device' });
    expect(families.slice(5)).toEqual([
      { family: 'Archivo Black', styles: ['Regular'], source: 'loaded' },
      // Regular, Italic, Bold e Bold Italic na ordem fixa, depois os outros (o peso Light junta na família tipográfica).
      { family: 'Arial', styles: STANDARD, source: 'installed' },
      { family: 'Segoe UI', styles: ['Regular', 'Light'], source: 'installed' },
    ]);
    // O resultado MCP: { count, families }, o texto é o JSON do structuredContent.
    const result = structured(fontToolResult({ kind: 'list', families }));
    expect(result).toEqual({ count: families.length, families });
  });

  it('list_fonts com source filtra pela origem', () => {
    const catalog = preferUserFaces([ARCHIVO], SYSTEM_FACES);
    expect(names(fontFamilies(catalog, [ARCHIVO], 'loaded'))).toEqual(['Archivo Black']);
    expect(names(fontFamilies(catalog, [ARCHIVO], 'installed'))).toEqual(['Arial', 'Segoe UI']);
    expect(names(fontFamilies(catalog, [ARCHIVO], 'device'))).toEqual(DEVICE_KEYS);
    expect(fontFamilies([], [], 'loaded')).toEqual([]);
    // Pela ferramenta: o source entra no plano e o fora da lista é recusado antes.
    const listed = plan(runFontTool(env({ catalog, loaded: [ARCHIVO] }), 'list_fonts', { source: 'loaded' }), 'list');
    expect(names(listed.families)).toEqual(['Archivo Black']);
    expect(message(runFontTool(env(), 'list_fonts', { source: 'system' }))).toBe('Invalid arguments: source must be one of installed, loaded, device.');
  });

  it('a carregada com o PostScript de uma instalada passa na frente e a família vem como carregada', () => {
    // A Arial Bold carregada tem o PostScript da instalada: a instalada sai do catálogo e a família, com uma face de cada origem, conta como carregada.
    const loaded = usr('Arial', 'Bold', 'Arial-BoldMT');
    const catalog = preferUserFaces([loaded], SYSTEM_FACES);
    expect(catalog.filter((f) => f.postScript === 'Arial-BoldMT').map((f) => f.file)).toEqual([loaded.file]);
    const arial = fontFamilies(catalog, [loaded]).find((f) => f.family === 'Arial')!;
    expect(arial).toEqual({ family: 'Arial', styles: STANDARD, source: 'loaded' });
    expect(names(fontFamilies(catalog, [loaded], 'installed'))).toEqual(['Segoe UI']);
  });

  it('família carregada com nome de dispositivo fica à parte e o add_text continua com a de dispositivo; nome com acentos vale igual', () => {
    const sans = usr('_sans', 'Regular', 'Sans-Regular');
    const accent = usr('Ação Médio', 'Regular', 'AcaoMedio-Regular');
    const catalog = [sans, accent, ...SYSTEM_FACES];
    const families = fontFamilies(catalog, [sans, accent]);
    expect(families.filter((f) => f.family === '_sans')).toEqual([
      { family: '_sans', styles: STANDARD, source: 'device' },
      { family: '_sans', styles: ['Regular'], source: 'loaded' },
    ]);
    expect(families.find((f) => f.family === 'Ação Médio')).toEqual({ family: 'Ação Médio', styles: ['Regular'], source: 'loaded' });
    // O add_text: o nome de dispositivo vale como fonte de dispositivo (PostScript = o nome), o nome com acento acha a família carregada.
    const h = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts: { ...fakeEnvironment(), catalog }, loadedFonts: [sans, accent] });
    expect(h.call('add_text', { x: 0, y: 0, text: 'Oi', font: '_sans' }).result.isError).not.toBe(true);
    expect(h.call('add_text', { x: 0, y: 0, text: 'Oi', font: 'ação médio' }).result.isError).not.toBe(true);
    const runs = h.saved().timelines[0]!.layers[0]!.keyframes[0]!.elements.map((e) => e.text!.runs[0]!);
    expect(runs.map((r) => [r.face, r.postScript])).toEqual([['_sans', '_sans'], ['ação médio', 'AcaoMedio-Regular']]);
  });
});

describe('load_font: o pedido', () => {
  it('load_font recusa caminho relativo, nome reservado e caractere proibido do Windows antes de ler o arquivo', () => {
    const load = (path: string, e: McpFontEnv = env()) => runFontTool(e, 'load_font', { path });
    expect(plan(load('C:\\fontes\\a.ttf'), 'load')).toEqual({ kind: 'load', path: 'C:\\fontes\\a.ttf' });
    expect(plan(load('\\\\servidor\\fontes\\a.otf'), 'load').path).toBe('\\\\servidor\\fontes\\a.otf');
    expect(message(load('fontes/a.ttf'))).toBe('Invalid arguments: path must be absolute.');
    expect(message(load('a.ttf'))).toBe('Invalid arguments: path must be absolute.');
    expect(message(load('C:\\fontes\\'))).toBe('Invalid arguments: path must be absolute.');
    expect(message(load('C:\\fontes\\CON.ttf'))).toBe('Invalid arguments: path uses the name "CON", which Windows reserves for a device.');
    expect(message(load('C:\\fontes\\a:b.ttf'))).toMatch(/^Invalid arguments: path has a character Windows does not allow/);
    expect(message(load('C:\\fontes\\a?.ttf'))).toMatch(/^Invalid arguments: path has a character Windows does not allow/);
    // O texto de uma ferramenta de arquivo é o que o conferir dos argumentos diz.
    expect(message(runFontTool(env(), 'load_font', {}))).toBe('Invalid arguments: missing argument "path".');
    expect(message(runFontTool(env(), 'load_font', { path: 3 }))).toBe('Invalid arguments: path must be a string.');
  });

  it('no Linux o caminho absoluto começa com / e as regras de nome do Windows não valem', () => {
    const load = (path: string) => runFontTool(linux(), 'load_font', { path });
    expect(plan(load('/opt/fontes/Archivo Black.ttf'), 'load').path).toBe('/opt/fontes/Archivo Black.ttf');
    expect(plan(load('/tmp/CON.ttf'), 'load').path).toBe('/tmp/CON.ttf');
    expect(plan(load('/tmp/a:b.ttf'), 'load').path).toBe('/tmp/a:b.ttf');
    expect(message(load('C:\\fontes\\a.ttf'))).toBe('Invalid arguments: path must be absolute.');
    expect(message(load('fontes/a.ttf'))).toBe('Invalid arguments: path must be absolute.');
  });

  it('load_font recusa com janela modal, arraste, texto em edição ou ação de arquivo; list_fonts responde', () => {
    const load = (e: McpFontEnv) => runFontTool(e, 'load_font', { path: 'C:\\a.ttf' });
    for (const busy of ['modal', 'drag', 'textEdit'] as const) expect(message(load(env({ busy })))).toBe(MCP_BUSY_TEXT[busy]);
    expect(message(load(env({ fileBusy: true })))).toBe(MCP_FILE_BUSY_TEXT);
    // Tocando a Timeline, segue.
    expect(plan(load(env({ busy: 'playing' })), 'load').path).toBe('C:\\a.ttf');
    // list_fonts é só leitura: nunca recusa por ocupado.
    for (const busy of ['modal', 'drag', 'textEdit', 'playing'] as const) expect(plan(runFontTool(env({ busy, fileBusy: true }), 'list_fonts', {}), 'list').families).toHaveLength(5);
    // Os argumentos são conferidos antes de qualquer ocupado.
    expect(message(runFontTool(env({ busy: 'modal' }), 'load_font', {}))).toBe('Invalid arguments: missing argument "path".');
    expect(runFontTool(env(), 'draw_oval', {})).toBeNull();
  });

  it('load_font e list_fonts funcionam sem documento aberto', () => {
    // O estado que a regra lê não tem documento nenhum: só o catálogo, as carregadas e o que ocupa o programa.
    expect(plan(runFontTool(env(), 'load_font', { path: 'C:\\a.ttf' }), 'load').path).toBe('C:\\a.ttf');
    expect(plan(runFontTool(env({ catalog: SYSTEM_FACES }), 'list_fonts', {}), 'list').families.map((f) => f.family)).toEqual([...DEVICE_KEYS, 'Arial', 'Segoe UI']);
  });
});

describe('load_font: o resultado', () => {
  const PATH = 'C:\\fontes\\Archivo Black.ttf';
  const stored = `${DATA}ArchivoBlack-Regular.ttf`;

  it('load_font devolve família, estilo e PostScript de cada face, e numa coleção todas', () => {
    const one: FontLoadResult = { ok: true, name: 'Archivo Black.ttf', stored, removed: [], faces: [ARCHIVO] };
    expect(structured(fontToolResult({ kind: 'load', path: PATH }, one))).toEqual({
      path: PATH,
      file: stored,
      faces: [{ family: 'Archivo Black', style: 'Regular', postScript: 'ArchivoBlack-Regular', bold: false, italic: false }],
      replaced: [],
    });
    // Coleção: todas as faces; família e estilo são os da lista (o nome tipográfico, quando tem), o que sai é o que o add_text aceita.
    const ttc = `${DATA}Sans-Regular.ttc`;
    const faces = [
      face('Sans Duo', 'Regular', 'SansDuo-Regular', ttc, { index: 0 }),
      face('Sans Duo Black', 'Regular', 'SansDuo-Black', ttc, { index: 1, typographicFamily: 'Sans Duo', typographicStyle: 'Black', bold: true }),
    ];
    const old = `${DATA}Old.otf`;
    const many = structured(fontToolResult({ kind: 'load', path: 'C:\\f\\Sans.ttc' }, { ok: true, name: 'Sans.ttc', stored: ttc, removed: [old], faces }));
    expect(many).toEqual({
      path: 'C:\\f\\Sans.ttc',
      file: ttc,
      faces: [
        { family: 'Sans Duo', style: 'Regular', postScript: 'SansDuo-Regular', bold: false, italic: false },
        { family: 'Sans Duo', style: 'Black', postScript: 'SansDuo-Black', bold: true, italic: false },
      ],
      replaced: [old],
    });
  });

  it('a recusa do main vira erro com o texto do Load Font File e os das outras falhas', () => {
    const fail = (done: FontLoadResult) => fontToolResult({ kind: 'load', path: 'C:\\f\\x.woff2' }, done);
    expect(fail({ ok: false, name: 'x.woff2', problem: 'invalid' })).toEqual({ content: [{ type: 'text', text: '"x.woff2" is not a valid font file.' }], isError: true });
    expect(textOf(fail({ ok: false, name: 'x.woff2', problem: 'tooLarge' }))).toBe('"x.woff2" is too large to load as a font (the limit is 64 MB).');
    expect(textOf(fail({ ok: false, name: 'x.woff2', problem: 'missing' }))).toBe('File "C:\\f\\x.woff2" does not exist.');
    expect(textOf(fail({ ok: false, name: 'x.woff2', problem: 'folder' }))).toBe('"C:\\f\\x.woff2" is a folder.');
    expect(textOf(fail({ ok: false, name: 'x.woff2', problem: 'storeFailed', message: 'The font folder is not available.' }))).toBe('Could not save the font file "x.woff2". The font folder is not available.');
    // Sem resposta do main para um plano de load, o erro é estruturado (nunca lança).
    expect(fontToolResult({ kind: 'load', path: 'C:\\f\\x.ttf' }).isError).toBe(true);
  });
});

describe('load_font no harness: a fonte vale logo depois', () => {
  const SYSTEM_ENV = fakeEnvironment();
  const BLACK = usr('Archivo Black', 'Regular', 'ArchivoBlack-Regular');
  const LIGHT = usr('Archivo', 'Light', 'Archivo-Light', { typographicFamily: 'Archivo', typographicStyle: 'Light' });
  const FILE = 'C:\\fontes\\Archivo.ttf';
  const loadResult = (faces: readonly FontFaceInfo[]): FontLoadResult => ({ ok: true, name: 'Archivo.ttf', stored: faces[0]!.file, removed: [], faces });
  const harness = (faces: readonly FontFaceInfo[] = [BLACK, LIGHT]) => createMcpHarness(editorOf(createDocument('t.nfl')), { fonts: SYSTEM_ENV, fontLoad: () => loadResult(faces) });
  const ok = (c: McpHarnessCall): McpHarnessCall => {
    if (c.result.isError) throw new Error(`erro inesperado: ${textOf(c.result)}`);
    return c;
  };
  const firstRun = (h: ReturnType<typeof harness>) => h.saved().timelines[0]!.layers[0]!.keyframes[0]!.elements.at(-1)!.text!.runs[0]!;
  const NOT_INSTALLED = 'Font "Archivo Black" is not installed. Call list_fonts to see the fonts, or load_font to load a font file.';

  it('logo depois do load_font o add_text aceita a família e o estilo da face carregada', () => {
    const h = harness();
    const refused = h.call('add_text', { x: 0, y: 0, text: 'Oi', font: 'Archivo Black' });
    expect(refused.result).toEqual({ content: [{ type: 'text', text: NOT_INSTALLED }], isError: true });
    const before = h.editor();
    const loaded = ok(h.call('load_font', { path: FILE }));
    expect(loaded.step).toBeNull();
    expect(loaded.recorded).toBeNull();
    expect(h.editor()).toBe(before);
    ok(h.call('add_text', { x: 0, y: 0, text: 'Oi', font: 'Archivo Black' }));
    expect(firstRun(h)).toMatchObject({ face: 'Archivo Black', postScript: 'ArchivoBlack-Regular', bold: false, italic: false });
    // O estilo de uma família com peso fora dos quatro: a face da família com esse nome de estilo.
    ok(h.call('add_text', { x: 0, y: 0, text: 'Oi', font: 'Archivo', style: 'Light' }));
    expect(firstRun(h)).toMatchObject({ face: 'Archivo', postScript: 'Archivo-Light' });
  });

  it('a família carregada aparece no list_fonts logo depois do load_font', () => {
    const h = harness();
    const before = structured(ok(h.call('list_fonts', { source: 'loaded' })).result);
    expect(before).toEqual({ count: 0, families: [] });
    const loaded = structured(ok(h.call('load_font', { path: FILE })).result);
    expect(loaded.faces).toEqual([
      { family: 'Archivo Black', style: 'Regular', postScript: 'ArchivoBlack-Regular', bold: false, italic: false },
      { family: 'Archivo', style: 'Light', postScript: 'Archivo-Light', bold: false, italic: false },
    ]);
    const after = structured(ok(h.call('list_fonts', { source: 'loaded' })).result);
    expect(after.families).toEqual([
      { family: 'Archivo', styles: ['Light'], source: 'loaded' },
      { family: 'Archivo Black', styles: ['Regular'], source: 'loaded' },
    ]);
    // A instalada de antes segue como estava e a lista inteira tem as duas novas.
    expect(names(structured(ok(h.call('list_fonts', {})).result).families as McpFontFamily[], 'installed')).toEqual(['Fake']);
  });

  it('a carregada que repete o PostScript de uma instalada passa na frente no catálogo da sessão', () => {
    const copy = usr('Fake', 'Regular', 'Fake');
    const h = harness([copy]);
    expect(names(structured(ok(h.call('list_fonts', { source: 'installed' })).result).families as McpFontFamily[])).toEqual(['Fake']);
    ok(h.call('load_font', { path: FILE }));
    const all = structured(ok(h.call('list_fonts', {})).result).families as McpFontFamily[];
    expect(all.filter((f) => f.family === 'Fake')).toEqual([{ family: 'Fake', styles: ['Regular'], source: 'loaded' }]);
  });

  it('com a fonte da pasta no catálogo da sessão seguinte, list_fonts a lista como carregada e o add_text a aceita', () => {
    // A partida seguinte: o catálogo já traz as faces da pasta (carregadas na frente) e o main diz quais são carregadas.
    const catalog = preferUserFaces([BLACK], SYSTEM_ENV.catalog);
    const h = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts: { ...SYSTEM_ENV, catalog }, loadedFonts: [BLACK] });
    expect(structured(ok(h.call('list_fonts', { source: 'loaded' })).result).families).toEqual([{ family: 'Archivo Black', styles: ['Regular'], source: 'loaded' }]);
    ok(h.call('add_text', { x: 0, y: 0, text: 'Oi', font: 'Archivo Black' }));
    expect(firstRun(h)).toMatchObject({ face: 'Archivo Black', postScript: 'ArchivoBlack-Regular' });
  });

  it('load_font recusado pelo main: erro com o texto, nada muda e o add_text continua recusando', () => {
    const h = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts: SYSTEM_ENV, fontLoad: () => ({ ok: false, name: 'Archivo.ttf', problem: 'invalid' }) });
    const before = h.editor();
    const call = h.call('load_font', { path: FILE });
    expect(call.result).toEqual({ content: [{ type: 'text', text: '"Archivo.ttf" is not a valid font file.' }], isError: true });
    expect(h.editor()).toBe(before);
    expect(h.call('add_text', { x: 0, y: 0, text: 'Oi', font: 'Archivo Black' }).result.isError).toBe(true);
  });
});
