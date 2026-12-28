import { describe, expect, it } from 'vitest';
import { newPresentation } from '../screenEdit';
import { FACTORY_DOCUMENT_DEFAULTS } from '../document';
import { createDocument, FACTORY_FRAME_SOUND } from '../document';
import { FACTORY_EXPORT_PREFS, EXPORT_ALERTS, type ExportPrefs } from '../exportDialog';
import { exportAreaSizes, exportPlan, exportSource } from '../exportImage';
import { gifMovieOf } from '../gifExport';
import { importedFile, openedFile, untitledFile } from '../session';
import { screensDocument } from '../screensScenario';
import { buildSymbolScene } from '../symbolScenario';
import { deepFreeze } from '../deepFreeze';
import { numberRangeAlert } from '../fieldAlerts';
import { videoMovieOf } from '../videoExport';
import { MCP_BUSY_TEXT, type McpBusy } from './edit';
import {
  MCP_FILE_BUSY_TEXT,
  fileDoneResult,
  isAbsolutePath,
  mcpUnsavedText,
  runFileTool,
  windowsPathProblem,
  writeFailureCode,
  writeFailureText,
  type McpFileEnv,
  type McpFilePlan,
} from './files';
import { MCP_FILE_TOOLS } from './fileTools';
import { editorOf, openDoc, worldOf } from './mcpFixtures';
import type { McpOutcome, McpWorld } from './world';

const env = (over: Partial<McpFileEnv> = {}): McpFileEnv => ({ busy: null, fileBusy: false, exporting: false, platform: 'win32', exportPrefs: FACTORY_EXPORT_PREFS, videoFormats: ['mp4', 'webm'], slideNumber: false, ...over });
const linux = (over: Partial<McpFileEnv> = {}) => env({ platform: 'linux', ...over });
const world1 = (): McpWorld => worldOf([openDoc(1, createDocument('a'))]);

/** O plano ok de uma chamada; erro vira exceção com a mensagem. */
function plan<K extends McpFilePlan['kind']>(r: McpOutcome<McpFilePlan> | null, kind: K): Extract<McpFilePlan, { kind: K }> {
  if (r === null) throw new Error('não é ferramenta de arquivo');
  if (!r.ok) throw new Error(r.message);
  expect(r.value.kind).toBe(kind);
  return r.value as Extract<McpFilePlan, { kind: K }>;
}
const message = (r: McpOutcome<McpFilePlan> | null): string => {
  if (r === null || r.ok) throw new Error('esperava erro');
  return r.message;
};

describe('new_document e open_document', () => {
  it('new_document: campos opcionais conferidos como o Document Properties (tamanho truncado no twip, fps com duas casas, cor), fora da faixa devolve o aviso da janela', () => {
    expect(plan(runFileTool(world1(), env(), 'new_document', {}), 'new').change).toEqual({});
    const change = plan(runFileTool(world1(), env(), 'new_document', { width: 320.03, height: 240, frameRate: 12.346, backgroundColor: '#FC0' }), 'new').change;
    expect(change).toEqual({ width: 320, height: 240, frameRate: 12.35, backgroundColor: '#ffcc00' });
    expect(message(runFileTool(world1(), env(), 'new_document', { width: 9999 }))).toBe('Type a number from 1.00 to 2880.00 px.');
    expect(message(runFileTool(world1(), env(), 'new_document', { frameRate: 500 }))).toMatch(/^Type a/);
    expect(message(runFileTool(world1(), env(), 'new_document', { backgroundColor: 'red' }))).toBe('Invalid arguments: backgroundColor must be a color like #ff0000.');
    expect(message(runFileTool(world1(), env(), 'new_document', { depth: 3 }))).toBe('Invalid arguments: unknown argument "depth".');
  });

  it('open_document: caminho absoluto .fla ou .nfl; o já aberto pelo caminho (maiúsculas no Windows) e o .fla pelo caminho de origem devolvem o id da aba', () => {
    const nfl = openDoc(1, createDocument('a'), {}, openedFile('C:\\work\\a.nfl'));
    const fla = openDoc(2, createDocument('b'), {}, importedFile('C:\\ref\\b.fla'));
    const w = worldOf([nfl, fla]);
    expect(plan(runFileTool(w, env(), 'open_document', { path: 'C:\\work\\novo.nfl' }), 'open')).toEqual({ kind: 'open', path: 'C:\\work\\novo.nfl', alreadyOpen: null });
    expect(plan(runFileTool(w, env(), 'open_document', { path: 'C:\\work\\other.FLA' }), 'open').alreadyOpen).toBeNull();
    expect(plan(runFileTool(w, env(), 'open_document', { path: 'c:/WORK/A.nfl' }), 'open').alreadyOpen).toBe(1);
    expect(plan(runFileTool(w, env(), 'open_document', { path: 'C:\\ref\\b.fla' }), 'open').alreadyOpen).toBe(2);
    // No Linux as maiúsculas contam.
    const lw = worldOf([openDoc(1, createDocument('a'), {}, openedFile('/w/a.nfl'))]);
    expect(plan(runFileTool(lw, linux(), 'open_document', { path: '/w/a.nfl' }), 'open').alreadyOpen).toBe(1);
    expect(plan(runFileTool(lw, linux(), 'open_document', { path: '/w/A.nfl' }), 'open').alreadyOpen).toBeNull();
  });

  it('open_document recusado: relativo, extensão, janela aberta, arraste, texto em edição, ação de arquivo da interface; tocando não recusa', () => {
    const open = (e: McpFileEnv, path = 'C:\\a.nfl') => runFileTool(world1(), e, 'open_document', { path });
    expect(message(open(env(), 'pasta/fla/a.fla'))).toBe('Invalid arguments: path must be absolute.');
    expect(message(open(env(), 'C:\\a.txt'))).toBe('Invalid arguments: path must end with .flu, .nfl or .fla.');
    expect(message(open(env(), 'C:\\a'))).toBe('Invalid arguments: path must end with .flu, .nfl or .fla.');
    expect(message(runFileTool(world1(), env(), 'open_document', {}))).toBe('Invalid arguments: missing argument "path".');
    for (const busy of ['modal', 'drag', 'textEdit'] as const satisfies readonly McpBusy[]) expect(message(open(env({ busy })))).toBe(MCP_BUSY_TEXT[busy]);
    expect(message(open(env({ fileBusy: true })))).toBe(MCP_FILE_BUSY_TEXT);
    expect(plan(open(env({ busy: 'playing' })), 'open').path).toBe('C:\\a.nfl');
    expect(runFileTool(world1(), env(), 'draw_oval', {})).toBeNull();
  });

  it('fileDoneResult de new e open: id, nome, caminho, alreadyOpen, omitted e missingFonts', () => {
    const doc = { ...createDocument('Untitled-2'), width: 320, height: 240, frameRate: 12, backgroundColor: '#ffcc00' };
    const fresh = openDoc(2, doc, {}, untitledFile(2));
    const after = worldOf([openDoc(1, createDocument('a')), fresh], 2);
    const created = fileDoneResult({ kind: 'new', change: {}, request: { kind: 'general', script: 3 } }, { ok: true, value: { document: 2 } }, after);
    expect(created.isError).toBeUndefined();
    expect(created.structuredContent).toEqual({ document: 2, name: 'Untitled-2', width: 320, height: 240, frameRate: 12, backgroundColor: '#ffcc00', front: true });
    expect(JSON.parse((created.content[0] as { text: string }).text)).toEqual(created.structuredContent);

    const opened = openDoc(3, createDocument('b'), {}, importedFile('C:\\ref\\b.fla'));
    const notice = { text: '"b.fla" was opened without some of its content.', groups: [{ heading: 'Scripts', items: ['2 scripts'] }] };
    const r = fileDoneResult({ kind: 'open', path: 'C:\\ref\\b.fla', alreadyOpen: null }, { ok: true, value: { document: 3, omitted: notice, missingFonts: ['Zapf'] } }, worldOf([opened], 3));
    expect(r.structuredContent).toEqual({ document: 3, name: 'b.fla', path: 'C:\\ref\\b.fla', alreadyOpen: false, modified: false, omitted: notice, missingFonts: ['Zapf'] });
    const again = fileDoneResult({ kind: 'open', path: 'C:\\ref\\b.fla', alreadyOpen: 3 }, { ok: true, value: { document: 3 } }, worldOf([opened], 3));
    expect(again.structuredContent).toMatchObject({ alreadyOpen: true, omitted: null, missingFonts: [] });
    const failed = fileDoneResult({ kind: 'open', path: 'C:\\x.nfl', alreadyOpen: null }, { ok: false, message: 'Could not open "x.nfl". x' }, world1());
    expect(failed).toEqual({ content: [{ type: 'text', text: 'Could not open "x.nfl". x' }], isError: true });
  });
});

describe('save_document', () => {
  const saved = openDoc(1, createDocument('a'), {}, openedFile('C:\\work\\a.nfl'));
  const untitled = openDoc(2, createDocument('b'), {}, untitledFile(2));
  const fromFla = openDoc(3, createDocument('c'), {}, importedFile('C:\\ref\\c.fla'));
  const w = worldOf([saved, untitled, fromFla], 1);

  it('save_document: Save no próprio arquivo sem overwrite; com path é o Save As (sem extensão acrescenta .flu, outra extensão é erro)', () => {
    expect(plan(runFileTool(w, env(), 'save_document', {}), 'save')).toEqual({ kind: 'save', document: 1, path: 'C:\\work\\a.nfl', overwrite: true, format: 'nfl' });
    expect(plan(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\a.nfl' }), 'save').overwrite).toBe(true);
    expect(plan(runFileTool(w, env(), 'save_document', { path: 'c:/WORK/A.NFL' }), 'save').overwrite).toBe(true);
    const asNew = plan(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\b' }), 'save');
    expect(asNew).toEqual({ kind: 'save', document: 1, path: 'C:\\work\\b.flu', overwrite: false, format: 'nfl' });
    expect(plan(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\b.nfl', overwrite: true }), 'save').overwrite).toBe(true);
    // O .fla também vale; outra extensão é recusada com os dois.
    expect(plan(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\b.fla' }), 'save')).toEqual({ kind: 'save', document: 1, path: 'C:\\work\\b.fla', overwrite: false, format: 'fla' });
    expect(message(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\b.png' }))).toBe('Invalid arguments: path must end with .flu, .nfl or .fla.');
    expect(message(runFileTool(w, env(), 'save_document', { path: 'b.nfl' }))).toBe('Invalid arguments: path must be absolute.');
  });

  it('open_file aceita .flu; save_file sem extensão grava .flu; sem path, um .nfl aberto grava o próprio .nfl', () => {
    expect(plan(runFileTool(w, env(), 'open_document', { path: 'C:\\work\\novo.FLU' }), 'open').path).toBe('C:\\work\\novo.FLU');
    expect(plan(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\x.flu' }), 'save')).toMatchObject({ path: 'C:\\work\\x.flu', format: 'nfl' });
    expect(plan(runFileTool(w, env(), 'save_document', { path: 'C:\\work\\semext' }), 'save').path).toBe('C:\\work\\semext.flu');
    expect(plan(runFileTool(w, env(), 'save_document', {}), 'save')).toMatchObject({ path: 'C:\\work\\a.nfl', format: 'nfl' });
  });

  it('save_document: documento de um .fla ou Untitled sem path é erro; com path vira .flu', () => {
    expect(message(runFileTool(w, env(), 'save_document', { document: 3 }))).toBe('c.fla was opened from a .fla file. Pass path to save it.');
    expect(message(runFileTool(w, env(), 'save_document', { document: 2 }))).toBe('Untitled-2 has never been saved. Pass path to save it.');
    expect(plan(runFileTool(w, env(), 'save_document', { document: 3, path: 'C:\\out\\c' }), 'save')).toEqual({ kind: 'save', document: 3, path: 'C:\\out\\c.flu', overwrite: false, format: 'nfl' });
    expect(plan(runFileTool(w, env(), 'save_document', { document: 2, path: 'C:\\out\\b.nfl' }), 'save').path).toBe('C:\\out\\b.nfl');
  });

  it('save_document: caminho de outro documento aberto é a recusa do Save As; overwrite só fora do próprio arquivo', () => {
    const refused = message(runFileTool(w, env(), 'save_document', { document: 2, path: 'C:\\work\\a.nfl', overwrite: true }));
    expect(refused).toBe('C:\\work\\a.nfl could not be saved: the file is read-only or in use by another program. Save it under another name, or close the document that has it open and save again.');
    // O .fla aberto guarda o caminho de origem (.fla): um .nfl vizinho é caminho livre.
    expect(plan(runFileTool(w, env(), 'save_document', { document: 1, path: 'C:\\ref\\c.nfl' }), 'save').overwrite).toBe(false);
  });

  it('save_document de um documento de trás', () => {
    expect(plan(runFileTool(w, env(), 'save_document', { document: 1 }), 'save').document).toBe(1);
    const back = worldOf([saved, untitled], 2);
    expect(plan(runFileTool(back, env(), 'save_document', { document: 1 }), 'save')).toMatchObject({ document: 1, path: 'C:\\work\\a.nfl' });
    expect(plan(runFileTool(back, env(), 'save_document', { path: 'C:\\out\\front.nfl' }), 'save')).toMatchObject({ document: 2, path: 'C:\\out\\front.nfl' });
    expect(message(runFileTool(back, env(), 'save_document', { document: 9 }))).toBe('Document 9 is not open.');
    expect(message(runFileTool(worldOf([]), env(), 'save_document', {}))).toBe('No document is open.');
    expect(message(runFileTool(w, env({ fileBusy: true }), 'save_document', {}))).toBe(MCP_FILE_BUSY_TEXT);
    expect(message(runFileTool(w, env({ busy: 'modal' }), 'save_document', {}))).toBe(MCP_BUSY_TEXT.modal);
  });
});

describe('export_image', () => {
  const ok = (args: Record<string, unknown>, e = env(), w = world1()) => plan(runFileTool(w, e, 'export_image', { path: 'C:\\out\\a.png', ...args }), 'image');
  const prefsOf = (over: Partial<ExportPrefs>): ExportPrefs => ({ ...FACTORY_EXPORT_PREFS, ...over });

  it('export_image: opções ausentes são as que a janela abriria (lembradas; de fábrica sem OK), Filter sempre None', () => {
    const factory = ok({});
    expect(factory.request).toEqual({ format: 'png', options: { resolution: 72, include: 'minimum', colors: 'bit24alpha', filter: 'none', interlaced: false, smooth: true, dither: false } });
    expect(factory.options).toEqual({ include: 'minimum', resolution: 72, colors: '24bitAlpha', filter: 'none', interlaced: false, smooth: true, dither: false });
    // Documento vazio: o Minimum Image Area é 72 x 72.
    expect([factory.width, factory.height]).toEqual([72, 72]);
    const remembered = prefsOf({ png: { resolution: 144, include: 'full', colors: 'bit8', filter: 'paeth', interlaced: true, smooth: false, dither: true }, jpeg: { resolution: 96, include: 'full', quality: 80, progressive: true } });
    const png = ok({}, env({ exportPrefs: remembered }));
    expect(png.request).toEqual({ format: 'png', options: { resolution: 144, include: 'full', colors: 'bit8', filter: 'none', interlaced: true, smooth: false, dither: true } });
    expect([png.width, png.height]).toEqual([1100, 800]);
    const jpeg = ok({ path: 'C:\\out\\a.jpg' }, env({ exportPrefs: remembered }));
    expect(jpeg.request).toEqual({ format: 'jpeg', options: { resolution: 96, include: 'full', quality: 80, progressive: true } });
    expect(jpeg.options).toEqual({ include: 'full', resolution: 96, quality: 80, progressive: true });
    expect(ok({ path: 'C:\\out\\a.JPEG', quality: 0 }).request).toMatchObject({ format: 'jpeg', options: { quality: 0 } });
    const given = ok({ colors: '24bit', filter: 'adaptive', interlaced: true, smooth: false, dither: true, include: 'full' });
    expect(given.request).toEqual({ format: 'png', options: { resolution: 72, include: 'full', colors: 'bit24', filter: 'adaptive', interlaced: true, smooth: false, dither: true } });
    expect(given.options).toMatchObject({ colors: '24bit', filter: 'adaptive' });
    expect(ok({ path: 'C:\\out\\a.svg' })).toMatchObject({ request: { format: 'svg' }, options: {}, width: 550, height: 400 });
    expect(ok({ overwrite: true }).overwrite).toBe(true);
    expect(ok({}).overwrite).toBe(false);
  });

  it('export_image com .dxf: plano sem opções, tamanho da caixa em px; opção de imagem é erro; a extensão aceita aparece no erro', () => {
    // Documento vazio: a caixa de 1440 x 1440 twips são 72 x 72 px.
    expect(ok({ path: 'C:\\out\\a.dxf' })).toMatchObject({ request: { format: 'dxf' }, options: {}, width: 72, height: 72 });
    expect(ok({ path: 'C:\\out\\A.DXF', overwrite: true })).toMatchObject({ request: { format: 'dxf' }, overwrite: true });
    const err = (args: Record<string, unknown>) => message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.dxf', ...args }));
    expect(err({ include: 'full' })).toBe('Invalid arguments: dxf has no options.');
    expect(err({ quality: 1 })).toBe('Invalid arguments: dxf has no options.');
    expect(err({ width: 100 })).toBe('Invalid arguments: dxf has no options.');
    expect(err({ path: 'C:\\o\\a.dwg' })).toBe('Invalid arguments: path must end with .png, .jpg, .jpeg, .svg or .dxf.');
  });

  it('export_image: width, height e resolution como os campos ligados da janela (typeWidth, typeHeight, typeResolution) com o aviso da Resolution e dos 8000 px', () => {
    const full = ok({ include: 'full', width: 1100 });
    expect([full.width, full.height]).toEqual([1100, 800]);
    expect(full.options).toMatchObject({ resolution: 144, include: 'full' });
    expect(ok({ include: 'full', height: 200 })).toMatchObject({ width: 275, height: 200 });
    expect(ok({ include: 'full', resolution: 144 })).toMatchObject({ width: 1100, height: 800 });
    // Include depois do tamanho dado pela Resolution lembrada.
    expect(ok({ resolution: 36, include: 'full' })).toMatchObject({ width: 275, height: 200 });
    expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.png', resolution: 0 }))).toBe(EXPORT_ALERTS.resolution);
    expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.png', resolution: 1201 }))).toBe(EXPORT_ALERTS.resolution);
    expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.png', include: 'full', width: 20000 }))).toBe(EXPORT_ALERTS.resolution);
    expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.png', include: 'full', width: 8001 }))).toBe(EXPORT_ALERTS.tooLarge);
    expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.png', include: 'full', height: -3 }))).toBe('Invalid arguments: height must be greater than 0.');
    expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.jpg', quality: 101 }))).toBe(EXPORT_ALERTS.qualityRange);
    const tall = worldOf([openDoc(1, { ...createDocument('t'), width: 100, height: 9000 })]);
    expect(message(runFileTool(tall, env(), 'export_image', { path: 'C:\\o\\a.png', include: 'full' }))).toBe(EXPORT_ALERTS.tooLarge);
  });

  it('export_image: opção de outro formato, mais de um tamanho, svg com opção são erro; sem argumentos a fonte é a do menu (símbolo em edição, cena e quadro atuais)', () => {
    const err = (args: Record<string, unknown>) => message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\o\\a.png', ...args }));
    expect(err({ quality: 80 })).toBe('Invalid arguments: quality is only for jpeg.');
    expect(err({ progressive: true })).toBe('Invalid arguments: progressive is only for jpeg.');
    expect(err({ path: 'C:\\o\\a.jpg', colors: '8bit' })).toBe('Invalid arguments: colors is only for png.');
    expect(err({ path: 'C:\\o\\a.jpg', dither: true })).toBe('Invalid arguments: dither is only for png.');
    expect(err({ resolution: 72, width: 100 })).toBe('Invalid arguments: give only one of resolution, width or height.');
    expect(err({ width: 100, height: 100 })).toBe('Invalid arguments: give only one of resolution, width or height.');
    expect(err({ path: 'C:\\o\\a.svg', quality: 1 })).toBe('Invalid arguments: svg has no options.');
    expect(err({ path: 'C:\\o\\a.svg', include: 'full' })).toBe('Invalid arguments: svg has no options.');
    expect(err({ path: 'a.png' })).toBe('Invalid arguments: path must be absolute.');
    expect(err({ path: 'C:\\o\\a.gif' })).toBe('Invalid arguments: path must end with .png, .jpg, .jpeg, .svg or .dxf.');
    expect(err({ path: 'C:\\o\\a' })).toBe('Invalid arguments: path must end with .png, .jpg, .jpeg, .svg or .dxf.');
    expect(err({ frame: 5 })).toBe('Frame 5 is outside the timeline (1 to 1).');
    expect(err({ symbol: 'Nope' })).toBe('Symbol "Nope" is not in the library of Untitled-1.');
    expect(err({ include: 'all' })).toBe('Invalid arguments: include must be one of minimum, full.');
    // Sem argumentos: o mesmo source do menu (exportSource com o símbolo em edição, a cena e o quadro atuais).
    const sc = buildSymbolScene([['rect', [0, 0, 100, 50], '#ff0000', null], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]);
    const base = editorOf(sc.doc, { frame: 0 });
    const inSymbol = { ...base, symbolLevels: [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }] as never };
    const w = worldOf([{ id: 1, file: untitledFile(1), editor: inSymbol }]);
    const p = plan(runFileTool(w, env(), 'export_image', { path: 'C:\\o\\a.png' }), 'image');
    expect(p.source.timeline).toBe(sc.doc.library![0]!.timeline);
    expect(p.source).toEqual(exportSource(sc.doc, 'sym-1', 0, 0));
    const sizes = exportAreaSizes(p.source).minimum;
    const expected = exportPlan(p.source, 'minimum', 72);
    expect([p.width, p.height]).toEqual([expected.width, expected.height]);
    expect(sizes.w).toBeGreaterThan(0);
    // Com a cena explícita, o quadro padrão é o 1 e a fonte é a da cena.
    const scene = plan(runFileTool(w, env(), 'export_image', { path: 'C:\\o\\a.png', scene: 'Scene 1' }), 'image');
    expect(scene.source.timeline).toBe(sc.doc.timelines[0]);
  });
});

describe('export_movie', () => {
  const ok = (args: Record<string, unknown>, e = env(), w = world1()) => plan(runFileTool(w, e, 'export_movie', { path: 'C:\\out\\a.gif', ...args }), 'movie');
  const err = (args: Record<string, unknown>, e = env()) => message(runFileTool(world1(), e, 'export_movie', { path: 'C:\\out\\a.gif', ...args }));

  it('export_movie: gif como a janela Export GIF (Colors, Animation, Transparent, Interlace, tamanho e quadros de gifMovieOf)', () => {
    const doc = createDocument('a');
    const factory = ok({});
    expect(factory.request).toEqual({ format: 'gif', options: { resolution: 72, colors: 'standard', interlace: false, transparent: false, smooth: true, dither: false, animation: 0 } });
    const movie = gifMovieOf(doc, { resolution: 72, colors: 'standard', interlace: false, transparent: false, smooth: true, dither: false, animation: 0 });
    expect([factory.width, factory.height, factory.frames]).toEqual([movie.width, movie.height, movie.frameCount]);
    expect(factory.options).toEqual({ resolution: 72, colors: 'standard', interlace: false, transparent: false, smooth: true, dither: false, animation: 0 });
    const given = ok({ colors: 16, animation: 3, transparent: true, interlace: true, smooth: false, dither: true, width: 275 });
    expect(given.request).toMatchObject({ format: 'gif', options: { resolution: 36, colors: 16, animation: 3, transparent: true, interlace: true, smooth: false, dither: true } });
    expect([given.width, given.height]).toEqual([275, 200]);
    expect(ok({ colors: 'standard' }).request).toMatchObject({ options: { colors: 'standard' } });
    expect(ok({ resolution: 144 })).toMatchObject({ width: 1100, height: 800 });
    // As lembradas do último OK da janela.
    const prefs = { ...FACTORY_EXPORT_PREFS, gif: { resolution: 36, colors: 64 as const, interlace: true, transparent: false, smooth: true, dither: false, animation: 5 } };
    expect(ok({}, env({ exportPrefs: prefs })).request).toEqual({ format: 'gif', options: prefs.gif });
    expect(err({ colors: 7 })).toBe('Invalid arguments: colors must be 4, 8, 16, 32, 64, 128, 256 or "standard".');
    expect(err({ colors: 'web' })).toBe('Invalid arguments: colors must be 4, 8, 16, 32, 64, 128, 256 or "standard".');
    expect(err({ animation: 30001 })).toBe(EXPORT_ALERTS.animationRange);
    expect(err({ animation: -1 })).toBe(EXPORT_ALERTS.animationRange);
    expect(err({ resolution: 0 })).toBe(EXPORT_ALERTS.resolution);
    expect(err({ width: 20000 })).toBe(EXPORT_ALERTS.resolution);
    expect(err({ resolution: 1200 })).toBe(EXPORT_ALERTS.tooLarge);
    expect(err({ quality: 50 })).toBe('Invalid arguments: quality is only for mp4 and webm.');
    expect(err({ width: 100, resolution: 50 })).toBe('Invalid arguments: give only one of resolution, width or height.');
  });

  it('export_movie: swf sem opções com as Publish Settings; mp4 e webm como a janela de vídeo (Maintain aspect ratio com um lado, desmarcada com os dois, Quality, limite do MP4); formato sem encoder é erro', () => {
    const doc = createDocument('a');
    expect(ok({ path: 'C:\\out\\a.swf' })).toMatchObject({ request: { format: 'swf' }, options: {}, width: 550, height: 400, frames: 1 });
    expect(err({ path: 'C:\\out\\a.swf', width: 100 })).toBe("Invalid arguments: swf has no options (it uses the document's Publish Settings).");
    expect(err({ path: 'C:\\out\\a.swf', animation: 1 })).toBe("Invalid arguments: swf has no options (it uses the document's Publish Settings).");
    // Fábrica: Width 320, Maintain aspect ratio marcada (Height 233 = 320 x 400 / 550), Quality 100.
    const factory = ok({ path: 'C:\\out\\a.webm' });
    expect(factory.request).toEqual({ format: 'webm', size: { width: 320, height: 233 }, quality: 100, sound: 'disable' });
    expect(factory.options).toEqual({ width: 320, height: 233, quality: 100, sound: 'disable' });
    expect(ok({ path: 'C:\\out\\a.webm', width: 160 }).request).toEqual({ format: 'webm', size: { width: 160, height: 116 }, quality: 100, sound: 'disable' });
    expect(ok({ path: 'C:\\out\\a.mp4', height: 200 }).request).toMatchObject({ format: 'mp4', size: { width: 275, height: 200 } });
    const both = ok({ path: 'C:\\out\\a.webm', width: 100, height: 300, quality: 40 });
    expect(both.request).toEqual({ format: 'webm', size: { width: 100, height: 300 }, quality: 40, sound: 'disable' });
    const movie = videoMovieOf(doc, 'webm', { width: 100, height: 300 }, 40);
    expect([both.width, both.height, both.frames]).toEqual([movie.width, movie.height, movie.frameCount]);
    // O MP4 grava lados pares (encodedVideoSize): o tamanho do resultado é o gravado.
    const odd = ok({ path: 'C:\\out\\a.mp4', width: 101, height: 101 });
    expect(odd.request).toMatchObject({ size: { width: 101, height: 101 } });
    expect(odd.width % 2).toBe(0);
    const remembered = { ...FACTORY_EXPORT_PREFS, video: { width: 200, quality: 70 } };
    expect(ok({ path: 'C:\\out\\a.webm' }, env({ exportPrefs: remembered })).request).toMatchObject({ size: { width: 200, height: 145 }, quality: 70 });
    expect(err({ path: 'C:\\out\\a.webm', width: 9 })).toBe(EXPORT_ALERTS.videoRange);
    expect(err({ path: 'C:\\out\\a.webm', width: 4001 })).toBe(EXPORT_ALERTS.videoRange);
    expect(err({ path: 'C:\\out\\a.webm', quality: 101 })).toBe(EXPORT_ALERTS.qualityRange);
    expect(err({ path: 'C:\\out\\a.mp4', width: 4000, height: 4000 })).toBe(EXPORT_ALERTS.mp4Size);
    expect(err({ path: 'C:\\out\\a.webm', animation: 1 })).toBe('Invalid arguments: animation is only for gif.');
    expect(err({ path: 'C:\\out\\a.webm', colors: 16 })).toBe('Invalid arguments: colors is only for gif.');
    expect(err({ path: 'C:\\out\\a.mp4', resolution: 72 })).toBe('Invalid arguments: resolution is only for gif.');
    expect(err({ path: 'C:\\out\\a.mp4' }, env({ videoFormats: ['webm'] }))).toBe('This computer cannot encode MP4 video. Use WebM, GIF or SWF.');
    expect(err({ path: 'C:\\out\\a.webm' }, env({ videoFormats: ['mp4'] }))).toBe('This computer cannot encode WebM video. Use MP4, GIF or SWF.');
    expect(err({ path: 'C:\\out\\a.webm' }, env({ videoFormats: [] }))).toBe('This computer cannot encode WebM video. Use GIF or SWF.');
    expect(err({ path: 'C:\\out\\a.avi' })).toBe('Invalid arguments: path must end with .swf, .gif, .mp4 or .webm.');
    expect(err({ path: 'a.gif' })).toBe('Invalid arguments: path must be absolute.');
  });

  it('export_movie: sound em MP4 e WebM, a proposta por todas as cenas e o erro nos outros formatos', () => {
    const item = { kind: 'sound', id: 's', name: 's', rate: 1, bits: 8, stereo: true, sampleCount: 10, samples: new Uint8Array(20) } as const;
    const base = createDocument('a');
    const [layer] = base.timelines[0]!.layers;
    const keyframes = layer!.keyframes.map((k) => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 's' } }));
    // O som só está na segunda cena.
    const doc = { ...base, media: [item], timelines: [base.timelines[0]!, { name: 'Scene 2', layers: [{ ...layer!, keyframes }] }] };
    const w = worldOf([openDoc(1, doc)]);
    const movie = (args: Record<string, unknown>) => ok({ path: 'C:\\out\\a.webm', ...args }, env(), w);
    expect(movie({}).request).toMatchObject({ sound: 'stereo' });
    expect(movie({ path: 'C:\\out\\a.mp4', sound: 'mono' }).request).toMatchObject({ sound: 'mono' });
    expect(movie({ sound: 'disable' }).options).toMatchObject({ sound: 'disable' });
    expect(err({ path: 'C:\\out\\a.webm', sound: 'Stereo' })).toBe('Invalid arguments: sound must be "disable", "mono" or "stereo".');
    expect(err({ sound: 'mono' })).toBe('Invalid arguments: sound is only for mp4 and webm.');
    expect(err({ path: 'C:\\out\\a.swf', sound: 'mono' })).toBe("Invalid arguments: swf has no options (it uses the document's Publish Settings).");
  });

  it('export_movie: todas as cenas e o documento de trás', () => {
    const doc = createDocument('a');
    const two = { ...doc, timelines: [doc.timelines[0]!, { ...doc.timelines[0]!, name: 'Scene 2' }] };
    const w = worldOf([openDoc(1, createDocument('x')), openDoc(2, two)], 1);
    const r = plan(runFileTool(w, env(), 'export_movie', { path: 'C:\\out\\a.gif', document: 2 }), 'movie');
    expect(r.document).toBe(2);
    expect(r.frames).toBe(2);
    expect(r.doc.timelines).toHaveLength(2);
    // Exportar não mexe nas abas nem nos arquivos: a ação de arquivo da interface em andamento não o recusa.
    expect(plan(runFileTool(w, env({ fileBusy: true }), 'export_movie', { path: 'C:\\out\\a.gif' }), 'movie').document).toBe(1);
  });
});

describe('export_html', () => {
  const ok = (args: Record<string, unknown>, e = env(), w = world1()) => plan(runFileTool(w, e, 'export_html', { path: 'C:\\out\\a.html', ...args }), 'html');
  const err = (args: Record<string, unknown>, e = env()) => message(runFileTool(world1(), e, 'export_html', { path: 'C:\\out\\a.html', ...args }));

  it('export_html: caminho absoluto .html/.htm, overwrite, title e fitToWindow, resultado com output', () => {
    // O padrão: o título é o nome do arquivo sem a extensão e o Fit to window o da janela (ligado de fábrica).
    const plain = ok({});
    expect(plain).toMatchObject({ kind: 'html', document: 1, path: 'C:\\out\\a.html', overwrite: false, options: { title: 'a', fitToWindow: true }, width: 550, height: 400, frames: 1 });
    expect(ok({ path: 'C:\\out\\Aula 02.htm' }).options.title).toBe('Aula 02');
    // O que a janela lembra manda no padrão; o argumento manda sobre ele.
    const off = env({ exportPrefs: { ...FACTORY_EXPORT_PREFS, html: { fitToWindow: false, includeSound: false } } });
    expect(ok({}, off).options.fitToWindow).toBe(false);
    expect(ok({ fitToWindow: true }, off).options.fitToWindow).toBe(true);
    // O Include sound do mesmo jeito: ligado de fábrica, o lembrado no padrão, o pedido por cima.
    expect([plain.options.includeSound, ok({}, off).options.includeSound, ok({ includeSound: true }, off).options.includeSound, ok({ includeSound: false }).options.includeSound]).toEqual([true, false, true, false]);
    expect(err({ includeSound: 'sim' })).toBe('Invalid arguments: includeSound must be a boolean.');
    expect(ok({ title: 'Minha <aula>', fitToWindow: false, overwrite: true })).toMatchObject({ overwrite: true, options: { title: 'Minha <aula>', fitToWindow: false } });
    // O documento de trás e todas as cenas.
    const doc = createDocument('a');
    const two = { ...doc, timelines: [doc.timelines[0]!, { ...doc.timelines[0]!, name: 'Scene 2' }] };
    const w = worldOf([openDoc(1, createDocument('x')), openDoc(2, two)], 1);
    const behind = ok({ document: 2 }, env(), w);
    expect([behind.document, behind.frames, behind.doc.timelines.length]).toEqual([2, 2, 2]);
    // Erros: relativo, extensão, argumentos que não existem, janela aberta; a janela de progresso deixa passar (a fila); a ação de arquivo da interface não recusa.
    expect(err({ path: 'out/a.html' })).toBe('Invalid arguments: path must be absolute.');
    expect(err({ path: 'C:\\out\\a.png' })).toBe('Invalid arguments: path must end with .html or .htm.');
    expect(err({ path: 'C:\\out\\a' })).toBe('Invalid arguments: path must end with .html or .htm.');
    expect(err({ width: 100 })).toBe('Invalid arguments: unknown argument "width".');
    expect(err({ fitToWindow: 1 })).toBe('Invalid arguments: fitToWindow must be a boolean.');
    expect(message(runFileTool(world1(), env(), 'export_html', {}))).toBe('Invalid arguments: missing argument "path".');
    expect(err({}, env({ busy: 'modal' }))).toBe(MCP_BUSY_TEXT.modal);
    expect(ok({}, env({ busy: 'modal', exporting: true })).kind).toBe('html');
    expect(ok({}, env({ fileBusy: true })).kind).toBe('html');
    expect(err({ path: 'C:\\out\\CON.html' })).toMatch(/reserves/);
    // O resultado: o que o renderer contou depois de gravar, e o Output que a interface também mostra.
    const result = fileDoneResult(plain, { ok: true, value: { bytes: 1234, storedFrames: 1, output: ['a.html: written, 1.2 KB (movie 1.0 KB, bitmaps 0 bytes, fonts 0 bytes, player 200 bytes).'] } }, w);
    expect(result.structuredContent).toEqual({
      document: 1,
      path: 'C:\\out\\a.html',
      format: 'html',
      width: 550,
      height: 400,
      frames: 1,
      storedFrames: 1,
      title: 'a',
      fitToWindow: true,
      includeSound: true,
      bytes: 1234,
      output: ['a.html: written, 1.2 KB (movie 1.0 KB, bitmaps 0 bytes, fonts 0 bytes, player 200 bytes).'],
    });
    expect(fileDoneResult(plain, { ok: false, message: 'File "C:\\out\\a.html" already exists. Pass overwrite: true to replace it.' }, w)).toMatchObject({ isError: true });
  });
});

describe('invariantes e caminhos', () => {
  it('nenhum plano de arquivo muda o mundo nem carrega passo de Desfazer', () => {
    const w = worldOf([openDoc(1, createDocument('a'), {}, openedFile('C:\\w\\a.nfl')), openDoc(2, createDocument('b'))], 1);
    const frozen = JSON.stringify(w);
    const calls: [string, Record<string, unknown>][] = [
      ['new_document', { width: 100 }],
      ['open_document', { path: 'C:\\w\\a.nfl' }],
      ['save_document', {}],
      ['save_document', { document: 2, path: 'C:\\w\\a.nfl' }],
      ['export_image', { path: 'C:\\o\\a.png' }],
      ['export_image', { path: 'C:\\o\\a.png', quality: 1 }],
      ['export_movie', { path: 'C:\\o\\a.gif' }],
      ['export_movie', { path: 'C:\\o\\a.webm', width: 5 }],
      ['export_html', { path: 'C:\\o\\a.html', title: 'x' }],
    ];
    for (const [name, args] of calls) {
      const r = runFileTool(w, env(), name, args);
      expect(r).not.toBeNull();
      if (r!.ok) expect(JSON.stringify(r!.value)).not.toMatch(/"action"|"checkpoint"/);
      expect(JSON.stringify(w)).toBe(frozen);
    }
    for (const t of MCP_FILE_TOOLS) expect(runFileTool(w, env(), t.name, { zzz: 1 })).toEqual({ ok: false, message: 'Invalid arguments: unknown argument "zzz".' });
  });

  it('isAbsolutePath: unidade, UNC e barra no Windows; barra no Linux; relativo, vazio, com NUL ou terminado em separador não', () => {
    for (const p of ['C:\\a\\b.nfl', 'C:/a/b.nfl', 'z:\\x.png', '\\\\server\\share\\a.png', 'C:\\a b\\ç.nfl']) expect(isAbsolutePath(p, 'win32')).toBe(true);
    for (const p of ['a.png', '.\\a.png', 'a\\b.png', '\\a.png', '/a.png', 'C:a.png', 'C:\\a\\', 'C:/a/', '', 'C:\\a\0b.png', '\\\\server', '\\\\server\\']) expect(isAbsolutePath(p, 'win32')).toBe(false);
    for (const p of ['/data/a.png', '/a.png', '/data/a b/ç.nfl']) expect(isAbsolutePath(p, 'linux')).toBe(true);
    for (const p of ['a.png', './a.png', '~/a.png', 'C:\\a.png', '', '/data/', '/a\0b']) expect(isAbsolutePath(p, 'linux')).toBe(false);
    expect(isAbsolutePath('/Volumes/x/a.png', 'darwin')).toBe(true);
  });

  it('writeFailureCode e writeFailureText: pasta que não existe, sem permissão, é pasta, já existe, outro erro com a frase da interface', () => {
    expect(['ENOENT', 'ENOTDIR', 'EISDIR', 'EEXIST', 'EACCES', 'EPERM', 'EROFS', 'EIO', undefined].map(writeFailureCode)).toEqual(['noFolder', 'noFolder', 'isFolder', 'exists', 'denied', 'denied', 'denied', 'other', 'other']);
    const path = 'C:\\out\\sub\\a.png';
    expect(writeFailureText(path, 'export', { code: 'exists', message: '' })).toBe('File "C:\\out\\sub\\a.png" already exists. Pass overwrite: true to replace it.');
    expect(writeFailureText(path, 'export', { code: 'noFolder', message: '' })).toBe('Folder "C:\\out\\sub" does not exist.');
    expect(writeFailureText('/data/x/y/a.png', 'export', { code: 'noFolder', message: '' })).toBe('Folder "/data/x/y" does not exist.');
    expect(writeFailureText('/a.png', 'export', { code: 'noFolder', message: '' })).toBe('Folder "/" does not exist.');
    expect(writeFailureText('Z:\\a.png', 'export', { code: 'noFolder', message: '' })).toBe('Folder "Z:\\" does not exist.');
    expect(writeFailureText(path, 'save', { code: 'isFolder', message: '' })).toBe('"C:\\out\\sub\\a.png" is a folder.');
    expect(writeFailureText(path, 'save', { code: 'denied', message: '' })).toBe('Flush has no permission to write "C:\\out\\sub\\a.png".');
    expect(writeFailureText('a.png', 'save', { code: 'relative', message: '' })).toBe('Invalid arguments: path must be absolute.');
    expect(writeFailureText(path, 'save', { code: 'other', message: 'disk full' })).toBe('Could not save "a.png". disk full');
    expect(writeFailureText(path, 'export', { code: 'other', message: 'disk full' })).toBe('Could not export "a.png". disk full');
  });

  it('fileDoneResult de save, image e movie', () => {
    const w = worldOf([openDoc(1, createDocument('a'), {}, openedFile('C:\\w\\a.nfl'))], 1);
    const save = fileDoneResult({ kind: 'save', document: 1, path: 'C:\\w\\a.nfl', overwrite: true, format: 'nfl' }, { ok: true, value: {} }, w);
    expect(save.structuredContent).toEqual({ document: 1, name: 'a.nfl', path: 'C:\\w\\a.nfl', modified: false });
    const imagePlan = plan(runFileTool(w, env(), 'export_image', { path: 'C:\\o\\a.png' }), 'image');
    const image = fileDoneResult(imagePlan, { ok: true, value: { bytes: 1234 } }, w);
    expect(image.structuredContent).toEqual({ document: 1, path: 'C:\\o\\a.png', format: 'png', width: 72, height: 72, options: imagePlan.options, bytes: 1234 });
    const moviePlan = plan(runFileTool(w, env(), 'export_movie', { path: 'C:\\o\\a.webm', width: 320 }), 'movie');
    const movie = fileDoneResult(moviePlan, { ok: true, value: { bytes: 99 } }, w);
    expect(movie.structuredContent).toEqual({ document: 1, path: 'C:\\o\\a.webm', format: 'webm', width: 320, height: 233, frames: 1, options: moviePlan.options, bytes: 99 });
    expect(fileDoneResult(imagePlan, { ok: false, message: 'File "x" already exists.' }, w).isError).toBe(true);
  });
});

describe('as exportações do MCP durante a janela de progresso', () => {
  const FIVE: [string, Record<string, unknown>][] = [
    ['new_document', {}],
    ['open_document', { path: 'C:\\work\\novo.nfl' }],
    ['save_document', { path: 'C:\\out\\a.nfl' }],
    ['export_image', { path: 'C:\\out\\a.png' }],
    ['export_movie', { path: 'C:\\out\\a.swf' }],
  ];
  const run = (e: McpFileEnv, name: string, args: Record<string, unknown>) => runFileTool(world1(), e, name, args);

  it("com só a janela de progresso aberta (busy 'modal', exporting), export_image e export_movie planejam e new/open/save recusam com o texto de 'modal'", () => {
    const e = env({ busy: 'modal', exporting: true });
    for (const [name, args] of FIVE) {
      const r = run(e, name, args)!;
      if (name === 'export_image' || name === 'export_movie') {
        expect(r.ok, name).toBe(true);
        expect(r.ok && r.value.kind, name).toBe(name === 'export_image' ? 'image' : 'movie');
      } else expect(message(r), name).toBe(MCP_BUSY_TEXT.modal);
    }
  });

  it('com outra janela aberta (exporting false) as cinco recusam como hoje', () => {
    for (const [name, args] of FIVE) expect(message(run(env({ busy: 'modal', exporting: false }), name, args)), name).toBe(MCP_BUSY_TEXT.modal);
  });

  it('exporting só abre o que é modal: o texto, o arraste e a edição de texto continuam recusando, e a Timeline e a edição não mudam', () => {
    for (const busy of ['drag', 'textEdit'] as const) {
      for (const [name, args] of FIVE) expect(message(run(env({ busy, exporting: true }), name, args)), `${busy} ${name}`).toBe(MCP_BUSY_TEXT[busy]);
    }
    // Sem janela nenhuma: tudo como sempre.
    for (const [name, args] of FIVE) expect(run(env({ exporting: true }), name, args)!.ok, name).toBe(true);
  });

  it('a recusa do arquivo ocupado (fileBusy) só vale para new, open, save e close, também com a janela de progresso', () => {
    const e = env({ busy: 'modal', exporting: true, fileBusy: true });
    expect(plan(run(e, 'export_image', { path: 'C:\\out\\a.png' }), 'image').path).toBe('C:\\out\\a.png');
    expect(message(run(e, 'save_document', { path: 'C:\\out\\a.nfl' }))).toBe(MCP_BUSY_TEXT.modal);
  });
});

describe('caminhos que o Windows não aceita', () => {
  const RESERVED = (name: string) => `Invalid arguments: path uses the name "${name}", which Windows reserves for a device.`;
  const CHARACTER = 'Invalid arguments: path has a character Windows does not allow in file names (< > : " | ? * or a control character).';
  const tools: readonly (readonly [string, string])[] = [
    ['open_document', 'nfl'],
    ['save_document', 'nfl'],
    ['export_image', 'png'],
    ['export_movie', 'gif'],
  ];
  const run = (e: McpFileEnv, tool: string, path: string) => runFileTool(world1(), e, tool, { path });

  it('caminho com nome reservado (NUL.nfl, con.png, Com1.gif, lpt9.fla, aux) ou caractere proibido (a:b.nfl, a?.png, a<b.svg, controle) é recusado no win32 e aceito no linux', () => {
    expect(message(run(env(), 'open_document', 'C:\\work\\NUL.nfl'))).toBe(RESERVED('NUL'));
    expect(message(run(env(), 'export_image', 'C:\\work\\con.png'))).toBe(RESERVED('CON'));
    expect(message(run(env(), 'export_movie', 'C:\\work\\Com1.gif'))).toBe(RESERVED('COM1'));
    expect(message(run(env(), 'open_document', 'C:\\work\\lpt9.fla'))).toBe(RESERVED('LPT9'));
    expect(message(run(env(), 'save_document', 'C:\\work\\aux'))).toBe(RESERVED('AUX'));
    expect(message(run(env(), 'save_document', 'C:\\work\\Prn.nfl'))).toBe(RESERVED('PRN'));
    // Só o nome antes do 1º ponto conta, também numa pasta do caminho, e o espaço antes do ponto não o disfarça.
    expect(message(run(env(), 'export_image', 'C:\\work\\nul.tar.png'))).toBe(RESERVED('NUL'));
    expect(message(run(env(), 'export_image', 'C:\\work\\sub\\nul\\a.png'))).toBe(RESERVED('NUL'));
    expect(message(run(env(), 'export_image', 'C:/work/con .png'))).toBe(RESERVED('CON'));
    expect(message(run(env(), 'export_image', '\\\\server\\share\\aux.png'))).toBe(RESERVED('AUX'));
    expect(message(run(env(), 'open_document', 'C:\\work\\a:b.nfl'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_image', 'C:\\work\\a?.png'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_image', 'C:\\work\\a<b.svg'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_image', 'C:\\work\\a>b.png'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_image', 'C:\\work\\a"b.png'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_image', 'C:\\work\\a|b.png'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_image', 'C:\\work\\a*b.png'))).toBe(CHARACTER);
    expect(message(run(env(), 'export_movie', 'C:\\work\\a\tb.gif'))).toBe(CHARACTER);
    expect(message(run(env(), 'save_document', 'C:\\work\\a\u001fb.nfl'))).toBe(CHARACTER);
    // Vale nas quatro ferramentas que levam caminho, antes da extensão.
    for (const [tool, ext] of tools) expect(message(run(env(), tool, `C:\\work\\nul.${ext}`)), tool).toBe(RESERVED('NUL'));
    expect(message(run(env(), 'export_image', 'C:\\work\\con.txt'))).toBe(RESERVED('CON'));
    // O prefixo (X:\ e \\servidor\compartilhamento\) não conta como caractere proibido, e nomes parecidos passam.
    for (const path of ['D:\\work\\a.png', '\\\\server\\share\\a.png', 'C:/work/a.png', 'C:\\work\\console.png', 'C:\\work\\nul2.png', 'C:\\work\\NULL.png', 'C:\\work\\COM10.png', 'C:\\work\\COM0.png', 'C:\\work\\a.nul.png', 'C:\\work\\ação ç.png']) {
      expect(plan(run(env(), 'export_image', path), 'image').path, path).toBe(path);
    }
    // No Linux o nome e os caracteres são válidos (só o `\0` não, e ele já não é caminho absoluto).
    for (const [tool, ext] of tools) expect(run(linux(), tool, `/work/nul.${ext}`)?.ok, tool).toBe(true);
    expect(plan(run(linux(), 'open_document', '/work/a:b.nfl'), 'open').path).toBe('/work/a:b.nfl');
    expect(plan(run(linux(), 'export_image', '/work/a?.png'), 'image').path).toBe('/work/a?.png');
    expect(plan(run(linux(), 'export_image', '/work/a<b*.png'), 'image').path).toBe('/work/a<b*.png');
    expect(message(run(linux(), 'export_image', '/work/a\0b.png'))).toBe('Invalid arguments: path must be absolute.');
  });

  it('windowsPathProblem: o texto do problema sem o prefixo, na ordem caractere proibido e nome reservado', () => {
    expect(windowsPathProblem('C:\\work\\a.png')).toBeNull();
    expect(windowsPathProblem('C:\\work\\nul.png')).toBe('path uses the name "NUL", which Windows reserves for a device');
    expect(windowsPathProblem('C:\\work\\a:b.png')).toBe('path has a character Windows does not allow in file names (< > : " | ? * or a control character)');
    expect(windowsPathProblem('C:\\con\\a?.png')).toBe('path has a character Windows does not allow in file names (< > : " | ? * or a control character)');
    expect(windowsPathProblem('')).toBeNull();
  });
});

describe('close_document', () => {
  const dirtyOf = (id: number) => ({ ...untitledFile(id), dirty: true });
  const three = (): McpWorld => worldOf([openDoc(1, createDocument('a')), openDoc(2, createDocument('b')), openDoc(3, createDocument('c'))], 2);
  const run = (w: McpWorld, args: Record<string, unknown>, e: McpFileEnv = env()) => runFileTool(w, e, 'close_document', args);

  it('close_document sem alterações planeja o fechamento do da frente (padrão) ou do id dado, também de trás, sem passo e sem mudar o mundo', () => {
    const w = three();
    const frozen = JSON.stringify(w);
    expect(plan(run(w, {}), 'close')).toEqual({ kind: 'close', document: 2, name: 'Untitled-2', dirty: false, discard: false });
    expect(plan(run(w, { document: 1 }), 'close').document).toBe(1);
    expect(plan(run(w, { document: 3, discard: true }), 'close')).toMatchObject({ document: 3, dirty: false, discard: true });
    expect(JSON.stringify(plan(run(w, {}), 'close'))).not.toMatch(/"action"|"checkpoint"/);
    expect(JSON.stringify(w)).toBe(frozen);
  });

  it('fileDoneResult de close: o id fechado, o nome e o da frente do mundo de depois', () => {
    const p = plan(run(three(), {}), 'close');
    const after = worldOf([openDoc(1, createDocument('a')), openDoc(3, createDocument('c'))], 3);
    const r = fileDoneResult(p, { ok: true, value: { document: 2 } }, after);
    expect(r.structuredContent).toEqual({ document: 2, name: 'Untitled-2', discarded: false, front: 3, noDocument: false });
  });

  it('com alterações (também Untitled alterado) recusa sem discard com o texto de alterações não salvas e não fecha; com discard planeja; discard false é como ausente', () => {
    const w = worldOf([openDoc(1, createDocument('a'), {}, dirtyOf(1)), openDoc(2, createDocument('b'))], 1);
    const text = '"Untitled-1" has unsaved changes. Pass discard: true to close it without saving them, or save it first with save_document.';
    expect(mcpUnsavedText('Untitled-1')).toBe(text);
    expect(message(run(w, {}))).toBe(text);
    expect(message(run(w, { discard: false }))).toBe(text);
    expect(message(run(w, { document: 1 }))).toBe(text);
    expect(plan(run(w, { discard: true }), 'close')).toMatchObject({ document: 1, dirty: true, discard: true });
    expect(plan(run(w, { document: 2 }), 'close').dirty).toBe(false);
  });

  it('fileDoneResult de close com discard diz discarded: true; sem alterações discarded: false', () => {
    const after = worldOf([openDoc(2, createDocument('b'))], 2);
    const dirty = { kind: 'close', document: 1, name: 'Untitled-1', dirty: true, discard: true } as const;
    expect(fileDoneResult(dirty, { ok: true, value: { document: 1 } }, after).structuredContent).toMatchObject({ discarded: true });
    expect(fileDoneResult({ ...dirty, dirty: false }, { ok: true, value: { document: 1 } }, after).structuredContent).toMatchObject({ discarded: false });
  });

  it('fileDoneResult do último: front null e noDocument true (sem Untitled novo, como o File > Close)', () => {
    const p = { kind: 'close', document: 1, name: 'Untitled-1', dirty: false, discard: false } as const;
    expect(fileDoneResult(p, { ok: true, value: { document: 1 } }, worldOf([], null)).structuredContent).toEqual({ document: 1, name: 'Untitled-1', discarded: false, front: null, noDocument: true });
  });

  it('recusa com janela modal (também só a de progresso), arraste, texto em edição e ação de arquivo da interface; tocando e com edição de grupo no lugar fecha', () => {
    const w = three();
    expect(message(run(w, {}, env({ busy: 'modal' })))).toBe(MCP_BUSY_TEXT.modal);
    expect(message(run(w, {}, env({ busy: 'modal', exporting: true })))).toBe(MCP_BUSY_TEXT.modal);
    expect(message(run(w, {}, env({ busy: 'drag' })))).toBe(MCP_BUSY_TEXT.drag);
    expect(message(run(w, {}, env({ busy: 'textEdit' })))).toBe(MCP_BUSY_TEXT.textEdit);
    expect(message(run(w, {}, env({ fileBusy: true })))).toBe(MCP_FILE_BUSY_TEXT);
    expect(plan(run(w, {}, env({ busy: 'playing' })), 'close').document).toBe(2);
  });

  it('id inexistente, já fechado, nenhum documento, document de tipo trocado e discard não booleano dão erro estruturado e o mundo fica igual', () => {
    const w = three();
    const frozen = JSON.stringify(w);
    expect(message(run(w, { document: 9 }))).toBe('Document 9 is not open.');
    expect(message(run(worldOf([], null), {}))).toBe('No document is open.');
    expect(message(run(w, { document: '1' }))).toMatch(/^Invalid arguments/);
    expect(message(run(w, { document: 1.5 }))).toMatch(/^Invalid arguments/);
    expect(message(run(w, { discard: 'yes' }))).toMatch(/^Invalid arguments/);
    expect(message(run(w, { discard: 1 }))).toMatch(/^Invalid arguments/);
    expect(message(run(w, { extra: 1 }))).toMatch(/^Invalid arguments/);
    expect(JSON.stringify(w)).toBe(frozen);
  });
});

describe('save_document em .fla', () => {
  const fla = openDoc(1, createDocument('a'), {}, openedFile('C:\\w\\a.fla'));
  const fromFla = openDoc(2, createDocument('b'), {}, importedFile('C:\\ref\\b.fla'));
  const w2 = worldOf([fla, fromFla], 1);
  it('save_document com .fla: plano com format fla, ensureSaveExtension, overwrite', () => {
    expect(plan(runFileTool(w2, env(), 'save_document', {}), 'save')).toEqual({ kind: 'save', document: 1, path: 'C:\\w\\a.fla', overwrite: true, format: 'fla' });
    expect(plan(runFileTool(w2, env(), 'save_document', { path: 'C:\\w\\x.FLA' }), 'save')).toMatchObject({ path: 'C:\\w\\x.FLA', overwrite: false, format: 'fla' });
    expect(plan(runFileTool(w2, env(), 'save_document', { path: 'C:\\w\\x' }), 'save')).toMatchObject({ path: 'C:\\w\\x.flu', format: 'nfl' });
  });
  it('o .fla aberto sem path continua pedindo path', () => {
    expect(message(runFileTool(w2, env(), 'save_document', { document: 2 }))).toBe('b.fla was opened from a .fla file. Pass path to save it.');
  });
  it('o resultado do save em .fla leva omitted (null sem nada de fora; o aviso com o que ficou)', () => {
    const w = worldOf([openDoc(1, createDocument('a'), {}, openedFile('C:\\w\\a.fla'))], 1);
    const none = fileDoneResult({ kind: 'save', document: 1, path: 'C:\\w\\a.fla', overwrite: true, format: 'fla' }, { ok: true, value: { omitted: null } }, w);
    expect(none.structuredContent).toEqual({ document: 1, name: 'a.fla', path: 'C:\\w\\a.fla', modified: false, omitted: null });
    const notice = { text: '"a.fla" will be saved without some of its content.', groups: [{ heading: 'Not saved in a FLA file yet:', items: ['2 text fields'] }] };
    const some = fileDoneResult({ kind: 'save', document: 1, path: 'C:\\w\\a.fla', overwrite: true, format: 'fla' }, { ok: true, value: { omitted: notice } }, w);
    expect(some.structuredContent).toMatchObject({ omitted: notice });
    // .nfl não ganha a chave.
    const nfl = fileDoneResult({ kind: 'save', document: 1, path: 'C:\\w\\a.nfl', overwrite: true, format: 'nfl' }, { ok: true, value: {} }, w);
    expect(nfl.structuredContent).not.toHaveProperty('omitted');
  });
});

describe('documento de telas', () => {
  const text = 'Document 1 has screens: exporting it is not available yet.';

  it('o formulário continua recusado no export_image e no export_movie', () => {
    const doc = screensDocument();
    const form = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.parent === null ? { ...s, screenType: 'Form' as const, className: 'mx.screens.Form' } : s)) } };
    const w = worldOf([openDoc(1, form)]);
    expect(message(runFileTool(w, env(), 'export_image', { path: 'C:\\out\\a.png' }))).toBe(text);
    expect(message(runFileTool(w, env(), 'export_image', { path: 'C:\\out\\a.png', slide: 'slide1' }))).toBe(text);
    expect(message(runFileTool(w, env(), 'export_movie', { path: 'C:\\out\\a.gif' }))).toBe(text);
  });

  describe('a apresentação', () => {
    const world = () => worldOf([openDoc(1, screensDocument())]);
    const image = (args: Record<string, unknown> = {}, w = world()) => plan(runFileTool(w, env(), 'export_image', { path: 'C:\\out\\a.png', ...args }), 'image');
    const movie = (args: Record<string, unknown> = {}, e = env()) => plan(runFileTool(world(), e, 'export_movie', { path: 'C:\\out\\a.gif', ...args }), 'movie');
    const refuse = (name: string, args: Record<string, unknown>, e = env()) => message(runFileTool(world(), e, name, args));
    const png = (args: Record<string, unknown>) => refuse('export_image', { path: 'C:\\out\\a.png', ...args });

    it('export_image: slide pelo nome, o atual sem ele, palco inteiro em 24 bit e não o que a janela lembra', () => {
      expect(image()).toMatchObject({ slide: { name: 'presentation', frame: 0 }, width: 550, height: 400, options: { include: 'full', resolution: 72, colors: '24bit' } });
      expect(image({ slide: 'SLIDE2B' }).slide).toEqual({ id: 'screen-6', name: 'slide2b', frame: 0 });
      expect(image({ slide: 'slide1', colors: '24bitAlpha', resolution: 144 })).toMatchObject({ width: 1100, options: { colors: '24bitAlpha' } });
      expect(plan(runFileTool(world(), env(), 'export_image', { path: 'C:\\out\\a.jpg', slide: 'slide1' }), 'image')).toMatchObject({ request: { format: 'jpeg' }, options: { include: 'full', resolution: 72 } });
    });

    it('export_image de um slide recusa scene, symbol, a área mínima, svg, dxf, quadro fora e nome que não existe', () => {
      expect(png({ scene: 'Scene 1' })).toBe('Invalid arguments: scene and symbol do not apply to a presentation. Use slide.');
      expect(png({ slide: 'slide1', symbol: 'x' })).toBe('Invalid arguments: slide cannot be combined with scene or symbol.');
      expect(png({ include: 'minimum' })).toBe('Invalid arguments: a slide is always exported at full document size.');
      for (const ext of ['svg', 'dxf']) expect(refuse('export_image', { path: `C:\\out\\a.${ext}`, slide: 'slide1' })).toBe('A slide of a presentation can be exported as PNG or JPEG only.');
      expect(png({ slide: 'slide1', frame: 2 })).toBe('Frame 2 is outside the timeline (1 to 1).');
      expect(png({ slide: 'nada' })).toContain('Slide "nada" does not exist');
    });

    it('slide num documento comum é recusado', () => {
      expect(message(runFileTool(world1(), env(), 'export_image', { path: 'C:\\out\\a.png', slide: 'slide1' }))).toContain('has no slides');
    });

    it('exportar um slide não troca o atual nem muda o mundo', () => {
      const w = world();
      const before = JSON.stringify(w);
      deepFreeze(w);
      image({ slide: 'slide2b' }, w);
      expect(JSON.stringify(w)).toBe(before);
    });

    it('export_movie: secondsPerSlide, slides e duração no resultado; sem ele vale o lembrado', () => {
      const given = movie({ secondsPerSlide: 2 });
      expect(given).toMatchObject({ slides: 4, duration: 8, frames: 192, options: { secondsPerSlide: 2 }, request: { format: 'gif', slideSeconds: 2 } });
      const result = fileDoneResult(given, { ok: true, value: { bytes: 1 } }, world());
      expect(result.structuredContent).toMatchObject({ slides: 4, duration: 8, frames: 192 });
      const remembered = env({ exportPrefs: { ...FACTORY_EXPORT_PREFS, slides: { secondsPerSlide: 1.5 } } });
      expect(movie({ path: 'C:\\out\\a.mp4' }, remembered)).toMatchObject({ frames: 144, request: { slideSeconds: 1.5 } });
      expect(refuse('export_movie', { path: 'C:\\out\\a.gif', secondsPerSlide: 0 })).toBe(numberRangeAlert('0.1', '600'));
      expect(refuse('export_movie', { path: 'C:\\out\\a.gif', secondsPerSlide: 601 })).toBe(numberRangeAlert('0.1', '600'));
    });

    it('secondsPerSlide num documento comum é recusado em todos os formatos', () => {
      for (const ext of ['swf', 'gif', 'mp4', 'webm']) {
        expect(message(runFileTool(world1(), env(), 'export_movie', { path: `C:\\out\\a.${ext}`, secondsPerSlide: 2, quality: 999 }))).toBe('Invalid arguments: secondsPerSlide is only for a presentation.');
      }
    });

    it('swf de uma apresentação aponta o export_html, e o vídeo que a máquina não codifica não oferece SWF', () => {
      for (const args of [{}, { width: 10 }]) expect(refuse('export_movie', { path: 'C:\\out\\a.swf', ...args })).toContain('Use export_html');
      expect(refuse('export_movie', { path: 'C:\\out\\a.mp4' }, env({ videoFormats: ['webm'] }))).toBe('This computer cannot encode MP4 video. Use WebM or GIF.');
    });
  });

  it('export_html exporta a apresentação com o número do slide e recusa o formulário', () => {
    const slides = worldOf([openDoc(1, screensDocument())]);
    const run = (e: McpFileEnv) => plan(runFileTool(slides, e, 'export_html', { path: 'C:\\out\\aula.html' }), 'html');
    // Quatro paradas (slide1, slide2a1, slide2b, tela_ação) e um quadro por tela: os quadros do filme são os das telas.
    expect(run(env())).toMatchObject({ kind: 'html', document: 1, slides: 4, frames: 7, width: 550, height: 400, options: { title: 'aula', fitToWindow: true, slideNumber: false } });
    // O número do slide é o "Enable Flush specific options" efetivo do programa.
    expect(run(env({ slideNumber: true })).options.slideNumber).toBe(true);
    // O documento comum não leva `slides`.
    expect(plan(runFileTool(world1(), env({ slideNumber: true }), 'export_html', { path: 'C:\\out\\a.html' }), 'html')).not.toHaveProperty('slides');
    // O formulário (a raiz Form) continua recusado.
    const form = { ...screensDocument(), screens: { sceneName: 'Scene 1', screens: screensDocument().screens!.screens.map((s) => (s.parent === null ? { ...s, screenType: 'Form' as const, className: 'mx.screens.Form' } : s)) } };
    expect(message(runFileTool(worldOf([openDoc(1, form)]), env(), 'export_html', { path: 'C:\\out\\a.html' }))).toBe(text);
  });

  it('o resultado do export_html leva as paradas da apresentação', () => {
    const w = worldOf([openDoc(1, screensDocument())]);
    const planned = plan(runFileTool(w, env(), 'export_html', { path: 'C:\\out\\aula.html' }), 'html');
    const result = fileDoneResult(planned, { ok: true, value: { bytes: 10, storedFrames: 3, output: ['x'] } }, w);
    expect(result.structuredContent).toMatchObject({ document: 1, format: 'html', frames: 7, storedFrames: 3, slides: 4 });
    const plain = fileDoneResult(plan(runFileTool(world1(), env(), 'export_html', { path: 'C:\\out\\a.html' }), 'html'), { ok: true, value: { bytes: 10, storedFrames: 1, output: [] } }, world1());
    expect(plain.structuredContent).not.toHaveProperty('slides');
  });
});

describe('new_document de apresentação', () => {
  const env = { busy: null, fileBusy: false, platform: 'linux', exporting: false, exportPrefs: FACTORY_EXPORT_PREFS, videoFormats: [], slideNumber: false };
  const world = worldOf([openDoc(1, createDocument('a'))]);

  it('new_document com type presentation planeja a apresentação com o tamanho, os quadros por segundo e o fundo dados; sem type o plano é o do documento comum', () => {
    const given = { width: 800, height: 600, frameRate: 30, backgroundColor: '#112233' };
    const plan = runFileTool(world, env, 'new_document', { type: 'presentation', ...given });
    expect(plan).toMatchObject({ ok: true, value: { kind: 'new', request: { kind: 'presentation' }, change: { width: 800, height: 600, frameRate: 30 } } });
    const plain = runFileTool(world, env, 'new_document', given);
    expect(plain).toEqual(runFileTool(world, env, 'new_document', { type: 'document', ...given }));
    expect(plain).toMatchObject({ value: { request: { kind: 'general', script: 3 }, change: (plan as { value: { change: unknown } }).value.change } });
  });

  it('o resultado do new_document de uma apresentação diz os dois slides e o atual', () => {
    const after = worldOf([openDoc(2, newPresentation('Untitled-2', FACTORY_DOCUMENT_DEFAULTS), {}, untitledFile(2))]);
    const out = fileDoneResult({ kind: 'new', change: {}, request: { kind: 'presentation' } }, { ok: true, value: { document: 2 } }, after);
    expect(out.structuredContent).toMatchObject({ document: 2, type: 'presentation', slides: ['presentation', 'slide1'], currentSlide: 'slide1' });
  });
});
