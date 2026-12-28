import { describe, expect, it } from 'vitest';
import { insertLayer, singleLayer } from './layers';
import { syntheticVideoStream, videoAt, videoDoc, videoItem } from './embeddedVideoScenario';
import { convertToKeyframes } from './frames';
import { FACTORY_CLASSIC, createDocument, createLayer, setFrameContent, setLayerShape, type Doc, type GroupElement, type Keyframe, type Timeline } from './document';
import { enterGroup, focusDocument, unfocusDocument, type EditScope } from './editInPlace';
import { placeFrameSelection, selectAllContent } from './group';
import { convertToSymbol } from './symbol';
import { buildSymbolScene } from './symbolScenario';
import type { Segment } from './geometry';
import { setPageSetup, FACTORY_PAGE_SETUP } from './pageSetup';
import { setFileInfo, EMPTY_FILE_INFO } from './fileInfo';
import { applyStageCacheAsBitmap, defaultFilter } from './filters';
import { documentForSave, NFL_FORMAT, NFL_VERSION, parseDocument, serializeDocument } from './nfl';
import { checkDocument } from './checkDocument';
import { screensDocument } from './screensScenario';
import { currentScreen } from './screenTree';
import type { EmbeddedFont } from './text/embeddedFonts';
import { buildTrueType } from './text/fontBuilder';
import { bytesToBase64 } from './base64';
import { commitSelection, moveSelection, selectAll, type PlacedSelection } from './selection';
import { mergeShapes, ovalShape, rectangleShape, gradientFill, withStrokePaint, type CubicRun, type Edge, type Fill, type Shape, type Stroke } from './shape';
import { gridMatrix } from './fixedMatrix';
import type { Gradient } from './gradient';
import { anchorPoints } from './subselection';
import { FACTORY_SWATCHES, GRADIENT_SWATCHES, setSwatches, swatchesOf, type SwatchList } from './swatches';
import { buildFrameScene } from './frameScenario';
import { commitStageSelection, marqueeOnLayers, moveStageSelection } from './multiLayer';
import { partOn } from './selection';
import { frameContentAt } from './document';
import { documentForSave as documentForSaveMulti } from './nfl';
import { fakeEnvironment, sampleField, sampleRun, textElement } from './text/fixtures';
import { insertAtCaret } from './text/edit';
import { applyTextChange, type TextChange } from './text/textProps';
import { FACTORY_PUBLISH, setPublishSettings } from './publish';
import { TEXT_TOOL_FACTORY, newTextField, refreshTextArea } from './text/textTool';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };

/** Documento que usa todo campo do modelo. */
function richDocument(): Doc {
  const crossing = mergeShapes(
    ovalShape({ left: 40.3, top: 30.7, right: 210.1, bottom: 150.9 }, RED, { ...BLACK, thickness: 2.5, cap: 'square', join: 'miter', miterLimit: 5 }),
    rectangleShape({ left: 100, top: 60, right: 300, bottom: 200 }, BLUE, BLACK),
  );
  const layer1 = createLayer(1);
  const layer2 = {
    ...createLayer(2),
    name: 'Fundo ação',
    visible: false,
    locked: true,
    outline: true,
    outlineColor: '#123456',
    keyframes: [
      { start: 0, duration: 3, tween: 'classic', shape: { edges: [] }, elements: [] },
      { start: 3, duration: 2, tween: 'none', shape: rectangleShape({ left: 5, top: 5, right: 50, bottom: 50 }, null, null), elements: [] },
    ] as Keyframe[],
  };
  const layer3 = { ...createLayer(3), name: 'Camada 3' };
  const base = createDocument('rico.nfl');
  const timeline = { name: 'Scene 1', layers: [{ ...layer1, keyframes: [{ ...layer1.keyframes[0]!, shape: crossing }] }, layer2, layer3] };
  const second = { name: 'Cena dois', layers: [createLayer(1)] };
  return { ...base, width: 640, height: 480, frameRate: 30, backgroundColor: '#336699', timelines: [timeline, second] };
}

const allPoints = (doc: Doc): number[] =>
  doc.timelines.flatMap((t) => t.layers.flatMap((l) => l.keyframes.flatMap((k) => k.shape.edges.flatMap((e) => [...e.seg.a, ...e.seg.c, ...e.seg.b]))));

describe('gravar e ler', () => {
  it('gravar e ler devolve o mesmo documento', () => {
    const doc = richDocument();
    const parsed = parseDocument(serializeDocument(doc), doc.name);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc).toEqual(doc);
    const before = allPoints(doc);
    const after = allPoints(parsed.doc);
    expect(before.length).toBeGreaterThan(40);
    // Os controles das curvas divididas não estão na grade de twips; têm de voltar bit a bit.
    expect(before.some((v) => Math.round(v * 20) !== v * 20)).toBe(true);
    before.forEach((v, i) => expect(Object.is(after[i], v === 0 ? 0 : v)).toBe(true));
    // cap/join ausentes continuam ausentes.
    const strokes = parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.map((e) => e.stroke).filter(Boolean);
    expect(strokes.some((s) => !('cap' in s!))).toBe(true);
  });

  it('documento grande (1000 arestas) grava e lê em menos de 200 ms', () => {
    // 250 quadrados fechados (o preenchimento solto e aberto de antes não passa no checkDocument), separados para a fusão não os juntar.
    const edges = Array.from({ length: 250 }, (_, i) => rectangleShape({ left: i * 3, top: 0, right: i * 3 + 2, bottom: 10.05 }, RED, BLACK).edges).flat();
    expect(edges.length).toBe(1000);
    const doc = createDocument('grande');
    const big = setLayerShape(doc, 0, 0, { edges });
    const t0 = performance.now();
    const parsed = parseDocument(serializeDocument(big), 'grande');
    expect(performance.now() - t0).toBeLessThan(200);
    expect(parsed.ok && parsed.doc).toEqual(big);
  });
});

describe('formato do arquivo', () => {
  it('o arquivo é JSON com format e version', () => {
    const text = serializeDocument(createDocument());
    expect(text.endsWith('\n')).toBe(true);
    const raw = JSON.parse(text);
    expect(raw.format).toBe('flush-document');
    expect(raw.version).toBe(1);
    expect(NFL_FORMAT).toBe('flush-document');
    expect(NFL_VERSION).toBe(7);
    expect(raw.name).toBeUndefined();
    expect(raw.timelines[0].layers[0].keyframes[0].edges).toEqual([]);
  });

  it('o nome vem do arquivo, não de dentro dele', () => {
    const r = parseDocument(serializeDocument(createDocument('a')), 'b.nfl');
    expect(r.ok && r.doc.name).toBe('b.nfl');
  });

  it('campos opcionais ausentes viram os padrões do documento novo', () => {
    const text = JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ name: 'Só nome' }, {}] }] });
    const r = parseDocument(text, 'x.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const expected = createDocument('x.nfl');
    expect(r.doc.width).toBe(expected.width);
    expect(r.doc.height).toBe(400);
    expect(r.doc.frameRate).toBe(24);
    expect(r.doc.backgroundColor).toBe('#ffffff');
    const [l1, l2] = r.doc.timelines[0]!.layers;
    expect(r.doc.timelines[0]!.name).toBe('Scene 1');
    expect(l1).toEqual({ ...createLayer(1), name: 'Só nome' });
    expect(l2).toEqual(createLayer(2));
  });

  it('só format e version abrem um documento novo', () => {
    const r = parseDocument(JSON.stringify({ format: NFL_FORMAT, version: 1 }), 'n.nfl');
    expect(r.ok && r.doc).toEqual(createDocument('n.nfl'));
  });

  it('aresta sem line usa o controle no ponto médio; keyframes sem start seguem o anterior', () => {
    const edge = { a: [0, 0], c: [5, 5], b: [10, 10] };
    const curved = { a: [0, 0], c: [5, 0], b: [10, 10] };
    const text = JSON.stringify({
      format: NFL_FORMAT,
      version: 1,
      timelines: [{ layers: [{ keyframes: [{ duration: 2, edges: [edge, curved] }, { duration: 3 }] }] }],
    });
    const r = parseDocument(text, 'x.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [k1, k2] = r.doc.timelines[0]!.layers[0]!.keyframes;
    expect(k2!.start).toBe(2);
    const [e1, e2] = k1!.shape.edges;
    expect((e1!.seg as Segment).line).toBe(true);
    expect((e2!.seg as Segment).line).toBe(false);
    expect(e1!.left).toBeNull();
    expect(e1!.stroke).toBeNull();
  });
});

describe('arquivos ruins', () => {
  const ok = (extra: object) => JSON.stringify({ format: NFL_FORMAT, version: 1, ...extra });
  const layerWith = (layer: object) => ok({ timelines: [{ layers: [layer] }] });
  const kf = (keyframes: object[]) => layerWith({ keyframes });

  it('JSON inválido dá invalid-json', () => {
    for (const text of ['{"format": "flush-document", "version": 1,', 'não é json', '']) {
      const r = parseDocument(text, 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('invalid-json');
        expect(r.error.message).toBe('The file is not valid JSON.');
      }
    }
  });

  it('JSON de outro programa dá not-document', () => {
    for (const text of ['{"name":"x"}', '[]', 'null', '"texto"', '42', '{"format":"outra","version":1}']) {
      const r = parseDocument(text, 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('not-document');
        expect(r.error.message).toBe('This is not a Flush document.');
      }
    }
  });

  it('versão mais nova dá newer-version com as duas versões na mensagem', () => {
    const r = parseDocument(JSON.stringify({ format: NFL_FORMAT, version: 8 }), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('newer-version');
      expect(r.error.message).toBe('This document was saved in format version 8, newer than this Flush can read (version 7).');
    }
  });

  it('conteúdo quebrado dá invalid-content dizendo onde', () => {
    const edge = (e: object) => kf([{ edges: [{ a: [0, 0], c: [1, 1], b: [2, 2] }, e] }]);
    const cases: [string, string][] = [
      [edge({ c: [1, 1], b: [2, 2] }), 'timelines[0].layers[0].keyframes[0].edges[1].a'],
      [edge({ a: [0, 'x'], c: [1, 1], b: [2, 2] }), 'edges[1].a'],
      [edge({ a: [0, 0], c: [1, 1], b: [2, null] }), 'edges[1].b'],
      [kf([{ duration: 0 }]), 'timelines[0].layers[0].keyframes[0].duration'],
      [kf([{ start: -1 }]), 'keyframes[0].start'],
      [kf([{ start: 0, duration: 3 }, { start: 2, duration: 1 }]), 'keyframes[1].start'],
      [kf([{ start: 0, duration: 3 }, { start: 5, duration: 1 }]), 'keyframes[1].start'],
      [kf([{ tween: 'motion' }]), 'keyframes[0].tween'],
      [ok({ backgroundColor: 'red' }), 'backgroundColor'],
      [edge({ a: [0, 0], c: [1, 1], b: [2, 2], right: { color: 'red' } }), 'edges[1].right.color'],
      [edge({ a: [0, 0], c: [1, 1], b: [2, 2], stroke: { color: '#000000', thickness: 1, cap: 'flat' } }), 'edges[1].stroke.cap'],
      [edge({ a: [0, 0], c: [1, 1], b: [2, 2], stroke: { color: '#000000', thickness: 1, join: 'x' } }), 'edges[1].stroke.join'],
      [layerWith({ visible: 'sim' }), 'layers[0].visible'],
      [ok({ width: 'larga' }), 'width'],
      [ok({ timelines: 'x' }), 'timelines'],
    ];
    for (const [text, where] of cases) {
      const r = parseDocument(text, 'x');
      expect(r.ok, where).toBe(false);
      if (!r.ok) {
        expect(r.error.code, where).toBe('invalid-content');
        expect(r.error.message, where).toContain(where);
        expect(r.error.message).toMatch(/^The document is damaged: /);
      }
    }
  });

  it('nunca lança', () => {
    const inputs = ['', '﻿', '﻿{', '{', '}', '{"format":1}', '[[[[', 'undefined', '{"format":"flush-document","version":"1"}', ok({ timelines: [null] }), ok({ timelines: [{ layers: [{ keyframes: [null] }] }] }), ok({ timelines: [] }), kf([])];
    for (const text of inputs) expect(() => parseDocument(text, 'x')).not.toThrow();
  });

  it('um BOM no começo é ignorado', () => {
    const r = parseDocument('﻿' + serializeDocument(createDocument()), 'x');
    expect(r.ok).toBe(true);
  });
});

describe('documentForSave', () => {
  const shape: Shape = rectangleShape({ left: 50, top: 50, right: 150, bottom: 120 }, RED, BLACK);
  const doc = setLayerShape(createDocument('x'), 0, 0, shape);

  it('salvar com seleção levantada grava a seleção fundida onde está e não muda a seleção', () => {
    const sel: PlacedSelection = { layer: 0, frame: 0, lifted: moveSelection(selectAll(shape), 30, 20) };
    const saved = documentForSave(doc, sel);
    const parsed = parseDocument(serializeDocument(saved), 'x');
    expect(parsed.ok && parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape).toEqual(commitSelection(sel.lifted));
    // Mesmo desenho que já foi movido: a forma gravada tem o retângulo no lugar novo.
    const xs = (parsed.ok ? parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges : []).flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
    expect(Math.min(...xs)).toBe(80);
    expect(Math.max(...xs)).toBe(180);
    // Nada do que veio de fora foi tocado.
    expect(doc.timelines[0]!.layers[0]!.keyframes[0]!.shape).toBe(shape);
    expect(sel.lifted.dx).toBe(30);
    expect(sel.lifted.dy).toBe(20);
  });

  it('sem seleção devolve o próprio documento', () => {
    expect(documentForSave(doc, null)).toBe(doc);
  });

  it('documentForSave durante a edição: solta a seleção dentro do grupo editado e grava o documento inteiro, com o grupo como está', () => {
    const inside = rectangleShape({ left: 100, top: 100, right: 200, bottom: 160 }, BLUE, BLACK);
    const loose = rectangleShape({ left: 300, top: 10, right: 360, bottom: 60 }, RED, BLACK);
    const group: GroupElement = { kind: 'group', shape: inside, elements: [] };
    const base = setFrameContent(createDocument('x'), 0, 0, { shape: loose, elements: [group] });
    const scope: EditScope = { layer: 0, frame: 0, levels: [{ index: 0, createdEmpty: false }] };
    // A seleção está nas coordenadas do grupo editado: a forma de dentro, movida 40 px, ainda levantada.
    const sel: PlacedSelection = { layer: 0, frame: 0, lifted: moveSelection(selectAll(inside), 40, 0) };
    const saved = documentForSave(base, sel, scope);
    const root = saved.timelines[0]!.layers[0]!.keyframes[0]!;
    // O grupo leva a forma fundida no lugar novo; o desenho solto do quadro não é tocado.
    expect(root.shape).toBe(loose);
    expect(root.elements).toHaveLength(1);
    expect(root.elements[0]!.shape).toEqual(commitSelection(sel.lifted));
    expect(shapeBoundsX(root.elements[0]!.shape)).toEqual([140, 240]);
    // Nada do que veio de fora foi tocado, e o arquivo grava o quadro inteiro.
    expect(base.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]).toBe(group);
    const parsed = parseDocument(serializeDocument(saved), 'x');
    expect(parsed.ok && parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements).toHaveLength(1);
    // Só grupos selecionados ou nada: o mesmo documento.
    expect(documentForSave(base, null, scope)).toBe(base);
  });
});

const shapeBoundsX = (shape: Shape): [number, number] => {
  const xs = shape.edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
  return [Math.min(...xs), Math.max(...xs)];
};

describe('trechos cúbicos', () => {
  const runA: CubicRun = { cubic: [[279.95, 150], [279.95, 163.8], [242.65, 175.6], [228, 185.35]] };
  const runB: CubicRun = { cubic: [[0, 0], [10, 0], [20, 10], [20, 20]] };
  const edge = (a: [number, number], c: [number, number], b: [number, number], run?: CubicRun): Edge => ({ seg: { a, c, b, line: false }, left: null, right: RED, stroke: BLACK, ...(run ? { run } : {}) });
  const withShape = (shape: Shape): Doc => setLayerShape(createDocument('t.nfl'), 0, 0, shape);
  const edgesOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges;
  const oval = (): Shape => {
    const base = ovalShape({ left: 100, top: 100, right: 250, bottom: 200 }, RED, BLACK);
    return { edges: base.edges.map((e, i) => (i === 5 || i === 6 ? { ...e, run: runA } : e)) };
  };

  it('trechos sobrevivem a gravar e ler (mesmo objeto nas arestas do trecho, 8 pontos)', () => {
    const doc = withShape(oval());
    const text = serializeDocument(doc);
    const r = parseDocument(text, 't.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc).toEqual(doc);
    const edges = edgesOf(r.doc);
    expect(edges[5]!.run).toBe(edges[6]!.run);
    expect(edges[5]!.run).not.toBe(runA);
    expect(edges[5]!.run!.cubic).toEqual(runA.cubic);
    expect(edges[0]!.run).toBeUndefined();
    // O oval inteiro tem 8 pontos; com o par escondido, 7.
    expect(anchorPoints(edgesOf(r.doc).length ? { edges } : { edges: [] })).toHaveLength(7);
    // Formato: tabela `runs` do keyframe e `run` por aresta, só onde há trecho.
    const json = JSON.parse(text);
    const k = json.timelines[0].layers[0].keyframes[0];
    expect(k.runs).toEqual([runA.cubic]);
    expect(k.edges[5].run).toBe(0);
    expect(k.edges[6].run).toBe(0);
    expect('run' in k.edges[0]).toBe(false);
    expect(json.version).toBe(1);
  });

  it('a tabela runs segue a ordem em que cada trecho aparece pela primeira vez', () => {
    const shape: Shape = { edges: [edge([0, 0], [5, 0], [10, 5], runB), edge([10, 5], [15, 10], [20, 20], runB), edge([30, 0], [35, 5], [40, 0], runA)] };
    const json = JSON.parse(serializeDocument(withShape(shape)));
    const k = json.timelines[0].layers[0].keyframes[0];
    expect(k.runs).toEqual([runB.cubic, runA.cubic]);
    expect(k.edges.map((e: { run?: number }) => e.run)).toEqual([0, 0, 1]);
  });

  it('keyframe sem runs: todo fim de aresta é ponto', () => {
    const plain = withShape(ovalShape({ left: 100, top: 100, right: 250, bottom: 200 }, RED, BLACK));
    const text = serializeDocument(plain);
    expect(JSON.parse(text).timelines[0].layers[0].keyframes[0].runs).toBeUndefined();
    const r = parseDocument(text, 't.nfl');
    expect(r.ok && anchorPoints({ edges: edgesOf(r.doc) })).toHaveLength(8);
    // Arquivo das versões anteriores: sem `runs` nem `run`.
    const old = parseDocument(JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ edges: [{ a: [0, 0], c: [5, 5], b: [10, 10] }] }] }] }] }), 'x');
    expect(old.ok && edgesOf(old.doc)[0]!.run).toBeUndefined();
  });

  it('run fora da tabela ou cúbica malformada dá invalid-content', () => {
    const file = (k: object) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [k] }] }] });
    const e = (run: unknown) => ({ a: [0, 0], c: [5, 5], b: [10, 10], run });
    const cubic = [[0, 0], [1, 1], [2, 2], [3, 3]];
    const cases: [object, string][] = [
      [{ runs: [cubic], edges: [e(1)] }, 'keyframes[0].edges[0].run'],
      [{ runs: [cubic], edges: [e(-1)] }, 'keyframes[0].edges[0].run'],
      [{ runs: [cubic], edges: [e(0.5)] }, 'keyframes[0].edges[0].run'],
      [{ runs: [cubic], edges: [e('0')] }, 'keyframes[0].edges[0].run'],
      [{ edges: [e(0)] }, 'keyframes[0].edges[0].run'],
      [{ runs: [[[0, 0], [1, 1], [2, 2]]], edges: [] }, 'keyframes[0].runs[0]'],
      [{ runs: [[[0, 0], [1, 1], [2, 2], ['x', 3]]], edges: [] }, 'keyframes[0].runs[0][3]'],
      [{ runs: 'nope', edges: [] }, 'keyframes[0].runs'],
    ];
    for (const [k, where] of cases) {
      const r = parseDocument(file(k), 'x');
      expect(r.ok, where).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('invalid-content');
        expect(r.error.message, where).toContain(where);
      }
    }
  });

  it('o mesmo índice recebe o MESMO objeto, mesmo em arestas que não são vizinhas', () => {
    const file = JSON.stringify({
      format: NFL_FORMAT,
      version: 1,
      timelines: [{ layers: [{ keyframes: [{ runs: [[[0, 0], [1, 1], [2, 2], [3, 3]]], edges: [{ a: [0, 0], c: [1, 1], b: [2, 2], run: 0 }, { a: [5, 5], c: [6, 6], b: [7, 7] }, { a: [2, 2], c: [3, 3], b: [3, 3], run: 0 }] }] }] }],
    });
    const r = parseDocument(file, 'x');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const edges = edgesOf(r.doc);
    expect(edges[0]!.run).toBe(edges[2]!.run);
  });
});

describe('grupos', () => {
  const group = (shape: Shape, elements: GroupElement[] = []): GroupElement => ({ kind: 'group', shape, elements });
  const rect = (l: number, color: string) => rectangleShape({ left: l, top: 10, right: l + 30, bottom: 50 }, { color }, BLACK);
  const withGroups = (elements: GroupElement[], shape: Shape = rect(0, '#00ff00')): Doc => setFrameContent(createDocument('g.nfl'), 0, 0, { shape, elements });
  const keyOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!;

  it('grupos aninhados sobrevivem a gravar e ler (toEqual, ordem dos elementos)', () => {
    const inner = group(rect(100, '#0000ff'), [group(rect(200, '#ffff00'))]);
    const doc = withGroups([group(rect(50, '#ff0000'), [inner, group(ovalShape({ left: 1.37, top: 2, right: 40.1, bottom: 30 }, RED, BLACK))]), group(rect(300, '#ff00ff'))]);
    const text = serializeDocument(doc);
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc).toEqual(doc);
    expect(keyOf(r.doc).elements.map((g) => g.elements.length)).toEqual([2, 0]);
    const json = JSON.parse(text).timelines[0].layers[0].keyframes[0];
    expect(json.elements[0].type).toBe('group');
    expect(json.elements[0].elements[0].elements[0].type).toBe('group');
    expect(NFL_VERSION).toBe(7);
  });

  it('trechos (runs) dentro do grupo: mesmo objeto nas arestas do trecho depois de ler', () => {
    const run: CubicRun = { cubic: [[279.95, 150], [279.95, 163.8], [242.65, 175.6], [228, 185.35]] };
    const base = ovalShape({ left: 100, top: 100, right: 250, bottom: 200 }, RED, BLACK);
    const shape: Shape = { edges: base.edges.map((e, i) => (i === 5 || i === 6 ? { ...e, run } : e)) };
    const doc = withGroups([group(shape)]);
    const text = serializeDocument(doc);
    expect(JSON.parse(text).timelines[0].layers[0].keyframes[0].elements[0].runs).toEqual([run.cubic]);
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const edges = keyOf(r.doc).elements[0]!.shape.edges;
    expect(edges[5]!.run).toBe(edges[6]!.run);
    expect(edges[5]!.run!.cubic).toEqual(run.cubic);
    expect(r.doc).toEqual(doc);
  });

  it('arquivo antigo: keyframe sem elements e com elements [] abre igual', () => {
    const file = (k: object) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [k] }] }] });
    for (const k of [{ edges: [] }, { edges: [], elements: [] }]) {
      const r = parseDocument(file(k), 'x');
      expect(r.ok && keyOf(r.doc).elements).toEqual([]);
    }
    const g = parseDocument(file({ elements: [{ type: 'group' }] }), 'x');
    expect(g.ok && keyOf(g.doc).elements).toEqual([{ kind: 'group', shape: { edges: [] }, elements: [] }]);
  });

  it('elemento sem type group dá invalid-content com o caminho', () => {
    const file = (elements: unknown[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ elements }] }] }] });
    const r = parseDocument(file([{ type: 'group' }, { type: 'symbol' }]), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('invalid-content');
      expect(r.error.message).toContain('timelines[0].layers[0].keyframes[0].elements[1].type must be group');
    }
    const nested = parseDocument(file([{ type: 'group', elements: [{ type: 'x' }] }]), 'x');
    expect(!nested.ok && nested.error.message).toContain('elements[0].elements[0].type must be group');
    expect(parseDocument(file([42]), 'x').ok).toBe(false);
  });

  it('run fora da tabela do grupo dá invalid-content', () => {
    const cubic = [[0, 0], [1, 1], [2, 2], [3, 3]];
    const edge = { a: [0, 0], c: [5, 5], b: [10, 10], run: 0 };
    // A tabela do keyframe não vale para o grupo: cada grupo tem a sua.
    const file = JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ runs: [cubic], elements: [{ type: 'group', edges: [edge] }] }] }] }] });
    const r = parseDocument(file, 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('invalid-content');
      expect(r.error.message).toContain('elements[0].edges[0].run');
    }
  });

  it('documentForSave com grupos selecionados e parte solta movida', () => {
    const g = group(rect(50, '#ff0000'));
    const doc = withGroups([g]);
    const sel: PlacedSelection = { layer: 0, frame: 0, lifted: moveSelection(selectAll(keyOf(doc).shape), 10, 0), groups: [0] };
    const saved = documentForSave(doc, sel);
    expect(keyOf(saved).elements).toEqual([g]);
    expect(keyOf(saved).shape).toEqual(commitSelection(sel.lifted));
  });
});

describe('Drawing Objects', () => {
  const group = (shape: Shape, elements: GroupElement[] = [], drawingObject = false): GroupElement => ({ kind: 'group', shape, elements, ...(drawingObject ? { drawingObject: true as const } : {}) });
  const rect = (l: number, color: string) => rectangleShape({ left: l, top: 10, right: l + 30, bottom: 50 }, { color }, BLACK);
  const withGroups = (elements: GroupElement[]): Doc => setFrameContent(createDocument('g.nfl'), 0, 0, { shape: rect(0, '#00ff00'), elements });
  const keyOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!;

  it('Drawing Objects sobrevivem a gravar e ler (drawingObject: true só nos objetos, também dentro de grupo; toEqual)', () => {
    const doc = withGroups([group(rect(50, '#ff0000'), [group(rect(100, '#0000ff'), [], true)]), group(rect(300, '#ff00ff'), [], true), group(rect(400, '#ffff00'))]);
    const text = serializeDocument(doc);
    const json = JSON.parse(text).timelines[0].layers[0].keyframes[0];
    expect(json.elements[0]).not.toHaveProperty('drawingObject');
    expect(json.elements[0].elements[0].drawingObject).toBe(true);
    expect(json.elements[1].drawingObject).toBe(true);
    expect(json.elements[2]).not.toHaveProperty('drawingObject');
    // A chave vem logo depois de `type`.
    expect(Object.keys(json.elements[1]).slice(0, 2)).toEqual(['type', 'drawingObject']);
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc).toEqual(doc);
    expect(keyOf(r.doc).elements[1]!.drawingObject).toBe(true);
    expect(keyOf(r.doc).elements[2]).not.toHaveProperty('drawingObject');
    expect(NFL_VERSION).toBe(7);
  });

  it('grupo sem a chave drawingObject continua grupo (arquivo antigo abre igual)', () => {
    const file = (elements: unknown[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ elements }] }] }] });
    for (const g of [{ type: 'group' }, { type: 'group', drawingObject: false }]) {
      const r = parseDocument(file([g]), 'x');
      expect(r.ok && keyOf(r.doc).elements).toEqual([{ kind: 'group', shape: { edges: [] }, elements: [] }]);
      expect(r.ok && 'drawingObject' in keyOf(r.doc).elements[0]!).toBe(false);
    }
  });

  it('drawingObject que não é booleano dá invalid-content com o caminho', () => {
    const file = (elements: unknown[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ elements }] }] }] });
    const r = parseDocument(file([{ type: 'group', drawingObject: 'sim' }]), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('invalid-content');
      expect(r.error.message).toContain('timelines[0].layers[0].keyframes[0].elements[0].drawingObject must be true or false');
    }
    const nested = parseDocument(file([{ type: 'group', elements: [{ type: 'group', drawingObject: 1 }] }]), 'x');
    expect(!nested.ok && nested.error.message).toContain('elements[0].elements[0].drawingObject must be true or false');
  });
});

describe('matriz de grupos e Drawing Objects', () => {
  const group = (shape: Shape, elements: GroupElement[] = [], extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements, ...extra });
  const rect = (l: number, color: string) => rectangleShape({ left: l, top: 10, right: l + 30, bottom: 50 }, { color }, BLACK);
  const withGroups = (elements: GroupElement[]): Doc => setFrameContent(createDocument('g.nfl'), 0, 0, { shape: rect(0, '#00ff00'), elements });
  const keyOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!;
  const file = (elements: unknown[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ elements }] }] }] });
  const turn = { a: 0.866025, b: 0.5, c: -0.5, d: 0.866025, tx: 12.5, ty: -3.25 };

  it('grava e lê a matriz de grupos e Drawing Objects (também de um grupo aninhado transformado dentro de outro): "matrix": [a, b, c, d, tx, ty], toEqual depois de ler; sem matriz a chave não aparece', () => {
    const inner = group(rect(100, '#0000ff'), [], { matrix: { a: 2, b: 0, c: 0, d: 0.5, tx: -10, ty: 4 } });
    const doc = withGroups([
      group(rect(50, '#ff0000'), [inner], { matrix: turn }),
      group(rect(300, '#ff00ff'), [], { drawingObject: true, matrix: { a: -1, b: 0, c: 0, d: 1, tx: 400, ty: 0 } }),
      group(rect(400, '#ffff00')),
    ]);
    const text = serializeDocument(doc);
    const json = JSON.parse(text).timelines[0].layers[0].keyframes[0];
    expect(json.elements[0].matrix).toEqual([0.866025, 0.5, -0.5, 0.866025, 12.5, -3.25]);
    expect(json.elements[0].elements[0].matrix).toEqual([2, 0, 0, 0.5, -10, 4]);
    expect(json.elements[1].matrix).toEqual([-1, 0, 0, 1, 400, 0]);
    expect(json.elements[2]).not.toHaveProperty('matrix');
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc).toEqual(doc);
    expect(keyOf(r.doc).elements[0]!.matrix).toEqual(turn);
    expect('matrix' in keyOf(r.doc).elements[2]!).toBe(false);
    // O formato continua o 1: um Flush anterior ignora a chave e mostra o conteúdo sem a transformação.
    expect(NFL_VERSION).toBe(7);
  });

  it('na matriz vira 0 no arquivo', () => {
    const doc = withGroups([group(rect(50, '#ff0000'), [], { matrix: { a: 1, b: -0, c: -0, d: 1, tx: -0, ty: 5 } })]);
    const json = JSON.parse(serializeDocument(doc)).timelines[0].layers[0].keyframes[0];
    expect(Object.is(json.elements[0].matrix[1], 0)).toBe(true);
    expect(serializeDocument(doc)).not.toContain('-0,');
  });

  it('arquivo sem a chave matrix abre igual (grupo sem a chave, não identidade)', () => {
    const r = parseDocument(file([{ type: 'group' }, { type: 'group', matrix: undefined }]), 'x');
    expect(r.ok && keyOf(r.doc).elements).toEqual([
      { kind: 'group', shape: { edges: [] }, elements: [] },
      { kind: 'group', shape: { edges: [] }, elements: [] },
    ]);
    expect(r.ok && keyOf(r.doc).elements.some((e) => 'matrix' in e)).toBe(false);
  });

  it('matriz quebrada (5 números, texto, Infinity) → invalid-content dizendo onde (…elements[0].matrix)', () => {
    const cases: unknown[] = [[1, 0, 0, 1, 0], [1, 0, 0, 1, 0, 0, 0], 'matriz', [1, 0, 0, 1, 0, 'x'], [1, 0, 0, 1, 0, null], {}, 7];
    for (const matrix of cases) {
      const r = parseDocument(file([{ type: 'group', matrix }]), 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('invalid-content');
        expect(r.error.message).toContain('timelines[0].layers[0].keyframes[0].elements[0].matrix must be a list of 6 numbers');
      }
    }
    // Infinity vira null no JSON; um número fora do alcance também não passa.
    const infinite = parseDocument(file([{ type: 'group', matrix: [1, 0, 0, 1, 0, 1e999] }]), 'x');
    expect(infinite.ok).toBe(false);
    const nested = parseDocument(file([{ type: 'group', elements: [{ type: 'group', matrix: [1, 2, 3] }] }]), 'x');
    expect(!nested.ok && nested.error.message).toContain('elements[0].elements[0].matrix must be a list of 6 numbers');
  });
});

describe('alça livre das pontas', () => {
  const runA: CubicRun = { cubic: [[100, 200], [100, 200], [140, 100], [200, 100]], free: { end: [260, 100] } };
  const runB: CubicRun = { cubic: [[200, 100], [260, 100], [300, 200], [300, 200]] };
  const runC: CubicRun = { cubic: [[0, 0], [0, 0], [10, 20], [20, 20]], free: { start: [-5, -5], end: [30, 20.025] } };
  const edge = (a: [number, number], c: [number, number], b: [number, number], run?: CubicRun): Edge => ({ seg: { a, c, b, line: false }, left: null, right: null, stroke: BLACK, ...(run ? { run } : {}) });
  const shape = (): Shape => ({ edges: [edge([100, 200], [120, 140], [200, 100], runA), edge([200, 100], [260, 120], [300, 200], runB), edge([0, 0], [5, 10], [20, 20], runC)] });
  const withShape = (s: Shape): Doc => setLayerShape(createDocument('t.nfl'), 0, 0, s);
  const edgesOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges;

  it('freeHandles: grava e lê a alça livre (a identidade do trecho fica); arquivo sem a chave abre sem alça; índice inválido é invalid-content', () => {
    const doc = withShape(shape());
    const text = serializeDocument(doc);
    const k = JSON.parse(text).timelines[0].layers[0].keyframes[0];
    // Só os trechos com alça livre entram, pelo índice na tabela `runs`; as chaves ausentes não são gravadas.
    expect(k.runs).toEqual([runA.cubic, runB.cubic, runC.cubic]);
    expect(k.freeHandles).toEqual([{ run: 0, end: [260, 100] }, { run: 2, start: [-5, -5], end: [30, 20.025] }]);
    const r = parseDocument(text, 't.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc).toEqual(doc);
    const edges = edgesOf(r.doc);
    expect(edges[0]!.run!.free).toEqual({ end: [260, 100] });
    expect(edges[1]!.run).not.toHaveProperty('free');
    expect(edges[2]!.run!.free).toEqual({ start: [-5, -5], end: [30, 20.025] });
    // A identidade do trecho continua uma só: duas arestas do mesmo trecho dividem o objeto lido, com a alça nele.
    const split: Shape = { edges: [edge([100, 200], [110, 150], [150, 130], runA), edge([150, 130], [170, 110], [200, 100], runA)] };
    const back = parseDocument(serializeDocument(withShape(split)), 't.nfl');
    expect(back.ok && edgesOf(back.doc)[0]!.run).toBe(back.ok && edgesOf(back.doc)[1]!.run);
    expect(back.ok && edgesOf(back.doc)[0]!.run!.free).toEqual({ end: [260, 100] });
    // Nenhuma alça livre: a chave nem aparece (um Flush mais velho abre igual) e a versão do arquivo continua a mesma.
    const plain = JSON.parse(serializeDocument(withShape({ edges: [edge([0, 0], [5, 10], [20, 20], runB)] })));
    expect(plain.timelines[0].layers[0].keyframes[0].freeHandles).toBeUndefined();
    expect(plain.version).toBe(1);
    // Arquivo das versões anteriores: sem a chave, abre sem alça livre.
    const old = parseDocument(JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ runs: [runB.cubic], edges: [{ a: [0, 0], c: [5, 5], b: [10, 10], run: 0 }] }] }] }] }), 'x');
    expect(old.ok && edgesOf(old.doc)[0]!.run).toEqual({ cubic: runB.cubic });

    // Índice fora da tabela, ponto malformado ou lista que não é lista: invalid-content com o caminho.
    const file = (extra: object) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ runs: [runB.cubic], edges: [{ a: [0, 0], c: [5, 5], b: [10, 10], run: 0 }], ...extra }] }] }] });
    const cases: [object, string][] = [
      [{ freeHandles: [{ run: 1, end: [1, 1] }] }, 'keyframes[0].freeHandles[0].run'],
      [{ freeHandles: [{ run: -1, end: [1, 1] }] }, 'keyframes[0].freeHandles[0].run'],
      [{ freeHandles: [{ end: [1, 1] }] }, 'keyframes[0].freeHandles[0].run'],
      [{ freeHandles: [{ run: 0, end: [1] }] }, 'keyframes[0].freeHandles[0].end'],
      [{ freeHandles: [{ run: 0, start: ['x', 1] }] }, 'keyframes[0].freeHandles[0].start'],
      [{ freeHandles: 'nope' }, 'keyframes[0].freeHandles'],
    ];
    for (const [extra, where] of cases) {
      const bad = parseDocument(file(extra), 'x');
      expect(bad.ok, where).toBe(false);
      if (!bad.ok) {
        expect(bad.error.code).toBe('invalid-content');
        expect(bad.error.message, where).toContain(where);
      }
    }
  });

  it('freeHandles dentro do grupo: grava e lê pela tabela do grupo', () => {
    const group: GroupElement = { kind: 'group', shape: shape(), elements: [] };
    const doc = setFrameContent(createDocument('g.nfl'), 0, 0, { shape: { edges: [] }, elements: [group] });
    const text = serializeDocument(doc);
    const g = JSON.parse(text).timelines[0].layers[0].keyframes[0].elements[0];
    expect(g.freeHandles).toEqual([{ run: 0, end: [260, 100] }, { run: 2, start: [-5, -5], end: [30, 20.025] }]);
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok && r.doc).toEqual(doc);
  });
});

describe('camadas e pastas', () => {
  /** Folder 1 (fechada, travada, em contorno) com Layer 2 (altura 200) e Folder 2 aberta; Layer 1 fora; contadores gravados ou não. */
  function layered(withCounters: boolean): Doc {
    const base = createDocument('camadas.nfl');
    const folder = (id: string, name: string, o: object = {}) => ({ ...createLayer(1), id, name, layerType: 'folder' as const, keyframes: [], ...o });
    const timeline = {
      name: 'Scene 1',
      layers: [
        folder('layer-5', 'Folder 1', { expanded: false, locked: true, outline: true, outlineColor: '#4fffff' }),
        { ...createLayer(2), id: 'layer-2', name: 'Layer 2', parentId: 'layer-5', height: 200 as const, visible: false },
        folder('layer-6', 'Folder 2', { parentId: 'layer-5' }),
        { ...createLayer(3), id: 'layer-3', name: 'Layer 3', parentId: 'layer-6', height: 300 as const },
        { ...createLayer(1), id: 'layer-1', name: 'Layer 1' },
      ],
      ...(withCounters ? { counters: { layers: 5, folders: 2, created: 7 } } : {}),
    };
    return { ...base, timelines: [timeline] };
  }

  it('camadas e pastas: tipo, pasta-mãe, aberta, altura, olho, cadeado, contorno e contadores voltam iguais', () => {
    for (const withCounters of [true, false]) {
      const doc = layered(withCounters);
      const parsed = parseDocument(serializeDocument(doc), doc.name);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.doc).toEqual(doc);
      expect(Object.hasOwn(parsed.doc.timelines[0]!, 'counters')).toBe(withCounters);
    }
    const raw = JSON.parse(serializeDocument(layered(true))).timelines[0];
    const [closedFolder, inFolder, nestedFolder, deep, plain] = raw.layers;
    // Só os valores fora do padrão levam chave; a pasta não tem `keyframes` (um Flush mais velho a abre como camada vazia).
    expect(closedFolder).toMatchObject({ type: 'folder', expanded: false, locked: true, outline: true });
    expect(closedFolder).not.toHaveProperty('parent');
    expect(closedFolder).not.toHaveProperty('keyframes');
    expect(inFolder).toMatchObject({ parent: 'layer-5', height: 200, visible: false });
    expect(inFolder).not.toHaveProperty('type');
    expect(inFolder).not.toHaveProperty('expanded');
    expect(nestedFolder).toMatchObject({ type: 'folder', parent: 'layer-5' });
    expect(nestedFolder).not.toHaveProperty('expanded');
    expect(deep.height).toBe(300);
    for (const key of ['type', 'parent', 'expanded', 'height']) expect(plain, key).not.toHaveProperty(key);
    expect(plain.keyframes).toHaveLength(1);
    expect(raw.counters).toEqual({ layers: 5, folders: 2, created: 7 });
    expect(JSON.parse(serializeDocument(layered(false))).timelines[0]).not.toHaveProperty('counters');
    // O documento novo continua sem nenhuma chave nova.
    const fresh = JSON.parse(serializeDocument(createDocument())).timelines[0];
    expect(Object.keys(fresh.layers[0]).sort()).toEqual(['id', 'keyframes', 'locked', 'name', 'outline', 'outlineColor', 'visible']);
    expect(Object.keys(fresh)).toEqual(['name', 'layers']);
  });

  it('arquivo antigo sem as chaves abre com os padrões; pasta sem keyframes; árvore inválida e id repetido são invalid-content', () => {
    const file = (layers: object[], extra: object = {}) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers, ...extra }] });
    const read = (text: string) => parseDocument(text, 'x');
    // Sem as chaves novas: camadas comuns no nível de cima, abertas, 100%, e nenhum contador.
    const old = read(file([{ name: 'A' }, { name: 'B', keyframes: [{ duration: 2 }] }]));
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    const [a, b] = old.doc.timelines[0]!.layers;
    expect(a).toMatchObject({ layerType: 'normal', parentId: null, expanded: true, height: 100 });
    expect(b).toMatchObject({ layerType: 'normal', parentId: null, expanded: true, height: 100 });
    expect(old.doc.timelines[0]).not.toHaveProperty('counters');
    // `type` "normal" explícito vale; pasta sem `keyframes` fica com a lista vazia, e com `keyframes` também (é ignorada).
    const folders = read(file([{ id: 'f', type: 'folder' }, { id: 'g', type: 'folder', keyframes: [{ duration: 3 }] }, { id: 'n', type: 'normal' }]));
    expect(folders.ok && folders.doc.timelines[0]!.layers.map((l) => [l.layerType, l.keyframes.length, l.expanded])).toEqual([['folder', 0, true], ['folder', 0, true], ['normal', 1, true]]);
    // `expanded: false` só vale numa pasta; `parent` aponta uma pasta de cima.
    const nested = read(file([{ id: 'f', type: 'folder', expanded: false }, { id: 'a', parent: 'f', expanded: false }]));
    expect(nested.ok && nested.doc.timelines[0]!.layers.map((l) => [l.parentId, l.expanded])).toEqual([[null, false], ['f', true]]);
    // Contadores: três inteiros >= 0.
    const counters = read(file([{ id: 'a' }], { counters: { layers: 3, folders: 0, created: 4 } }));
    expect(counters.ok && counters.doc.timelines[0]!.counters).toEqual({ layers: 3, folders: 0, created: 4 });

    const cases: [string, string][] = [
      [file([{ type: 'bogus' }]), 'timelines[0].layers[0].type'],
      [file([{ type: 7 }]), 'layers[0].type'],
      [file([{ height: 150 }]), 'layers[0].height'],
      [file([{ height: '100' }]), 'layers[0].height'],
      [file([{ parent: 3 }]), 'layers[0].parent'],
      [file([{ expanded: 'sim' }]), 'layers[0].expanded'],
      [file([{ id: 'a' }], { counters: { layers: 1, folders: 0 } }), 'counters.created'],
      [file([{ id: 'a' }], { counters: { layers: -1, folders: 0, created: 1 } }), 'counters.layers'],
      [file([{ id: 'a' }], { counters: { layers: 1.5, folders: 0, created: 1 } }), 'counters.layers'],
      [file([{ id: 'a' }], { counters: 'x' }), 'counters'],
      // Id repetido e árvore quebrada: o lugar da linha.
      [file([{ id: 'a' }, { id: 'a' }]), 'timelines[0].layers[1] has the same id as [0]'],
      [file([{ id: 'a', parent: 'b' }, { id: 'b', type: 'folder' }]), 'timelines[0].layers[0].parent'],
      [file([{ id: 'a' }, { id: 'b', parent: 'a' }]), 'layers[1].parent'],
      [file([{ id: 'f', type: 'folder' }, { id: 'x' }, { id: 'a', parent: 'f' }]), 'layers[2].parent'],
    ];
    for (const [text, where] of cases) {
      const r = read(text);
      expect(r.ok, where).toBe(false);
      if (!r.ok) {
        expect(r.error.code, where).toBe('invalid-content');
        expect(r.error.message, where).toContain(where);
        expect(r.error.message).toMatch(/^The document is damaged: /);
      }
    }
    // Camada sem id usa o id padrão de cada posição: nunca se repete.
    const noIds = read(file([{}, {}, { type: 'folder' }]));
    expect(noIds.ok && new Set(noIds.doc.timelines[0]!.layers.map((l) => l.id)).size).toBe(3);
  });
});

describe('quadros e keyframes no arquivo', () => {
  it('keyframes, camada sem quadros e folderSpan sobrevivem a gravar e abrir; arquivo de antes sem span abre', () => {
    const base = createDocument('quadros.nfl');
    const folder = { ...createLayer(2), id: 'f', name: 'Folder 1', layerType: 'folder' as const, keyframes: [], folderSpan: 12 };
    const bare = { ...createLayer(3), id: 'b', name: 'Layer 3', keyframes: [] as Keyframe[] };
    const old = { ...createLayer(4), id: 'o', name: 'Folder 2', layerType: 'folder' as const, keyframes: [] };
    const doc: Doc = { ...base, timelines: [{ name: 'Scene 1', layers: [folder, bare, old, createLayer(1)] }] };
    const text = serializeDocument(doc);
    const parsed = parseDocument(text, 'quadros.nfl');
    expect(parsed.ok && parsed.doc).toEqual(doc);
    const raw = JSON.parse(text).timelines[0].layers;
    expect(raw[0].span).toBe(12);
    expect(raw[1].keyframes).toEqual([]);
    expect(raw[2]).not.toHaveProperty('span');
    // A chave span só vale em pasta, inteira >= 1.
    const file = (layers: object[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers }] });
    const ignored = parseDocument(file([{ id: 'a', span: 5 }]), 'x');
    expect(ignored.ok && ignored.doc.timelines[0]!.layers[0]).not.toHaveProperty('folderSpan');
    for (const span of [0, 1.5, '3']) {
      const r = parseDocument(file([{ id: 'f', type: 'folder', span }]), 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toContain('layers[0].span');
    }
    // Sem a chave keyframes a camada continua com o keyframe vazio padrão.
    const dflt = parseDocument(file([{ id: 'a' }]), 'x');
    expect(dflt.ok && dflt.doc.timelines[0]!.layers[0]!.keyframes).toHaveLength(1);
  });
});

describe('Loop Playback no arquivo', () => {
  it('Loop Playback vai no arquivo: ligado volta ligado; arquivo sem a chave abre desligado; valor não booleano é arquivo danificado', () => {
    const doc = { ...createDocument('loop.nfl'), loopPlayback: true as const };
    const text = serializeDocument(doc);
    expect(JSON.parse(text).loopPlayback).toBe(true);
    const parsed = parseDocument(text, 'loop.nfl');
    expect(parsed.ok && parsed.doc).toEqual(doc);
    // Desligado: a chave não vai no arquivo e volta sem a chave (nunca `false` nem `undefined`).
    const plain = createDocument('plain.nfl');
    expect(JSON.parse(serializeDocument(plain))).not.toHaveProperty('loopPlayback');
    const back = parseDocument(serializeDocument(plain), 'plain.nfl');
    expect(back.ok && back.doc).toEqual(plain);
    expect(back.ok && Object.keys(back.doc)).not.toContain('loopPlayback');
    // Arquivo das versões anteriores (sem a chave) abre desligado; `false` também.
    const file = (extra: object) => JSON.stringify({ format: NFL_FORMAT, version: NFL_VERSION, timelines: [{ layers: [{ id: 'a' }] }], ...extra });
    const old = parseDocument(file({}), 'x');
    expect(old.ok && old.doc.loopPlayback).toBeUndefined();
    const off = parseDocument(file({ loopPlayback: false }), 'x');
    expect(off.ok && Object.keys(off.doc)).not.toContain('loopPlayback');
    // Valor que não é booleano: arquivo danificado, dizendo onde.
    const bad = parseDocument(file({ loopPlayback: 'sim' }), 'x');
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.code).toBe('invalid-content');
      expect(bad.error.message).toContain('loopPlayback');
    }
  });
});

describe('Play All Scenes no arquivo', () => {
  it('playAllScenes vai e volta no .nfl; ausente = desligado; documento novo sem a chave', () => {
    const doc = { ...createDocument('play.nfl'), playAllScenes: true as const };
    const text = serializeDocument(doc);
    expect(JSON.parse(text).playAllScenes).toBe(true);
    const parsed = parseDocument(text, 'play.nfl');
    expect(parsed.ok && parsed.doc).toEqual(doc);
    // Desligado (o documento novo): a chave não vai e volta sem ela (nunca `false` nem `undefined`).
    const plain = createDocument('plain.nfl');
    expect(plain.playAllScenes).toBeUndefined();
    expect(JSON.parse(serializeDocument(plain))).not.toHaveProperty('playAllScenes');
    const back = parseDocument(serializeDocument(plain), 'plain.nfl');
    expect(back.ok && Object.keys(back.doc)).not.toContain('playAllScenes');
    const file = (extra: object) => JSON.stringify({ format: NFL_FORMAT, version: NFL_VERSION, timelines: [{ layers: [{ id: 'a' }] }], ...extra });
    const old = parseDocument(file({}), 'x');
    expect(old.ok && old.doc.playAllScenes).toBeUndefined();
    const off = parseDocument(file({ playAllScenes: false }), 'x');
    expect(off.ok && Object.keys(off.doc)).not.toContain('playAllScenes');
    // Não booleano: arquivo danificado, dizendo onde.
    const bad = parseDocument(file({ playAllScenes: 'sim' }), 'x');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toContain('playAllScenes');
    // Convive com o Loop Playback.
    const both = parseDocument(file({ playAllScenes: true, loopPlayback: true }), 'x');
    expect(both.ok && [both.doc.playAllScenes, both.doc.loopPlayback]).toEqual([true, true]);
  });
});

const TWO_RECTS = [['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000']];
const twoLayerSelection = () => {
  const { doc } = buildFrameScene(TWO_RECTS);
  const sel = marqueeOnLayers(doc, 0, { left: 150, top: 50, right: 350, bottom: 280 }, null).selection!;
  return { doc, sel };
};

describe('documentForSave com várias camadas', () => {
  it('funde cada parte da seleção na própria camada e só nela', () => {
    const { doc, sel } = twoLayerSelection();
    const moved = moveStageSelection(doc, sel, 10, 0);
    const saved = documentForSaveMulti(moved.doc, moved.selection);
    expect(saved).toEqual(commitStageSelection(moved.doc, moved.selection));
    for (const layer of [0, 1]) {
      const part = partOn(moved.selection, layer, 0)!;
      expect(frameContentAt(saved, layer, 0)!.shape).toEqual(commitSelection(part.lifted));
      expect(frameContentAt(saved, layer, 0)!.shape).not.toEqual(frameContentAt(doc, layer, 0)!.shape);
    }
    expect(documentForSaveMulti(doc, null)).toBe(doc);
  });
});
describe('lastSelection', () => {
  it('lastSelection não vai para o arquivo: salvar e ler devolve o grupo sem a chave (entra com tudo)', () => {
    const grp: GroupElement = { kind: 'group', shape: rectangleShape({ left: 10, top: 10, right: 60, bottom: 60 }, RED, BLACK), elements: [], lastSelection: { fills: [], strokes: [], groups: [] } };
    const doc = setFrameContent(createDocument('g.nfl'), 0, 0, { shape: { edges: [] }, elements: [grp] });
    const text = serializeDocument(doc);
    expect(text).not.toContain('lastSelection');
    const parsed = parseDocument(text, 'g.nfl');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(frameContentAt(parsed.doc, 0, 0)!.elements[0]).not.toHaveProperty('lastSelection');
  });
});

describe('elemento travado', () => {
  const group = (shape: Shape, elements: GroupElement[] = [], extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements, ...extra });
  const rect = (l: number, color: string) => rectangleShape({ left: l, top: 10, right: l + 30, bottom: 50 }, { color }, BLACK);
  const withGroups = (elements: GroupElement[]): Doc => setFrameContent(createDocument('g.nfl'), 0, 0, { shape: rect(0, '#00ff00'), elements });
  const keyOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!;
  const file = (elements: unknown[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes: [{ elements }] }] }] });

  it('a trava vai para o arquivo: "locked": true só no travado (grupo, Drawing Object e grupo dentro de grupo), depois de drawingObject e matrix; toEqual depois de ler; sem trava a chave não aparece; arquivo sem a chave ou com false abre destravado', () => {
    const inner = group(rect(100, '#0000ff'), [], { locked: true });
    const doc = withGroups([
      group(rect(50, '#ff0000'), [inner]),
      group(rect(300, '#ff00ff'), [], { drawingObject: true, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 0 }, locked: true }),
      group(rect(400, '#ffff00'), [], { locked: true }),
      group(rect(500, '#00ffff')),
    ]);
    const text = serializeDocument(doc);
    const json = JSON.parse(text).timelines[0].layers[0].keyframes[0];
    expect(json.elements[0]).not.toHaveProperty('locked');
    expect(json.elements[0].elements[0].locked).toBe(true);
    expect(json.elements[1].locked).toBe(true);
    expect(json.elements[2].locked).toBe(true);
    expect(json.elements[3]).not.toHaveProperty('locked');
    expect(Object.keys(json.elements[1]).slice(0, 4)).toEqual(['type', 'drawingObject', 'matrix', 'locked']);
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc).toEqual(doc);
    expect(keyOf(r.doc).elements[2]!.locked).toBe(true);
    expect('locked' in keyOf(r.doc).elements[3]!).toBe(false);
    expect(NFL_VERSION).toBe(7);
    for (const g of [{ type: 'group' }, { type: 'group', locked: false }]) {
      const o = parseDocument(file([g]), 'x');
      expect(o.ok && keyOf(o.doc).elements).toEqual([{ kind: 'group', shape: { edges: [] }, elements: [] }]);
      expect(o.ok && 'locked' in keyOf(o.doc).elements[0]!).toBe(false);
    }
  });

  it('locked que não é booleano dá invalid-content com o caminho (…elements[0].locked must be true or false)', () => {
    const r = parseDocument(file([{ type: 'group', locked: 'sim' }]), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('invalid-content');
      expect(r.error.message).toContain('timelines[0].layers[0].keyframes[0].elements[0].locked must be true or false');
    }
  });
});

describe('ponto de transformação do elemento', () => {
  const rect = (l: number, t: number, r: number, b: number): Shape => rectangleShape({ left: l, top: t, right: r, bottom: b }, { color: '#ff0000' }, null);

  it('grava e lê o ponto de transformação do elemento: "pivot": [x, y] só quando existe, toEqual depois de ler; arquivo sem a chave abre sem pivot', () => {
    const withPivot: GroupElement = { kind: 'group', shape: rect(0, 0, 10, 10), elements: [{ kind: 'group', shape: rect(1, 1, 2, 2), elements: [], pivot: [1.5, 1.75] }], pivot: [120.05, 100] };
    const plain: GroupElement = { kind: 'group', shape: rect(20, 20, 30, 30), elements: [] };
    const doc = setFrameContent(createDocument('p.nfl'), 0, 0, { shape: { edges: [] }, elements: [withPivot, plain] });
    const text = serializeDocument(doc);
    const parsed = parseDocument(text, 'p.nfl');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc).toEqual(doc);
    const els = parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements;
    expect(els[0]!.pivot).toEqual([120.05, 100]);
    expect(Object.hasOwn(els[1]!, 'pivot')).toBe(false);
    const raw = JSON.parse(text).timelines[0].layers[0].keyframes[0].elements;
    expect(raw[0].pivot).toEqual([120.05, 100]);
    expect(raw[1]).not.toHaveProperty('pivot');
    expect(raw[0].elements[0].pivot).toEqual([1.5, 1.75]);
  });
});

describe('alfa de cor', () => {
  const shapeWith = (fill: string, stroke: string) =>
    mergeShapes({ edges: [] }, rectangleShape({ left: 10, top: 10, right: 50, bottom: 50 }, { color: fill }, { color: stroke, thickness: 2 }));
  const docWith = (s: Shape) => setLayerShape(createDocument('a'), 0, 0, s);
  const fills = (d: Doc) => d.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.flatMap((e) => [e.left?.color, e.right?.color, e.stroke?.color]);

  it('o alfa do preenchimento e do traço sobrevive a gravar e ler', () => {
    const doc = docWith(shapeWith('#ff000080', '#0000ff4d'));
    const r = parseDocument(serializeDocument(doc), 'a');
    expect(r.ok && r.doc).toEqual(doc);
    expect(r.ok && fills(r.doc)).toContain('#ff000080');
    expect(r.ok && fills(r.doc)).toContain('#0000ff4d');
  });

  it('arquivo antigo abre opaco; #rrggbbFF vira #rrggbb; 7 ou 9 dígitos dá invalid-content', () => {
    const doc = docWith(shapeWith('#ff0000', '#0000ff'));
    const text = serializeDocument(doc);
    const ff = text.replace(/"#ff0000"/g, '"#FF0000FF"');
    const r = parseDocument(ff, 'a');
    expect(r.ok && r.doc).toEqual(doc);
    for (const bad of ['#ff00001', '#ff0000801']) {
      const t = text.replace(/"#ff0000"/g, `"${bad}"`);
      const rr = parseDocument(t, 'a');
      expect(rr.ok).toBe(false);
      if (!rr.ok) expect(rr.error.code).toBe('invalid-content');
    }
  });
});

// ---------- Símbolos e Library ----------

describe('símbolos no arquivo', () => {
  const symbolDoc = (steps: unknown[][]) => buildSymbolScene(steps).doc;
  const oval = ['oval', [150, 100, 350, 250], '#ff0000', '#000000'];

  it('grava e lê a Library, os símbolos e as instâncias (ida e volta igual)', () => {
    const doc = symbolDoc([oval, ['all'], ['symbol', 'movie clip', 'Bola', 'center'], ['transform', 1, 1, 30]]);
    expect(doc.library).toHaveLength(1);
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && r.doc).toEqual(doc);
    const text = serializeDocument(doc);
    expect(JSON.parse(text).library[0]).toMatchObject({ name: 'Bola', type: 'movieClip' });
    // A instância grava só o símbolo, o comportamento e o que é dela: sem arestas.
    const instance = JSON.parse(text).timelines[0].layers[0].keyframes[0].elements[0];
    expect(instance).toMatchObject({ type: 'instance', behavior: 'movieClip' });
    expect(instance.edges).toBeUndefined();
    expect(instance.matrix).toHaveLength(6);
  });

  it('instância dentro de grupo e de outro símbolo; o conteúdo lido é o mesmo objeto do símbolo', () => {
    const doc = symbolDoc([oval, ['all'], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'center'], ['group']]);
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && r.doc).toEqual(doc);
    if (!r.ok) throw new Error('não abriu');
    const group = frameContentAt(r.doc, 0, 0)!.elements[0]!;
    const outer = group.elements[0]!;
    expect(outer.instance).toBeDefined();
    const outerItem = r.doc.library!.find((i) => i.name === 'Outer')!;
    expect(outer.shape).toBe(outerItem.timeline.layers[0]!.keyframes[0]!.shape);
    expect(outer.elements).toBe(outerItem.timeline.layers[0]!.keyframes[0]!.elements);
    // A instância de Inner dentro de Outer também é o conteúdo de Inner.
    const inner = outerItem.timeline.layers[0]!.keyframes[0]!.elements[0]!;
    expect(inner.shape).toBe(r.doc.library!.find((i) => i.name === 'Inner')!.timeline.layers[0]!.keyframes[0]!.shape);
  });

  it('o .nfl guarda o Color Effect de cada Style e arquivo sem a chave abre sem efeito', () => {
    const effects: unknown[][] = [
      ['cfx', 'brightness', -50],
      ['cfx', 'tint', '#ff0000', 40],
      ['cfx', 'alpha', 30],
      ['cfx', 'advanced', [80, 0, -50, 200, 100, -60, 50, 100]],
    ];
    for (const fx of effects) {
      const doc = symbolDoc([oval, ['all'], ['symbol', 'graphic', 'Bola', 'center'], fx]);
      const text = serializeDocument(doc);
      const r = parseDocument(text, doc.name);
      expect(r.ok && r.doc).toEqual(doc);
      const inst = JSON.parse(text).timelines[0].layers[0].keyframes[0].elements[0];
      expect(inst.colorEffect.style).toBe(fx[1]);
    }
    const adv = JSON.parse(serializeDocument(symbolDoc([oval, ['all'], ['symbol', 'graphic', 'Bola', 'center'], effects[3]!]))).timelines[0].layers[0].keyframes[0].elements[0];
    expect(adv.colorEffect.fields).toEqual([80, 0, -50, 200, 100, -60, 50, 100]);
    // Sem efeito: a chave não existe e a instância lida não tem a propriedade.
    const plain = symbolDoc([oval, ['all'], ['symbol', 'graphic', 'Bola', 'center']]);
    const text = serializeDocument(plain);
    expect(JSON.parse(text).timelines[0].layers[0].keyframes[0].elements[0].colorEffect).toBeUndefined();
    const r = parseDocument(text, plain.name);
    expect(r.ok && 'colorEffect' in frameContentAt(r.doc, 0, 0)!.elements[0]!.instance!).toBe(false);
  });

  it('Color Effect fora da faixa ou com tipo errado é arquivo danificado', () => {
    const doc = symbolDoc([oval, ['all'], ['symbol', 'graphic', 'Bola', 'center'], ['cfx', 'tint', '#ff0000', 40]]);
    const base = JSON.parse(serializeDocument(doc));
    const bad = (effect: unknown) => {
      const copy = JSON.parse(JSON.stringify(base));
      copy.timelines[0].layers[0].keyframes[0].elements[0].colorEffect = effect;
      return parseDocument(JSON.stringify(copy), 'x');
    };
    for (const effect of [
      { style: 'sepia' },
      { style: 'brightness', brightness: 101 },
      { style: 'brightness', brightness: 1.5 },
      { style: 'tint', color: 'red', percent: 40 },
      { style: 'tint', color: '#ff0000', percent: 101 },
      { style: 'alpha', alpha: -1 },
      { style: 'alpha', alpha: '30' },
      { style: 'advanced', fields: [1, 2, 3] },
      { style: 'advanced', fields: [80, 0, -50, 200, 100, -60, 50, 256] },
      'tint',
      null,
    ]) {
      const r = bad(effect);
      expect(r.ok, JSON.stringify(effect)).toBe(false);
    }
  });

  it('arquivo sem library abre sem símbolos', () => {
    const r = parseDocument(serializeDocument(createDocument('x')), 'x');
    expect(r.ok && 'library' in r.doc).toBe(false);
    const old = JSON.stringify({ format: NFL_FORMAT, version: NFL_VERSION, timelines: [{ name: 'Scene 1', layers: [{ name: 'Layer 1' }] }] });
    const o = parseDocument(old, 'x');
    expect(o.ok && 'library' in o.doc).toBe(false);
  });

  it('instância de símbolo que não existe é invalid-content', () => {
    const doc = symbolDoc([oval, ['all'], ['symbol', 'graphic', 'Bola', 'top left']]);
    const file = JSON.parse(serializeDocument(doc));
    file.timelines[0].layers[0].keyframes[0].elements[0].symbol = 'sumiu';
    const r = parseDocument(JSON.stringify(file), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('invalid-content');
      expect(r.error.message).toContain('must name a library symbol');
    }
    // Um símbolo que contém ele mesmo também é arquivo danificado, não um erro solto.
    const cyc = JSON.parse(serializeDocument(doc));
    cyc.library[0].timeline.layers[0].keyframes[0].elements = [{ type: 'instance', symbol: cyc.library[0].id, behavior: 'graphic' }];
    const c = parseDocument(JSON.stringify(cyc), 'x');
    expect(!c.ok && c.error.code).toBe('invalid-content');
  });

  it('F8 na edição no lugar e salvar: documentForSave leva a Library', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 300, 200], '#ff0000', '#000000'], ['all'], ['group']]);
    const scope: EditScope = { layer: 0, frame: 0, levels: [{ index: 0, createdEmpty: false }] };
    const entered = enterGroup(frameContentAt(scene.doc, 0, 0)!, [], 0, null)!;
    const doc = setFrameContent(scene.doc, 0, 0, entered.root);
    const focused = focusDocument(doc, scope);
    const inside = frameContentAt(focused, 0, 0)!;
    const all = selectAllContent(inside)!;
    const converted = convertToSymbol(focused, placeFrameSelection({ layer: 0, frame: 0 }, all), { name: 'Dentro', type: 'graphic', registration: 'tl' })!;
    // O App grava o documento de verdade: o F8 sobre o documento focado volta por unfocusDocument, que leva a Library.
    const real = unfocusDocument(doc, scope, converted.doc);
    expect(real.library).toHaveLength(1);
    const saved = documentForSave(real, converted.selection, scope);
    expect(saved.library).toHaveLength(1);
    const r = parseDocument(serializeDocument(saved), 'x');
    expect(r.ok && r.doc.library![0]!.name).toBe('Dentro');
  });
});

describe('o rótulo vai no arquivo', () => {
  const withLabels = (): Doc => {
    const doc = richDocument();
    const t = doc.timelines[0]!;
    const l = t.layers[1]!;
    const keyframes: Keyframe[] = [{ ...l.keyframes[0]!, label: { name: 'alpha', type: 'name' } }, { ...l.keyframes[1]!, label: { name: 'nota', type: 'comment' } }];
    return { ...doc, timelines: [{ ...t, layers: [t.layers[0]!, { ...l, keyframes }, t.layers[2]!] }, doc.timelines[1]!] };
  };
  const readOf = (keyframes: object[]) =>
    parseDocument(JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers: [{ keyframes }] }] }), 'x');

  it('label { name, type } só no keyframe rotulado e toEqual depois de ler', () => {
    const doc = withLabels();
    const raw = JSON.parse(serializeDocument(doc));
    expect(raw.timelines[0].layers[1].keyframes[0].label).toEqual({ name: 'alpha', type: 'name' });
    expect(raw.timelines[0].layers[0].keyframes[0]).not.toHaveProperty('label');
    const parsed = parseDocument(serializeDocument(doc), doc.name);
    expect(parsed.ok && parsed.doc).toEqual(doc);
    const anchor = { ...doc.timelines[0]!.layers[1]!.keyframes[0]!, label: { name: 'x', type: 'anchor' as const } };
    expect(JSON.parse(serializeDocument({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [doc.timelines[0]!.layers[0]!, { ...doc.timelines[0]!.layers[1]!, keyframes: [anchor] }] }] })).timelines[0].layers[1].keyframes[0].label.type).toBe('anchor');
  });

  it('arquivo sem a chave abre sem rótulo', () => {
    const r = readOf([{ duration: 2 }]);
    expect(r.ok && r.doc.timelines[0]!.layers[0]!.keyframes[0]).not.toHaveProperty('label');
  });

  it('tipo fora da lista ou nome vazio dá invalid-content com o caminho', () => {
    const type = readOf([{ label: { name: 'a', type: 'flag' } }]);
    const empty = readOf([{ label: { name: '', type: 'name' } }]);
    expect(!type.ok && type.error.code).toBe('invalid-content');
    expect(!type.ok && type.error.message).toContain('keyframes[0].label.type must be name, comment or anchor');
    expect(!empty.ok && empty.error.code).toBe('invalid-content');
    expect(!empty.ok && empty.error.message).toContain('keyframes[0].label.name must not be empty');
  });
});

// ---------- Pastas da Library ----------

describe('as pastas da Library no arquivo', () => {
  const foldered = (): Doc => {
    const base = buildSymbolScene([
      ['rect', [10, 10, 60, 60], '#ff0000', null],
      ['click', [30, 30]],
      ['symbol', 'graphic', 'Alfa', 'top left'],
      ['deselect'],
      ['rect', [100, 10, 150, 60], '#0000ff', null],
      ['click', [120, 30]],
      ['symbol', 'movie clip', 'beta', 'top left'],
    ]).doc;
    const [alfa, beta] = base.library!;
    return {
      ...base,
      library: [{ ...alfa!, folder: 'fld-2', modified: 1_800_000_000 }, { ...beta!, modified: 1_800_000_060 }],
      libraryFolders: [{ id: 'fld-1', name: 'A', expanded: true }, { id: 'fld-2', name: 'B', folder: 'fld-1' }],
    };
  };
  const damaged = (change: (file: Record<string, any>) => void) => {
    const file = JSON.parse(serializeDocument(foldered()));
    change(file);
    return parseDocument(JSON.stringify(file), 'x');
  };

  it('grava e lê pastas aninhadas, a pasta de cada símbolo, expanded e modified (ida e volta igual)', () => {
    const doc = foldered();
    const text = serializeDocument(doc);
    const r = parseDocument(text, doc.name);
    expect(r.ok && r.doc).toEqual(doc);
    const file = JSON.parse(text);
    expect(file.libraryFolders).toEqual([{ id: 'fld-1', name: 'A', expanded: true }, { id: 'fld-2', name: 'B', folder: 'fld-1' }]);
    expect(file.library[0]).toMatchObject({ folder: 'fld-2', modified: 1_800_000_000 });
    expect(file.library[1]).not.toHaveProperty('folder');
    expect(file.version).toBe(1);
    // `expanded: false` lido = fechada (chave ausente).
    file.libraryFolders[0].expanded = false;
    const closed = parseDocument(JSON.stringify(file), 'x');
    expect(closed.ok && closed.doc.libraryFolders![0]).toEqual({ id: 'fld-1', name: 'A' });
  });

  it('arquivo (sem libraryFolders) abre com tudo na raiz', () => {
    const plain = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]).doc;
    // Um arquivo não tem as chaves novas: sem pastas, sem pasta nem data nos símbolos.
    const file = JSON.parse(serializeDocument(plain));
    for (const item of file.library) delete item.modified;
    expect(file).not.toHaveProperty('libraryFolders');
    const text = JSON.stringify(file);
    const r = parseDocument(text, plain.name);
    expect(r.ok && r.doc).toEqual({ ...plain, library: plain.library!.map(({ modified: _m, ...rest }) => rest) });
    expect(r.ok && 'libraryFolders' in r.doc).toBe(false);
    expect(r.ok && r.doc.library![0]).not.toHaveProperty('folder');
    expect(r.ok && r.doc.library![0]).not.toHaveProperty('modified');
  });

  it('pasta inexistente, pasta dentro de si mesma e id repetido entre símbolo e pasta são invalid-content', () => {
    const missing = damaged((f) => (f.library[0].folder = 'fld-9'));
    expect(!missing.ok && missing.error.code).toBe('invalid-content');
    expect(!missing.ok && missing.error.message).toContain('must name a library folder');
    const folderMissing = damaged((f) => (f.libraryFolders[1].folder = 'fld-9'));
    expect(!folderMissing.ok && folderMissing.error.message).toContain('must name a library folder');
    const self = damaged((f) => (f.libraryFolders[0].folder = 'fld-1'));
    expect(!self.ok && self.error.message).toContain('must not contain itself');
    const loop = damaged((f) => (f.libraryFolders[0].folder = 'fld-2'));
    expect(!loop.ok && loop.error.message).toContain('must not contain itself');
    const sameId = damaged((f) => (f.libraryFolders[0].id = f.library[0].id));
    expect(!sameId.ok && sameId.error.code).toBe('invalid-content');
    const twice = damaged((f) => (f.libraryFolders[1].id = 'fld-1'));
    expect(!twice.ok && twice.error.code).toBe('invalid-content');
    const date = damaged((f) => (f.library[0].modified = 'ontem'));
    expect(!date.ok && date.error.code).toBe('invalid-content');
    const open = damaged((f) => (f.libraryFolders[0].expanded = 'sim'));
    expect(!open.ok && open.error.code).toBe('invalid-content');
  });

  it('Library só com pastas grava libraryFolders sem library', () => {
    const doc: Doc = { ...createDocument('x'), libraryFolders: [{ id: 'fld-1', name: 'A' }] };
    const file = JSON.parse(serializeDocument(doc));
    expect(file).not.toHaveProperty('library');
    expect(file.libraryFolders).toHaveLength(1);
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && r.doc).toEqual(doc);
  });
});

describe('gradientes no arquivo', () => {
  const grad = (kind: 'linear' | 'radial' = 'linear'): Gradient => ({
    kind,
    stops: [{ color: '#ff0000', position: 0 }, { color: '#00ff0080', position: 100 }, { color: '#0000ff', position: 255 }],
    overflow: 'reflect',
    linearRGB: true,
    matrix: gridMatrix({ a: 0.5, b: 0.25, c: -0.25, d: 0.5, tx: 100.05, ty: 60 }),
  });
  const docWith = (fill: Fill | null, stroke: Stroke | null): Doc =>
    setLayerShape(createDocument('g'), 0, 0, mergeShapes({ edges: [] }, rectangleShape({ left: 10, top: 10, right: 90, bottom: 70 }, fill, stroke)));

  it('gradiente no preenchimento e no traço sobrevive a gravar e ler (tipo, ponteiros, Overflow, Linear RGB, matriz)', () => {
    const doc = docWith(gradientFill(grad()), { ...gradientStroke(grad('radial')), thickness: 4 });
    const text = serializeDocument(doc);
    const file = JSON.parse(text);
    const edge = file.timelines[0].layers[0].keyframes[0].edges[0];
    const painted = edge.right ?? edge.left;
    expect(painted.gradient).toEqual({
      type: 'linear',
      stops: [['#ff0000', 0], ['#00ff0080', 100], ['#0000ff', 255]],
      overflow: 'reflect',
      linearRGB: true,
      matrix: [0.5, 0.25, -0.25, 0.5, 100.05, 60],
    });
    expect(edge.stroke.gradient.type).toBe('radial');
    const parsed = parseDocument(text, 'g');
    expect(parsed.ok && parsed.doc).toEqual(doc);
  });

  it('arquivo antigo abre igual; gradiente com 1 ou 16 ponteiros, posição fora de 0–255 ou fora de ordem, tipo ou Overflow desconhecido dá invalid-content', () => {
    const plain = docWith(RED, BLACK);
    expect(JSON.stringify(JSON.parse(serializeDocument(plain)))).not.toContain('gradient');
    const reread = parseDocument(serializeDocument(plain), 'g');
    expect(reread.ok && reread.doc).toEqual(plain);
    const damaged = (change: (g: Record<string, unknown>) => void) => {
      const file = JSON.parse(serializeDocument(docWith(gradientFill(grad()), null)));
      const edge = file.timelines[0].layers[0].keyframes[0].edges.find((e: { right?: unknown }) => e.right);
      change(edge.right.gradient);
      return parseDocument(JSON.stringify(file), 'g');
    };
    const code = (r: ReturnType<typeof parseDocument>) => (r.ok ? 'ok' : r.error.code);
    expect(code(damaged(() => undefined))).toBe('ok');
    expect(code(damaged((g) => (g.stops = [['#ff0000', 0]])))).toBe('invalid-content');
    expect(code(damaged((g) => (g.stops = Array.from({ length: 16 }, (_, i) => ['#ff0000', i]))))).toBe('invalid-content');
    expect(code(damaged((g) => (g.stops = [['#ff0000', -1], ['#0000ff', 5]])))).toBe('invalid-content');
    expect(code(damaged((g) => (g.stops = [['#ff0000', 0], ['#0000ff', 256]])))).toBe('invalid-content');
    expect(code(damaged((g) => (g.stops = [['#ff0000', 50], ['#0000ff', 20]])))).toBe('invalid-content');
    expect(code(damaged((g) => (g.stops = [['#ff0000', 1.5], ['#0000ff', 20]])))).toBe('invalid-content');
    expect(code(damaged((g) => (g.type = 'conic')))).toBe('invalid-content');
    expect(code(damaged((g) => (g.overflow = 'wrap')))).toBe('invalid-content');
    expect(code(damaged((g) => (g.matrix = [1, 0, 0, 1])))).toBe('invalid-content');
    expect(code(damaged((g) => (g.linearRGB = 'sim')))).toBe('invalid-content');
  });
});

describe('foco do radial e matriz mudada no arquivo', () => {
  const grad = (extra: Partial<Gradient> = {}): Gradient => ({
    kind: 'radial',
    stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }],
    overflow: 'extend',
    linearRGB: false,
    matrix: gridMatrix({ a: 0.3, b: 0.1, c: -0.1, d: 0.3, tx: 55.05, ty: 40 }),
    ...extra,
  });
  const docWith = (g: Gradient): Doc =>
    setLayerShape(createDocument('g'), 0, 0, mergeShapes({ edges: [] }, rectangleShape({ left: 10, top: 10, right: 90, bottom: 70 }, gradientFill(g), null)));
  const edgeOf = (text: string) => {
    const e = JSON.parse(text).timelines[0].layers[0].keyframes[0].edges.find((x: { right?: unknown; left?: unknown }) => x.right || x.left);
    return e.right ?? e.left;
  };

  it('a matriz mudada pela Gradient Transform e o foco sobrevivem a gravar e ler; foco 0 não vai para o arquivo', () => {
    const doc = docWith(grad({ focalPoint: -127 }));
    const text = serializeDocument(doc);
    expect(edgeOf(text).gradient.focalPoint).toBe(-127);
    const parsed = parseDocument(text, 'g');
    expect(parsed.ok && parsed.doc).toEqual(doc);
    expect(JSON.stringify(edgeOf(serializeDocument(docWith(grad()))).gradient)).not.toContain('focalPoint');
  });
  it('foco fora de −255..255 ou não inteiro dá invalid-content; arquivo sem focalPoint abre com foco 0', () => {
    const damaged = (focal: unknown) => {
      const file = JSON.parse(serializeDocument(docWith(grad())));
      // O foco vai em todos os lados com o gradiente (um lado só mudaria a identidade da pintura e deixaria o laço aberto).
      for (const e of file.timelines[0].layers[0].keyframes[0].edges as { right?: { gradient?: { focalPoint?: unknown } }; left?: { gradient?: { focalPoint?: unknown } } }[]) {
        for (const side of [e.right, e.left]) if (side?.gradient) side.gradient.focalPoint = focal;
      }
      return parseDocument(JSON.stringify(file), 'g');
    };
    const code = (r: ReturnType<typeof parseDocument>) => (r.ok ? 'ok' : r.error.code);
    expect(code(damaged(256))).toBe('invalid-content');
    expect(code(damaged(-256))).toBe('invalid-content');
    expect(code(damaged(1.5))).toBe('invalid-content');
    expect(code(damaged('x'))).toBe('invalid-content');
    expect(code(damaged(255))).toBe('ok');
    const plain = parseDocument(serializeDocument(docWith(grad())), 'g');
    expect(plain.ok && plain.doc).toEqual(docWith(grad()));
  });
});

const gradientStroke = (g: Gradient): Stroke => withStrokePaint({ color: '#000000', thickness: 1 }, gradientFill(g));

describe('símbolos com várias camadas e quadros no arquivo', () => {
  const plain = () => buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]).doc;

  it('símbolo com duas camadas, pasta, keyframes no 1 e no 5, rótulo e contadores: ida e volta igual', () => {
    const base = plain();
    const item = base.library![0]!;
    // Dentro do símbolo: Layer 2 e Folder 1 por cima (contadores sobem), F6 no quadro 5 da Layer 1 e um rótulo no 1.
    const withLayer = insertLayer(item.timeline, singleLayer(0), 'normal').timeline;
    const withFolder = insertLayer(withLayer, singleLayer(0), 'folder')!.timeline;
    const layer1 = withFolder.layers.findIndex((l) => l.name === 'Layer 1');
    const keyed = convertToKeyframes(withFolder, null, 4, layer1, false)!.timeline;
    const labeled: Timeline = {
      ...keyed,
      layers: keyed.layers.map((l, i) =>
        i === layer1 ? { ...l, keyframes: l.keyframes.map((k, j) => (j === 0 ? { ...k, label: { name: 'inicio', type: 'name' as const } } : k)) } : l,
      ),
    };
    const doc: Doc = { ...base, library: [{ ...item, timeline: labeled }] };
    const symbolTimeline = doc.library![0]!.timeline;
    expect(symbolTimeline.layers.map((l) => l.layerType)).toEqual(['folder', 'normal', 'normal']);
    expect(symbolTimeline.layers[layer1]!.keyframes.map((k) => k.start)).toEqual([0, 4]);
    expect(symbolTimeline.counters).toMatchObject({ layers: 2, folders: 1 });
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && r.doc).toEqual(doc);
  });

  it('arquivo (uma camada, sem contadores no símbolo) abre igual e grava o mesmo texto', () => {
    const doc = plain();
    const file = JSON.parse(serializeDocument(doc));
    expect(file.library[0].timeline.layers).toHaveLength(1);
    expect(file.library[0].timeline).not.toHaveProperty('counters');
    const text = JSON.stringify(file);
    const r = parseDocument(text, doc.name);
    expect(r.ok && r.doc).toEqual(doc);
    expect(r.ok && serializeDocument(r.doc)).toBe(serializeDocument(doc));
  });
});

describe('estilos de traço no arquivo', () => {
  const styled = (stroke: Stroke): Doc => {
    const doc = createDocument();
    return setLayerShape(doc, 0, 0, mergeShapes({ edges: [] }, rectangleShape({ left: 10, top: 10, right: 90, bottom: 60 }, null, stroke)));
  };
  const firstStroke = (doc: Doc) => (doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges[0]!.stroke as Stroke);

  it('o .nfl guarda padrão, parâmetros com decimais, Sharp corners, Scale e Hinting (ida e volta)', () => {
    const strokes: Stroke[] = [
      { color: '#000000', thickness: 2, pattern: { kind: 'dashed', dash: 10.5, gap: 4.25 }, sharpCorners: true, scale: 'horizontal', hinting: true },
      { color: '#000000', thickness: 1, pattern: { kind: 'dotted', space: 2.7 }, scale: 'none' },
      { color: '#000000', thickness: 0.05 },
    ];
    for (const s of strokes) {
      const doc = styled(s);
      const r = parseDocument(serializeDocument(doc), doc.name);
      expect(r.ok && r.doc).toEqual(doc);
      expect(r.ok && firstStroke(r.doc)).toEqual(s);
    }
  });

  it('Dashed com vão 0 grava e lê de volta (o original guarda Dash 2 = 0); o traço de 0 ainda é recusado', () => {
    const doc = styled({ color: '#000000', thickness: 1, pattern: { kind: 'dashed', dash: 6, gap: 0 } });
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && r.doc).toEqual(doc);
    expect(r.ok && firstStroke(r.doc).pattern).toEqual({ kind: 'dashed', dash: 6, gap: 0 });
    const file = JSON.parse(serializeDocument(doc));
    file.timelines[0].layers[0].keyframes[0].edges[0].stroke.pattern.gap = -1;
    const bad = parseDocument(JSON.stringify(file), 'x');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toMatch(/at least 0/);
  });

  it('traço sem os campos abre Solid', () => {
    const doc = styled({ color: '#000000', thickness: 1 });
    const r = parseDocument(serializeDocument(doc), doc.name);
    const s = r.ok ? firstStroke(r.doc) : null;
    expect(s).toEqual({ color: '#000000', thickness: 1 });
    expect(s).not.toHaveProperty('pattern');
  });

  it('campos inválidos são recusados; false e normal viram ausentes', () => {
    const doc = styled({ color: '#000000', thickness: 1 });
    const file = JSON.parse(serializeDocument(doc));
    const strokeOf = (f: any) => f.timelines[0].layers[0].keyframes[0].edges[0].stroke;
    const tryWith = (patch: Record<string, unknown>) => {
      const f = JSON.parse(JSON.stringify(file));
      Object.assign(strokeOf(f), patch);
      return parseDocument(JSON.stringify(f), 'x');
    };
    for (const patch of [{ pattern: { kind: 'dashed', dash: 0, gap: 3 } }, { pattern: { kind: 'dashed', dash: 3 } }, { pattern: { kind: 'dotted', space: -1 } }, { pattern: { kind: 'wavy' } }, { sharpCorners: 1 }, { scale: 'big' }, { hinting: 'x' }]) {
      const r = tryWith(patch);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toMatch(/^The document is damaged: /);
    }
    const ok = tryWith({ sharpCorners: false, scale: 'normal', hinting: false });
    expect(ok.ok && firstStroke(ok.doc)).toEqual({ color: '#000000', thickness: 1 });
  });
});

describe('o .nfl guarda Shape Tween, Ease e Blend', () => {
  const tweened = (): Doc => {
    const doc = buildSymbolScene([['rect', [10, 10, 80, 80], '#ff0000', null], ['keyframe', 20], ['oval', [100, 10, 180, 80], '#0000ff', null], ['frame', 1]]).doc;
    const t = doc.timelines[0]!;
    const keyframes = t.layers[0]!.keyframes.map((k, i): Keyframe => (i === 0 ? { ...k, tween: 'shape', ease: -40, blend: 'angular' } : k));
    return { ...doc, timelines: [{ ...t, layers: [{ ...t.layers[0]!, keyframes }] }] };
  };
  it('grava e lê o tipo, o Ease e o Blend; sem eles (documento antigo) abre sem tween, com Ease 0 e Distributive', () => {
    const doc = tweened();
    const parsed = parseDocument(serializeDocument(doc), doc.name);
    expect(parsed.ok && parsed.doc.timelines[0]!.layers[0]!.keyframes[0]).toMatchObject({ tween: 'shape', ease: -40, blend: 'angular' });
    const text = serializeDocument({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...doc.timelines[0]!.layers[0]!, keyframes: doc.timelines[0]!.layers[0]!.keyframes.map((k) => ({ ...k, tween: 'shape' as const, ease: undefined, blend: undefined })) }] }] });
    const plain = parseDocument(text, 'x');
    expect(plain.ok && plain.doc.timelines[0]!.layers[0]!.keyframes[0]).not.toHaveProperty('ease');
    expect(plain.ok && plain.doc.timelines[0]!.layers[0]!.keyframes[0]).not.toHaveProperty('blend');
    const old = parseDocument(serializeDocument(createDocument()), 'x');
    expect(old.ok && old.doc.timelines[0]!.layers[0]!.keyframes[0]!.tween).toBe('none');
  });
  it('Ease fora de −100..100 é invalid-content; Ease e Blend sem tween são descartados; o tipo desconhecido diz onde', () => {
    const base = JSON.parse(serializeDocument(tweened())) as { timelines: { layers: { keyframes: Record<string, unknown>[] }[] }[] };
    const withKey = (patch: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(base)) as typeof base;
      Object.assign(copy.timelines[0]!.layers[0]!.keyframes[0]!, patch);
      return JSON.stringify(copy);
    };
    const bad = parseDocument(withKey({ ease: 250 }), 'x');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toContain('keyframes[0].ease');
    const unknown = parseDocument(withKey({ tween: 'motion' }), 'x');
    expect(!unknown.ok && unknown.error.message).toContain('must be none, classic or shape');
    const none = parseDocument(withKey({ tween: 'none', ease: 20, blend: 'angular' }), 'x');
    expect(none.ok && none.doc.timelines[0]!.layers[0]!.keyframes[0]).not.toHaveProperty('ease');
    const classic = parseDocument(withKey({ tween: 'classic', ease: 20, blend: 'angular' }), 'x');
    expect(classic.ok && classic.doc.timelines[0]!.layers[0]!.keyframes[0]).toMatchObject({ tween: 'classic', ease: 20 });
    expect(classic.ok && classic.doc.timelines[0]!.layers[0]!.keyframes[0]).not.toHaveProperty('blend');
  });
});

describe('.nfl e o Classic Tween', () => {
  const ok = (extra: object) => JSON.stringify({ format: NFL_FORMAT, version: 1, ...extra });
  const withKey = (key: object) => ok({ timelines: [{ layers: [{ keyframes: [{ start: 0, duration: 3, ...key }, { start: 3, duration: 1 }] }] }] });
  const first = (text: string): Keyframe => {
    const r = parseDocument(text, 'x');
    if (!r.ok) throw new Error(r.error.message);
    return r.doc.timelines[0]!.layers[0]!.keyframes[0]!;
  };

  it('guarda Rotate, voltas, Scale, Sync, Snap e o Custom Ease e lê de volta igual; de fábrica não grava a chave', () => {
    const custom = { single: false, curves: { all: [[0, 0], [0.25, 0], [0.4, 0.5], [0.5, 0.5], [0.6, 0.5], [0.75, 1], [1, 1]] as const, position: [[0, 0], [0.5, 0], [0.5, 1], [1, 1]] as const } };
    const classic = { rotate: 'ccw' as const, times: 2, scale: false, sync: false, snap: false, customEase: custom };
    const doc = createDocument();
    const layer = doc.timelines[0]!.layers[0]!;
    const key = { ...layer.keyframes[0]!, duration: 5, tween: 'classic' as const, ease: 30, classic };
    const text = serializeDocument({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [key, { ...layer.keyframes[0]!, start: 5 }] }] }] });
    expect(first(text)).toEqual(key);
    const plain = { ...key, classic: undefined };
    delete (plain as { classic?: unknown }).classic;
    expect(serializeDocument({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [plain] }] }] })).not.toMatch(/"classic":/);
    expect(first(withKey({ tween: 'classic' }))).not.toHaveProperty('classic');
  });

  it('arquivo sem as opções abre de fábrica; classic sem tween classic é descartado; só o que difere de fábrica fica', () => {
    expect(first(withKey({ tween: 'classic', classic: {} }))).not.toHaveProperty('classic');
    expect(first(withKey({ tween: 'classic', classic: { rotate: 'cw', times: 3 } })).classic).toEqual({ rotate: 'cw', times: 3, scale: true, sync: true, snap: true });
    expect(first(withKey({ tween: 'none', classic: { rotate: 'cw', times: 3 } }))).not.toHaveProperty('classic');
    expect(first(withKey({ tween: 'shape', classic: { rotate: 'cw' } }))).not.toHaveProperty('classic');
  });

  it('valores inválidos são invalid-content, com o caminho', () => {
    const cases: [object, string][] = [
      [{ rotate: 'spin' }, 'classic.rotate'],
      [{ times: -1 }, 'classic.times'],
      [{ times: 1.5 }, 'classic.times'],
      [{ scale: 'sim' }, 'classic.scale'],
      [{ customEase: { single: 1, curves: {} } }, 'customEase.single'],
      [{ customEase: { single: true, curves: { all: [[0, 0], [1, 1]] } } }, 'curves.all'],
      [{ customEase: { single: true, curves: { all: [[0, 0], [0.3, 0.3], [0.6, 0.6], [0.9, 1]] } } }, 'curves.all'],
      [{ customEase: { single: true, curves: { position: [[0, 0], [0.3, 'x'], [0.6, 0.6], [1, 1]] } } }, 'curves.position[1]'],
    ];
    for (const [classic, where] of cases) {
      const r = parseDocument(withKey({ tween: 'classic', classic }), 'x');
      expect(r.ok, where).toBe(false);
      if (!r.ok) {
        expect(r.error.code, where).toBe('invalid-content');
        expect(r.error.message, where).toContain(where);
      }
    }
  });
});

describe('Looping, Tracking e Enable Simple Buttons no arquivo', () => {
  const instanceDoc = (instance: Record<string, unknown>, root: Record<string, unknown> = {}): string => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 40], '#ff0000'], ['all'], ['symbol', 'graphic', 'Symbol 1', 'top left']]);
    const parsed = JSON.parse(serializeDocument(scene.doc));
    const el = parsed.timelines[0].layers[0].keyframes[0].elements[0];
    Object.assign(el, instance);
    return JSON.stringify({ ...parsed, ...root });
  };
  const instanceOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.instance!;

  it('o .nfl guarda o Enable Simple Buttons', () => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 40], '#ff0000']]);
    const plain = serializeDocument(scene.doc);
    expect(plain).not.toContain('simpleButtons');
    const on = serializeDocument({ ...scene.doc, simpleButtons: true });
    expect(JSON.parse(on).simpleButtons).toBe(true);
    const read = parseDocument(on, 'a.nfl');
    expect(read.ok && read.doc.simpleButtons).toBe(true);
    const old = parseDocument(plain, 'a.nfl');
    expect(old.ok && 'simpleButtons' in old.doc).toBe(false);
    const bad = parseDocument(instanceDoc({}, { simpleButtons: 'sim' }), 'a.nfl');
    expect(bad.ok).toBe(false);
  });

  it('o .nfl guarda Options, First e Tracking; arquivo antigo abre Loop, First 1 e Track as Button', () => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 40], '#ff0000'], ['all'], ['symbol', 'button', 'Symbol 1', 'top left']]);
    const el = scene.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!;
    const rich = { ...scene.doc, timelines: [{ ...scene.doc.timelines[0]!, layers: [{ ...scene.doc.timelines[0]!.layers[0]!, keyframes: [{ ...scene.doc.timelines[0]!.layers[0]!.keyframes[0]!, elements: [{ ...el, instance: { ...el.instance!, loop: 'singleFrame' as const, firstFrame: 4, tracking: 'menuItem' as const } }] }] }] }] };
    const text = serializeDocument(rich);
    const instance = JSON.parse(text).timelines[0].layers[0].keyframes[0].elements[0];
    expect(instance).toMatchObject({ loop: 'singleFrame', firstFrame: 4, tracking: 'menuItem' });
    const read = parseDocument(text, 'a.nfl');
    expect(read.ok && instanceOf(read.doc)).toMatchObject({ loop: 'singleFrame', firstFrame: 4, tracking: 'menuItem' });
    // O padrão não vai para o arquivo e o arquivo antigo abre com os padrões (sem as chaves).
    const plainText = serializeDocument(scene.doc);
    expect(plainText).not.toMatch(/"loop"|"firstFrame"|"tracking"/);
    const old = parseDocument(plainText, 'a.nfl');
    expect(old.ok && instanceOf(old.doc)).toEqual({ symbolId: el.instance!.symbolId, type: 'button' });
    expect(old.ok && Object.keys(instanceOf(old.doc))).toEqual(['symbolId', 'type']);
    // Ida e volta igual.
    expect(read.ok && JSON.stringify(read.doc.timelines)).toBe(JSON.stringify(rich.timelines));
  });

  it('loop, firstFrame ou tracking inválidos são arquivo danificado', () => {
    for (const instance of [{ loop: 'loop' }, { loop: 'sempre' }, { firstFrame: -1 }, { firstFrame: 1.5 }, { firstFrame: 2147483647 }, { firstFrame: '3' }, { tracking: 'button' }, { tracking: 1 }]) {
      const read = parseDocument(instanceDoc(instance), 'a.nfl');
      expect(read.ok, JSON.stringify(instance)).toBe(false);
      if (!read.ok) expect(read.error.code).toBe('invalid-content');
    }
    // firstFrame 0 é válido (First 1) e abre sem a chave.
    const zero = parseDocument(instanceDoc({ firstFrame: 0 }), 'a.nfl');
    expect(zero.ok && 'firstFrame' in instanceOf(zero.doc)).toBe(false);
  });
});

describe('camadas Mask no arquivo', () => {
  /** Layer 3 comum, Layer 2 máscara (travada) com Layer 1 mascarada (travada) e, numa pasta, outra máscara com a sua mascarada. */
  function masked(): Doc {
    const base = createDocument('mascara.nfl');
    const layers = [
      { ...createLayer(3), id: 'layer-3', name: 'Layer 3' },
      { ...createLayer(2), id: 'layer-2', name: 'Layer 2', layerType: 'mask' as const, locked: true },
      { ...createLayer(1), id: 'layer-1', name: 'Layer 1', layerType: 'masked' as const, parentId: 'layer-2', locked: true },
      { ...createLayer(4), id: 'layer-4', name: 'Folder 1', layerType: 'folder' as const, keyframes: [] },
      { ...createLayer(5), id: 'layer-5', name: 'Layer 5', layerType: 'mask' as const, parentId: 'layer-4' },
      { ...createLayer(6), id: 'layer-6', name: 'Layer 6', layerType: 'masked' as const, parentId: 'layer-5' },
    ];
    return { ...base, timelines: [{ name: 'Scene 1', layers }] };
  }

  it('.nfl guarda o tipo e o vínculo da máscara: grava, lê e volta igual; arquivo sem máscara igual', () => {
    const doc = masked();
    const text = serializeDocument(doc);
    const parsed = parseDocument(text, doc.name);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc).toEqual(doc);
    const raw = JSON.parse(text).timelines[0].layers;
    // Só o tipo e o `parent` (o id da máscara) são chaves novas; a camada comum continua sem `type`.
    expect(raw[0]).not.toHaveProperty('type');
    expect(raw[1]).toMatchObject({ type: 'mask', locked: true });
    expect(raw[2]).toMatchObject({ type: 'masked', parent: 'layer-2', locked: true });
    expect(raw[4]).toMatchObject({ type: 'mask', parent: 'layer-4' });
    expect(raw[5]).toMatchObject({ type: 'masked', parent: 'layer-5' });
    expect(Object.keys(JSON.parse(serializeDocument(createDocument())).timelines[0].layers[0]).sort()).toEqual(['id', 'keyframes', 'locked', 'name', 'outline', 'outlineColor', 'visible']);
  });

  it('mascarada sem máscara acima é invalid-content; tipo desconhecido diz as quatro opções', () => {
    const file = (layers: object[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers }] });
    const read = (text: string) => parseDocument(text, 'x');
    const cases: [string, string][] = [
      [file([{ id: 'a', type: 'masked' }]), 'timelines[0].layers[0]'],
      [file([{ id: 'a' }, { id: 'b', type: 'masked', parent: 'a' }]), 'layers[1].parent'],
      [file([{ id: 'f', type: 'folder' }, { id: 'b', type: 'masked', parent: 'f' }]), 'layers[1]'],
      [file([{ id: 'm', type: 'mask' }, { id: 'x' }, { id: 'b', type: 'masked', parent: 'm' }]), 'layers[2].parent'],
      [file([{ id: 'm', type: 'mask' }, { id: 'a', parent: 'm' }]), 'layers[1]'],
      [file([{ id: 'm', type: 'mask' }, { id: 'f', type: 'folder', parent: 'm' }]), 'layers[1]'],
    ];
    for (const [text, where] of cases) {
      const r = read(text);
      expect(r.ok, where).toBe(false);
      if (!r.ok) {
        expect(r.error.code, where).toBe('invalid-content');
        expect(r.error.message, where).toContain(where);
      }
    }
    const bad = read(file([{ id: 'a', type: 'bogus' }]));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toContain('guide or guided');
    // Uma máscara sozinha e uma máscara com mascaradas abrem.
    expect(read(file([{ id: 'm', type: 'mask' }])).ok).toBe(true);
    expect(read(file([{ id: 'm', type: 'mask' }, { id: 'a', type: 'masked', parent: 'm' }, { id: 'b', type: 'masked', parent: 'm' }])).ok).toBe(true);
  });
});

describe('camadas Guide no arquivo', () => {
  function guided(): Doc {
    const base = createDocument('guia.nfl');
    const key = base.timelines[0]!.layers[0]!.keyframes;
    const layers = [
      { ...createLayer(3), id: 'layer-3', name: 'Guide: Layer 1', layerType: 'guide' as const },
      { ...createLayer(1), id: 'layer-1', name: 'Layer 1', layerType: 'guided' as const, parentId: 'layer-3' },
      { ...createLayer(4), id: 'layer-4', name: 'Layer 4', layerType: 'guide' as const },
    ].map((l) => ({ ...l, keyframes: key }));
    return { ...base, timelines: [{ name: 'Scene 1', layers }] };
  }

  it('.nfl guarda guia, guiada e o vínculo, e o Orient to path', () => {
    const doc = guided();
    const parsed = parseDocument(serializeDocument(doc), doc.name);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc).toEqual(doc);
    const raw = JSON.parse(serializeDocument(doc)).timelines[0].layers;
    expect(raw[0]).toMatchObject({ type: 'guide' });
    expect(raw[1]).toMatchObject({ type: 'guided', parent: 'layer-3' });
    // Orient to path: só vai para o arquivo quando ligado e volta igual.
    const layer = doc.timelines[0]!.layers[1]!;
    const key = { ...layer.keyframes[0]!, duration: 5, tween: 'classic' as const, classic: { ...FACTORY_CLASSIC, orient: true as const } };
    const withOrient = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l) => (l === layer ? { ...l, keyframes: [key] } : l)) }] };
    const text = serializeDocument(withOrient);
    expect(JSON.parse(text).timelines[0].layers[1].keyframes[0].classic).toEqual({ orient: true });
    const again = parseDocument(text, 'x');
    expect(again.ok && again.doc.timelines[0]!.layers[1]!.keyframes[0]!.classic).toEqual({ ...FACTORY_CLASSIC, orient: true });
    // Orient ausente: o arquivo antigo lê sem a chave (nunca orient: false).
    const plain = parseDocument(serializeDocument({ ...withOrient, timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l) => (l === layer ? { ...l, keyframes: [{ ...key, classic: { ...FACTORY_CLASSIC, rotate: 'cw' as const } }] } : l)) }] }), 'x');
    expect(plain.ok && plain.doc.timelines[0]!.layers[1]!.keyframes[0]!.classic).not.toHaveProperty('orient');
  });

  it('guiada sem guia acima é invalid-content', () => {
    const file = (layers: object[]) => JSON.stringify({ format: NFL_FORMAT, version: 1, timelines: [{ layers }] });
    for (const text of [
      file([{ id: 'a', type: 'guided' }]),
      file([{ id: 'a' }, { id: 'b', type: 'guided', parent: 'a' }]),
      file([{ id: 'g', type: 'guide' }, { id: 'a', parent: 'g' }]),
    ]) {
      const r = parseDocument(text, 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('invalid-content');
    }
    expect(parseDocument(file([{ id: 'g', type: 'guide' }, { id: 'a', type: 'guided', parent: 'g' }]), 'x').ok).toBe(true);
  });
});

describe('o .nfl guarda os shape hints', () => {
  const hinted = (hints: Keyframe['hints'], tween: Keyframe['tween'] = 'shape'): Doc => {
    const doc = buildSymbolScene([['rect', [10, 10, 80, 80], '#ff0000', null], ['keyframe', 20], ['oval', [100, 10, 180, 80], '#0000ff', null], ['frame', 1]]).doc;
    const t = doc.timelines[0]!;
    const keyframes = t.layers[0]!.keyframes.map((k, i): Keyframe => (i === 0 ? { ...k, tween, ...(hints ? { hints } : {}) } : k));
    return { ...doc, timelines: [{ ...t, layers: [{ ...t.layers[0]!, keyframes }] }] };
  };
  const first = (text: string) => {
    const r = parseDocument(text, 'x');
    return r.ok ? r.doc.timelines[0]!.layers[0]!.keyframes[0]! : null;
  };
  it('grava e lê os hints do keyframe de partida iguais; sem hints abre sem a chave', () => {
    const hints = [{ start: [10, 10] as [number, number], end: [140, 10] as [number, number] }, { start: [80, 80] as [number, number], end: [140, 80] as [number, number] }];
    expect(first(serializeDocument(hinted(hints)))!.hints).toEqual(hints);
    expect(first(serializeDocument(hinted(undefined)))).not.toHaveProperty('hints');
  });
  it('hints com tween ≠ shape são descartados; [] vale como ausente', () => {
    const hints = [{ start: [10, 10] as [number, number], end: [140, 10] as [number, number] }];
    const raw = JSON.parse(serializeDocument(hinted(hints))) as { timelines: { layers: { keyframes: Record<string, unknown>[] }[] }[] };
    raw.timelines[0]!.layers[0]!.keyframes[0]!.tween = 'classic';
    expect(first(JSON.stringify(raw))).not.toHaveProperty('hints');
    raw.timelines[0]!.layers[0]!.keyframes[0]!.tween = 'shape';
    raw.timelines[0]!.layers[0]!.keyframes[0]!.hints = [];
    expect(first(JSON.stringify(raw))).not.toHaveProperty('hints');
  });
  it('27 hints ou ponto inválido é invalid-content com o caminho', () => {
    const raw = JSON.parse(serializeDocument(hinted([{ start: [1, 1], end: [2, 2] }]))) as { timelines: { layers: { keyframes: Record<string, unknown>[] }[] }[] };
    const k = raw.timelines[0]!.layers[0]!.keyframes[0]!;
    k.hints = Array.from({ length: 27 }, () => ({ start: [1, 1], end: [2, 2] }));
    const many = parseDocument(JSON.stringify(raw), 'x');
    expect(!many.ok && many.error.code).toBe('invalid-content');
    k.hints = [{ start: [1, 'x'], end: [2, 2] }];
    const bad = parseDocument(JSON.stringify(raw), 'x');
    expect(!bad.ok && bad.error.code).toBe('invalid-content');
    expect(!bad.ok && bad.error.message).toContain('hints[0].start');
  });
});

describe('estilos Ragged, Stipple e Hatched no arquivo', () => {
  const styled = (stroke: Stroke): Doc => {
    const doc = createDocument();
    return setLayerShape(doc, 0, 0, mergeShapes({ edges: [] }, rectangleShape({ left: 10, top: 10, right: 90, bottom: 60 }, null, stroke)));
  };
  const firstStroke = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges[0]!.stroke as Stroke;

  it('o .nfl guarda Ragged, Stipple e Hatched com todos os parâmetros (ida e volta)', () => {
    const strokes: Stroke[] = [
      { color: '#000000', thickness: 4, pattern: { kind: 'ragged', pattern: 'random-triple-dotted', waveHeight: 'very-wavy', waveLength: 'long' }, sharpCorners: true },
      { color: '#000000', thickness: 10, pattern: { kind: 'stipple', dotSize: 'large', variation: 'random-sizes', density: 'very-sparse' } },
      { color: '#000000', thickness: 1, pattern: { kind: 'hatched', hatchThickness: 'thick', space: 'close', jiggle: 'wild', rotate: 'free', curve: 'very-curved', length: 'random' } },
    ];
    for (const s of strokes) {
      const doc = styled(s);
      const r = parseDocument(serializeDocument(doc), doc.name);
      expect(r.ok && r.doc).toEqual(doc);
      expect(r.ok && firstStroke(r.doc)).toEqual(s);
    }
  });

  it('arquivo sem os tipos novos abre como antes', () => {
    const doc = styled({ color: '#000000', thickness: 2, pattern: { kind: 'dotted', space: 3 } });
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && firstStroke(r.doc)).toEqual({ color: '#000000', thickness: 2, pattern: { kind: 'dotted', space: 3 } });
  });

  it('parâmetro desconhecido é recusado com o caminho do campo', () => {
    const doc = styled({ color: '#000000', thickness: 4, pattern: { kind: 'ragged', pattern: 'simple', waveHeight: 'wavy', waveLength: 'short' } });
    const file = JSON.parse(serializeDocument(doc));
    const pattern = file.timelines[0].layers[0].keyframes[0].edges[0].stroke.pattern;
    pattern.waveHeight = 'huge';
    const r = parseDocument(JSON.stringify(file), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain('pattern.waveHeight');
    delete pattern.waveHeight;
    expect(parseDocument(JSON.stringify(file), 'x').ok).toBe(false);
  });
});

describe('Ruler units no arquivo', () => {
  it('rulerUnits ida e volta; arquivo sem o campo abre em Pixels; valor desconhecido = danificado; Pixels não é gravado', () => {
    const base = createDocument('a');
    const plain = serializeDocument(base);
    expect(plain).not.toContain('rulerUnits');
    const px = parseDocument(plain, 'a.nfl');
    expect(px.ok && 'rulerUnits' in px.doc).toBe(false);
    for (const unit of ['inches', 'inchesDecimal', 'points', 'centimeters', 'millimeters'] as const) {
      const text = serializeDocument({ ...base, rulerUnits: unit });
      expect(JSON.parse(text).rulerUnits).toBe(unit);
      const read = parseDocument(text, 'a.nfl');
      expect(read.ok && read.doc.rulerUnits).toBe(unit);
    }
    const bad = parseDocument(JSON.stringify({ ...JSON.parse(plain), rulerUnits: 'furlongs' }), 'a.nfl');
    expect(bad.ok).toBe(false);
    // 'pixels' escrito no arquivo é aceito e vira o campo ausente.
    const explicit = parseDocument(JSON.stringify({ ...JSON.parse(plain), rulerUnits: 'pixels' }), 'a.nfl');
    expect(explicit.ok && 'rulerUnits' in explicit.doc).toBe(false);
  });

  it('width e height com decimais no twip ida e volta', () => {
    const doc = { ...createDocument('a'), width: 300.7, height: 200.25 };
    const read = parseDocument(serializeDocument(doc), 'a.nfl');
    expect(read.ok && [read.doc.width, read.doc.height]).toEqual([300.7, 200.25]);
  });
});

describe('a cor sólida lembrada do gradiente no arquivo', () => {
  const grad: Gradient = {
    kind: 'linear',
    stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }],
    overflow: 'extend',
    linearRGB: false,
    matrix: gridMatrix({ a: 0.5, b: 0, c: 0, d: 0.5, tx: 50, ty: 40 }),
  };
  const docWith = (fill: Fill): Doc => setLayerShape(createDocument('g'), 0, 0, mergeShapes({ edges: [] }, rectangleShape({ left: 10, top: 10, right: 90, bottom: 70 }, fill, null)));
  const painted = (d: Doc): Fill => {
    const e = d.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.find((x) => x.left || x.right)!;
    return (e.right ?? e.left)!;
  };

  it('solid vai e volta no .nfl; arquivo antigo sem solid; solid sem gradiente é ignorado', () => {
    const doc = docWith(gradientFill(grad, '#7b7b7b'));
    const text = serializeDocument(doc);
    const back = parseDocument(text, 'g');
    expect(back.ok && painted(back.doc).solid).toBe('#7b7b7b');
    expect(back.ok && back.doc).toEqual(doc);
    // Arquivo antigo: sem a chave, o preenchimento abre sem solid (o Info mostra "-").
    const old = docWith(gradientFill(grad));
    expect(serializeDocument(old)).not.toContain('"solid"');
    const reopened = parseDocument(serializeDocument(old), 'g');
    expect(reopened.ok && 'solid' in painted(reopened.doc)).toBe(false);
    // Cor sólida com a chave `solid` (arquivo estranho): ignorada.
    const file = JSON.parse(serializeDocument(docWith({ color: '#ff0000' })));
    const edge = file.timelines[0].layers[0].keyframes[0].edges.find((e: { left: unknown; right: unknown }) => e.left || e.right);
    (edge.right ?? edge.left).solid = '#00ff00';
    const odd = parseDocument(JSON.stringify(file), 'g');
    expect(odd.ok && 'solid' in painted(odd.doc)).toBe(false);
  });
});

describe('Preview Mode e Pasteboard no arquivo', () => {
  it('previewMode e pasteboardOff vão no arquivo; ausentes = Anti-Alias Text e ligado', () => {
    const base = createDocument();
    const plain = serializeDocument(base);
    expect(plain).not.toContain('previewMode');
    expect(plain).not.toContain('pasteboardOff');
    const both = serializeDocument({ ...base, previewMode: 'outlines', pasteboardOff: true });
    expect(JSON.parse(both).previewMode).toBe('outlines');
    expect(JSON.parse(both).pasteboardOff).toBe(true);
    const read = parseDocument(both, 'a.nfl');
    expect(read.ok && read.doc.previewMode).toBe('outlines');
    expect(read.ok && read.doc.pasteboardOff).toBe(true);
    // Arquivo de antes: Anti-Alias Text e ligado, sem as chaves no objeto.
    const old = parseDocument(plain, 'a.nfl');
    expect(old.ok && 'previewMode' in old.doc).toBe(false);
    expect(old.ok && 'pasteboardOff' in old.doc).toBe(false);
    // O padrão escrito à mão volta a sumir do objeto; valor inválido recusa o arquivo.
    const explicit = parseDocument(JSON.stringify({ ...JSON.parse(plain), previewMode: 'antiAliasText', pasteboardOff: false }), 'a.nfl');
    expect(explicit.ok && 'previewMode' in explicit.doc).toBe(false);
    expect(explicit.ok && 'pasteboardOff' in explicit.doc).toBe(false);
    expect(parseDocument(JSON.stringify({ ...JSON.parse(plain), previewMode: 'turbo' }), 'a.nfl').ok).toBe(false);
    expect(parseDocument(JSON.stringify({ ...JSON.parse(plain), pasteboardOff: 'sim' }), 'a.nfl').ok).toBe(false);
  });
});

describe('réguas, guias e valores da janela Edit Guides no arquivo', () => {
  const guideDoc = (): Doc => {
    const base = createDocument('a');
    const symbol = { id: 'sym-1', name: 'Symbol 1', symbolType: 'graphic' as const, timeline: { name: 'Symbol 1', layers: [createLayer(1)], guides: [{ direction: 'vertical' as const, at: 40 }, { direction: 'horizontal' as const, at: 40.05 }] } };
    return { ...base, timelines: [{ ...base.timelines[0]!, guides: [{ direction: 'horizontal', at: 100 }, { direction: 'horizontal', at: 100 }, { direction: 'vertical', at: -87.5 }] }], library: [symbol] };
  };

  it('rulers vai e volta pelo .nfl; desligado não é gravado; valor inválido = danificado', () => {
    const base = createDocument('a');
    const plain = serializeDocument(base);
    expect(plain).not.toContain('rulers');
    expect(parseDocument(plain, 'a.nfl').ok && 'rulers' in (parseDocument(plain, 'a.nfl') as { doc: Doc }).doc).toBe(false);
    const text = serializeDocument({ ...base, rulers: true });
    expect(JSON.parse(text).rulers).toBe(true);
    const read = parseDocument(text, 'a.nfl');
    expect(read.ok && read.doc.rulers).toBe(true);
    expect(parseDocument(JSON.stringify({ ...JSON.parse(plain), rulers: 'sim' }), 'a.nfl').ok).toBe(false);
    // `false` escrito no arquivo é aceito e vira o campo ausente.
    const off = parseDocument(JSON.stringify({ ...JSON.parse(plain), rulers: false }), 'a.nfl');
    expect(off.ok && 'rulers' in off.doc).toBe(false);
  });

  it('guias da cena e dos símbolos vão e voltam pelo .nfl (ordem, duplicadas, twip); arquivo antigo abre sem guias', () => {
    const doc = guideDoc();
    const text = serializeDocument(doc);
    const read = parseDocument(text, 'a.nfl');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.doc.timelines[0]!.guides).toEqual(doc.timelines[0]!.guides);
    expect(read.doc.library![0]!.timeline.guides).toEqual(doc.library![0]!.timeline.guides);
    const plain = parseDocument(serializeDocument(createDocument('b')), 'b.nfl');
    expect(plain.ok && 'guides' in plain.doc.timelines[0]!).toBe(false);
    expect(serializeDocument(createDocument('b'))).not.toContain('guides');
    // Guia com direção ou posição inválida = arquivo danificado.
    const raw = JSON.parse(text);
    raw.timelines[0].guides[0].direction = 'diagonal';
    expect(parseDocument(JSON.stringify(raw), 'a.nfl').ok).toBe(false);
    const raw2 = JSON.parse(text);
    raw2.timelines[0].guides[0].at = 'x';
    expect(parseDocument(JSON.stringify(raw2), 'a.nfl').ok).toBe(false);
  });

  it('guideSettings vai e volta, fábrica não é gravada; cor com alfa e canônica', () => {
    const base = createDocument('a');
    expect(serializeDocument(base)).not.toContain('guideSettings');
    const custom = { ...base, guideSettings: { color: '#ff000080', show: false, lock: true, snap: false, accuracy: 'canBeDistant' as const } };
    const read = parseDocument(serializeDocument(custom), 'a.nfl');
    expect(read.ok && read.doc.guideSettings).toEqual(custom.guideSettings);
    // Uma cor com ff no fim e maiúscula volta canônica; a fábrica escrita no arquivo vira o campo ausente.
    const raw = JSON.parse(serializeDocument(custom));
    raw.guideSettings.color = '#FF0000FF';
    const canon = parseDocument(JSON.stringify(raw), 'a.nfl');
    expect(canon.ok && canon.doc.guideSettings!.color).toBe('#ff0000');
    const factory = parseDocument(JSON.stringify({ ...JSON.parse(serializeDocument(base)), guideSettings: { color: '#58ffff', show: true, lock: false, snap: true, accuracy: 'normal' } }), 'a.nfl');
    expect(factory.ok && 'guideSettings' in factory.doc).toBe(false);
    raw.guideSettings.accuracy = 'perto';
    expect(parseDocument(JSON.stringify(raw), 'a.nfl').ok).toBe(false);
  });
});

describe('grade e Snap Align no .nfl', () => {
  it('grade e Snap Align no .nfl: fábrica não vai, valores voltam iguais, campo inválido é erro', () => {
    const base = createDocument('a');
    expect(serializeDocument(base)).not.toContain('gridSettings');
    expect(serializeDocument(base)).not.toContain('snapAlignSettings');
    const grid = { color: '#ff000080', show: true, snap: true, horizontal: 37, vertical: 12.35, accuracy: 'alwaysSnap' as const };
    const align = { stageBorder: 7, spacingH: 10, spacingV: 12, hCenter: true, vCenter: false };
    const custom = { ...base, gridSettings: grid, snapAlignSettings: align };
    const text = serializeDocument(custom);
    const read = parseDocument(text, 'a.nfl');
    expect(read.ok && read.doc.gridSettings).toEqual(grid);
    expect(read.ok && read.doc.snapAlignSettings).toEqual(align);
    expect(read.ok && read.doc).toEqual({ ...custom, name: 'a.nfl' });
    // A fábrica escrita no arquivo vira o campo ausente.
    const factory = parseDocument(
      JSON.stringify({ ...JSON.parse(serializeDocument(base)), gridSettings: { color: '#949494', show: false, snap: false, horizontal: 10, vertical: 10, accuracy: 'normal' }, snapAlignSettings: { stageBorder: 0, spacingH: 0, spacingV: 0, hCenter: false, vCenter: false } }),
      'a.nfl',
    );
    expect(factory.ok && 'gridSettings' in factory.doc).toBe(false);
    expect(factory.ok && 'snapAlignSettings' in factory.doc).toBe(false);
    // Cor canônica.
    const raw = JSON.parse(text);
    raw.gridSettings.color = '#FF0000FF';
    const canon = parseDocument(JSON.stringify(raw), 'a.nfl');
    expect(canon.ok && canon.doc.gridSettings!.color).toBe('#ff0000');
    // Campo inválido: erro com o caminho.
    const invalid = (edit: (r: any) => void): string => {
      const r = JSON.parse(text);
      edit(r);
      const out = parseDocument(JSON.stringify(r), 'a.nfl');
      return out.ok ? 'ok' : out.error.message;
    };
    expect(invalid((r) => (r.gridSettings.accuracy = 'perto'))).toContain('gridSettings.accuracy');
    expect(invalid((r) => (r.gridSettings.horizontal = 0.5))).toContain('gridSettings.horizontal');
    expect(invalid((r) => (r.gridSettings.vertical = 289))).toContain('gridSettings.vertical');
    expect(invalid((r) => (r.gridSettings.vertical = 12.333))).toContain('gridSettings.vertical');
    expect(invalid((r) => (r.gridSettings.snap = 'sim'))).toContain('gridSettings.snap');
    expect(invalid((r) => (r.snapAlignSettings.stageBorder = -1))).toContain('snapAlignSettings.stageBorder');
    expect(invalid((r) => (r.snapAlignSettings.spacingH = 1441))).toContain('snapAlignSettings.spacingH');
    expect(invalid((r) => (r.snapAlignSettings.spacingV = 2.5))).toContain('snapAlignSettings.spacingV');
    expect(invalid((r) => (r.snapAlignSettings.hCenter = 1))).toContain('snapAlignSettings.hCenter');
    expect(invalid(() => {})).toBe('ok');
  });
});

describe('cenas', () => {
  it('grava e reabre todas as cenas com nomes, ordem e nextSceneNumber; arquivo sem o campo deriva dos nomes; campo inválido é danificado', async () => {
    const { insertScene, initialTrack, nextSceneNumberOf, renameScene } = await import('./scenes');
    let doc = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000']]).doc;
    let track = initialTrack(doc, 0);
    for (let i = 1; i <= 2; i++) {
      const edit = insertScene(doc, track, i)!;
      doc = edit.doc;
      track = edit.track;
    }
    // A Scene 2 (a do meio) renomeada: o contador explícito não muda com o nome.
    const renamed = renameScene(doc, { ids: track.ids, current: 0 }, 1, 'Abertura');
    doc = (renamed as { doc: Doc }).doc;
    const parsed = parseDocument(serializeDocument(doc), doc.name);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.timelines.map((t) => t.name)).toEqual(['Scene 1', 'Abertura', 'Scene 3']);
    expect(parsed.doc.nextSceneNumber).toBe(4);
    expect(parsed.doc).toEqual(doc);
    // Sem o campo (arquivo das versões anteriores, documento novo): o contador sai dos nomes (maior N + 1, no mínimo cenas + 1).
    const text = JSON.parse(serializeDocument(doc));
    delete text.nextSceneNumber;
    const old = parseDocument(JSON.stringify(text), 'x');
    expect(old.ok && old.doc.nextSceneNumber).toBeFalsy();
    expect(old.ok && nextSceneNumberOf(old.doc)).toBe(4);
    expect(serializeDocument(createDocument())).not.toContain('nextSceneNumber');
    // Campo inválido (texto, decimal, menor que cenas + 1): arquivo danificado.
    for (const bad of ['4', 4.5, 3, 0, null]) {
      const r = parseDocument(JSON.stringify({ ...JSON.parse(serializeDocument(doc)), nextSceneNumber: bad }), 'x');
      expect(r.ok, String(bad)).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('invalid-content');
    }
  });
});

describe('swatches no .nfl', () => {
  const mine: SwatchList = {
    colors: ['#123456', '#ff000080', '#00ff00'],
    gradients: [GRADIENT_SWATCHES[0]!, { ...GRADIENT_SWATCHES[3]!, focalPoint: 100, overflow: 'reflect', linearRGB: true }],
  };

  it('swatches vai e volta no .nfl (cor com alfa, gradiente com foco); a fábrica não vai; arquivo das versões anteriores abre com a fábrica; lista inválida é erro', () => {
    const doc = setSwatches(createDocument('s'), mine);
    const text = serializeDocument(doc);
    expect(text).toContain('"swatches"');
    const back = parseDocument(text, 's');
    expect(back.ok && swatchesOf(back.doc)).toEqual(mine);
    expect(back.ok && back.doc.swatches).toEqual(mine);

    // A fábrica não vai no arquivo, nem a chave volta ao abrir.
    const plain = serializeDocument(createDocument('p'));
    expect(plain).not.toContain('swatches');
    const opened = parseDocument(plain, 'p');
    expect(opened.ok && opened.doc.swatches).toBeUndefined();
    expect(opened.ok && 'swatches' in opened.doc).toBe(false);
    expect(opened.ok && swatchesOf(opened.doc)).toBe(FACTORY_SWATCHES);

    // Uma lista igual à fábrica escrita à mão no arquivo volta como ausente (nunca a fábrica explícita).
    const nearFactory = JSON.parse(serializeDocument(setSwatches(createDocument('f'), { colors: [...FACTORY_SWATCHES.colors, '#000001'], gradients: FACTORY_SWATCHES.gradients })));
    nearFactory.swatches.colors = [...FACTORY_SWATCHES.colors];
    const same = parseDocument(JSON.stringify(nearFactory), 'f');
    expect(same.ok && 'swatches' in same.doc).toBe(false);

    const good = JSON.parse(text);
    const broken = (patch: (s: Record<string, unknown>) => void) => {
      const o = JSON.parse(JSON.stringify(good));
      patch(o.swatches);
      return parseDocument(JSON.stringify(o), 'x');
    };
    for (const [name, patch, where] of [
      ['cor fora de #rrggbb', (s: Record<string, unknown>) => (s.colors = ['vermelho']), 'swatches.colors[0]'],
      ['parte de cores vazia', (s: Record<string, unknown>) => (s.colors = []), 'swatches.colors'],
      ['parte de gradientes vazia', (s: Record<string, unknown>) => (s.gradients = []), 'swatches.gradients'],
      ['gradiente inválido', (s: Record<string, unknown>) => (s.gradients = [{ type: 'cone' }]), 'swatches.gradients[0].type'],
      ['sem a lista de cores', (s: Record<string, unknown>) => delete s.colors, 'swatches.colors'],
    ] as const) {
      const r = broken(patch);
      expect(r.ok, name).toBe(false);
      if (!r.ok) expect(r.error.message, name).toContain(where);
    }
    expect(parseDocument(JSON.stringify({ ...good, swatches: 5 }), 'x').ok).toBe(false);
  });

  it('a cor guardada é a forma canônica (sem "ff" de alfa)', () => {
    const o = JSON.parse(serializeDocument(setSwatches(createDocument('c'), { colors: ['#112233'], gradients: [GRADIENT_SWATCHES[0]!] })));
    o.swatches.colors = ['#112233FF', '#AABBCC80'];
    const r = parseDocument(JSON.stringify(o), 'c');
    expect(r.ok && r.doc.swatches?.colors).toEqual(['#112233', '#aabbcc80']);
  });
});

describe('Envelope', () => {
  it('o beforeEnvelope não vai para o .nfl (o original não o grava: env-c-reopen)', () => {
    const shape = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null);
    const before = rectangleShape({ left: 1, top: 1, right: 5, bottom: 5 }, { color: '#ff0000' }, null);
    const dobj: GroupElement = { kind: 'group', shape, elements: [], drawingObject: true, beforeEnvelope: { shape: before, elements: [] } };
    const doc = setFrameContent(createDocument('e.nfl'), 0, 0, { shape: { edges: [] }, elements: [dobj] });
    const text = serializeDocument(doc);
    expect(text).not.toContain('beforeEnvelope');
    const parsed = parseDocument(text, 'e.nfl');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const el = parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!;
    expect(Object.hasOwn(el, 'beforeEnvelope')).toBe(false);
    expect(el.drawingObject).toBe(true);
  });
});

describe('Page Setup e File Info no .nfl', () => {
  it('pageSetup e fileInfo vão e voltam no .nfl; fábrica e vazio não gravam a chave', () => {
    const page = { ...FACTORY_PAGE_SETUP, paper: 'Letter', layout: 'boxes' as const, labelFrames: true, scale: 33.29925537109375 };
    const info = { ...EMPTY_FILE_INFO, title: 'Ação "x" & <y>', keywords: ['a', 'b'], rating: 2 };
    const doc = setFileInfo(setPageSetup(createDocument('t'), page), info);
    const text = serializeDocument(doc);
    const r = parseDocument(text, 't');
    expect(r.ok && r.doc.pageSetup).toEqual(page);
    expect(r.ok && r.doc.fileInfo).toEqual(info);
    const plain = serializeDocument(createDocument('t'));
    expect(plain).not.toContain('pageSetup');
    expect(plain).not.toContain('fileInfo');
    const bad = parseDocument(text.replace('"Letter"', '"Papel X"'), 't');
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error.message).toContain('pageSetup.paper');
    const bad2 = parseDocument(text.replace('"rating": 2', '"rating": 9'), 't');
    expect(!bad2.ok && bad2.error.message).toContain('fileInfo.rating');
  });
});

// ---- texto ----

describe('texto no .nfl', () => {
  const docWith = (...elements: GroupElement[]): Doc => setFrameContent(createDocument('t'), 0, 0, { shape: { edges: [] }, elements });
  const back = (doc: Doc): Doc => {
    const r = parseDocument(serializeDocument(doc), doc.name);
    if (!r.ok) throw new Error(r.error.message);
    return r.doc;
  };

  it('campo de texto com todos os campos vai e volta igual (acessibilidade, faixas, vazio, vários trechos)', () => {
    const full = textElement(
      sampleField({
        textType: 'dynamic',
        autoExpand: false,
        orientation: 'verticalRightToLeft',
        lineType: 'multilineNoWrap',
        renderingMode: 'customThicknessSharpness',
        antiAliasThickness: -75,
        antiAliasSharpness: 150,
        selectable: true,
        renderAsHTML: true,
        border: true,
        scrollable: true,
        name: 'meuCampo',
        variableName: 'v',
        maxCharacters: 37,
        embedRanges: [1, 3, 6],
        embeddedCharacters: 'xyz',
        accessibility: { silent: true, name: 'n', description: 'd', shortcut: 'a', tabIndex: '7' },
        runs: [
          sampleRun({ characters: 'Ab\r', bold: true, fillColor: '#3366cc80', alignment: 'justify', lineSpacing: -3, letterSpacing: -2.5, indent: 1.5, characterPosition: 'subscript', url: 'http://x', target: '_blank', rotation: true }),
          sampleRun({ characters: 'çã中😀', face: 'Zyxwv', postScript: 'ZyxwvMT', fontKind: 1, size: 12.5 }),
        ],
      }),
      { matrix: { a: 0.5, b: 0.25, c: -0.25, d: 1, tx: 10.5, ty: -3 }, locked: true, pivot: [4, 5] },
    );
    const empty = textElement(sampleField({ textType: 'input', runs: [sampleRun({ characters: '' })] }));
    const doc = docWith(full, empty);
    expect(back(doc)).toEqual(doc);
    // recolor é só para desenhar: não vai para o arquivo
    const faded = textElement(sampleField({ recolor: { faded: true } }));
    expect(back(docWith(faded)).timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text).not.toHaveProperty('recolor');
  });

  it('texto inválido no .nfl é invalid-content', () => {
    const text = serializeDocument(docWith(textElement()));
    const tree = JSON.parse(text) as { timelines: { layers: { keyframes: { elements: Record<string, unknown>[] }[] }[] }[] };
    const mutate = (change: (el: Record<string, unknown>) => void) => {
      const copy = JSON.parse(text) as typeof tree;
      change(copy.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!);
      return parseDocument(JSON.stringify(copy), 'x.nfl');
    };
    const damaged = (r: ReturnType<typeof parseDocument>): string => (r.ok ? 'abriu' : r.error.code);
    expect(damaged(parseDocument(text, 'x.nfl'))).toBe('abriu');
    expect(damaged(mutate((el) => (el.textType = 'label')))).toBe('invalid-content');
    expect(damaged(mutate((el) => (el.area = [1, 2, 3])))).toBe('invalid-content');
    expect(damaged(mutate((el) => (el.runs = [])))).toBe('invalid-content');
    expect(damaged(mutate((el) => (el.embedRanges = [3, 1])))).toBe('invalid-content');
    expect(damaged(mutate((el) => delete el.autoExpand))).toBe('invalid-content');
    expect(damaged(mutate((el) => ((el.runs as Record<string, unknown>[])[0]!.alignment = 'middle')))).toBe('invalid-content');
    expect(damaged(mutate((el) => ((el.runs as Record<string, unknown>[])[0]!.fillColor = 'red')))).toBe('invalid-content');
    expect(damaged(mutate((el) => (el.accessibility = { silent: 1 })))).toBe('invalid-content');
  });

  it('.nfl: o trecho com Size 0 (o original aceita 0) vai e volta igual; negativo e texto continuam inválidos', () => {
    const zero = docWith(textElement(sampleField({ runs: [sampleRun({ size: 0 })] })));
    expect(back(zero)).toEqual(zero);
    const text = serializeDocument(zero);
    const size = (value: unknown) => {
      const copy = JSON.parse(text) as { timelines: { layers: { keyframes: { elements: { runs: Record<string, unknown>[] }[] }[] }[] }[] };
      copy.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.runs[0]!.size = value;
      return parseDocument(JSON.stringify(copy), 'x.nfl');
    };
    expect(size(0).ok).toBe(true);
    for (const bad of [-1, -0.05, '12', null]) {
      const r = size(bad);
      expect(r.ok, String(bad)).toBe(false);
      if (!r.ok) expect(r.error.message, String(bad)).toMatch(/size must be a number of at least 0/);
    }
  });
});

describe('o .nfl guarda o campo criado pela Text', () => {
  it('o campo criado pela Text (newTextField + insertAtCaret) volta igual do .nfl', () => {
    const env = fakeEnvironment();
    const attrs = { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 };
    const made = newTextField(attrs, '#123456', env, [100, 100], [200, 110]);
    const typed = insertAtCaret(made.text!, { layer: 0, frame: 0, element: 0, anchor: 0, caret: 0 }, 'AB\rBA')!;
    const element = refreshTextArea({ ...made, text: typed.field }, env, false);
    const doc = setFrameContent(createDocument('t.fla'), 0, 0, { shape: frameContentAt(createDocument('t.fla'), 0, 0)!.shape, elements: [element] });
    const r = parseDocument(serializeDocument(doc), 't.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const back = frameContentAt(r.doc, 0, 0)!.elements[0]!;
    expect(back.text).toEqual(element.text);
    expect(back.matrix).toEqual(element.matrix);
  });
});

describe('Cache as bitmap no .nfl', () => {
  const sceneOf = (type: string) => buildSymbolScene([['rect', [0, 0, 80, 60], '#3366cc', null], ['selectrect', [-10, -10, 100, 70]], ['symbol', type, 'Alvo', 'top left']]);
  const instances = (json: unknown): Record<string, unknown>[] => {
    const out: Record<string, unknown>[] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (o.type === 'instance') out.push(o);
        Object.values(o).forEach(walk);
      }
    };
    walk(json);
    return out;
  };
  const instanceOf = (text: string) => {
    const parsed = parseDocument(text, 'x');
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.instance!;
  };

  it('cacheAsBitmap vai e volta no .nfl; ausente = desligada; num Graphic é ignorada; valor inválido é arquivo danificado', () => {
    const s = sceneOf('movie clip');
    const on = applyStageCacheAsBitmap(s.doc, s.selection, true)!;
    const text = serializeDocument(on);
    expect(instances(JSON.parse(text)).some((i) => i.cacheAsBitmap === true)).toBe(true);
    expect(instanceOf(text)).toHaveProperty('cacheAsBitmap', true);
    // Desligada: a chave nem vai para o arquivo.
    const plain = serializeDocument(s.doc);
    expect(plain).not.toContain('cacheAsBitmap');
    expect(instanceOf(plain)).not.toHaveProperty('cacheAsBitmap');
    // Num Graphic a chave é ignorada, como os filtros e o Blending.
    const json = JSON.parse(text);
    instances(json).forEach((i) => (i.behavior = 'graphic'));
    expect(instanceOf(JSON.stringify(json))).toEqual({ symbolId: expect.any(String), type: 'graphic' });
    // Valor inválido: arquivo danificado.
    for (const bad of [false, 1, 'true']) {
      const damaged = JSON.parse(text);
      instances(damaged).forEach((i) => (i.cacheAsBitmap = bad));
      expect(parseDocument(JSON.stringify(damaged), 'x').ok, String(bad)).toBe(false);
    }
  });
});

describe('o .nfl guarda o que o Properties do texto muda', () => {
  const docWith = (...elements: GroupElement[]): Doc => setFrameContent(createDocument('t'), 0, 0, { shape: { edges: [] }, elements });
  const back = (doc: Doc): Doc => {
    const r = parseDocument(serializeDocument(doc), doc.name);
    if (!r.ok) throw new Error(r.error.message);
    return r.doc;
  };

  it('um campo com cada propriedade mudada (tipo, Character, Paragraph, Options, Scrollable, faixas) vai ao .nfl e volta igual', () => {
    let f = sampleField({ runs: [sampleRun({ characters: 'Hello world\rSecond', size: 20 })] });
    const changes: TextChange[] = [
      { kind: 'textType', textType: 'dynamic' }, { kind: 'size', size: 12.37 }, { kind: 'letterSpacing', value: 1.55 }, { kind: 'toggleBold' }, { kind: 'fillColor', color: '#00000080' },
      { kind: 'autoKern', on: false }, { kind: 'renderingMode', mode: 'customThicknessSharpness', thickness: 50, sharpness: -100 }, { kind: 'border', on: true }, { kind: 'renderAsHTML', on: true },
      { kind: 'alignment', alignment: 'center' }, { kind: 'indent', value: 10 }, { kind: 'leftMargin', value: 4 }, { kind: 'rightMargin', value: 6 }, { kind: 'lineSpacing', value: 5 },
      { kind: 'lineType', lineType: 'multilineNoWrap' }, { kind: 'url', url: 'http://a.b/' }, { kind: 'target', target: '_blank' }, { kind: 'variableName', name: 'myvar' },
      { kind: 'instanceName', name: 'inst1' }, { kind: 'scrollable', on: true }, { kind: 'embedding', ranges: [3, 1], characters: 'xyz' },
    ];
    for (const c of changes) f = applyTextChange(f, c, null, []);
    expect(f).toMatchObject({ textType: 'dynamic', name: 'inst1', variableName: 'myvar', scrollable: true, embedRanges: [1, 3], embeddedCharacters: 'xyz', renderingMode: 'customThicknessSharpness' });
    expect(f.runs[0]).toMatchObject({ size: 12.35, letterSpacing: 1.55, bold: true, fillColor: '#00000080' });
    const doc = docWith(textElement(f));
    expect(back(doc)).toEqual(doc);
    // Input com Max chars e Password
    let input = applyTextChange(f, { kind: 'textType', textType: 'input' }, null, []);
    input = applyTextChange(input, { kind: 'maxCharacters', value: 9 }, null, []);
    input = applyTextChange(input, { kind: 'lineType', lineType: 'password' }, null, []);
    expect(back(docWith(textElement(input)))).toEqual(docWith(textElement(input)));
  });

  it('publish.script 1 e 2 e o variableName vão ao .nfl e voltam; 3.0 é a fábrica (sem a chave)', () => {
    const field = sampleField({ textType: 'dynamic', variableName: 'myvar' });
    for (const script of [1, 2] as const) {
      const doc = setPublishSettings(docWith(textElement(field)), { ...FACTORY_PUBLISH, script });
      const out = back(doc);
      expect(out.publish?.script).toBe(script);
      expect(out.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.variableName).toBe('myvar');
    }
    expect(back(docWith(textElement(field))).publish).toBeUndefined();
  });
});

describe('filtros do campo de texto no .nfl', () => {
  const docWith = (...elements: GroupElement[]): Doc => setFrameContent(createDocument('t'), 0, 0, { shape: { edges: [] }, elements });
  it('campo com filtros grava e lê igual; sem filtro não grava a chave; filtro estragado é arquivo danificado', () => {
    const withFilters = textElement(sampleField({ filters: [defaultFilter('dropShadow'), { ...defaultFilter('blur'), enabled: false }] }));
    const doc = docWith(withFilters, textElement(sampleField()));
    const r = parseDocument(serializeDocument(doc), doc.name);
    expect(r.ok && r.doc).toEqual(doc);
    expect(serializeDocument(docWith(textElement(sampleField())))).not.toContain('"filters"');
    const broken = serializeDocument(docWith(withFilters)).replace('"dropShadow"', '"naoExiste"');
    expect(parseDocument(broken, 'x').ok).toBe(false);
  });
});

describe('item de fonte e fontes embutidas', () => {
  const item = { kind: 'font' as const, id: 'media-1', name: 'Fonte A', modified: 5, family: 'Arial', font: 'Arial-BoldMT', style: 'Bold', fauxBold: false, fauxItalic: true, bitmapText: true, size: 12 };
  const font = (family = 'Montada'): EmbeddedFont => ({ postScript: `${family}-BoldItalic`, family, style: 'Bold Italic', bytes: buildTrueType({ family }) });

  it('item de fonte vai e volta', () => {
    const doc = { ...createDocument('f.nfl'), media: [item] };
    const r = parseDocument(serializeDocument(doc), 'f.nfl');
    expect(r.ok && r.doc.media).toEqual([item]);
  });

  it('arquivo com item de fonte grava version 2; sem ele, version 1', () => {
    expect(JSON.parse(serializeDocument({ ...createDocument(), media: [item] })).version).toBe(2);
    expect(JSON.parse(serializeDocument(createDocument())).version).toBe(1);
  });

  it('item de fonte com size inválido é arquivo danificado', () => {
    const text = serializeDocument({ ...createDocument(), media: [item] });
    for (const size of [-1, 2501, 'x']) {
      const raw = JSON.parse(text);
      raw.media[0].size = size;
      const r = parseDocument(JSON.stringify(raw), 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('invalid-content');
    }
  });

  it('fonts vão com embedFonts e version 2; voltam iguais', () => {
    const doc = { ...createDocument('e.nfl'), embedFonts: true as const };
    const text = serializeDocument(doc, [font(), font('Outra')]);
    const raw = JSON.parse(text);
    expect(raw.version).toBe(2);
    expect(raw.embedFonts).toBe(true);
    expect(raw.fonts.map((f: { family: string }) => f.family)).toEqual(['Montada', 'Outra']);
    const r = parseDocument(text, 'e.nfl');
    expect(r.ok && r.doc.embedFonts).toBe(true);
    expect(r.ok && r.doc.embeddedFonts?.map((f) => [f.postScript, f.family, f.style])).toEqual([['Montada-BoldItalic', 'Montada', 'Bold Italic'], ['Outra-BoldItalic', 'Outra', 'Bold Italic']]);
    expect(r.ok && r.doc.embeddedFonts?.[0]!.bytes).toEqual(font().bytes);
  });

  it('sem texto: sem fonts e version 1 (caixa ligada, nada a embutir)', () => {
    const raw = JSON.parse(serializeDocument({ ...createDocument(), embedFonts: true }, []));
    expect(raw.version).toBe(1);
    expect(raw.embedFonts).toBe(true);
    expect('fonts' in raw).toBe(false);
  });

  it('embedFonts desligado: sem fonts mesmo com doc.embeddedFonts', () => {
    const raw = JSON.parse(serializeDocument({ ...createDocument(), embeddedFonts: [font()] }));
    expect('fonts' in raw).toBe(false);
    expect(raw.version).toBe(1);
    // O padrão do segundo argumento é o doc.embeddedFonts (Save as reaproveita o que veio no arquivo).
    expect(JSON.parse(serializeDocument({ ...createDocument(), embedFonts: true, embeddedFonts: [font()] })).fonts).toHaveLength(1);
  });

  it('base64 inválido ou bytes que não são uma fonte de uma face: arquivo danificado', () => {
    const base = JSON.parse(serializeDocument({ ...createDocument(), embedFonts: true }, [font()]));
    for (const base64 of ['***', 'AAAA', bytesToBase64(buildTrueType({ collection: 2 }))]) {
      const raw = structuredClone(base);
      raw.fonts[0].base64 = base64;
      const r = parseDocument(JSON.stringify(raw), 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toContain('fonts[0].base64');
    }
  });

  it('fonte de 12 MB vai e volta', () => {
    const big = buildTrueType({ family: 'Grande' });
    const padded = new Uint8Array(12 * 1024 * 1024);
    // Tabela extra no fim do arquivo: o diretório não a lê, mas os bytes entram no arquivo como vieram.
    padded.set(big, 0);
    const bigFont: EmbeddedFont = { postScript: 'Grande-BoldItalic', family: 'Grande', style: 'Bold Italic', bytes: padded };
    const text = serializeDocument({ ...createDocument(), embedFonts: true }, [bigFont]);
    const r = parseDocument(text, 'g.nfl');
    expect(r.ok && r.doc.embeddedFonts?.[0]!.bytes.length).toBe(12 * 1024 * 1024);
  });

  it('arquivo com fontes grava version 2 (o Flush de versão 1 avisa: newer-version; a versão 8 ainda não existe)', () => {
    const r = parseDocument(JSON.stringify({ format: NFL_FORMAT, version: 8 }), 'x');
    expect(!r.ok && r.error.code).toBe('newer-version');
  });
});

describe('.nfl que é JSON mas não passa no checkDocument', () => {
  const rect = () => setLayerShape(createDocument('r'), 0, 0, rectangleShape({ left: 10, top: 10, right: 90, bottom: 70 }, RED, BLACK));
  /** O arquivo de um retângulo, estragado por `edit` (que mexe no JSON). */
  const damaged = (edit: (file: any) => void, doc: Doc = rect()) => {
    const file = JSON.parse(serializeDocument(doc));
    edit(file);
    return parseDocument(JSON.stringify(file), 'x');
  };
  /** `text` é um trecho literal da mensagem (sem regex). */
  const expectDamaged = (r: ReturnType<typeof parseDocument>, text: string) => {
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('invalid-content');
    expect(r.error.message).toContain(text);
    expect(r.error.message.startsWith('The document is damaged: ')).toBe(true);
  };

  it('.nfl que é JSON mas não passa no checkDocument dá invalid-content com o lugar', () => {
    const r = damaged((f) => (f.timelines[0].layers[0].keyframes[0].edges[0].a = [10.0123, 10]));
    expectDamaged(r, 'timelines[0].layers[0].keyframes[0].shape.edges[0].seg.a must be on the twip grid');
  });

  it('preenchimento aberto abre no .nfl (a regra loops só vale para o .fla): o arquivo que o programa grava depois do Envelope reabre', () => {
    const r = damaged((f) => f.timelines[0].layers[0].keyframes[0].edges.pop());
    expect(r.ok, r.ok ? '' : r.error.message).toBe(true);
    // O conferidor completo ainda acusa o vão; é o leitor do .nfl que não o recusa (SAVED_DOCUMENT_RULES).
    if (r.ok) expect(checkDocument(r.doc, 1)[0]).toMatchObject({ rule: 'loops', where: 'timelines[0].layers[0].keyframes[0].shape.edges[0]' });
    // As outras regras seguem valendo no mesmo arquivo: o vão e mais um número fora da grade é recusado pela do twip.
    expectDamaged(damaged((f) => {
      const e = f.timelines[0].layers[0].keyframes[0].edges;
      e.pop();
      e[0].a = [10.0123, 10];
    }), 'must be on the twip grid');
  });

  it('ponta fora da grade de meio twip', () => {
    const r = damaged((f) => {
      const e = f.timelines[0].layers[0].keyframes[0].edges;
      e[0].a = [10.0123, 10];
      e[3].b = [10.0123, 10];
    });
    expectDamaged(r, 'timelines[0].layers[0].keyframes[0].shape.edges[0].seg.a must be on the twip grid.');
  });

  it('número hostil: 1e999 vira Infinity no JSON.parse e é recusado; palco de 0 px e fps absurdo também', () => {
    const text = serializeDocument(rect()).replace('"width": 550', '"width": 1e999');
    expect(text).toContain('1e999');
    expect(parseDocument(text, 'x').ok).toBe(false);
    expectDamaged(damaged((f) => (f.width = 0)), 'width');
    expectDamaged(damaged((f) => (f.frameRate = 100000)), 'frameRate');
    expectDamaged(damaged((f) => (f.width = 3000)), 'width must be a number from 1 to 2880.');
  });

  it('símbolo que contém a si mesmo: o lugar é o do símbolo; 101 níveis de grupo passam do teto; 5000 não travam nem estouram', () => {
    const doc = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]).doc;
    const cyc = damaged((f) => (f.library[0].timeline.layers[0].keyframes[0].elements = [{ type: 'instance', symbol: f.library[0].id, behavior: 'graphic' }]), doc);
    expectDamaged(cyc, 'library[0] must not contain a symbol that contains itself.');
    const nest = (levels: number) => {
      let g: any = { type: 'group', elements: [] };
      for (let i = 1; i < levels; i++) g = { type: 'group', elements: [g] };
      return g;
    };
    expect(damaged((f) => (f.timelines[0].layers[0].keyframes[0].elements = [nest(100)])).ok).toBe(true);
    expectDamaged(damaged((f) => (f.timelines[0].layers[0].keyframes[0].elements = [nest(101)])), 'is nested more than 100 levels deep.');
    // 5.000 níveis escritos à mão no texto (o JSON.stringify do teste estoura antes): o leitor recusa sem lançar, qualquer que seja a camada que o pega.
    const deepText = serializeDocument(rect()).replace('"elements": []', `"elements": [${'{"type":"group","elements":['.repeat(5000)}${']}'.repeat(5000)}]`);
    expect(deepText.length).toBeGreaterThan(100_000);
    expect(() => parseDocument(deepText, 'x')).not.toThrow();
    expect(parseDocument(deepText, 'x').ok).toBe(false);
  });

  it('JSON cortado no meio e arquivo que não é o formato continuam com o aviso de antes', () => {
    const text = serializeDocument(rect());
    expect(parseDocument(text.slice(0, text.length / 2), 'x')).toEqual({ ok: false, error: { code: 'invalid-json', message: 'The file is not valid JSON.' } });
    expect(parseDocument('{"a":1}', 'x')).toMatchObject({ ok: false, error: { code: 'not-document' } });
  });
});

describe('charSet do trecho no .nfl', () => {
  const docWith = (): Doc => {
    const d = createDocument('t');
    const layer = d.timelines[0]!.layers[0]!;
    const el = textElement(sampleField({ runs: [sampleRun()] }));
    return { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [el] }] }] }] };
  };
  const runOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!.elements![0]!.text!.runs[0]!;
  const edited = (value: unknown, drop = false): string => {
    const json = JSON.parse(serializeDocument(docWith()));
    const run = json.timelines[0].layers[0].keyframes[0].elements[0].runs[0];
    if (drop) delete run.charSet;
    else run.charSet = value;
    return JSON.stringify(json);
  };

  it('charSet do trecho no .nfl: ausente = 0 (o .nfl de antes abre igual e regrava o mesmo texto); 1 e 255 vão e voltam logo depois do pitchFamily; 0 explícito vira ausente; 256, -1, 1.5 e "1" são invalid-content com o caminho', () => {
    const plain = serializeDocument(docWith());
    expect(plain).not.toContain('charSet');
    const back = parseDocument(plain, 'x');
    expect(back.ok && serializeDocument(back.doc)).toBe(plain);
    for (const charSet of [1, 255]) {
      const first = parseDocument(edited(charSet), 'x');
      if (!first.ok) throw new Error('charSet válido não abre');
      const text = serializeDocument(first.doc);
      expect(text.indexOf(`"charSet": ${charSet}`)).toBeGreaterThan(text.indexOf('"pitchFamily"'));
      const r = parseDocument(text, 'x');
      expect(r.ok && runOf(r.doc).charSet).toBe(charSet);
      expect(r.ok && serializeDocument(r.doc)).toBe(text);
      expect(r.ok && checkDocument(r.doc)).toEqual([]);
    }
    const zero = parseDocument(edited(0), 'x');
    expect(zero.ok && 'charSet' in runOf(zero.doc)).toBe(false);
    const dropped = parseDocument(edited(undefined, true), 'x');
    expect(dropped.ok && 'charSet' in runOf(dropped.doc)).toBe(false);
    for (const bad of [256, -1, 1.5, '1']) {
      const r = parseDocument(edited(bad), 'x');
      expect(r.ok, String(bad)).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('invalid-content');
        expect(r.error.message).toContain('runs[0].charSet');
      }
    }
  });
});

describe('.flu', () => {
  it('o .flu de outro programa diz This is not a Flush document.', () => {
    const r = parseDocument('{"name":"x"}', 'outro.flu');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe('This is not a Flush document.');
  });
});

describe('marca do formato', () => {
  it('serializeDocument grava flush-document e parseDocument só aceita flush-document; outra marca dá not-document', () => {
    const doc = richDocument();
    const written = serializeDocument(doc);
    expect(JSON.parse(written).format).toBe('flush-document');
    const now = parseDocument(written, doc.name);
    expect(now.ok).toBe(true);
    for (const format of ['flush-recovery', 'flush', 'Flush-Document', '', 7]) {
      const r = parseDocument(JSON.stringify({ format, version: 1 }), 'x');
      expect(r.ok, String(format)).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not-document');
    }
  });
});

describe('.nfl com telas', () => {
  const read = (text: string) => {
    const r = parseDocument(text, 'scr-gen.fla');
    if (!r.ok) throw new Error(r.error.message);
    return r.doc;
  };
  it('.nfl com telas grava e reabre igual (hierarquia, conteúdo, parâmetros, tela atual)', () => {
    const base = screensDocument(4);
    const withData = {
      ...base,
      screens: {
        ...base.screens!,
        screens: base.screens!.screens.map((s, i) => (i === 1 ? { ...s, componentXml: "<component a='1'/>", script: 'on (release) {}', instanceName: 'x1' } : s)),
      },
    };
    const doc = read(serializeDocument(withData));
    expect({ ...doc, name: withData.name }).toEqual(withData);
    expect(currentScreen(doc)?.name).toBe('slide2a');
    expect(doc.screens!.screens[1]!.params).toHaveLength(5);
  });
  it('versão 3 só com telas', () => {
    expect(NFL_VERSION).toBe(7);
    expect(JSON.parse(serializeDocument(screensDocument(1))).version).toBe(3);
    expect(JSON.parse(serializeDocument(createDocument('x'))).version).toBe(1);
  });
  it('.nfl hostil (ciclo, 10 000 níveis, tela que falta) recusado pelo checkDocument, sem exceção', () => {
    const json = JSON.parse(serializeDocument(screensDocument(1)));
    const cycle = structuredClone(json);
    cycle.screens.screens[1].parent = 'screen-3';
    expect(parseDocument(JSON.stringify(cycle), 'x')).toMatchObject({ ok: false, error: { code: 'invalid-content' } });
    const missing = structuredClone(json);
    missing.screens.screens[2].parent = 'screen-77';
    const r = parseDocument(JSON.stringify(missing), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/screens\.screens\[2\]\.parent/);
    const deep = structuredClone(json);
    const one = deep.screens.screens[1];
    deep.screens.screens = [deep.screens.screens[0], ...Array.from({ length: 10_000 }, (_, i) => ({ ...one, id: `s-${i}`, name: `n${i}`, parent: i === 0 ? 'screen-1' : `s-${i - 1}` }))];
    expect(parseDocument(JSON.stringify(deep), 'x')).toMatchObject({ ok: false });
    const garbage = structuredClone(json);
    garbage.screens.screens = 7;
    expect(parseDocument(JSON.stringify(garbage), 'x')).toMatchObject({ ok: false, error: { code: 'invalid-content' } });
  });
  it('um Flush de versão 2 recusa o arquivo de telas como versão mais nova', () => {
    const json = JSON.parse(serializeDocument(screensDocument(1)));
    json.version = 8;
    expect(parseDocument(JSON.stringify(json), 'x')).toMatchObject({ ok: false, error: { code: 'newer-version' } });
  });
});

describe('.nfl com vídeo embutido', () => {
  const stream = syntheticVideoStream(160, 120, 5, 4);
  const item = videoItem('media-1', 'spark.flv', stream, { folder: 'f1', sourcePath: 'C:/x/spark.flv', modified: 7 });
  const base = videoDoc([item], [videoAt(item, { a: 1, b: 0, c: 0, d: 1, tx: 12, ty: 8 }, 'vid')]);
  const withFolder: Doc = { ...base, libraryFolders: [{ id: 'folder-1', name: 'Videos' }], media: [{ ...item, folder: 'folder-1' }] };

  it('documento com vídeo: grava e reabre igual, com os bytes da stream, e grava a versão 6', () => {
    const text = serializeDocument(withFolder);
    const json = JSON.parse(text);
    expect(json.version).toBe(6);
    expect(json.media[0]).toMatchObject({ kind: 'video', id: 'media-1', name: 'spark.flv', folder: 'folder-1' });
    expect(json.timelines[0].layers[0].keyframes[0].elements[0]).toMatchObject({ type: 'video', media: 'media-1', width: 160, height: 120, name: 'vid' });
    const r = parseDocument(text, 'v.nfl');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const got = r.doc.media![0]!;
    expect(got.kind === 'video' && Array.from(got.stream)).toEqual(Array.from(stream));
    expect({ ...r.doc, name: withFolder.name }).toEqual(withFolder);
    // Regravar dá o mesmo texto.
    expect(serializeDocument(r.doc)).toBe(text);
  });

  it('documento sem vídeo continua na versão de antes', () => {
    expect(JSON.parse(serializeDocument(createDocument('x'))).version).toBe(1);
  });

  it('um Flush de versão 5 recusa o arquivo com vídeo em vez de perdê-lo', () => {
    const r = parseDocument(serializeDocument(withFolder).replace('"version": 6', '"version": 8'), 'x');
    expect(!r.ok && r.error.code).toBe('newer-version');
  });

  it('instância que cita item que não é vídeo é arquivo danificado e o sem nome grava sem a chave', () => {
    const json = JSON.parse(serializeDocument(withFolder));
    json.timelines[0].layers[0].keyframes[0].elements[0].media = 'media-9';
    expect(parseDocument(JSON.stringify(json), 'x')).toMatchObject({ ok: false, error: { code: 'invalid-content' } });
    const noName = videoDoc([item], [videoAt(item)]);
    const out = JSON.parse(serializeDocument(noName));
    expect('name' in out.timelines[0].layers[0].keyframes[0].elements[0]).toBe(false);
  });
});

describe('Mute Sounds no arquivo', () => {
  it('o .nfl guarda o Mute Sounds só ligado', () => {
    const doc = createDocument('mute.nfl');
    expect(serializeDocument(doc)).not.toContain('soundsMuted');
    const back = parseDocument(serializeDocument({ ...doc, soundsMuted: true }), 'mute.nfl');
    expect(back.ok && back.doc.soundsMuted).toBe(true);
  });
});

describe('Hide Screen no .nfl', () => {
  it('tela sem o campo hidden abre com a marca do tipo', () => {
    const json = JSON.parse(serializeDocument(screensDocument(1)));
    expect(json.screens.screens.some((s: object) => 'hidden' in s)).toBe(false);
    // O valor igual ao de nascença não fica no documento.
    json.screens.screens[1].hidden = true;
    json.screens.screens[2].hidden = false;
    const r = parseDocument(JSON.stringify(json), 'x.nfl');
    if (!r.ok) throw new Error(r.error.message);
    expect(r.doc.screens!.screens.slice(0, 3).map((s) => s.hidden)).toEqual([undefined, undefined, false]);
    expect('hidden' in r.doc.screens!.screens[1]!).toBe(false);
  });
});
