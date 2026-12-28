// O catálogo das ferramentas MCP dos slides e o que as descrições ensinam.
import { describe, expect, it } from 'vitest';
import { MCP_TOOLS } from './editTools';
import { MCP_FONT_TOOLS } from './fontTools';
import { MCP_SLIDE_TOOLS, isSlideTool } from './slideTools';
import { MCP_INSTRUCTIONS } from './tools';

const def = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;

describe('catálogo dos slides', () => {
  it('as seis, fechadas, com annotations, depois das de fonte', () => {
    expect(MCP_SLIDE_TOOLS.map((t) => t.name)).toEqual(['list_slides', 'insert_slide', 'select_slide', 'rename_slide', 'move_slide', 'delete_slide']);
    for (const t of MCP_SLIDE_TOOLS) {
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.description.length).toBeGreaterThan(20);
      expect(isSlideTool(t.name)).toBe(true);
    }
    expect(MCP_TOOLS.slice(-8)).toEqual([...MCP_FONT_TOOLS, ...MCP_SLIDE_TOOLS]);
    expect(def('list_slides').annotations).toEqual({ readOnlyHint: true });
    expect(def('select_slide').annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(def('delete_slide').annotations).toEqual({ readOnlyHint: false, destructiveHint: true });
    for (const name of ['insert_slide', 'rename_slide', 'move_slide']) expect(def(name).annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    expect(def('select_slide').inputSchema.required).toEqual(['slide']);
    expect(def('rename_slide').inputSchema.required).toEqual(['name']);
  });

  it('a descrição diz que as coordenadas são as do slide', () => {
    for (const name of ['list_slides', 'select_slide', 'get_frame_objects']) expect(def(name).description, name).toContain('coordinates of the drawing and reading tools are the ones of the current slide');
    expect(MCP_INSTRUCTIONS).toContain('plus the origin of the slide');
  });

  it('as descrições e as instruções ensinam criar, inserir, escolher, desenhar, capturar e exportar', () => {
    for (const word of ['new_document', 'presentation', 'insert_slide', 'select_slide', 'draw', 'capture_stage', 'export_html']) {
      expect(MCP_INSTRUCTIONS, word).toContain(word);
      if (word !== 'new_document') expect(def('new_document').description, word).toContain(word);
    }
    expect(def('capture_stage').description).toContain('slide');
    expect(def('select_slide').description).toContain('Object ids');
    expect(def('new_document').description).toContain('discard');
  });
});
