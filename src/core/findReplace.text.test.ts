// As páginas Text e Font do Find and Replace com a fonte falsa (sem o original): ranges que andam, a linha de cada achado, o passo e a parada.
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, createLayer, type Doc, type GroupElement } from './document';
import {
  EMPTY_FIND_SESSION,
  FACTORY_FIND_PANEL,
  findAllCommand,
  findHits,
  findNextCommand,
  findOptions,
  hitRow,
  replaceAllCommand,
  replaceHit,
  replaceStepAction,
  type FindEffect,
  type FindPanelState,
  type FindQuery,
} from './findReplace';
import { textOf } from './text/field';
import { fakeEnvironment, sampleField, sampleRun, textElement } from './text/fixtures';
import { emptyShape } from './shape';

const env = fakeEnvironment();
const field = (characters: string, over = {}): GroupElement => textElement(sampleField({ runs: [sampleRun({ characters, postScript: 'Fake', face: 'Fake', size: 20 })], ...over }));
const docOf = (elements: GroupElement[], layerName = 'L1', label?: string): Doc => {
  const layer = { ...createLayer(1), name: layerName, keyframes: [{ ...blankKeyframe(0, 1), shape: emptyShape(), elements, ...(label ? { label: { name: label, type: 'name' as const } } : {}) }] };
  return { ...createDocument('t.fla'), timelines: [{ name: 'Scene 1', layers: [layer] }] };
};
const panel = (over: Partial<FindPanelState>): FindPanelState => ({ ...FACTORY_FIND_PANEL, page: 'text', text: 'A', ...over });
const texts = (doc: Doc): string[] => doc.timelines[0]!.layers[0]!.keyframes[0]!.elements.map((e) => textOf(e.text!));
type Replaced = Extract<FindEffect, { kind: 'replaced' }>;

describe('Find and Replace: Text', () => {
  it('replaceAllCommand: os ranges seguintes no mesmo campo andam pela diferença de tamanho', () => {
    const doc = docOf([field('ABAB')]);
    const opts = findOptions(panel({ replaceText: 'XYZ' }), 0, env);
    const r = replaceAllCommand(doc, opts, EMPTY_FIND_SESSION);
    const steps = (r.effect as Replaced).steps;
    expect(steps).toHaveLength(2);
    expect(texts(steps.at(-1)!.doc)).toEqual(['XYZBXYZB']);
    expect(texts(doc)).toEqual(['ABAB']);
    // Trocar por um texto menor também.
    const shorter = replaceAllCommand(docOf([field('AABAA')]), findOptions(panel({ text: 'AA', replaceText: '' }), 0, env), EMPTY_FIND_SESSION);
    expect(texts((shorter.effect as Replaced).steps.at(-1)!.doc)).toEqual(['B']);
  });

  it('a área do campo é refeita depois da troca', () => {
    const doc = docOf([field('AB')]);
    const hit = findHits(doc, { kind: 'text', search: { text: 'B', wholeWord: false, matchCase: false, regex: false }, fields: true, framesLayers: true }, 'document', 0, env)[0]!;
    const q: FindQuery = { kind: 'text', search: { text: 'B', wholeWord: false, matchCase: false, regex: false }, fields: true, framesLayers: true };
    const after = replaceHit(doc, hit, q, { kind: 'text', text: 'AAAA' }, env);
    const before = doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.area.maxX;
    expect(after.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.area.maxX).toBeGreaterThan(before);
  });

  it('camada e rótulo: o nome troca; vazio não renomeia a camada e tira o rótulo', () => {
    const doc = docOf([], 'Hello layer', 'hello');
    const base = { text: 'hello', matchCase: false, wholeWord: false, regex: false };
    const q: FindQuery = { kind: 'text', search: base, fields: true, framesLayers: true };
    const hits = findHits(doc, q, 'document', 0, env);
    expect(hits.map((h) => h.part)).toEqual(['layerName', 'frameLabel']);
    expect(hits[0]).toMatchObject({ keyframe: -1, frame: -1, path: [] });
    const named = replaceHit(replaceHit(doc, hits[0]!, q, { kind: 'text', text: 'bye' }, env), hits[1]!, q, { kind: 'text', text: 'bye' }, env);
    expect(named.timelines[0]!.layers[0]!.name).toBe('bye layer');
    expect(named.timelines[0]!.layers[0]!.keyframes[0]!.label?.name).toBe('bye');
    const emptied = replaceHit(replaceHit(docOf([], 'hello', 'hello'), hits[0]!, q, { kind: 'text', text: '' }, env), hits[1]!, q, { kind: 'text', text: '' }, env);
    expect(emptied.timelines[0]!.layers[0]!.name).toBe('hello');
    expect(emptied.timelines[0]!.layers[0]!.keyframes[0]!.label).toBeUndefined();
  });

  it('hitRow Text: Screen no Find All; Scene -> Layer -> Frame no Find Next (camada só a cena, rótulo sem o Frame)', () => {
    const doc = docOf([field('A')], 'A!', 'A');
    const opts = findOptions(panel({}), 0, env);
    const all = findAllCommand(doc, opts, EMPTY_FIND_SESSION).session.rows;
    expect(all.map((r) => r.location)).toEqual(["Screen 'Scene 1'", "Screen 'Scene 1'", "Screen 'Scene 1'"]);
    const q = opts.query as FindQuery;
    const hits = findHits(doc, q, 'document', 0, env);
    const rows = hits.map((h) => hitRow(doc, h, q).location);
    expect(rows).toEqual(["Scene 'Scene 1'", "Scene 'Scene 1' -> Layer 'A!'", "Scene 'Scene 1' -> Layer 'A!' -> Frame '1'"]);
    expect(all[2]!.matched).toBe('A');
    expect(all[0]!.type).toBe('');
  });

  it('replaceStepAction de texto, camada, rótulo e fonte = findReplace.text', () => {
    for (const part of ['textField', 'layerName', 'frameLabel', 'fontField'] as const) {
      expect(replaceStepAction({ timeline: { kind: 'scene', scene: 0 }, layer: 0, keyframe: 0, frame: 0, path: [], part })).toBe('findReplace.text');
    }
  });

  it('Strings in ActionScript e ActionScript desmarcadas não mudam os achados', () => {
    const doc = docOf([field('ABA')]);
    const a = findAllCommand(doc, findOptions(panel({}), 0, env), EMPTY_FIND_SESSION).session.rows;
    const b = findAllCommand(doc, findOptions(panel({ stringsInAS: false, actionScript: false }), 0, env), EMPTY_FIND_SESSION).session.rows;
    expect(b).toEqual(a);
  });

  it('sem as fontes (env) as páginas Text e Font ficam inertes; texto vazio acha nada', () => {
    const doc = docOf([field('A')]);
    expect(findOptions(panel({}), 0).query).toBeNull();
    expect(findOptions(panel({ page: 'font' }), 0).query).toBeNull();
    expect(findNextCommand(doc, findOptions(panel({ text: '' }), 0, env), EMPTY_FIND_SESSION).effect).toEqual({ kind: 'noItems' });
  });

  it('Find Next com Live edit: textRange só no campo de um nível selecionável', () => {
    const doc = docOf([field('xAx')]);
    const on = findNextCommand(doc, findOptions(panel({ liveEdit: true }), 0, env), EMPTY_FIND_SESSION).effect as Extract<FindEffect, { kind: 'stop' }>;
    expect(on.stop.textRange).toEqual([1, 2]);
    const off = findNextCommand(doc, findOptions(panel({}), 0, env), EMPTY_FIND_SESSION).effect as Extract<FindEffect, { kind: 'stop' }>;
    expect(off.stop.textRange).toBeUndefined();
    expect(off.stop.selection?.groups).toEqual([0]);
  });
});
