import { describe, expect, it } from 'vitest';
import { MCP_TOOLS } from './editTools';
import { MCP_INSTRUCTIONS, MCP_READ_TOOLS, MCP_TEXT_LIMIT, checkToolArguments } from './tools';

const def = (name: string) => MCP_READ_TOOLS.find((t) => t.name === name)!;

describe('MCP catálogo', () => {
  it('as oito ferramentas, em ordem, só leitura, com descrição e esquema fechado', () => {
    expect(MCP_READ_TOOLS.map((t) => t.name)).toEqual(['list_documents', 'get_document', 'list_scenes', 'get_timeline', 'list_library', 'get_frame_objects', 'get_selection', 'capture_stage']);
    for (const t of MCP_READ_TOOLS) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.annotations).toEqual({ readOnlyHint: true });
    }
    expect(MCP_INSTRUCTIONS).toContain('start at 1');
  });

  it('checkToolArguments: tipo, faixa e argumento desconhecido', () => {
    const f = def('get_frame_objects');
    expect(checkToolArguments(f, {})).toBeNull();
    expect(checkToolArguments(f, { document: 3, frame: 2, layer: 'Sky', includeEdges: true, symbol: 'Bola' })).toBeNull();
    expect(checkToolArguments(f, { layer: 0 })).toBeNull();
    expect(checkToolArguments(f, { frame: 0 })).toBe('Invalid arguments: frame must be an integer from 1.');
    expect(checkToolArguments(f, { frame: 'x' })).toBe('Invalid arguments: frame must be an integer from 1.');
    expect(checkToolArguments(f, { frame: 1.5 })).toBe('Invalid arguments: frame must be an integer from 1.');
    expect(checkToolArguments(f, { zoom: 2 })).toBe('Invalid arguments: unknown argument "zoom".');
    expect(checkToolArguments(f, { includeEdges: 'yes' })).toBe('Invalid arguments: includeEdges must be a boolean.');
    expect(checkToolArguments(f, { layer: true })).toBe('Invalid arguments: layer must be an integer or a string.');
    expect(checkToolArguments(f, { scene: null })).toBe('Invalid arguments: scene must be a string.');
    expect(checkToolArguments(def('capture_stage'), { width: 8001 })).toBe('Invalid arguments: width must be an integer from 1 to 8000.');
    expect(checkToolArguments(def('list_documents'), { document: 1 })).toBe('Invalid arguments: unknown argument "document".');
  });
});

describe('checkToolArguments contra argumentos hostis', () => {
  const tool = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;
  const W = (n: number) => 'W'.repeat(n);

  it('checkToolArguments: null, NaN, ±Infinity, 1e300 e -0 nos números; texto vazio e enorme; array no lugar de número; chave __proto__ vinda do JSON', () => {
    const rect = tool('draw_rectangle');
    const base = { x: 0, y: 0, width: 10, height: 10 };
    const range = 'Invalid arguments: x must be a number from -100000 to 100000.';
    for (const x of [null, NaN, Infinity, -Infinity, 1e300, -1e300]) expect(checkToolArguments(rect, { ...base, x }), String(x)).toBe(range);
    expect(checkToolArguments(rect, { ...base, x: -0 })).toBeNull();
    expect(checkToolArguments(rect, { ...base, x: [1, 2] })).toBe(range);
    expect(checkToolArguments(rect, { ...base, x: {} })).toBe(range);
    expect(checkToolArguments(rect, { ...base, x: '12' })).toBe(range);
    expect(checkToolArguments(rect, { ...base, width: -0 })).toBe('Invalid arguments: width must be a number from 0.05 to 200000.');
    // Inteiro: o -0 é inteiro; NaN, Infinity e 1e300 (inteiro, mas fora da faixa) não passam.
    const frames = tool('insert_frames');
    expect(checkToolArguments(frames, { frame: NaN })).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');
    expect(checkToolArguments(frames, { frame: Infinity })).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');
    expect(checkToolArguments(frames, { frame: 1e300 })).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');
    expect(checkToolArguments(frames, { frame: null })).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');
    // Texto vazio passa aqui (é a ferramenta que recusa o vazio); o tipo trocado, não.
    expect(checkToolArguments(tool('add_text'), { x: 0, y: 0, text: '' })).toBeNull();
    expect(checkToolArguments(tool('add_text'), { x: 0, y: 0, text: [1, 2] })).toBe('Invalid arguments: text must be a string.');
    expect(checkToolArguments(tool('add_text'), { x: 0, y: 0, text: null })).toBe('Invalid arguments: text must be a string.');
    // A chave com nome de propriedade de objeto, montada como o JSON.parse monta (chave própria): argumento desconhecido.
    for (const key of ['__proto__', 'constructor', 'toString']) {
      const args = JSON.parse(`{"x":0,"y":0,"text":"a","${key}":1}`) as Record<string, unknown>;
      expect(Object.keys(args), key).toContain(key);
      expect(checkToolArguments(tool('add_text'), args), key).toBe(`Invalid arguments: unknown argument "${key}".`);
    }
  });

  it('texto acima de MCP_TEXT_LIMIT é recusado antes da ferramenta: add_text text, layer, name, path e ids[0] (10.000 passa, 10.001 não)', () => {
    expect(MCP_TEXT_LIMIT).toBe(10000);
    const text = (field: string) => `Invalid arguments: ${field} must have at most 10000 characters.`;
    const addText = tool('add_text');
    expect(checkToolArguments(addText, { x: 0, y: 0, text: W(10000) })).toBeNull();
    expect(checkToolArguments(addText, { x: 0, y: 0, text: W(10001) })).toBe(text('text'));
    expect(checkToolArguments(addText, { x: 0, y: 0, text: W(1_000_000) })).toBe(text('text'));
    // `layer` é de tipo em lista (inteiro ou texto): o limite vale antes do `continue` dos tipos em lista.
    const line = tool('draw_line');
    expect(checkToolArguments(line, { from: [0, 0], to: [1, 1], layer: W(10000) })).toBeNull();
    expect(checkToolArguments(line, { from: [0, 0], to: [1, 1], layer: W(10001) })).toBe(text('layer'));
    expect(checkToolArguments(line, { from: [0, 0], to: [1, 1], layer: 3 })).toBeNull();
    // name, path e o texto de leitura (scene, symbol).
    expect(checkToolArguments(tool('insert_layer'), { name: W(10000) })).toBeNull();
    expect(checkToolArguments(tool('insert_layer'), { name: W(10001) })).toBe(text('name'));
    expect(checkToolArguments(tool('open_document'), { path: W(10001) })).toBe(text('path'));
    expect(checkToolArguments(tool('get_timeline'), { scene: W(10001) })).toBe(text('scene'));
    expect(checkToolArguments(tool('get_timeline'), { symbol: W(10001) })).toBe(text('symbol'));
    expect(checkToolArguments(tool('set_frame_label'), { name: W(10000) })).toBeNull();
    expect(checkToolArguments(tool('set_frame_label'), { name: W(10001) })).toBe(text('name'));
    // Os itens de texto de uma lista do nível de cima: ids[i], com o índice do item.
    const select = tool('select_objects');
    expect(checkToolArguments(select, { ids: [W(10000)] })).toBeNull();
    expect(checkToolArguments(select, { ids: [W(10001)] })).toBe(text('ids[0]'));
    expect(checkToolArguments(select, { ids: ['a', 'b', W(10001)] })).toBe(text('ids[2]'));
    // O tamanho da lista continua sendo conferido primeiro; o item que não é texto fica para o tipo (a ferramenta o confere).
    expect(checkToolArguments(select, { ids: [] })).toBe('Invalid arguments: ids must have at least 1 item.');
    expect(checkToolArguments(select, { ids: [5, W(10001)] })).toBe(text('ids[1]'));
    // O limite conta caracteres UTF-16 (.length).
    expect(checkToolArguments(addText, { x: 0, y: 0, text: '😀'.repeat(5000) })).toBeNull();
    expect(checkToolArguments(addText, { x: 0, y: 0, text: '😀'.repeat(5001) })).toBe(text('text'));
  });
});
