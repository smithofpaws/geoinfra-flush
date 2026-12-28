import { describe, expect, it } from 'vitest';
import { MCP_EDIT_TOOLS, MCP_TOOLS } from './editTools';
import { MCP_FILE_TOOLS, mcpCallDeadline } from './fileTools';
import { MCP_FONT_TOOLS, isFontTool } from './fontTools';
import { MCP_SLIDE_TOOLS } from './slideTools';
import { MCP_INSTRUCTIONS, MCP_READ_TOOLS, checkToolArguments } from './tools';
import { MCP_TIMELINE_TOOLS } from './timelineTools';

const def = (name: string) => MCP_FONT_TOOLS.find((t) => t.name === name)!;

describe('catálogo de fontes', () => {
  it('as 2 de fonte, fechadas, com annotations, depois das de arquivo; MCP_TOOLS = leitura + edição + Timeline + arquivos + fontes + slides (61)', () => {
    expect(MCP_FONT_TOOLS.map((t) => t.name)).toEqual(['list_fonts', 'load_font']);
    for (const t of MCP_FONT_TOOLS) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.title.length).toBeGreaterThan(3);
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.additionalProperties).toBe(false);
      for (const key of t.inputSchema.required ?? []) expect(t.inputSchema.properties[key]).toBeDefined();
    }
    expect(def('list_fonts').annotations).toEqual({ readOnlyHint: true });
    expect(def('load_font').annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(def('list_fonts').inputSchema.required).toBeUndefined();
    expect(def('load_font').inputSchema.required).toEqual(['path']);
    expect(MCP_TOOLS).toEqual([...MCP_READ_TOOLS, ...MCP_EDIT_TOOLS, ...MCP_TIMELINE_TOOLS, ...MCP_FILE_TOOLS, ...MCP_FONT_TOOLS, ...MCP_SLIDE_TOOLS]);
    expect(MCP_TOOLS).toHaveLength(61);
    expect(new Set(MCP_TOOLS.map((t) => t.name)).size).toBe(61);
    expect(isFontTool('load_font')).toBe(true);
    expect(isFontTool('list_fonts')).toBe(true);
    expect(isFontTool('add_text')).toBe(false);
    expect(isFontTool('constructor')).toBe(false);
  });

  it('as descrições dizem o que o cliente precisa: extensões aceitas, caminho absoluto, que fica para as próximas sessões, o mais recente vence e a origem das famílias', () => {
    const load = def('load_font').description;
    for (const word of ['.ttf', '.otf', '.ttc', '.otc', 'WOFF', 'absolute', 'next sessions', 'most recent', 'without installing', 'restarting', 'Undo', 'needs no open document', 'PostScript', 'file']) expect(load, word).toContain(word);
    const list = def('list_fonts').description;
    for (const word of ['add_text', 'styles', 'installed', 'loaded', 'device', 'embedded', 'source']) expect(list, word).toContain(word);
    const text = MCP_EDIT_TOOLS.find((t) => t.name === 'add_text')!.description + JSON.stringify(MCP_EDIT_TOOLS.find((t) => t.name === 'add_text')!.inputSchema);
    expect(text).toContain('list_fonts');
    expect(text).toContain('load_font');
  });

  it('checkToolArguments das fontes: path obrigatório e texto, source numa lista, nada além disso', () => {
    expect(checkToolArguments(def('load_font'), {})).toBe('Invalid arguments: missing argument "path".');
    expect(checkToolArguments(def('load_font'), { path: 3 })).toBe('Invalid arguments: path must be a string.');
    expect(checkToolArguments(def('load_font'), { path: '/a.ttf', extra: 1 })).toBe('Invalid arguments: unknown argument "extra".');
    expect(checkToolArguments(def('load_font'), { path: '/a.ttf' })).toBeNull();
    expect(checkToolArguments(def('list_fonts'), {})).toBeNull();
    expect(checkToolArguments(def('list_fonts'), { source: 'loaded' })).toBeNull();
    expect(checkToolArguments(def('list_fonts'), { source: 'system' })).toBe('Invalid arguments: source must be one of installed, loaded, device.');
    expect(checkToolArguments(def('list_fonts'), { path: '/a.ttf' })).toBe('Invalid arguments: unknown argument "path".');
  });

  it('o prazo das duas é o comum de 30 s e MCP_INSTRUCTIONS as cita', () => {
    for (const t of MCP_FONT_TOOLS) expect(mcpCallDeadline(t.name)).toBe(30000);
    expect(MCP_INSTRUCTIONS).toContain('list_fonts');
    expect(MCP_INSTRUCTIONS).toContain('load_font');
  });
});
