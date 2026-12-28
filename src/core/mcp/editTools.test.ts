import { describe, expect, it } from 'vitest';
import { MCP_EDIT_TOOLS, MCP_TOOLS, isEditTool } from './editTools';
import { MCP_INSTRUCTIONS, MCP_READ_TOOLS, checkToolArguments } from './tools';
import { MCP_TIMELINE_TOOLS } from './timelineTools';

const def = (name: string) => MCP_EDIT_TOOLS.find((t) => t.name === name)!;

describe('catálogo de edição', () => {
  it('as 21 de edição (import_svg, import_dxf, import_image), fechadas, com annotations; MCP_TOOLS = leitura + edição + Timeline', () => {
    expect(MCP_EDIT_TOOLS.map((t) => t.name)).toEqual([
      'draw_rectangle', 'draw_oval', 'draw_line', 'draw_path', 'add_text', 'select_objects', 'select_rect', 'select_all', 'deselect',
      'set_fill', 'set_stroke', 'move_selection', 'transform_selection', 'delete_selection', 'group_selection', 'ungroup_selection', 'break_apart', 'convert_to_symbol', 'import_svg', 'import_dxf', 'import_image',
    ]);
    for (const t of MCP_EDIT_TOOLS) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.title.length).toBeGreaterThan(3);
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.annotations.readOnlyHint).toBe(false);
      expect(t.inputSchema.properties.document).toBeDefined();
      for (const key of t.inputSchema.required ?? []) expect(t.inputSchema.properties[key]).toBeDefined();
    }
    for (const name of ['select_objects', 'select_rect', 'select_all', 'deselect']) expect(def(name).annotations).toEqual({ readOnlyHint: false, idempotentHint: true });
    for (const name of ['draw_rectangle', 'draw_oval', 'draw_line', 'draw_path', 'add_text', 'move_selection', 'transform_selection', 'group_selection', 'ungroup_selection', 'convert_to_symbol', 'import_svg', 'import_dxf', 'import_image'])
      expect(def(name).annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    for (const name of ['set_fill', 'set_stroke', 'delete_selection', 'break_apart']) expect(def(name).annotations).toEqual({ readOnlyHint: false, destructiveHint: true });
    expect(MCP_TOOLS.slice(0, 46)).toEqual([...MCP_READ_TOOLS, ...MCP_EDIT_TOOLS, ...MCP_TIMELINE_TOOLS]);
    expect(new Set(MCP_TOOLS.map((t) => t.name)).size).toBe(61);
    expect(isEditTool('draw_path')).toBe(true);
    expect(isEditTool('get_selection')).toBe(false);
    expect(MCP_INSTRUCTIONS).toContain('one Undo step');
    // Nada fora do escopo (Deco, 3D, Bone, primitivos, Motion Tween).
    expect(MCP_EDIT_TOOLS.map((t) => `${t.name} ${t.description}`).join(' ')).not.toMatch(/primitive|deco|motion tween|bone|3d/i);
  });

  it('faixas do draw_oval: 360 e 99 aceitos, 360.5/−1 e 99.5 recusados com a mensagem do validador, closePath booleano', () => {
    const oval = def('draw_oval');
    const box = { x: 0, y: 0, width: 10, height: 10 };
    expect(checkToolArguments(oval, { ...box, startAngle: 360, endAngle: 0, innerRadius: 99, closePath: false })).toBeNull();
    expect(checkToolArguments(oval, { ...box, startAngle: 360.5 })).toBe('Invalid arguments: startAngle must be a number from 0 to 360.');
    expect(checkToolArguments(oval, { ...box, endAngle: -1 })).toBe('Invalid arguments: endAngle must be a number from 0 to 360.');
    expect(checkToolArguments(oval, { ...box, innerRadius: 99.5 })).toBe('Invalid arguments: innerRadius must be a number from 0 to 99.');
    expect(checkToolArguments(oval, { ...box, closePath: 'no' })).not.toBeNull();
  });

  it('checkToolArguments: number, array, object, null, enum e required', () => {
    const rect = def('draw_rectangle');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, fill: null, stroke: { color: '#fff' }, cornerRadius: 3.5 })).toBeNull();
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10 })).toBe('Invalid arguments: missing argument "height".');
    expect(checkToolArguments(rect, { x: 'a', y: 0, width: 10, height: 10 })).toBe('Invalid arguments: x must be a number from -100000 to 100000.');
    // O raio negativo (côncavo) é da ferramenta; a faixa é a do campo, ±9999.
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, cornerRadius: -1 })).toBeNull();
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, cornerRadius: -10000 })).toBe('Invalid arguments: cornerRadius must be a number from -9999 to 9999.');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, cornerRadii: [1, 2, 3, 4] })).toBeNull();
    expect(checkToolArguments(rect, { x: NaN, y: 0, width: 10, height: 10 })).toBe('Invalid arguments: x must be a number from -100000 to 100000.');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, fill: 'red' })).toBe('Invalid arguments: fill must be an object or null.');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, fill: [] })).toBe('Invalid arguments: fill must be an object or null.');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, objectDrawing: 'yes' })).toBe('Invalid arguments: objectDrawing must be a boolean.');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, layer: true })).toBe('Invalid arguments: layer must be an integer or a string.');
    expect(checkToolArguments(rect, { x: 0, y: 0, width: 10, height: 10, zoom: 2 })).toBe('Invalid arguments: unknown argument "zoom".');
    const path = def('draw_path');
    expect(checkToolArguments(path, { start: [0, 0], segments: [{ to: [1, 1] }] })).toBeNull();
    expect(checkToolArguments(path, { start: 'x', segments: [] })).toBe('Invalid arguments: start must be an array.');
    expect(checkToolArguments(path, { start: [0, 0], segments: [] })).toBe('Invalid arguments: segments must have at least 1 item.');
    expect(checkToolArguments(path, { start: [0], segments: [{ to: [1, 1] }] })).toBe('Invalid arguments: start must have at least 2 items.');
    expect(checkToolArguments(path, { start: [0, 0], segments: Array.from({ length: 1001 }, () => ({ to: [1, 1] })) })).toBe('Invalid arguments: segments must have at most 1000 items.');
    expect(checkToolArguments(path, { start: [0, 0], segments: {} })).toBe('Invalid arguments: segments must be an array.');
    expect(checkToolArguments(def('convert_to_symbol'), { type: 'sprite' })).toBe('Invalid arguments: type must be one of movieClip, button, graphic.');
    expect(checkToolArguments(def('convert_to_symbol'), { type: 'graphic', registration: 'center' })).toBeNull();
    expect(checkToolArguments(def('convert_to_symbol'), { name: null })).toBe('Invalid arguments: name must be a string.');
    expect(checkToolArguments(def('select_objects'), {})).toBe('Invalid arguments: missing argument "ids".');
    expect(checkToolArguments(def('select_objects'), { ids: ['a'], add: 1 })).toBe('Invalid arguments: add must be a boolean.');
    expect(checkToolArguments(def('select_all'), { none: true })).toBe('Invalid arguments: unknown argument "none".');
  });
});
