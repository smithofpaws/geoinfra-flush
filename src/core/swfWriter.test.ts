import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, createLayer, type Doc, type FrameElement, type Keyframe, type Layer, type SoundItem } from './document';
import { resolveInstances } from './symbol';
import { defaultFilter } from './filters';
import { FACTORY_PUBLISH, type PublishSettings } from './publish';
import { emptyShape, lineShape, rectangleShape } from './shape';
import { tweenSceneOf } from './shapeTweenScenario';
import { buildSymbolScene } from './symbolScenario';
import { translation } from './affine';
import { readSwf, type ReadEditText, type ReadFont, type ReadText, type SwfFile } from './swfRead';
import type { SwfFontDef } from './swfMovie';
import type { TextField } from './text/field';
import { fakeEnvironment, fakeFont, sampleField, sampleRun, textElement } from './text/fixtures';
import { assembleSwf, encodeSwf, swfParts, swfPartsSteps } from './swfWriter';
import { buildSwfMovie } from './swfMovie';
import { setFileInfo, EMPTY_FILE_INFO } from './fileInfo';
import { SWF_XMP } from './swfWriter';

const inflate = (d: Uint8Array): Uint8Array => new Uint8Array(inflateSync(d));
const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d));
const roundTrip = (doc: Doc, s: PublishSettings = FACTORY_PUBLISH): SwfFile => readSwf(encodeSwf(doc, s, deflate), inflate);
const instanceScene = (type: string): Doc => buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', type, '', 'top left'], ['deselect']]).doc;
const kinds = (f: SwfFile): string[] => [...f.definitions.values()].map((d) => d.kind);

describe('ida e volta writer → readSwf', () => {
  it('sprite e botão: definições, quadros e a lista de exibição', () => {
    const mc = roundTrip(instanceScene('movieClip'));
    expect(kinds(mc)).toEqual(['shape', 'sprite']);
    expect(mc.frames).toHaveLength(1);
    expect(mc.frames[0]!.display).toHaveLength(1);
    const bt = roundTrip(instanceScene('button'));
    const button = [...bt.definitions.values()].find((d) => d.kind === 'button');
    expect(button && button.kind === 'button' && button.records[0]!.states).toEqual(['up', 'over', 'down', 'hit']);
  });

  it('Shape Tween: morph com ratio nos quadros, a chegada como forma; Player 7 grava DefineMorphShape', () => {
    const doc = tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', null]], b: [['oval', [100, 10, 160, 60], '#0000ff', null]], ease: -50 }, 30);
    const swf = roundTrip(doc);
    expect(swf.frames).toHaveLength(30);
    expect(swf.frames[1]!.display[0]!.ratio).toBe(1169);
    expect(swf.tags).toContain('DefineMorphShape2');
    expect(roundTrip(doc, { ...FACTORY_PUBLISH, player: 7 }).tags).toContain('DefineMorphShape');
    // O morph guarda as mesmas arestas dos dois lados.
    const morph = [...swf.definitions.values()].find((d) => d.kind === 'morph');
    expect(morph && morph.kind === 'morph' && morph.startRecords.filter((r) => r[0] === 'L' || r[0] === 'Q').length).toBe(morph && morph.kind === 'morph' ? morph.endRecords.filter((r) => r[0] === 'L' || r[0] === 'Q').length : -1);
  });

  // O player 10 do original recusa o filme inteiro nestes dois casos (swf-check); o teste guarda o jeito que ele aceita, que é o do original.
  it('morph: o preenchimento vai no FillStyle0, nunca no FillStyle1 (o player do original recusa o filme)', () => {
    const doc = tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', '#000000', 2]], b: [['oval', [100, 10, 160, 60], '#0000ff', '#000000', 2]], ease: 0 }, 10);
    const morph = [...roundTrip(doc).definitions.values()].find((d) => d.kind === 'morph');
    expect(morph && morph.kind === 'morph' && morph.startRecords.some((r) => r[0] === 'F0' && r[1] === 1)).toBe(true);
    expect(morph && morph.kind === 'morph' && morph.startRecords.some((r) => r[0] === 'F1' && r[1] !== 0)).toBe(false);
  });

  it('forma com vários grupos de estilos: o registro da tabela nova volta ao (0, 0) e zera os três estilos antes (o player do original recusa os índices novos no mesmo registro)', () => {
    const doc = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000', 1], ['layer'], ['rect', [100, 10, 160, 60], '#00ff00', null]]).doc;
    const swf = roundTrip(doc);
    const shape = [...swf.definitions.values()].find((d) => d.kind === 'shape');
    const records = shape && shape.kind === 'shape' ? shape.records : [];
    const at = records.findIndex((r) => r[0] === 'styles');
    expect(at).toBeGreaterThan(3);
    expect(records.slice(at - 4, at + 1)).toEqual([['M', 0, 0], ['F0', 0], ['F1', 0], ['S', 0], ['styles', 1]]);
  });

  it('operações por quadro: o sprite é posto uma vez; a forma que muda de lugar só anda', () => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', 'movieClip', '', 'top left'], ['deselect'], ['insertKeyframe', 10]]).doc;
    const layer = scene.timelines[0]!.layers[0]!;
    const [k0, k1] = layer.keyframes as [Keyframe, Keyframe];
    k0.tween = 'classic';
    k1.elements = k1.elements.map((e) => ({ ...e, matrix: { ...e.matrix!, tx: e.matrix!.tx + 90 } }));
    const swf = roundTrip(scene);
    const ops = swf.frames.slice(0, 10).map((f) => f.ops.map((o) => `${o.op}${o.move ? ':move' : ''}${o.character !== undefined ? ':char' : ''}`));
    expect(ops[0]).toEqual(['place:char']);
    for (const frame of ops.slice(1)) expect(frame).toEqual(['place:move']);
  });

  it('filtros, Blending e Color Effect na instância (Player 10); Player 7 não os grava', () => {
    const doc = instanceScene('movieClip');
    const key = doc.timelines[0]!.layers[0]!.keyframes[0]!;
    key.elements = key.elements.map((e) => ({ ...e, instance: { ...e.instance!, filters: [defaultFilter('dropShadow'), defaultFilter('adjustColor')], blendMode: 'multiply' as const, colorEffect: { style: 'alpha' as const, alpha: 40 } } }));
    const item = roundTrip(doc).frames[0]!.display[0]!;
    expect(item.filters!.map((f) => f.type)).toEqual(['dropShadow', 'colorMatrix']);
    expect(item.blendMode).toBe('multiply');
    expect(item.colorTransform).toEqual({ mult: [256, 256, 256, 102] });
    const old = roundTrip(doc, { ...FACTORY_PUBLISH, player: 7 }).frames[0]!.display[0]!;
    expect(old.filters).toBeUndefined();
    expect(old.blendMode).toBeUndefined();
  });

  it('traço: Hairline = 1 twip, pontas, cantos com limite, Scale None e Hinting vão como opções do traço', () => {
    const stroke = { color: '#000000', thickness: 0.05, cap: 'square' as const, join: 'miter' as const, miterLimit: 4, scale: 'none' as const, hinting: true as const };
    const layer: Layer = { ...createLayer(1), keyframes: [{ ...blankKeyframe(0, 1), shape: rectangleShape({ left: 0, top: 0, right: 20, bottom: 20 }, null, stroke) }] };
    const doc = { ...createDocument('t'), timelines: [{ ...createDocument('t').timelines[0]!, layers: [layer] }] };
    const swf = roundTrip(doc);
    const shape = [...swf.definitions.values()][0]!;
    expect(shape.kind === 'shape' && shape.lineStyles[0]).toMatchObject({ width: 1, startCap: 'square', endCap: 'square', join: 'miter', miter: 4, noHScale: true, noVScale: true, pixelHinting: true, color: '#000000' });
  });

  it('rótulos viram FrameLabel e entram na tag de cenas com AS3', () => {
    const doc = { ...createDocument('t') };
    const layer: Layer = { ...createLayer(1), keyframes: [{ ...blankKeyframe(0, 2), shape: rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null), label: { name: 'intro', type: 'name' } }] };
    doc.timelines = [{ ...doc.timelines[0]!, layers: [layer] }];
    const swf = roundTrip(doc);
    expect(swf.labels).toEqual([{ frame: 1, name: 'intro', anchor: false }]);
    expect(swf.scenes).toEqual([{ offset: 0, name: 'Scene 1' }]);
  });
});

describe('arquivo', () => {
  it('encodeSwf e buildSwfMovie não mudam o documento e dão os mesmos bytes duas vezes', () => {
    const doc = instanceScene('movieClip');
    const before = structuredClone(doc);
    const a = encodeSwf(doc, FACTORY_PUBLISH, deflate);
    const b = encodeSwf(doc, FACTORY_PUBLISH, deflate);
    expect(doc).toEqual(before);
    expect(a).toEqual(b);
  });

  it('FWS: FileLength é o tamanho do arquivo; CWS: o tamanho sem compressão; assembleSwf exige o corpo comprimido', () => {
    const doc = instanceScene('graphic');
    const movie = buildSwfMovie(doc, { includeHiddenLayers: true, player: 10 });
    const fws = encodeSwf(doc, { ...FACTORY_PUBLISH, compress: false }, deflate);
    expect(new DataView(fws.buffer, fws.byteOffset).getUint32(4, true)).toBe(fws.length);
    const parts = swfParts(movie, FACTORY_PUBLISH);
    expect(new DataView(parts.header.buffer).getUint32(4, true)).toBe(8 + parts.body.length);
    expect(() => assembleSwf(parts, null)).toThrow();
    const cws = assembleSwf(parts, deflate(parts.body));
    expect(String.fromCharCode(cws[0]!, cws[1]!, cws[2]!)).toBe('CWS');
  });

  it('XMP próprio: sem o nome do programa do original nem datas', () => {
    const swf = roundTrip(createDocument('t'));
    expect(swf.metadata).toContain('application/x-shockwave-flash');
    expect(swf.metadata).not.toMatch(/xmp|Date/i);
  });
});

describe('fps no cabeçalho', () => {
  it('fps em 8.8 truncado: 0.01 → 2, 12.34 → 3159, 120 → 30720', () => {
    const header = (fps: number): number => {
      const bytes = encodeSwf({ ...createDocument(), frameRate: fps }, FACTORY_PUBLISH, deflate);
      return readSwf(bytes, inflate).frameRate * 256;
    };
    expect(header(0.01)).toBe(2);
    expect(header(12.34)).toBe(3159);
    expect(header(120)).toBe(30720);
    expect(header(24)).toBe(6144);
    expect(header(29.97)).toBe(7672);
  });
});

describe('várias cenas no arquivo', () => {
  /** Duas cenas com o mesmo Movie Clip na mesma camada e no mesmo lugar: a 1ª com 3 quadros, a 2ª com 2. */
  function twoScenesWithClip(): Doc {
    const one = instanceScene('movieClip');
    const t = one.timelines[0]!;
    const stretch = (n: number, name: string) => ({ ...t, name, layers: t.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k, i) => (i === 0 ? { ...k, duration: n } : k)) })) });
    return { ...one, timelines: [stretch(3, 'Scene 1'), stretch(2, 'Scene 2')] };
  }

  it('DefineSceneAndFrameLabelData com todas as cenas', () => {
    const swf = roundTrip(twoScenesWithClip());
    expect(swf.frames).toHaveLength(5);
    expect(swf.scenes).toEqual([{ offset: 0, name: 'Scene 1' }, { offset: 3, name: 'Scene 2' }]);
  });

  it('sprite que continua na virada de cena: RemoveObject2 e PlaceObject2 novo com ratio = quadro; nada a mais nos quadros seguintes; com uma cena, nenhum ratio novo', () => {
    const swf = roundTrip(twoScenesWithClip());
    const ops = swf.frames.map((f) => f.ops.map((o) => (o.op === 'remove' ? 'remove' : `place${o.move ? ':move' : ''}${o.ratio !== undefined ? `:ratio${o.ratio}` : ''}`)));
    expect(ops[0]).toEqual(['place']);
    expect(ops[1]).toEqual([]);
    expect(ops[2]).toEqual([]);
    // Quadro 4 (o 1º da Scene 2): o sprite sai e entra de novo, com o quadro do filme no ratio.
    expect(ops[3]).toEqual(['remove', 'place:ratio3']);
    expect(ops[4]).toEqual([]);
    // Uma cena só (as mesmas 3 + 2 quadros numa Timeline): nada de remover nem de ratio.
    const one = twoScenesWithClip();
    const single = roundTrip({ ...one, timelines: [one.timelines[0]!] });
    expect(single.frames.flatMap((f) => f.ops).some((o) => o.op === 'remove' || o.ratio !== undefined)).toBe(false);
  });

  it('forma comum na virada de cena não é reposta (só sprite e botão recomeçam)', () => {
    const base = createDocument('t');
    const make = (name: string) => ({ ...base.timelines[0]!, name, layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0, 2), shape: rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null) }] }] });
    const swf = roundTrip({ ...base, timelines: [make('A'), make('B')] });
    // A mesma forma, a mesma camada: nada muda no quadro 3.
    expect(swf.frames[2]!.ops).toEqual([]);
  });
});

describe('XMP com o File Info', () => {
  it('sem File Info a XMP é SWF_XMP; com File Info uma linha UTF-8 terminada em 0', () => {
    expect(roundTrip(createDocument('t')).metadata).toBe(SWF_XMP + String.fromCharCode(0));
    const doc = setFileInfo(createDocument('t'), { ...EMPTY_FILE_INFO, title: 'Ação €', description: 'a' + String.fromCharCode(10) + 'b' });
    const bytes = encodeSwf(doc, { ...FACTORY_PUBLISH, compress: false }, deflate);
    const swf = readSwf(bytes, inflate);
    expect(swf.metadata).toContain('Ação €');
    expect(swf.metadata).not.toContain(String.fromCharCode(10));
    expect(swf.metadata!.endsWith(String.fromCharCode(0))).toBe(true);
    expect(swf.metadata).toContain('a&#xA;b');
  });
});

describe('Cache as bitmap no PlaceObject3', () => {
  /** Movie Clip com keyframe de partida e de chegada no quadro 10 (Classic Tween); `from`/`to` = a marca de cada keyframe. */
  const tweened = (from: boolean, to: boolean, type = 'movieClip'): Doc => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', type, '', 'top left'], ['deselect'], ['insertKeyframe', 10]]).doc;
    const layer = scene.timelines[0]!.layers[0]!;
    const [k0, k1] = layer.keyframes as [Keyframe, Keyframe];
    k0.tween = 'classic';
    const mark = (k: Keyframe, on: boolean) => (k.elements = k.elements.map((e) => ({ ...e, instance: on ? { ...e.instance!, cacheAsBitmap: true as const } : e.instance })));
    mark(k0, from);
    mark(k1, to);
    k1.elements = k1.elements.map((e) => ({ ...e, matrix: { ...e.matrix!, tx: e.matrix!.tx + 90 } }));
    return scene;
  };
  const ops = (swf: SwfFile, frame: number) => swf.frames[frame]!.ops;

  it('nova ligada: PlaceObject3 com 1; nova desligada: PlaceObject2 sem o campo', () => {
    const on = roundTrip(tweened(true, true));
    expect(on.tags).toContain('PlaceObject3');
    expect(ops(on, 0)[0]).toMatchObject({ op: 'place', cacheAsBitmap: 1 });
    const off = roundTrip(tweened(false, false));
    expect(off.tags).not.toContain('PlaceObject3');
    expect(ops(off, 0)[0]).not.toHaveProperty('cacheAsBitmap');
  });

  it('movimento igual não repete o campo; o keyframe final que muda grava 0 ou 1', () => {
    const same = roundTrip(tweened(true, true));
    for (let f = 1; f <= 9; f++) expect(ops(same, f)[0], `quadro ${f + 1}`).not.toHaveProperty('cacheAsBitmap');
    const turnOff = roundTrip(tweened(true, false));
    for (let f = 1; f < 9; f++) expect(ops(turnOff, f)[0], `quadro ${f + 1}`).not.toHaveProperty('cacheAsBitmap');
    expect(ops(turnOff, 9)[0]).toMatchObject({ move: true, cacheAsBitmap: 0 });
    const turnOn = roundTrip(tweened(false, true));
    expect(ops(turnOn, 9)[0]).toMatchObject({ move: true, cacheAsBitmap: 1 });
  });

  it('com filtros: os dois no mesmo PlaceObject3; Player 7 não grava a marca; Graphic nunca leva', () => {
    const doc = instanceScene('movieClip');
    const key = doc.timelines[0]!.layers[0]!.keyframes[0]!;
    key.elements = key.elements.map((e) => ({ ...e, instance: { ...e.instance!, filters: [defaultFilter('blur')], cacheAsBitmap: true as const } }));
    const swf = roundTrip(doc);
    expect(swf.tags.filter((t) => t === 'PlaceObject3')).toHaveLength(1);
    expect(swf.frames[0]!.display[0]).toMatchObject({ cacheAsBitmap: 1 });
    expect(swf.frames[0]!.display[0]!.filters).toHaveLength(1);
    const old = roundTrip(doc, { ...FACTORY_PUBLISH, player: 7 });
    expect(old.frames[0]!.display[0]).not.toHaveProperty('cacheAsBitmap');
    const graphic = instanceScene('graphic');
    const gk = graphic.timelines[0]!.layers[0]!.keyframes[0]!;
    gk.elements = gk.elements.map((e) => ({ ...e, instance: { ...e.instance!, cacheAsBitmap: true as const } }));
    expect(roundTrip(graphic).tags).not.toContain('PlaceObject3');
  });
});

describe('texto: DefineFont3, DefineFontAlignZones, DefineFontName, DefineText, DefineEditText e CSMTextSettings', () => {
  const env = fakeEnvironment(fakeFont({ advances: { 65: 600, 66: 500, 32: 300 } }));
  const field = (over: Partial<TextField> = {}) => sampleField({ runs: [sampleRun({ face: 'Fake', postScript: 'Fake', characters: 'AB' })], area: { minX: 0, minY: 0, maxX: 50, maxY: 20 }, ...over });
  const docWith = (...els: ReturnType<typeof textElement>[]): Doc => {
    const d = createDocument('t');
    const l = createLayer(0);
    const key: Keyframe = { ...blankKeyframe(0, 1), elements: els };
    return { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...l, keyframes: [key] }] }] };
  };
  const bytes = (doc: Doc, script: 1 | 2 | 3 = 3, player: PublishSettings['player'] = 10): Uint8Array => encodeSwf(doc, { ...FACTORY_PUBLISH, script, player }, deflate, undefined, env);
  const read = (b: Uint8Array): SwfFile => readSwf(b, inflate);

  it('DefineFont3, DefineFontAlignZones e DefineText lidos de volta por readSwf iguais ao SwfMovie; a fonte sai antes do primeiro texto que a cita', () => {
    const doc = docWith(textElement(field(), { matrix: translation(7, 9) }));
    const swf = read(bytes(doc));
    const movie = buildSwfMovie(doc, { includeHiddenLayers: FACTORY_PUBLISH.includeHiddenLayers, player: 10, fonts: env });
    const order = swf.tags.filter((t) => ['DefineFont3', 'DefineFontAlignZones', 'DefineText', 'CSMTextSettings'].includes(t));
    expect(order).toEqual(['DefineFont3', 'DefineFontAlignZones', 'DefineText', 'CSMTextSettings']);
    const font = [...swf.definitions.values()].find((d): d is ReadFont => d.kind === 'font')!;
    const def = [...movie.definitions.values()].find((d): d is SwfFontDef => d.kind === 'font')!;
    expect(font.name).toBe('Fake');
    expect(font.glyphs.map((g) => g.code)).toEqual(def.glyphs.map((g) => g.code));
    expect(font.zones?.glyphs).toHaveLength(2);
    // O contorno de cada letra volta como o do SwfMovie: F0 = 1 só no primeiro movimento e um L por lado.
    // O contorno começa na origem: sem movimento, só o F0 = 1.
    expect(font.glyphs[0]!.records[0]).toEqual(['F0', 1]);
    expect(font.glyphs[0]!.records.filter((r) => r[0] === 'L')).toHaveLength(4);
    const text = [...swf.definitions.values()].find((d): d is ReadText => d.kind === 'text')!;
    expect(text.records[0]!.glyphs).toEqual([[0, 144], [1, 120]]);
    expect(text.csm).toEqual({ textRenderer: 1, gridFit: 2, thickness: 0, sharpness: 0 });
    // O índice de cada letra é a posição do código em glyphs; a matriz do elemento vai na colocação.
    expect(swf.frames[0]!.ops[0]!.matrix).toEqual([1, 0, 0, 1, 140, 180]);
  });

  it('DefineEditText: marcas, HTML, Var, nome da instância no PlaceObject2 e CSMTextSettings', () => {
    const doc = docWith(textElement(field({ textType: 'input', border: true, maxCharacters: 5, name: 'entrada', variableName: 'v1', lineType: 'multiline', selectable: true })));
    const as2 = read(bytes(doc, 2));
    const edit = [...as2.definitions.values()].find((d): d is ReadEditText => d.kind === 'editText')!;
    expect(edit.flags).toMatchObject({ hasText: true, multiline: true, wordWrap: true, border: true, readOnly: false, hasMaxLength: true, html: true, useOutlines: false });
    expect(edit.maxLength).toBe(5);
    expect(edit.variableName).toBe('v1');
    expect(edit.text).toContain('<p align="left">');
    expect(edit.csm).toMatchObject({ gridFit: 1 });
    expect(as2.frames[0]!.ops[0]!.name).toBe('entrada');
    expect([...read(bytes(doc, 3)).definitions.values()].find((d): d is ReadEditText => d.kind === 'editText')!.variableName).toBe('');
  });

  it('Player 8 sem DefineFontName; Player 7 com DefineFont2 sem zonas nem CSM', () => {
    const doc = docWith(textElement(field()));
    expect(read(bytes(doc, 3, 8)).tags).not.toContain('DefineFontName');
    expect(read(bytes(doc, 3, 9)).tags).toContain('DefineFontName');
    const old = read(bytes(doc, 2, 7));
    expect(old.tags).toContain('DefineFont2');
    expect(old.tags).not.toContain('DefineFontAlignZones');
    expect(old.tags).not.toContain('CSMTextSettings');
  });

  it('documento sem texto: o mesmo SWF byte a byte de antes', () => {
    const doc = instanceScene('movieClip');
    const without = encodeSwf(doc, FACTORY_PUBLISH, deflate);
    const withEnv = encodeSwf(doc, FACTORY_PUBLISH, deflate, undefined, env);
    expect(Buffer.from(withEnv).equals(Buffer.from(without))).toBe(true);
  });
});

describe('swfPartsSteps', () => {
  const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
  function drain(movie: ReturnType<typeof buildSwfMovie>, s: PublishSettings = FACTORY_PUBLISH): { yielded: number[]; parts: ReturnType<typeof swfParts> } {
    const it = swfPartsSteps(movie, s);
    const yielded: number[] = [];
    for (;;) {
      const step = it.next();
      if (step.done) return { yielded, parts: step.value };
      yielded.push(step.value);
    }
  }

  it('swfPartsSteps: um passo por quadro da raiz e as mesmas partes do swfParts', () => {
    // Shape Tween de 30 quadros: um passo por quadro da raiz.
    const tween = tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', null]], b: [['oval', [100, 10, 160, 60], '#0000ff', null]], ease: -50 }, 30);
    const movie = buildSwfMovie(tween, { includeHiddenLayers: true, player: 10 });
    const { yielded, parts } = drain(movie);
    expect(yielded).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    const direct = swfParts(movie, FACTORY_PUBLISH);
    expect(same(parts.header, direct.header)).toBe(true);
    expect(same(parts.body, direct.body)).toBe(true);
    expect(parts.compress).toBe(direct.compress);
  });

  it('um sprite é escrito dentro do passo do quadro que o usa', () => {
    const movie = buildSwfMovie(instanceScene('movieClip'), { includeHiddenLayers: true, player: 10 });
    const { yielded, parts } = drain(movie);
    expect(yielded).toEqual([1]);
    expect(same(parts.body, swfParts(movie, FACTORY_PUBLISH).body)).toBe(true);
  });
});

describe('a linha com bitmap', () => {
  const item = { kind: 'bitmap', id: 'media-1', name: 'a.png', width: 4, height: 4, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array([1]) } };
  const stroke = { color: '#00000000', thickness: 8, bitmap: { mediaId: 'media-1', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 30 } } };

  it('HasFill e o bitmap definido antes da forma', () => {
    const d = createDocument('t');
    const layer = d.timelines[0]!.layers[0]!;
    const shape = lineShape([0, 0], [100, 0], stroke);
    const doc: Doc = { ...d, media: [item as never], timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] }] };
    const movie = buildSwfMovie(doc, { includeHiddenLayers: true, player: 10 });
    const def = [...movie.definitions.values()].find((x) => x.kind === 'shape')!;
    expect(def.kind === 'shape' && def.groups[0]!.lines[0]!.paint).toEqual({ kind: 'bitmap', character: 'bitmap:media-1', matrix: stroke.bitmap.matrix, smoothing: false, repeat: true });
  });
});

describe('som no escritor', () => {
  const beep: SoundItem = { kind: 'sound', id: 'media-1', name: 'a.wav', rate: 1, bits: 16, stereo: false, sampleCount: 64, samples: new Uint8Array(128) };
  const withSound = (k: Keyframe): Keyframe => ({ ...k, sound: { mediaId: 'media-1', sync: 'event', repeat: 1, effect: 'none', envelope: [], in: 0, out: 0x3fffffff, tail: 0xffff } });
  const symbolDoc = (symbolType: 'movieClip' | 'button'): Doc => {
    const key = { ...blankKeyframe(0), shape: rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null) };
    const instance: FrameElement = { kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: 's', type: symbolType }, pivot: [0, 0] };
    return resolveInstances({
      ...createDocument(),
      media: [beep],
      library: [{ id: 's', name: 's', symbolType, timeline: { name: 's', layers: [{ ...createLayer(1), keyframes: [withSound(key)] }] } }],
      timelines: [{ name: 'Scene 1', layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [instance] }] }] }],
    });
  };
  const tags = (doc: Doc) => readSwf(encodeSwf(doc, FACTORY_PUBLISH, (raw) => new Uint8Array(deflateSync(raw))), (data) => new Uint8Array(inflateSync(data))).tags.map((t) => t.replace(/\*? \d+$/, ''));

  it('o som é definido logo antes do primeiro uso, também dentro de sprite e de Button', () => {
    const clip = tags(symbolDoc('movieClip'));
    expect(clip.indexOf('DefineSprite')).toBe(clip.indexOf('DefineSound') + 1);
    const button = tags(symbolDoc('button'));
    expect(button.indexOf('DefineButton2')).toBe(button.indexOf('DefineSound') + 1);
    expect(button.indexOf('DefineButtonSound')).toBe(button.indexOf('DefineButton2') + 1);
  });

  it('um filme sem som sai com os mesmos bytes', () => {
    const doc = symbolDoc('movieClip');
    // O mesmo documento com o som só na Library.
    const silent: Doc = { ...doc, library: doc.library!.map((s) => ({ ...s, timeline: { ...s.timeline, layers: s.timeline.layers.map((l) => ({ ...l, keyframes: l.keyframes.map(({ sound: _s, ...k }) => k) })) } })) };
    const { media: _m, ...bare } = silent;
    const bytes = (d: Doc) => Buffer.from(encodeSwf(d, FACTORY_PUBLISH, (raw) => new Uint8Array(deflateSync(raw))));
    expect(bytes(silent).equals(bytes(resolveInstances(bare)))).toBe(true);
  });
});
