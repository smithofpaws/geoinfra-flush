import { describe, expect, it } from 'vitest';
import { createDocument, type Doc } from '../document';
import { documentDifference } from '../documentDiff';
import { savedDocumentOf } from '../openDocuments';
import { fakeEnvironment } from '../text/fixtures';
import { MCP_BUSY_TEXT } from './edit';
import { createMcpHarness, savedDocumentProblem, type McpHarnessCall } from './harness';
import { editorOf } from './mcpFixtures';

const fonts = fakeEnvironment();
const PAINT = { fill: { color: '#ff0000' }, stroke: null };
const harness = (doc: Doc = createDocument('t.nfl'), opts: { freeze?: boolean } = {}) => createMcpHarness(editorOf(doc), { fonts, ...opts });
const shapeEdges = (d: Doc, layer = 0) => d.timelines[0]!.layers[layer]!.keyframes[0]!.shape.edges.length;
/** A chamada que tem de dar certo: erro vira exceção com o texto da recusa. */
const ok = (c: McpHarnessCall): McpHarnessCall => {
  if (c.result.isError) throw new Error(`erro inesperado: ${c.result.content[0]?.type === 'text' ? c.result.content[0].text : ''}`);
  return c;
};

describe('harness: o MCP aplicado como o App', () => {
  it('edição: o passo grava o committed com seleção null e aplica view, seleção, camada e células como o applyMcpEdit', () => {
    const h = harness();
    ok(h.call('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT }));
    // Selecionar não é passo: a seleção entra no editor e o trecho dela na Timeline vira as células (selectOnStage).
    const selected = ok(h.call('select_all', {}));
    expect(selected.step).toBeNull();
    expect(selected.recorded).toBeNull();
    expect(h.editor().stage.selection).not.toBeNull();
    expect(h.editor().stage.cells).not.toBeNull();
    // Mover grava um passo com o estado de antes (a seleção parada, a forma no lugar).
    const before = h.editor();
    const moved = ok(h.call('move_selection', { dx: 10, dy: 0 }));
    expect(moved.step).toBe('selection.move');
    expect(moved.recorded).toBe(before);
    // Desenhar com a seleção levantada e movida: o passo grava o documento com ela solta (committed) e a seleção null; o editor fica sem seleção.
    const lifted = h.editor();
    const drawn = ok(h.call('draw_rectangle', { x: 200, y: 200, width: 30, height: 30, ...PAINT }));
    expect(drawn.step).toBe('draw.rectangle');
    expect(drawn.recorded!.stage.selection).toBeNull();
    expect(drawn.recorded!.real).not.toBe(lifted.real);
    expect(documentDifference(drawn.recorded!.real, savedDocumentOf(lifted), 'exact')).toBeNull();
    expect(h.editor().stage.selection).toBeNull();
    expect(shapeEdges(h.editor().real)).toBe(8);
    // A camada dada vira a atual (e só ela); sem `layer` a atual não muda.
    ok(h.call('insert_layer', { name: 'Two' }));
    expect(h.editor().stage.layers.current).toBe(0);
    ok(h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10, ...PAINT, layer: 1 }));
    expect(h.editor().stage.layers).toEqual({ current: 1, selected: [1] });
    // Delete tira as células (clearCells) e a seleção.
    ok(h.call('select_all', {}));
    expect(h.editor().stage.cells).not.toBeNull();
    const deleted = ok(h.call('delete_selection', {}));
    expect(deleted.step).toBe('selection.delete');
    expect(h.editor().stage.selection).toBeNull();
    expect(h.editor().stage.cells).toBeNull();
  });

  it('edição: a recusa não grava passo, não muda o editor e a janela aberta, o arraste e o texto em edição recusam', () => {
    const h = harness();
    const before = h.editor();
    const bad = h.call('draw_rectangle', { x: NaN, y: 0, width: 10, height: 10 });
    expect(bad.result.isError).toBe(true);
    expect(bad.step).toBeNull();
    expect(h.editor()).toBe(before);
    for (const busy of ['modal', 'drag', 'textEdit'] as const) {
      const refused = h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10, ...PAINT }, busy);
      expect(refused.result.content[0]).toEqual({ type: 'text', text: MCP_BUSY_TEXT[busy] });
      expect(refused.step).toBeNull();
    }
    expect(h.editor()).toBe(before);
    expect(h.undoAll().steps).toBe(0);
  });

  it('Timeline: o passo grava o before; Document Properties grava o de agora; tocando, para e chama de novo', () => {
    const h = harness();
    const start = h.editor();
    const layer = ok(h.call('insert_layer', { name: 'Two' }));
    expect(layer.step).toBe('layer.insert');
    expect(layer.recorded!.real).toBe(start.real);
    expect(h.editor().real.timelines[0]!.layers).toHaveLength(2);
    expect((layer.result.structuredContent as { layerCreated: { name: string } }).layerCreated.name).toBe('Two');

    // go_to_frame não é passo, mas muda o quadro do editor.
    ok(h.call('insert_frames', { layer: 0, frame: 1, endFrame: 10 }));
    ok(h.call('insert_frames', { layer: 1, frame: 1, endFrame: 10 }));
    const gone = ok(h.call('go_to_frame', { frame: 4 }));
    expect(gone.step).toBeNull();
    expect(h.editor().stage.frame).toBe(3);

    // Document Properties grava o estado de agora com 'document.modify' e aplica na raiz.
    const now = h.editor();
    const props = ok(h.call('set_document_properties', { width: 300 }));
    expect(props.step).toBe('document.modify');
    expect(props.recorded).toBe(now);
    expect(now.real.width).toBe(550);
    expect(h.editor().real.width).toBe(300);

    // Tocando: a edição recusa; a Timeline para e chama de novo; Document Properties não para a reprodução.
    expect(ok(h.call('play', {})).step).toBeNull();
    expect(h.playing()).toBe(true);
    const refused = h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10, ...PAINT });
    expect(refused.result.content[0]).toEqual({ type: 'text', text: MCP_BUSY_TEXT.playing });
    ok(h.call('set_document_properties', { frameRate: 12 }));
    expect(h.playing()).toBe(true);
    const stopped = ok(h.call('insert_layer', { name: 'Three' }));
    expect(stopped.step).toBe('layer.insert');
    expect(h.playing()).toBe(false);
    expect(h.editor().real.timelines[0]!.layers).toHaveLength(3);
    // O resultado diz que parou.
    expect((stopped.result.structuredContent as { playing: boolean }).playing).toBe(false);
    ok(h.call('play', {}));
    ok(h.call('stop', {}));
    expect(h.playing()).toBe(false);
  });

  it('Timeline: uma timeline de um quadro não toca', () => {
    const h = harness();
    const refused = h.call('play', {});
    expect(refused.result).toEqual({ content: [{ type: 'text', text: 'Nothing to play: the timeline has one frame.' }], isError: true });
    expect(h.playing()).toBe(false);
  });

  it('undoAll: Create Classic Tween desfeito deixa o Tween 1 na Library e os contadores ficam (keepTweenSymbols, keepCounters)', () => {
    const prep = harness();
    ok(prep.call('draw_rectangle', { x: 20, y: 20, width: 50, height: 50, ...PAINT }));
    ok(prep.call('insert_keyframe', { layer: 0, frame: 10 }));
    const beginning = prep.editor();
    // O começo é o editor de agora: o Create Classic Tween é o único passo.
    const h = createMcpHarness(beginning, { fonts });
    const tween = ok(h.call('create_tween', { type: 'classic', layer: 0, frame: 1 }));
    expect(tween.step).toBe('ctween.create');
    expect(h.editor().real.library?.map((i) => i.name)).toContain('Tween 1');
    const undone = h.undoAll();
    expect(undone.steps).toBe(1);
    // O símbolo continua na Library depois do Desfazer, e o começo devolvido leva o mesmo item.
    expect(undone.restored.library?.map((i) => i.name)).toEqual(['Tween 1', 'Tween 2']);
    expect(undone.start.library?.map((i) => i.name)).toEqual(['Tween 1', 'Tween 2']);
    expect(documentDifference(undone.restored, undone.start, 'drawing')).toBeNull();
    // Sem o keep o começo puro não tem o símbolo.
    expect(savedDocumentOf(beginning).library ?? []).toEqual([]);

    // Os contadores de nome das camadas ficam no máximo: o Insert Layer desfeito não devolve o número.
    const c = harness();
    const first = savedDocumentOf(c.editor());
    ok(c.call('insert_layer', { name: 'Two' }));
    const counted = c.undoAll();
    expect(counted.steps).toBe(1);
    expect(counted.restored.timelines[0]!.layers).toHaveLength(1);
    expect(documentDifference(counted.restored, first, 'drawing')).not.toBeNull();
    expect(documentDifference(counted.restored, counted.start, 'drawing')).toBeNull();
  });

  it('undoAll: desfazer tudo volta ao desenho do começo (o select_rect solto deixa os pontos do corte, o mesmo desenho)', () => {
    const h = harness();
    ok(h.call('draw_oval', { x: 0, y: 0, width: 100, height: 60, fill: { color: '#00aa00' }, stroke: { color: '#000000', thickness: 2 } }));
    const base = h.editor();
    const baseline = createMcpHarness(base, { fonts });
    ok(baseline.call('select_rect', { x: 40, y: -10, width: 100, height: 50 }));
    ok(baseline.call('select_all', {}));
    ok(baseline.call('set_stroke', { thickness: 4 }));
    ok(baseline.call('move_selection', { dx: 7, dy: 3 }));
    ok(baseline.call('draw_line', { from: [0, 0], to: [30, 30] }));
    const undone = baseline.undoAll();
    expect(undone.steps).toBeGreaterThanOrEqual(2);
    expect(documentDifference(undone.restored, undone.start, 'drawing')).toBeNull();
  });

  it('arquivo: o plano não é executado e o documento não muda', () => {
    const h = harness();
    const before = h.editor();
    const saved = ok(h.call('save_document', { path: 'C:\\tmp\\x.nfl' }));
    expect(saved.step).toBeNull();
    expect((saved.result.structuredContent as { name: string; modified: boolean }).name).toBe('x.nfl');
    expect(ok(h.call('new_document', { width: 300 })).step).toBeNull();
    expect(ok(h.call('export_image', { path: 'C:\\tmp\\x.png' })).result.structuredContent).toMatchObject({ format: 'png' });
    expect(ok(h.call('export_movie', { path: 'C:\\tmp\\x.gif' })).result.structuredContent).toMatchObject({ format: 'gif' });
    expect(ok(h.call('open_document', { path: 'C:\\tmp\\x.nfl' })).step).toBeNull();
    // O caminho ruim é erro estruturado.
    expect(h.call('save_document', { path: 'x.nfl' }).result).toEqual({ content: [{ type: 'text', text: 'Invalid arguments: path must be absolute.' }], isError: true });
    expect(h.editor()).toBe(before);
    expect(h.world().documents).toHaveLength(1);
    expect(h.undoAll().steps).toBe(0);
  });

  it('leitura e captura: sem passo, a captura sem os bytes do PNG e o erro de uma ferramenta desconhecida', () => {
    const h = harness();
    expect(ok(h.call('get_document', {})).step).toBeNull();
    const shot = ok(h.call('capture_stage', { width: 275 }));
    expect(shot.result.structuredContent).toMatchObject({ width: 275, frame: 1 });
    expect(shot.result.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(h.call('capture_stage', { width: 0 }).result.isError).toBe(true);
    expect(h.call('capture_stage', { frame: 99 }).result.content[0]).toEqual({ type: 'text', text: 'Frame 99 is outside the timeline (1 to 1).' });
    expect(h.call('nao_existe', {}).result).toEqual({ content: [{ type: 'text', text: 'Unknown tool: nao_existe' }], isError: true });
  });

  it('freeze: mutar o estado recebido lança TypeError', () => {
    const h = harness();
    h.call('draw_rectangle', { x: 0, y: 0, width: 10, height: 10, ...PAINT });
    const real = h.editor().real;
    // O estado de antes da chamada fica congelado fundo; o novo, só depois da próxima.
    h.call('get_document', {});
    expect(Object.isFrozen(h.editor().real.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges)).toBe(true);
    expect(() => {
      (real as { width: number }).width = 1;
    }).toThrow(TypeError);
    expect(() => {
      h.editor().real.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.push({} as never);
    }).toThrow(TypeError);
    // freeze: false deixa o estado como está.
    const loose = harness(createDocument('t.nfl'), { freeze: false });
    loose.call('get_document', {});
    expect(Object.isFrozen(loose.editor().real)).toBe(false);
  });

  it('savedDocumentProblem: grava e reabre igual (também com -0 na memória); o documento estragado volta o problema', () => {
    const h = harness();
    ok(h.call('draw_rectangle', { x: -0.01, y: 0, width: 10, height: 10, ...PAINT }));
    expect(savedDocumentProblem(h.saved())).toBeNull();
    expect(savedDocumentProblem({ ...createDocument('t.nfl'), width: NaN })).toMatch(/^The document is damaged: width /);
    expect(savedDocumentProblem({ ...createDocument('t.nfl'), name: 'a.nfl' })).toBeNull();
  });
});
