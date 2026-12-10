// A ferramenta MCP import_svg. Cada chamada roda no harness (o que o renderer e o App fazem: o arquivo lido antes, o passo gravado, a seleção aplicada).
import { describe, expect, it } from 'vitest';
import { createDocument, frameContentAt } from '../document';
import { STEP_ACTIONS } from '../historyPanel';
import { stageParts } from '../selection';
import { libraryOf } from '../symbol';
import { fakeEnvironment } from '../text/fixtures';
import { readSvg } from '../svg/svgImport';
import { MCP_BUSY_TEXT, MCP_GROUP_SCOPE_TEXT } from './edit';
import { MCP_EDIT_TOOLS, MCP_SVG_TEXT_LIMIT } from './editTools';
import { createMcpHarness, savedDocumentProblem, type McpHarnessCall } from './harness';
import { svgPathProblem } from './importSvg';
import { editorOf } from './mcpFixtures';
import { MCP_TEXT_LIMIT, checkToolArguments } from './tools';

const fonts = fakeEnvironment();
const FILE = 'C:\\work\\logo.svg';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect x="10" y="20" width="30" height="40" fill="#f00"/><circle cx="60" cy="40" r="15" fill="#00f" stroke="#000"/></svg>';
const WITH_NOTES = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/><text>a</text><use href="#a"/></svg>';
const bytes = (text: string) => new TextEncoder().encode(text);

const harness = (files: Record<string, string> = { [FILE]: SVG }) =>
  createMcpHarness(editorOf(createDocument('t.nfl')), { fonts, svgFiles: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, bytes(text)])) });
const textOf = (call: McpHarnessCall): string => {
  const first = call.result.content[0];
  return first && first.type === 'text' ? first.text : '';
};
const structured = (call: McpHarnessCall) => call.result.structuredContent as { document: number; action: string | null; objects: string[]; selection: { objects: unknown[] } | null; symbolId?: string; notes?: string[] };
const def = MCP_EDIT_TOOLS.find((t) => t.name === 'import_svg')!;

describe('import_svg com texto', () => {
  const NS = 'xmlns="http://www.w3.org/2000/svg"';
  const WITH_TEXT = `<svg ${NS} width="200" height="100"><rect x="5" y="5" width="20" height="20" fill="#f00"/><text x="10" y="60" font-family="Fake" font-size="20" fill="#00f">oi</text><text x="50" y="60" font-family="Falta">x</text></svg>`;

  it('import_svg com texto: campos Static com env.fonts; svgRead da mesma fonte é usado sem ler de novo, de outra é ignorado', () => {
    const h = harness();
    const call = h.call('import_svg', { svg: WITH_TEXT });
    expect(call.result.isError).toBeUndefined();
    expect(call.step).toBe('import.stage');
    // O grupo do arquivo: o Drawing Object e os dois campos, na ordem; a fonte instalada e a que falta (a Font Mapping), com a nota.
    const group = frameContentAt(h.editor().real, 0, 0)!.elements[0]!;
    expect(group.elements.map((e) => (e.text ? 'text' : e.drawingObject ? 'drawing' : '?'))).toEqual(['drawing', 'text', 'text']);
    expect(group.elements[1]!.text).toMatchObject({ textType: 'static', autoExpand: true, renderingMode: 'standard', runs: [{ characters: 'oi', postScript: 'Fake', size: 20, fillColor: '#0000ff' }] });
    expect(group.elements[2]!.text!.runs[0]).toMatchObject({ characters: 'x', postScript: 'Falta' });
    expect(structured(call).notes).toEqual(['SVG: 1 text element(s) use fonts that are not installed (drawn with the font mapping).']);
    expect(structured(call).objects).toEqual(['layer-1/1/0']);
    expect(savedDocumentProblem(h.saved())).toBeNull();
    expect(h.undoAll().steps).toBe(1);

    // O svgRead da mesma fonte (o texto de `svg`) é o que vale, sem ler de novo: aqui a leitura dada é de outro SVG, de um retângulo só.
    const other = readSvg(`<svg ${NS}><rect width="7" height="7"/></svg>`);
    const used = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts, svgRead: { source: WITH_TEXT, read: other } });
    const usedCall = used.call('import_svg', { svg: WITH_TEXT });
    expect(frameContentAt(used.editor().real, 0, 0)!.elements[0]!.elements).toHaveLength(1);
    expect(structured(usedCall).notes).toBeUndefined();
    // De outra fonte: ignorado, o texto é lido.
    const ignored = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts, svgRead: { source: SVG, read: other } });
    ignored.call('import_svg', { svg: WITH_TEXT });
    expect(frameContentAt(ignored.editor().real, 0, 0)!.elements[0]!.elements).toHaveLength(3);
    // Do arquivo: a referência dos bytes é a que vale.
    const bytesOfFile = bytes(WITH_TEXT);
    const byPath = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts, svgFiles: { [FILE]: bytesOfFile }, svgRead: { source: bytesOfFile, read: other } });
    byPath.call('import_svg', { path: FILE });
    expect(frameContentAt(byPath.editor().real, 0, 0)!.elements[0]!.elements).toHaveLength(1);
    const otherBytes = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts, svgFiles: { [FILE]: bytes(WITH_TEXT) }, svgRead: { source: bytes(WITH_TEXT), read: other } });
    otherBytes.call('import_svg', { path: FILE });
    expect(frameContentAt(otherBytes.editor().real, 0, 0)!.elements[0]!.elements).toHaveLength(3);
    // Import to Library: o Graphic do arquivo leva os campos.
    const lib = harness();
    lib.call('import_svg', { svg: WITH_TEXT, target: 'library' });
    const symbol = libraryOf(lib.editor().real)[0]!;
    expect(symbol.timeline.layers[0]!.keyframes[0]!.elements[0]!.elements.map((e) => !!e.text)).toEqual([false, true, true]);
    // A descrição da ferramenta diz o que entra e o que não.
    expect(def.description).toMatch(/Text and tspan become static text fields/);
    expect(def.description).toMatch(/textPath and vertical text are not imported/);
    expect(def.description).not.toMatch(/filters, text and dashes/);
  });
});

describe('import_svg', () => {
  it('import_svg pelo texto: um passo import.stage, o grupo criado e selecionado, notes no resultado', () => {
    const h = harness();
    const start = h.editor();
    const call = h.call('import_svg', { svg: SVG });
    expect(call.result.isError).toBeUndefined();
    expect(call.step).toBe('import.stage');
    const result = structured(call);
    // A linha do History é a do Import de imagem; o grupo novo é o último elemento do keyframe, e fica selecionado.
    expect(result.action).toBe(STEP_ACTIONS['import.stage']);
    expect(result.action).toBe('Import');
    expect(result.objects).toEqual(['layer-1/1/0']);
    expect(result.selection!.objects).toHaveLength(1);
    expect(result.notes).toBeUndefined();
    expect(result.symbolId).toBeUndefined();
    const group = frameContentAt(h.editor().real, 0, 0)!.elements[0]!;
    expect(group.elements).toHaveLength(2);
    expect(group.elements.every((e) => e.drawingObject === true)).toBe(true);
    expect(stageParts(h.editor().stage.selection)[0]!.selection.groups).toEqual([0]);
    expect(savedDocumentProblem(h.saved())).toBeNull();
    // Um passo de Desfazer: volta ao começo.
    const undone = h.undoAll();
    expect(undone.steps).toBe(1);
    expect(undone.restored.timelines[0]!.layers[0]!.keyframes[0]!.elements).toEqual([]);
    expect(start.real.timelines[0]!.layers[0]!.keyframes[0]!.elements).toEqual([]);
    // O que não foi lido vem em notes, com o nome SVG na frente (sem arquivo), e a importação segue.
    const noted = harness().call('import_svg', { svg: WITH_NOTES });
    expect(structured(noted).notes).toEqual(['SVG: 1 <use> element(s) referring to a missing element not imported.']);
    expect(noted.step).toBe('import.stage');
    // Segundo import: o grupo vai para o topo, e a seleção de antes é solta no mesmo passo.
    const again = h.call('import_svg', { svg: SVG });
    expect(structured(again).objects).toEqual(['layer-1/1/1']);
    expect(frameContentAt(h.editor().real, 0, 0)!.elements).toHaveLength(2);
    expect(h.undoAll().steps).toBe(2);
    // Na camada pedida pelo nome ou pelo índice, que passa a ser a atual.
    const two = harness();
    two.call('insert_layer', { name: 'Back' });
    const named = two.call('import_svg', { svg: SVG, layer: 'Back' });
    expect(named.result.isError).toBeUndefined();
    expect(structured(named).objects[0]).toMatch(/^layer-2\/1\/0$/);
    expect(two.editor().stage.layers.current).toBe(frameLayer(two, 'Back'));
  });

  it('import_svg pelo caminho e com target library: Graphic com o nome do arquivo e symbolId', () => {
    const h = harness({ [FILE]: SVG, 'C:\\work\\notas.svg': WITH_NOTES });
    const staged = h.call('import_svg', { path: FILE });
    expect(staged.result.isError).toBeUndefined();
    expect(staged.step).toBe('import.stage');
    expect(frameContentAt(h.editor().real, 0, 0)!.elements).toHaveLength(1);
    // O nome do arquivo (com a extensão) rotula as notas.
    const withNotes = h.call('import_svg', { path: 'C:\\work\\notas.svg' });
    expect(structured(withNotes).notes).toEqual(['notas.svg: 1 <use> element(s) referring to a missing element not imported.']);
    // Import to Library: o Graphic com o nome do arquivo, nada no palco, e o symbolId.
    const lib = harness();
    const call = lib.call('import_svg', { path: FILE, target: 'library' });
    expect(call.result.isError).toBeUndefined();
    expect(call.step).toBe('import.library');
    const result = structured(call);
    expect(result.action).toBe('Import to Library');
    expect(result.objects).toEqual([]);
    const symbols = libraryOf(lib.editor().real);
    expect(symbols).toHaveLength(1);
    expect(symbols[0]).toMatchObject({ name: 'logo.svg', symbolType: 'graphic' });
    expect(result.symbolId).toBe(symbols[0]!.id);
    expect(symbols[0]!.timeline.layers[0]!.keyframes[0]!.elements[0]!.elements).toHaveLength(2);
    expect(frameContentAt(lib.editor().real, 0, 0)!.elements).toEqual([]);
    expect(savedDocumentProblem(lib.saved())).toBeNull();
    expect(lib.undoAll().steps).toBe(1);
    // O nome repetido vira "<nome> copy" sem perguntar; pelo texto (sem arquivo) o nome é o próximo "Symbol N".
    lib.call('import_svg', { path: FILE, target: 'library' });
    lib.call('import_svg', { svg: SVG, target: 'library' });
    expect(libraryOf(lib.editor().real).map((s) => s.name)).toEqual(['logo.svg', 'logo.svg copy', 'Symbol 1']);
  });

  it('import_svg com use e mask: Graphics na Library, created o grupo, symbolId o Graphic do arquivo; só symbol não cria grupo', () => {
    const NS = 'xmlns="http://www.w3.org/2000/svg"';
    const WITH_USE = `<svg ${NS} width="200" height="100"><defs><rect id="r" width="10" height="10" fill="#f00"/><mask id="m"><rect width="100" height="100" fill="#fff"/><circle cx="50" cy="50" r="20" fill="#000"/></mask></defs><use href="#r" x="5"/><use href="#r" x="30"/><rect x="60" y="10" width="80" height="80" fill="#00f" mask="url(#m)"/></svg>`;
    const ONLY_SYMBOL = `<svg ${NS} width="100" height="100"><symbol id="s"><rect width="5" height="5"/></symbol></svg>`;
    const [USOS, SO] = ['C:\\work\\usos.svg', 'C:\\work\\so.svg'];
    const h = harness({ [USOS]: WITH_USE, [SO]: ONLY_SYMBOL });
    // No palco: o Graphic do use e o da máscara entram na Library, o grupo do arquivo (com as instâncias) no palco, um passo import.stage, created o grupo.
    const staged = h.call('import_svg', { svg: WITH_USE });
    expect(staged.result.isError).toBeUndefined();
    expect(staged.step).toBe('import.stage');
    expect(structured(staged).objects).toEqual(['layer-1/1/0']);
    expect(structured(staged).symbolId).toBeUndefined();
    const library = libraryOf(h.editor().real);
    expect(library.map((s) => [s.name, s.symbolType])).toEqual([['r', 'graphic'], ['m', 'graphic']]);
    // O Graphic da máscara tem as duas camadas (Mask e mascarada), travadas.
    expect(library[1]!.timeline.layers.map((l) => [l.layerType, l.locked])).toEqual([['mask', true], ['masked', true]]);
    const group = frameContentAt(h.editor().real, 0, 0)!.elements[0]!;
    expect(group.elements.map((e) => e.instance?.symbolId)).toEqual(['sym-1', 'sym-1', 'sym-2']);
    expect(savedDocumentProblem(h.saved())).toBeNull();
    expect(h.undoAll().steps).toBe(1);
    // Na Library: os Graphics e, por último, o do arquivo; symbolId é o último (o do arquivo, com o nome dele).
    const lib = harness({ [USOS]: WITH_USE });
    const call = lib.call('import_svg', { path: USOS, target: 'library' });
    expect(call.step).toBe('import.library');
    const names = libraryOf(lib.editor().real).map((s) => s.name);
    expect(names).toEqual(['r', 'm', 'usos.svg']);
    expect(structured(call).symbolId).toBe(libraryOf(lib.editor().real)[2]!.id);
    expect(structured(call).objects).toEqual([]);
    expect(savedDocumentProblem(lib.saved())).toBeNull();
    // Só symbol: a Library ganha o Graphic; no palco nada entra (created vazio) e a seleção fica; o passo é gravado.
    const alone = harness({ [SO]: ONLY_SYMBOL });
    const only = alone.call('import_svg', { path: SO });
    expect(only.result.isError).toBeUndefined();
    expect(only.step).toBe('import.stage');
    expect(structured(only).objects).toEqual([]);
    expect(libraryOf(alone.editor().real).map((s) => s.name)).toEqual(['s']);
    expect(frameContentAt(alone.editor().real, 0, 0)!.elements).toEqual([]);
    expect(savedDocumentProblem(alone.saved())).toBeNull();
    // Só symbol na Library: só o Graphic do symbol (não há grupo do arquivo), e symbolId é ele.
    const libOnly = harness({ [SO]: ONLY_SYMBOL });
    const libCall = libOnly.call('import_svg', { path: SO, target: 'library' });
    expect(libraryOf(libOnly.editor().real).map((s) => s.name)).toEqual(['s']);
    expect(structured(libCall).symbolId).toBe(libraryOf(libOnly.editor().real)[0]!.id);
    // O que o use e a máscara aproximada avisam vem em notes.
    const approx = harness().call('import_svg', { svg: `<svg ${NS}><mask id="m"><rect width="100" height="100" fill="#808080"/></mask><rect width="5" height="5" mask="url(#m)"/></svg>` });
    expect(structured(approx).notes).toEqual(['SVG: 1 mask(s) with partial luminance or alpha approximated as fully on or off.']);
  });

  it('recusas de import_svg', () => {
    const h = harness();
    const before = h.editor();
    const refuses = (args: Record<string, unknown>, expected: string | RegExp, busy: 'modal' | 'drag' | 'textEdit' | null = null) => {
      const call = h.call('import_svg', args, busy);
      expect(call.result.isError, JSON.stringify(args).slice(0, 80)).toBe(true);
      expect(textOf(call)).toMatch(typeof expected === 'string' ? new RegExp(`^${expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : expected);
      // Nenhum erro muda o documento nem grava passo.
      expect(call.step).toBeNull();
      expect(h.editor()).toBe(before);
    };
    refuses({ svg: SVG, path: FILE }, 'Invalid arguments: give svg or path, not both.');
    refuses({}, 'Invalid arguments: missing argument "svg" or "path".');
    refuses({ target: 'library' }, 'Invalid arguments: missing argument "svg" or "path".');
    refuses({ svg: SVG, target: 'library', layer: 0 }, 'Invalid arguments: layer only applies to target "stage".');
    refuses({ svg: SVG, target: 'somewhere' }, 'Invalid arguments: target must be one of stage, library.');
    // O caminho: relativo, nome que o Windows reserva e arquivo que não dá para ler.
    refuses({ path: 'logo.svg' }, 'Invalid arguments: path must be absolute.');
    refuses({ path: '.\\logo.svg' }, 'Invalid arguments: path must be absolute.');
    refuses({ path: 'C:\\work\\CON.svg' }, /^Invalid arguments: path uses the name "CON"/);
    refuses({ path: 'C:\\work\\a:b.svg' }, /^Invalid arguments: path has a character Windows does not allow/);
    refuses({ path: 'C:\\work\\nao-existe.svg' }, 'Could not read "nao-existe.svg".');
    // A extensão: só .svg (como as outras ferramentas de arquivo recusam a que não é a delas), mesmo com o arquivo lá e com cara de XML; nenhum arquivo é lido.
    refuses({ path: 'C:\\work\\a.txt' }, 'Invalid arguments: path must end with .svg.');
    refuses({ path: 'C:\\work\\logo' }, 'Invalid arguments: path must end with .svg.');
    refuses({ path: 'C:\\work\\logo.svg.png' }, 'Invalid arguments: path must end with .svg.');
    refuses({ path: 'C:\\work\\logo.svgz' }, 'Invalid arguments: path must end with .svg.');
    refuses({ path: 'C:\\work.svg\\logo' }, 'Invalid arguments: path must end with .svg.');
    // O texto: malformado (linha e coluna, nunca o texto), raiz que não é svg, sem nada desenhado.
    refuses({ svg: '<svg>\n<g></svg>' }, /^SVG: The SVG could not be read: Closing tag <\/svg> does not match <g> \(line 2, column 4\)\.$/);
    refuses({ svg: '<html/>' }, 'SVG: The file is not an SVG document (the root element is <html>).');
    refuses({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>' }, 'Nothing to draw: the SVG has no drawn elements.');
    refuses({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><image href="a.png"/></svg>' }, 'Nothing to draw: the SVG has no drawn elements.');
    // Nem o texto enorme, nem o nome enorme de um elemento entram na mensagem.
    const huge = harness().call('import_svg', { svg: 'W'.repeat(1_000_000) });
    expect(huge.result.isError).toBe(true);
    expect(textOf(huge)).toBe('SVG: The SVG could not be read: Text is not allowed outside the root element (line 1, column 1).');
    const longName = harness().call('import_svg', { svg: `<svg><${'a'.repeat(50_000)}></svg>` });
    expect(longName.result.isError).toBe(true);
    expect(textOf(longName).length).toBeLessThan(400);
    // Janela aberta, arraste e texto em edição.
    refuses({ svg: SVG }, MCP_BUSY_TEXT.modal, 'modal');
    refuses({ svg: SVG }, MCP_BUSY_TEXT.drag, 'drag');
    refuses({ svg: SVG }, MCP_BUSY_TEXT.textEdit, 'textEdit');
    // A camada do palco: travada, escondida e inexistente (as mesmas recusas do desenho); no Import to Library a camada do palco não conta.
    const locked = harness();
    locked.call('set_layer', { layer: 0, locked: true });
    const lockedBefore = locked.editor();
    const call = locked.call('import_svg', { svg: SVG });
    expect(textOf(call)).toBe('Layer "Layer 1" is locked.');
    expect(locked.editor()).toBe(lockedBefore);
    expect(locked.call('import_svg', { svg: SVG, layer: 9 }).result.isError).toBe(true);
    const toLibrary = locked.call('import_svg', { svg: SVG, target: 'library' });
    expect(toLibrary.result.isError).toBeUndefined();
    expect(toLibrary.step).toBe('import.library');
    const hidden = harness();
    hidden.call('set_layer', { layer: 0, visible: false });
    expect(textOf(hidden.call('import_svg', { svg: SVG }))).toBe('Layer "Layer 1" is hidden.');
  });

  it('o import_svg dentro de um grupo editado no lugar é recusado como as outras ferramentas', () => {
    const h = createMcpHarness(editorOf(createDocument('t.nfl'), { scope: { levels: [], path: [0] } as never }), { fonts });
    const call = h.call('import_svg', { svg: SVG });
    expect(call.result.isError).toBe(true);
    expect(textOf(call)).toBe(MCP_GROUP_SCOPE_TEXT);
  });

  it('o catálogo: maxLength do svg acima do padrão, path com o teto de texto, target e layer', () => {
    expect(def.inputSchema.properties.svg).toMatchObject({ type: 'string', maxLength: MCP_SVG_TEXT_LIMIT });
    expect(MCP_SVG_TEXT_LIMIT).toBeGreaterThan(MCP_TEXT_LIMIT);
    expect(def.inputSchema.properties.target).toMatchObject({ enum: ['stage', 'library'] });
    expect(def.inputSchema.required).toBeUndefined();
    expect(def.annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    // O texto passa do padrão de 10000 caracteres, até o teto do SVG; o caminho continua no teto de texto.
    expect(checkToolArguments(def, { svg: 'x'.repeat(MCP_TEXT_LIMIT + 1) })).toBeNull();
    expect(checkToolArguments(def, { svg: 'x'.repeat(MCP_SVG_TEXT_LIMIT) })).toBeNull();
    expect(checkToolArguments(def, { svg: 'x'.repeat(MCP_SVG_TEXT_LIMIT + 1) })).toBe(`Invalid arguments: svg must have at most ${MCP_SVG_TEXT_LIMIT} characters.`);
    expect(checkToolArguments(def, { path: 'x'.repeat(MCP_TEXT_LIMIT + 1) })).toBe(`Invalid arguments: path must have at most ${MCP_TEXT_LIMIT} characters.`);
    expect(checkToolArguments(def, { svg: 5 })).toBe('Invalid arguments: svg must be a string.');
    expect(checkToolArguments(def, { svg: 'x', extra: 1 })).toBe('Invalid arguments: unknown argument "extra".');
    // Outras ferramentas continuam com o teto de sempre.
    const rectangle = MCP_EDIT_TOOLS.find((t) => t.name === 'add_text')!;
    expect(checkToolArguments(rectangle, { x: 0, y: 0, text: 'x'.repeat(MCP_TEXT_LIMIT + 1) })).toBe(`Invalid arguments: text must have at most ${MCP_TEXT_LIMIT} characters.`);
  });

  it('svgPathProblem: relativo, nome reservado e caractere proibido no Windows; o Linux só pede a barra', () => {
    expect(svgPathProblem('C:\\a\\b.svg', 'win32')).toBeNull();
    expect(svgPathProblem('/data/a.svg', 'linux')).toBeNull();
    expect(svgPathProblem('a.svg', 'win32')).toEqual({ path: 'a.svg', failure: 'relative' });
    expect(svgPathProblem('C:\\a\\', 'win32')).toEqual({ path: 'C:\\a\\', failure: 'relative' });
    expect(svgPathProblem('a.svg', 'linux')).toEqual({ path: 'a.svg', failure: 'relative' });
    expect(svgPathProblem('C:\\a\\NUL.svg', 'win32')).toMatchObject({ failure: 'path' });
    expect(svgPathProblem('C:\\a\\x?.svg', 'win32')).toMatchObject({ failure: 'path' });
    expect(svgPathProblem('/a/CON.svg', 'linux')).toBeNull();
    // A extensão (maiúscula vale; a ordem das recusas é relativo, Windows, extensão).
    expect(svgPathProblem('C:\\a\\B.SVG', 'win32')).toBeNull();
    expect(svgPathProblem('/data/a.Svg', 'linux')).toBeNull();
    expect(svgPathProblem('C:\\work\\a.txt', 'win32')).toEqual({ path: 'C:\\work\\a.txt', failure: 'path', message: 'path must end with .svg' });
    expect(svgPathProblem('/data/a', 'linux')).toEqual({ path: '/data/a', failure: 'path', message: 'path must end with .svg' });
    expect(svgPathProblem('a.txt', 'win32')).toEqual({ path: 'a.txt', failure: 'relative' });
    expect(svgPathProblem('C:\\a\\NUL.txt', 'win32')).toMatchObject({ failure: 'path', message: expect.stringMatching(/^path uses the name "NUL"/) });
  });
});

/** O índice (de cima) da camada de nome `name` no documento do harness. */
function frameLayer(h: ReturnType<typeof harness>, name: string): number {
  return h.editor().real.timelines[0]!.layers.findIndex((l) => l.name === name);
}
