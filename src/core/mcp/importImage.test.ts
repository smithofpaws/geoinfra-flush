// A ferramenta MCP import_image. Cada chamada roda no harness (o que o renderer e o App fazem: o arquivo lido e decodificado antes, o passo gravado, a seleção aplicada).
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bytesToBase64 } from '../base64';
import { bitmapBox } from '../bitmap';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, frameContentAt, type BitmapItem, type Doc } from '../document';
import { MAX_IMPORT_PIXELS } from '../importMedia';
import { INTERPOLATED_DRAW_TEXT } from '../layers';
import { parseDocument, serializeDocument } from '../nfl';
import type { DocumentEditorState } from '../openDocuments';
import { newPresentation } from '../screenEdit';
import { libraryOf } from '../symbol';
import { fakeEnvironment } from '../text/fixtures';
import { MCP_EDIT_TOOLS, MCP_IMAGE_DATA_LIMIT } from './editTools';
import { createMcpHarness, savedDocumentProblem, type McpHarness, type McpHarnessCall, type McpHarnessOptions } from './harness';
import { bmpOf, gifFramedOf, gifOf, jpegOf, pngOf } from './imageFixtures';
import { MCP_IMAGE_FILE_LIMIT, readMcpImage, type McpImageIo } from './importImage';
import { editorOf } from './mcpFixtures';
import { MCP_FRAME_LIMIT } from './timelineTools';
import { checkToolArguments } from './tools';

const fonts = fakeEnvironment();
const DIR = 'C:\\fotos\\';
const PNG = pngOf(40, 30);
const FILES: Record<string, Uint8Array> = {
  [`${DIR}foto.png`]: PNG,
  [`${DIR}foto.jpg`]: jpegOf(64, 48),
  [`${DIR}foto.bmp`]: bmpOf(10, 6),
  [`${DIR}anim.gif`]: gifOf(8, 6, 3),
  [`${DIR}parado.gif`]: gifOf(8, 6),
  [`${DIR}larga.jpg`]: jpegOf(9000, 100),
  [`${DIR}um.jpg`]: jpegOf(1, 1),
};
const b64 = bytesToBase64;
const harness = (opts: Partial<McpHarnessOptions> = {}, editor: DocumentEditorState = editorOf(createDocument('t.nfl'))) => createMcpHarness(editor, { fonts, imageFiles: FILES, ...opts });
const textOf = (call: McpHarnessCall): string => {
  const first = call.result.content[0];
  return first && first.type === 'text' ? first.text : '';
};
interface Result {
  action: string;
  objects: string[];
  symbolId?: string;
  item: { id: string; name: string; kind: string; width: number; height: number; frames?: number };
  selection: unknown;
}
const ok = (h: McpHarness, args: Record<string, unknown>): { call: McpHarnessCall; out: Result } => {
  const call = h.call('import_image', args);
  expect(textOf(call)).not.toContain('Invalid');
  expect(call.result.isError).toBeUndefined();
  expect(savedDocumentProblem(h.saved())).toBeNull();
  return { call, out: call.result.structuredContent as unknown as Result };
};
const fail = (h: McpHarness, args: Record<string, unknown>): string => {
  const before = h.editor();
  const call = h.call('import_image', args);
  expect(call.result.isError, JSON.stringify(args).slice(0, 200)).toBe(true);
  expect(call.step).toBeNull();
  expect(h.editor()).toBe(before);
  return textOf(call);
};
const bitmaps = (doc: Doc) => (doc.media ?? []) as readonly BitmapItem[];
const elements = (h: McpHarness, frame = 0, layer = 0) => frameContentAt(h.editor().real, layer, frame)!.elements;
const boxOf = (h: McpHarness, i = 0) => bitmapBox(elements(h)[i]!)!;

describe('import_image', () => {
  it('pelo caminho e pelos bytes: o item, a compressão e a linha do Import to Stage, num passo, com a imagem selecionada', () => {
    for (const args of [{ path: `${DIR}foto.png` }, { data: b64(PNG), name: 'foto.png' }]) {
      const h = harness({ deflate: (raw) => new Uint8Array(deflateSync(raw)) });
      const { call, out } = ok(h, args);
      expect(call.step).toBe('import.stage');
      expect(out.action).toBe('Import');
      const [item] = bitmaps(h.saved());
      expect([item!.name, item!.compression, item!.width, item!.height]).toEqual(['foto.png', 'lossless', 40, 30]);
      expect(item!.sourcePath).toBe('path' in args ? `${DIR}foto.png` : undefined);
      expect('modified' in item!).toBe('path' in args);
      expect(elements(h)).toHaveLength(1);
      expect(out.objects).toEqual(['layer-1/1/0']);
      expect(out.selection).not.toBeNull();
    }
    const jpg = harness();
    ok(jpg, { path: `${DIR}foto.jpg` });
    expect(bitmaps(jpg.saved())[0]!.compression).toBe('photo');
  });

  it('path e data juntos, nenhum dos dois, data sem name e name com path são recusados', () => {
    const h = harness();
    expect(fail(h, { path: `${DIR}foto.png`, data: b64(PNG), name: 'a.png' })).toBe('Invalid arguments: give path or data, not both.');
    expect(fail(h, {})).toBe('Invalid arguments: missing argument "path" or "data".');
    expect(fail(h, { data: b64(PNG) })).toBe('Invalid arguments: data needs name, a file name such as photo.png.');
    expect(fail(h, { path: `${DIR}foto.png`, name: 'a.png' })).toBe('Invalid arguments: name only applies to data.');
    for (const name of ['a/b.png', 'a\\b.png', 'a\n.png']) expect(fail(h, { data: b64(PNG), name })).toBe('Invalid arguments: name must be a file name without a folder.');
    expect(fail(h, { data: b64(PNG), name: 'a.svg' })).toBe('Invalid arguments: name must end with .png, .jpg, .jpeg, .gif, .bmp or .dib.');
  });

  it('Desfazer tira a instância e o item da Library', () => {
    const h = harness();
    ok(h, { path: `${DIR}foto.png` });
    expect(h.undo()).toBe('import.stage');
    expect(bitmaps(h.saved())).toHaveLength(0);
    expect(elements(h)).toHaveLength(0);
  });

  it('sem lugar nem tamanho a imagem fica no centro do palco, em qualquer formato', () => {
    for (const [file, w, hh] of [['foto.png', 40, 30], ['foto.jpg', 64, 48], ['foto.bmp', 10, 6], ['parado.gif', 8, 6]] as const) {
      const h = harness();
      ok(h, { path: `${DIR}${file}` });
      expect(boxOf(h), file).toEqual({ minX: 275 - w / 2, maxX: 275 + w / 2, minY: 200 - hh / 2, maxY: 200 + hh / 2 });
    }
  });

  it('x e y são o canto de cima à esquerda; só width ou só height mantém a proporção; os dois esticam', () => {
    const box = (args: Record<string, unknown>) => {
      const h = harness();
      ok(h, { path: `${DIR}foto.png`, ...args });
      const b = boxOf(h);
      return [b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY];
    };
    expect(box({ x: 10, y: 20 })).toEqual([10, 20, 40, 30]);
    expect(box({ width: 200 })).toEqual([175, 125, 200, 150]);
    expect(box({ height: 60 })).toEqual([235, 170, 80, 60]);
    expect(box({ x: 0, width: 100, height: 10 })).toEqual([0, 195, 100, 10]);
    expect(box({ y: -5 })).toEqual([255, -5, 40, 30]);
  });

  it('9000 x 100 e 1 x 1: a conta fica na grade e o tamanho que some ou estoura é recusado', () => {
    const h = harness();
    ok(h, { path: `${DIR}larga.jpg`, width: 450, x: 0, y: 0 });
    expect(boxOf(h)).toEqual({ minX: 0, minY: 0, maxX: 450.05, maxY: 5 });
    expect(fail(harness(), { path: `${DIR}larga.jpg`, width: 1 })).toBe('The image would be too small to draw at this size (9000 x 100 pixels). Give a larger width or height, or both.');
    const one = harness();
    ok(one, { path: `${DIR}um.jpg` });
    expect(boxOf(one)).toEqual({ minX: 274.5, maxX: 275.5, minY: 199.5, maxY: 200.5 });
    expect(fail(one, { path: `${DIR}um.jpg`, width: 200000 })).toMatch(/^The image would be too large at this size\./);
    expect(fail(one, { path: `${DIR}um.jpg`, x: 100000, width: 100 })).toBe('Invalid arguments: the image must stay from -100000 to 100000 on the stage.');
    const def = MCP_EDIT_TOOLS.find((t) => t.name === 'import_image')!;
    for (const width of [0, -1]) expect(checkToolArguments(def, { path: `${DIR}um.jpg`, width })).toContain('width');
  });

  it('num slide deslocado o centro é o do palco', () => {
    const doc = newPresentation('p', FACTORY_DOCUMENT_DEFAULTS);
    const tree = doc.screens!;
    const moved: Doc = { ...doc, screens: { ...tree, screens: tree.screens.map((s) => (s.name === 'slide1' ? { ...s, matrix: { ...s.matrix, tx: 100, ty: 50 } } : s)) } };
    const h = harness({}, editorOf(moved));
    ok(h, { path: `${DIR}foto.png` });
    expect(boxOf(h)).toEqual({ minX: moved.width / 2 - 100 - 20, maxX: moved.width / 2 - 100 + 20, minY: moved.height / 2 - 50 - 15, maxY: moved.height / 2 - 50 + 15 });
  });

  it('target library cria só o bitmap, sem Graphic, e o palco e a seleção ficam', () => {
    const h = harness();
    h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10, objectDrawing: true });
    h.call('select_all', {});
    const selection = h.editor().stage.selection;
    const stage = elements(h);
    const { call, out } = ok(h, { path: `${DIR}foto.png`, target: 'library' });
    expect(call.step).toBe('import.library');
    expect(out.action).toBe('Import to Library');
    expect(out.objects).toEqual([]);
    expect(out.symbolId).toBeUndefined();
    expect(libraryOf(h.saved())).toHaveLength(0);
    expect(bitmaps(h.saved())).toHaveLength(1);
    expect(elements(h)).toEqual(stage);
    expect(h.editor().stage.selection).toBe(selection);
  });

  it('target library recusa layer, x, y, width e height', () => {
    const h = harness();
    for (const [key, value] of [['layer', 0], ['x', 1], ['y', 1], ['width', 10], ['height', 10]] as const)
      expect(fail(h, { path: `${DIR}foto.png`, target: 'library', [key]: value })).toBe(`Invalid arguments: ${key} only applies to target "stage".`);
  });

  it('layer escolhe a camada; travada, escondida e pasta dão as recusas do desenho', () => {
    const h = harness();
    h.call('set_layer', { layer: 0, name: 'Base' });
    h.call('insert_layer', { index: 0, name: 'Top' });
    ok(h, { path: `${DIR}foto.png`, layer: 'Base' });
    expect(elements(h, 0, 1)).toHaveLength(1);
    expect(elements(h, 0, 0)).toHaveLength(0);
    h.call('set_layer', { layer: 'Top', locked: true });
    expect(fail(h, { path: `${DIR}foto.png`, layer: 'Top' })).toBe('Layer "Top" is locked.');
    h.call('set_layer', { layer: 'Top', locked: false, visible: false });
    expect(fail(h, { path: `${DIR}foto.png`, layer: 'Top' })).toBe('Layer "Top" is hidden.');
    const doc = createDocument('t.nfl');
    const layer = doc.timelines[0]!.layers[0]!;
    const folder: Doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, id: 'layer-9', name: 'Pasta', layerType: 'folder', keyframes: [] }, layer] }] };
    expect(fail(harness({}, editorOf(folder)), { path: `${DIR}foto.png`, layer: 'Pasta' })).toBe('Layer "Pasta" is a folder.');
  });

  it('o resultado traz o id do objeto e o item com a largura e a altura em pixels, também com outro tamanho no palco', () => {
    const { out } = ok(harness(), { path: `${DIR}foto.jpg`, width: 320 });
    expect(out.item).toEqual({ id: 'media-1', name: 'foto.jpg', kind: 'bitmap', width: 64, height: 48 });
    expect(out.objects).toEqual(['layer-1/1/0']);
  });

  it('arquivo relativo, inexistente, de outro tipo, vazio, cortado, com a extensão trocada ou grande demais: erro claro e nada muda', () => {
    const header = (bytes: Uint8Array, at: number, value: number, little: boolean): Uint8Array => {
      const out = bytes.slice();
      new DataView(out.buffer).setUint32(at, value, little);
      return out;
    };
    const manyFrames = gifOf(1, 1, 3).slice();
    new DataView(manyFrames.buffer).setUint16(6, 10000, true);
    new DataView(manyFrames.buffer).setUint16(8, 5000, true);
    const damaged = PNG.slice();
    damaged.fill(0xff, 43, 60);
    const h = harness({
      imageFiles: {
        ...FILES,
        [`${DIR}vazio.png`]: new Uint8Array(0),
        [`${DIR}texto.png`]: new TextEncoder().encode('isto não é uma imagem, só texto comprido'),
        [`${DIR}trocado.png`]: jpegOf(4, 4),
        [`${DIR}cortado.png`]: PNG.subarray(0, PNG.length - 20),
        [`${DIR}pixels.jpg`]: jpegOf(10001, 10000),
        [`${DIR}lado.bmp`]: header(bmpOf(2, 1), 18, 70000, true),
        [`${DIR}quadros.gif`]: manyFrames,
        [`${DIR}ruim.png`]: damaged,
      },
    });
    const at = (name: string) => fail(h, { path: `${DIR}${name}` });
    expect(fail(h, { path: 'fotos/foto.png' })).toBe('Invalid arguments: path must be absolute.');
    expect(fail(h, { path: 'https://example.com/foto.png' })).toBe('Invalid arguments: path must be absolute.');
    expect(fail(h, { path: `${DIR}CON.png` })).toContain('reserves for a device');
    expect(at('foto.tif')).toBe('Invalid arguments: path must end with .png, .jpg, .jpeg, .gif, .bmp or .dib.');
    expect(at('sumiu.png')).toMatch(/^Could not read "sumiu\.png"\./);
    expect(at('vazio.png')).toBe('"vazio.png" is empty.');
    expect(at('texto.png')).toBe('"texto.png" is not a PNG, JPEG, GIF or BMP image.');
    expect(at('trocado.png')).toBe('"trocado.png" is a JPEG image: its name must end with .jpg or .jpeg.');
    expect(at('cortado.png')).toBe('"cortado.png" is cut short: the file ends before the image does.');
    expect(at('pixels.jpg')).toBe(`"pixels.jpg" has 10001 x 10000 pixels; the limit is ${MAX_IMPORT_PIXELS} pixels.`);
    expect(at('lado.bmp')).toBe('"lado.bmp" has 70000 x 1 pixels; the limit is 65535 pixels per side.');
    expect(at('quadros.gif')).toBe(`"quadros.gif" has 10000 x 5000 pixels in 3 frames; the limit is ${MAX_IMPORT_PIXELS} pixels.`);
    expect(at('ruim.png')).toBe('"ruim.png" could not be decoded: the image data is damaged.');
  });

  it('o GIF com o primeiro quadro fora da tela é recusado pelo tamanho que teria', () => {
    const h = harness({ imageFiles: { [`${DIR}fora.gif`]: gifFramedOf({ width: 10, height: 1 }, { left: 60000, top: 0, width: 60000, height: 1 }) } });
    expect(fail(h, { path: `${DIR}fora.gif` })).toBe('"fora.gif" has 120000 x 1 pixels; the limit is 65535 pixels per side.');
  });

  it('base64 inválido ou acima do limite é recusado', () => {
    const h = harness();
    for (const data of ['abc', '!!!!', `data:image/png;base64,${b64(PNG)}`])
      expect(fail(h, { data, name: 'a.png' })).toBe('Invalid arguments: data must be the bytes of the file in base64, without a "data:" prefix.');
    expect(fail(h, { data: '', name: 'a.png' })).toBe('"a.png" is empty.');
    expect(fail(h, { data: 'A'.repeat(MCP_IMAGE_DATA_LIMIT + 4), name: 'a.png' })).toContain('data must have at most');
    // Espaço e quebra de linha não contam.
    ok(h, { data: b64(PNG).replace(/(.{20})/g, '$1\r\n '), name: 'a.png' });
  });

  it('só o caminho pedido é lido, e nenhum quando o argumento não serve', async () => {
    const reads: [string, number][] = [];
    let tooLarge = false;
    const io: McpImageIo = {
      read: async (path, max) => {
        reads.push([path, max]);
        return tooLarge ? { ok: false, message: 'grande', tooLarge: true } : { ok: true, bytes: PNG, modified: 5 };
      },
      decode: async (file) => ({ kind: 'image', name: file.name, path: file.path, format: 'png', frames: [{ width: 40, height: 30, data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array(1) } }] }),
    };
    for (const args of [{ path: 'rel.png' }, { path: '/a/b.tif' }, { path: '/a/b.png', data: 'AAAA' }, { data: b64(PNG), name: 'a.png' }]) await readMcpImage(args, 'linux', io);
    expect(reads).toEqual([]);
    expect((await readMcpImage({ path: '/a/b.png' }, 'linux', io)).ok).toBe(true);
    expect(reads).toEqual([['/a/b.png', MCP_IMAGE_FILE_LIMIT]]);
    tooLarge = true;
    expect(await readMcpImage({ path: '/a/b.png' }, 'linux', io)).toEqual({ ok: false, message: 'Could not read "b.png": the file is larger than 400 MB.' });
    const thrown = await readMcpImage({ path: '/a/b.png' }, 'linux', { ...io, read: async () => Promise.reject(new Error('EACCES')) });
    expect(thrown).toEqual({ ok: false, message: 'Could not read "b.png". EACCES' });
  });

  it('a leitura do programa recusa o arquivo ruim sem decodificar, e a falha do decodificador vira erro', async () => {
    let decoded = 0;
    const read = async (name: string, bytes: Uint8Array) =>
      readMcpImage({ path: `/a/${name}` }, 'linux', {
        read: async () => ({ ok: true, bytes, modified: 5 }),
        decode: async () => {
          decoded++;
          throw new Error('decode');
        },
      });
    const refused = (message: string) => ({ ok: false, message });
    expect(await read('cortado.png', PNG.subarray(0, PNG.length - 20))).toEqual(refused('"cortado.png" is cut short: the file ends before the image does.'));
    expect(await read('trocado.png', jpegOf(4, 4))).toEqual(refused('"trocado.png" is a JPEG image: its name must end with .jpg or .jpeg.'));
    expect(await read('pixels.jpg', jpegOf(10001, 10000))).toEqual(refused(`"pixels.jpg" has 10001 x 10000 pixels; the limit is ${MAX_IMPORT_PIXELS} pixels.`));
    expect(await read('quadros.gif', gifOf(1, 1, MCP_FRAME_LIMIT + 1))).toEqual(refused(`"quadros.gif" has ${MCP_FRAME_LIMIT + 1} frames; the limit is ${MCP_FRAME_LIMIT}.`));
    expect(decoded).toBe(0);
    expect(await read('ruim.png', PNG)).toEqual(refused('"ruim.png" could not be decoded: the image data is damaged.'));
    expect(decoded).toBe(1);
  });

  it('nome repetido vira copy, sem diferenciar maiúsculas', () => {
    const h = harness();
    ok(h, { data: b64(PNG), name: 'Foto.PNG' });
    expect(ok(h, { path: `${DIR}foto.png` }).out.item.name).toBe('foto.png copy');
    expect(ok(h, { path: `${DIR}foto.png`, target: 'library' }).out.item.name).toBe('foto.png copy 2');
    expect(bitmaps(h.saved()).map((m) => m.name)).toEqual(['Foto.PNG', 'foto.png copy', 'foto.png copy 2']);
  });

  it('a mesma imagem em dois slides: o primeiro item e a instância dele ficam iguais, também depois de gravar e reabrir', () => {
    const h = harness({}, editorOf(newPresentation('p', FACTORY_DOCUMENT_DEFAULTS)));
    ok(h, { path: `${DIR}foto.png` });
    const item = bitmaps(h.saved())[0];
    const instance = elements(h);
    expect(h.call('insert_slide', { name: 'again' }).result.isError).toBeUndefined();
    ok(h, { path: `${DIR}foto.png` });
    expect(bitmaps(h.saved())[0]).toBe(item);
    expect(h.call('select_slide', { slide: 'slide1' }).result.isError).toBeUndefined();
    expect(elements(h)).toEqual(instance);
    const read = parseDocument(serializeDocument(h.saved()), 'p.nfl');
    expect(read.ok && bitmaps(read.doc).map((m) => m.name)).toEqual(['foto.png', 'foto.png copy']);
  });

  it('GIF animado no palco: um keyframe por quadro, todos no mesmo lugar, sem seleção; na Library, o Movie Clip', () => {
    const h = harness();
    const { out } = ok(h, { path: `${DIR}anim.gif`, x: 10, y: 20, width: 16 });
    expect(out.objects).toEqual(['layer-1/1/0', 'layer-1/6/0', 'layer-1/11/0']);
    expect(out.selection).toBeNull();
    expect(out.item).toEqual({ id: 'media-1', name: 'anim.gif', kind: 'bitmap', width: 8, height: 6, frames: 3 });
    for (const frame of [0, 5, 10]) expect(bitmapBox(elements(h, frame)[0]!)).toEqual({ minX: 10, minY: 20, maxX: 26, maxY: 32 });

    const lib = harness();
    const made = ok(lib, { path: `${DIR}anim.gif`, target: 'library' }).out;
    expect(libraryOf(lib.saved()).map((s) => s.symbolType)).toEqual(['movieClip']);
    expect(made.symbolId).toBe(libraryOf(lib.saved())[0]!.id);
    expect(made.item.frames).toBe(3);
  });

  it('GIF longo demais e com pixels demais somando os quadros são recusados', () => {
    const h = harness({ imageFiles: { [`${DIR}longo.gif`]: gifOf(2, 2, 2, 65535) } });
    expect(fail(h, { path: `${DIR}longo.gif` })).toBe('The GIF would end at frame 31456; the limit is 16000.');
    expect(fail(h, { path: `${DIR}longo.gif`, target: 'library' })).toBe('The GIF would end at frame 31456; the limit is 16000.');
  });

  it('quadro interpolado de um tween é recusado e quadro sem keyframe usa o keyframe que o cobre', () => {
    const h = harness();
    h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10 });
    h.call('insert_keyframe', { layer: 0, frame: 10 });
    h.call('create_tween', { type: 'shape', layer: 0, frame: 1 });
    h.call('go_to_frame', { frame: 5 });
    expect(fail(h, { path: `${DIR}foto.png` })).toBe(INTERPOLATED_DRAW_TEXT);
    const still = harness();
    still.call('insert_frames', { frame: 2, endFrame: 10 });
    still.call('go_to_frame', { frame: 5 });
    expect(ok(still, { path: `${DIR}foto.png` }).out.objects).toEqual(['layer-1/1/0']);
  });

  it('com um símbolo aberto a imagem entra no símbolo e o item, na Library do documento', () => {
    const h = harness();
    h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10 });
    h.call('select_all', {});
    h.call('convert_to_symbol', { name: 'S', type: 'graphic' });
    const base = h.editor();
    const symbolId = libraryOf(base.real)[0]!.id;
    const inSymbol: DocumentEditorState = { ...base, symbolLevels: [{ symbolId, mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }], stage: { ...base.stage, selection: null } };
    const open = harness({}, inSymbol);
    ok(open, { path: `${DIR}foto.png` });
    const symbol = libraryOf(open.editor().real)[0]!;
    const inside = symbol.timeline.layers[0]!.keyframes[0]!.elements;
    expect(inside).toHaveLength(1);
    expect(bitmapBox(inside[0]!)).toEqual({ minX: 255, maxX: 295, minY: 185, maxY: 215 });
    expect(bitmaps(open.editor().real)).toHaveLength(1);
  });
});
