// A ferramenta MCP import_dxf. Cada chamada roda no harness (o que o renderer e o App fazem: o arquivo lido antes, o passo gravado, a seleção aplicada).
import { describe, expect, it } from 'vitest';
import { createDocument, frameContentAt } from '../document';
import { block, dxfFile, insert, line, circle, mtext, pair, style, text } from '../dxf/dxfFixtures';
import { libraryOf } from '../symbol';
import { fakeEnvironment, fakeFont } from '../text/fixtures';
import { faceKey } from '../text/fonts';
import { MCP_EDIT_TOOLS, MCP_DXF_TEXT_LIMIT } from './editTools';
import { createMcpHarness, savedDocumentProblem, type McpHarnessCall } from './harness';
import { dxfPathProblem } from './importDxf';
import { editorOf } from './mcpFixtures';
import { checkToolArguments } from './tools';

const fonts = fakeEnvironment();
const FILE = 'C:\\work\\planta.dxf';
const EXTENTS = [0, 0, 100, 100] as const;
const DXF = dxfFile(line(0, 0, 100, 50, 1) + circle(50, 50, 20), EXTENTS);
const bytes = (text: string) => new TextEncoder().encode(text);
const harness = (files: Record<string, string> = { [FILE]: DXF }) =>
  createMcpHarness(editorOf(createDocument('t.nfl')), { fonts, dxfFiles: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, bytes(text)])) });
const textOf = (call: McpHarnessCall): string => {
  const first = call.result.content[0];
  return first && first.type === 'text' ? first.text : '';
};
const structured = (call: McpHarnessCall) => call.result.structuredContent as { objects: string[]; symbolId?: string; notes?: string[] };
const def = MCP_EDIT_TOOLS.find((t) => t.name === 'import_dxf')!;

describe('import_dxf', () => {
  it('pelo texto: um grupo selecionado no palco, um passo import.stage, nada na Library', () => {
    const h = harness();
    const call = h.call('import_dxf', { dxf: DXF });
    expect(call.result.isError).toBeUndefined();
    expect(call.step).toBe('import.stage');
    const key = frameContentAt(h.editor().real, 0, 0)!;
    expect(key.elements).toHaveLength(1);
    expect(structured(call).objects).toEqual(['layer-1/1/0']);
    expect(libraryOf(h.editor().real)).toHaveLength(0);
    expect(savedDocumentProblem(h.saved())).toBeNull();
    expect(h.undoAll().steps).toBe(1);
  });

  it('pelo caminho e com target library: um Graphic com o nome do arquivo, um passo import.library, e o mesmo nome de novo vira cópia', () => {
    const h = harness();
    const call = h.call('import_dxf', { path: FILE, target: 'library' });
    expect(call.result.isError).toBeUndefined();
    expect(call.step).toBe('import.library');
    expect(libraryOf(h.editor().real).map((s) => s.name)).toEqual(['planta.dxf']);
    expect(structured(call).symbolId).toBe(libraryOf(h.editor().real)[0]!.id);
    h.call('import_dxf', { path: FILE, target: 'library' });
    expect(libraryOf(h.editor().real).map((s) => s.name)).toEqual(['planta.dxf', 'planta.dxf copy']);
    expect(frameContentAt(h.editor().real, 0, 0)?.elements ?? []).toHaveLength(0);
  });

  it('com blocos: os Graphics dos blocos entram na Library nos dois destinos, o symbolId é o do arquivo e é um passo só', () => {
    const withBlocks = dxfFile(insert('Bloco', { x: 10, y: 10 }) + insert('Bloco', { x: 50, y: 50 }), EXTENTS, [block('Bloco', [0, 0], line(0, 0, 20, 0))]);
    const h = harness({ [FILE]: withBlocks });
    const stage = h.call('import_dxf', { dxf: withBlocks });
    expect(stage.result.isError).toBeUndefined();
    expect(stage.step).toBe('import.stage');
    expect(libraryOf(h.editor().real).map((s) => s.name)).toEqual(['Bloco']);
    expect(frameContentAt(h.editor().real, 0, 0)!.elements).toHaveLength(1);
    expect(savedDocumentProblem(h.saved())).toBeNull();
    const undone = h.undoAll();
    expect(undone.steps).toBe(1);
    expect(libraryOf(undone.restored)).toHaveLength(0);

    const lib = harness({ [FILE]: withBlocks });
    const call = lib.call('import_dxf', { path: FILE, target: 'library' });
    expect(call.step).toBe('import.library');
    const names = libraryOf(lib.editor().real);
    expect(names.map((s) => s.name)).toEqual(['Bloco', 'planta.dxf']);
    expect(structured(call).symbolId).toBe(names[1]!.id);
    expect(savedDocumentProblem(lib.saved())).toBeNull();
    // De novo: o do arquivo vira copy (não há janela) e o do bloco também.
    lib.call('import_dxf', { path: FILE, target: 'library' });
    expect(libraryOf(lib.editor().real).map((s) => s.name)).toEqual(['Bloco', 'planta.dxf', 'Bloco copy', 'planta.dxf copy']);
  });

  it('recusas: argumentos, caminho, arquivo ilegível, DXF ilegível e nada a desenhar, sem passo nem alteração', () => {
    const h = harness();
    const fail = (args: Record<string, unknown>) => {
      const call = h.call('import_dxf', args);
      expect(call.result.isError).toBe(true);
      expect(call.step ?? null).toBeNull();
      return textOf(call);
    };
    expect(fail({ dxf: DXF, path: FILE })).toContain('not both');
    expect(fail({})).toContain('"dxf" or "path"');
    expect(fail({ dxf: DXF, target: 'library', layer: 'x' })).toContain('layer only applies');
    expect(fail({ path: 'rel.dxf' })).toContain('absolute');
    expect(fail({ path: 'C:\\work\\a.svg' })).toContain('.dxf');
    expect(fail({ path: 'C:\\work\\CON.dxf' })).toContain('Invalid arguments');
    expect(fail({ path: 'C:\\work\\falta.dxf' })).toContain('Could not read "falta.dxf"');
    expect(fail({ dxf: 'lixo' })).toContain('Could not read "DXF"');
    expect(fail({ dxf: dxfFile('', EXTENTS) })).toContain('Nothing to draw');
    expect(frameContentAt(h.editor().real, 0, 0)?.elements ?? []).toHaveLength(0);
  });

  it('import_dxf põe as notas do Output em notes e a recusa de nada desenhado usa a última linha', () => {
    const h = harness();
    const call = h.call('import_dxf', { dxf: dxfFile(line(0, 0, 100, 50) + pair(0, 'RAY') + pair(0, 'XLINE') + pair(0, 'RAY'), EXTENTS) });
    expect(call.result.isError).toBeUndefined();
    expect(structured(call).notes).toEqual(['DXF: 2 RAY entities not imported.', 'DXF: 1 XLINE entity not imported.']);
    // Sem nada desenhado: as notas vêm antes da linha de nada desenhado, e a recusa cita só esta.
    const refused = h.call('import_dxf', { dxf: dxfFile(pair(0, 'RAY') + pair(0, 'XLINE'), EXTENTS) });
    expect(refused.result.isError).toBe(true);
    expect(textOf(refused)).toBe('Nothing to draw: the DXF has no drawn entities.');
    // Sem extensões a recusa cita a linha das extensões.
    expect(textOf(h.call('import_dxf', { dxf: dxfFile(line(0, 0, 1, 1) + pair(0, 'RAY'), null) }))).toContain('has no usable drawing extents');
  });

  it('import_dxf com TEXT e MTEXT põe os campos como o File > Import, com env.fonts, e a nota da fonte que falta em notes', () => {
    // A fonte do ambiente é a falsa (a maiúscula tem 0,8 em): o estilo Corpo pede fake.ttf (instalada), o Standard pede romans.shx (falta, desenha pela Font Mapping).
    const font = fakeFont({ advances: { 120: 500, 112: 500 }, boxes: { 65: [0, 0, 600, 800], 120: [0, 0, 500, 500], 112: [0, -200, 500, 500] } });
    const textFonts = { catalog: [font.info], files: new Map([[faceKey(font.info), font]]), mapping: [], defaultFont: 'Fake' };
    const source = dxfFile(
      text('AB', 10, 20, 16, { style: 'Corpo' }) + mtext('AB\\PAB', 50, 80, 16, { style: 'Corpo', width: 40 }) + text('AB', 10, 60, 10) + mtext('\\S1/2;', 50, 90, 10),
      EXTENTS,
      [],
      { styles: [style('Standard', { font: 'romans.shx' }), style('Corpo', { font: 'fake.ttf' })] },
    );
    const h = createMcpHarness(editorOf(createDocument('t.nfl')), { fonts: textFonts, dxfFiles: {} });
    const call = h.call('import_dxf', { dxf: source });
    expect(call.result.isError).toBeUndefined();
    expect(call.step).toBe('import.stage');
    const [group] = frameContentAt(h.editor().real, 0, 0)!.elements;
    // Quatro campos, na ordem do arquivo; os de Corpo na fonte instalada, os outros na que falta.
    const fields = group!.elements.map((e) => e.text!);
    expect(fields).toHaveLength(4);
    expect(fields.map((f) => f.runs[0]!.face)).toEqual(['Fake', 'Fake', 'romans.shx', 'romans.shx']);
    expect(fields[1]).toMatchObject({ textType: 'static', autoExpand: false });
    // As extensões de 0 a 100 dão a escala 2,88: a maiúscula de 16 vira 46,08 px e o tamanho 57,6 (× 1,25 da fonte falsa).
    expect(fields[0]!.runs[0]!.size).toBe(57.6);
    // As notas da leitura (o código não lido) vêm antes das da colocação (a fonte que falta, por tipo, na ordem do arquivo).
    expect(structured(call).notes).toEqual([
      'DXF: 1 MTEXT entity with the \\S code shown as plain text.',
      'DXF: 1 TEXT entity use fonts that are not installed (drawn with the font mapping).',
      'DXF: 1 MTEXT entity use fonts that are not installed (drawn with the font mapping).',
    ]);
    expect(h.undoAll().steps).toBe(1);
  });

  it('dxfPathProblem e o esquema: caminho que não serve, limite do texto e argumentos fechados', () => {
    expect(dxfPathProblem('C:\\a\\b.dxf', 'win32')).toBeNull();
    expect(dxfPathProblem('/a/b.DXF', 'linux')).toBeNull();
    expect(dxfPathProblem('b.dxf', 'win32')).toMatchObject({ failure: 'relative' });
    expect(dxfPathProblem('/a/b.svg', 'linux')).toMatchObject({ failure: 'path' });
    expect(def.inputSchema.additionalProperties).toBe(false);
    expect(checkToolArguments(def, { dxf: 'x'.repeat(MCP_DXF_TEXT_LIMIT + 1) })).not.toBeNull();
    expect(checkToolArguments(def, { dxf: 'x', extra: 1 })).not.toBeNull();
  });
});
