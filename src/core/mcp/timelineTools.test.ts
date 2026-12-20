import { describe, expect, it } from 'vitest';
import { MCP_EDIT_TOOLS, MCP_TOOLS } from './editTools';
import { MCP_INSTRUCTIONS, MCP_READ_TOOLS, checkToolArguments } from './tools';
import { MCP_FRAME_LIMIT, MCP_TIMELINE_TOOLS, isTimelineTool } from './timelineTools';

const def = (name: string) => MCP_TIMELINE_TOOLS.find((t) => t.name === name)!;

describe('catálogo da Timeline', () => {
  it('as 17 da Timeline, fechadas, com annotations; MCP_TOOLS = leitura + edição + Timeline', () => {
    expect(MCP_TIMELINE_TOOLS.map((t) => t.name)).toEqual([
      'insert_layer', 'delete_layer', 'set_layer', 'move_layer',
      'insert_frames', 'insert_keyframe', 'remove_frames', 'clear_keyframe', 'set_frame_label', 'set_frame_sound',
      'create_tween', 'set_tween', 'remove_tween',
      'go_to_frame', 'play', 'stop',
      'set_document_properties',
    ]);
    for (const t of MCP_TIMELINE_TOOLS) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.title.length).toBeGreaterThan(3);
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.annotations.readOnlyHint).toBe(false);
      for (const key of t.inputSchema.required ?? []) expect(t.inputSchema.properties[key]).toBeDefined();
    }
    for (const name of ['go_to_frame', 'play', 'stop']) expect(def(name).annotations).toEqual({ readOnlyHint: false, idempotentHint: true });
    for (const name of ['delete_layer', 'set_layer', 'remove_frames', 'clear_keyframe', 'remove_tween']) expect(def(name).annotations).toEqual({ readOnlyHint: false, destructiveHint: true });
    for (const name of ['insert_layer', 'move_layer', 'insert_frames', 'insert_keyframe', 'set_frame_label', 'create_tween', 'set_tween', 'set_document_properties'])
      expect(def(name).annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    // play e stop não têm argumentos; as outras (menos as de reprodução) aceitam `document`.
    expect(def('play').inputSchema.properties).toEqual({});
    expect(def('stop').inputSchema.properties).toEqual({});
    for (const t of MCP_TIMELINE_TOOLS.filter((x) => x.name !== 'play' && x.name !== 'stop')) expect(t.inputSchema.properties.document).toBeDefined();
    expect(MCP_TOOLS.slice(0, 45)).toEqual([...MCP_READ_TOOLS, ...MCP_EDIT_TOOLS, ...MCP_TIMELINE_TOOLS]);
    expect(MCP_TOOLS).toHaveLength(54);
    expect(isTimelineTool('create_tween')).toBe(true);
    expect(isTimelineTool('draw_path')).toBe(false);
    expect(MCP_INSTRUCTIONS).toContain('Timeline tools');
    // Nada fora do escopo (Motion Tween, ActionScript, 3D, Bone).
    expect(MCP_TIMELINE_TOOLS.map((t) => `${t.name} ${t.description}`).join(' ')).not.toMatch(/motion tween|actionscript|bone|3d/i);
  });

  it('checkToolArguments da Timeline: faixa de quadros, enums e obrigatórios', () => {
    expect(MCP_FRAME_LIMIT).toBe(16000);
    const keyframe = def('insert_keyframe');
    expect(checkToolArguments(keyframe, { layer: 'Ball', toLayer: 2, frame: 20, endFrame: 22, blank: true })).toBeNull();
    expect(checkToolArguments(keyframe, { frame: 0 })).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');
    expect(checkToolArguments(keyframe, { endFrame: 16001 })).toBe('Invalid arguments: endFrame must be an integer from 1 to 16000.');
    expect(checkToolArguments(keyframe, { layer: true })).toBe('Invalid arguments: layer must be an integer or a string.');
    expect(checkToolArguments(keyframe, { blank: 1 })).toBe('Invalid arguments: blank must be a boolean.');
    expect(checkToolArguments(def('create_tween'), { frame: 1 })).toBe('Invalid arguments: missing argument "type".');
    expect(checkToolArguments(def('create_tween'), { type: 'motion' })).toBe('Invalid arguments: type must be one of shape, classic.');
    expect(checkToolArguments(def('create_tween'), { type: 'classic', ease: 101 })).toBe('Invalid arguments: ease must be an integer from -100 to 100.');
    expect(checkToolArguments(def('create_tween'), { type: 'classic', times: 1000 })).toBe('Invalid arguments: times must be an integer from 0 to 999.');
    expect(checkToolArguments(def('create_tween'), { type: 'classic', rotate: 'cw', times: 1, ease: -50, scale: false })).toBeNull();
    expect(checkToolArguments(def('set_layer'), { layer: 0, type: 'mask' })).toBeNull();
    expect(checkToolArguments(def('set_layer'), { layer: 0, type: 'group' })).toBe('Invalid arguments: type must be one of normal, mask, masked, guide, guided, folder.');
    expect(checkToolArguments(def('set_layer'), { name: 'x' })).toBe('Invalid arguments: missing argument "layer".');
    expect(checkToolArguments(def('go_to_frame'), {})).toBe('Invalid arguments: missing argument "frame".');
    expect(checkToolArguments(def('go_to_frame'), { frame: 3, scene: 'Scene 2' })).toBeNull();
    expect(checkToolArguments(def('insert_layer'), { index: -1 })).toBe('Invalid arguments: index must be an integer from 0.');
    expect(checkToolArguments(def('move_layer'), { layer: 0, position: 'middle' })).toBe('Invalid arguments: position must be one of top, bottom.');
    expect(checkToolArguments(def('play'), { document: 1 })).toBe('Invalid arguments: unknown argument "document".');
    expect(checkToolArguments(def('set_document_properties'), { width: 100, frameRate: 12.5, backgroundColor: '#fff' })).toBeNull();
    expect(checkToolArguments(def('set_frame_label'), { layer: 0 })).toBe('Invalid arguments: missing argument "name".');
  });
});
