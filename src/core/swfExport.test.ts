// O condutor do SWF (exportSwf) e a conta da barra (swfStepsTotal). Os bytes sem parar são os do encodeSwf de antes; o gate e o progresso são os do Worker.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import { bitmapElement } from './bitmap';
import { blankKeyframe, createDocument, createLayer, type BitmapItem, type Doc, type FrameElement, type Layer } from './document';
import { FACTORY_PUBLISH, type PublishSettings } from './publish';
import { emptyShape, rectangleShape } from './shape';
import { tweenSceneOf } from './shapeTweenScenario';
import { buildSymbolScene } from './symbolScenario';
import { buildSwfMovie } from './swfMovie';
import { swfBitmapEntry, swfStepsTotal, exportSwf, PUBLISH_PROGRESS_TITLE, swfOutputLines, SWF_PROGRESS_TITLE, type SwfExportDeps } from './swfExport';
import { createSwfMemo, type FontPayload } from './exportJob';
import { encodeSwf } from './swfWriter';
import { testMovieDeviceFaces } from './testMovieControl';
import type { RgbaImage } from './png';
import type { FontFaceInfo } from './text/sfnt';
import { resolveTexts } from './text/layout';
import { withTrueFamilies, type FontEnvironment } from './text/fonts';
import { fakeEnvironment, fakeFont, sampleField, textElement } from './text/fixtures';

const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d));
const asyncDeflate = async (d: Uint8Array): Promise<Uint8Array> => deflate(d);
const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
const same = (a: Uint8Array | null, b: Uint8Array): boolean => a !== null && Buffer.from(a).equals(Buffer.from(b));

const rect = (l: number, t: number, r: number, b: number, color = '#ff0000') => rectangleShape({ left: l, top: t, right: r, bottom: b }, { color }, null);
const docOf = (layers: Layer[]): Doc => {
  const d = createDocument('t');
  return { ...d, timelines: [{ ...d.timelines[0]!, layers }] };
};
const layerOf = (shape = rect(0, 0, 10, 10), frames = 1): Layer => ({ ...createLayer(1), keyframes: [{ ...blankKeyframe(0, frames), shape }] });
const instanceScene = (type: string): Doc => buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', type, '', 'top left'], ['deselect']]).doc;
function threeScenes(): Doc {
  const base = createDocument('t');
  const make = (name: string, n: number, i: number): Doc['timelines'][number] => ({ name, layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0, n), shape: rect(10 + 100 * i, 10, 60 + 100 * i, 60) }] }] });
  return { ...base, timelines: [make('Scene 1', 3, 0), { name: 'Vazia', layers: [] as Layer[] }, make('Scene 3', 2, 2)] };
}

/** Um bitmap sem perda (o zlib vem pronto) e um Photo sem qualidade própria (recodificado com os pixels). */
const lossless = (id: string): BitmapItem => ({ kind: 'bitmap', id, name: `${id}.png`, width: 4, height: 2, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(deflate(new Uint8Array(4 * 2 * 4).fill(7))) } });
const photo = (id: string): BitmapItem => ({ kind: 'bitmap', id, name: `${id}.png`, width: 8, height: 8, compression: 'photo', data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array(deflate(new Uint8Array(8 * 8 * 4).fill(9))) } });
const pixelsOf = (item: BitmapItem): RgbaImage => {
  const data = new Uint8Array(item.width * item.height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + 11) & 0xff;
  for (let i = 3; i < data.length; i += 4) data[i] = i % 8 === 3 ? 255 : 128;
  return { width: item.width, height: item.height, data };
};
function withBitmaps(items: BitmapItem[]): Doc {
  const d = docOf([layerOf()]);
  const layer = d.timelines[0]!.layers[0]!;
  const els = items.map((b, i) => bitmapElement(b, translation(10 + 50 * i, 10)));
  return { ...d, media: items, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: emptyShape(), elements: els }] }] }] };
}
const env = fakeEnvironment(fakeFont());
const withText = (): Doc => {
  const d = docOf([layerOf(rect(0, 0, 10, 10), 2)]);
  const layer = d.timelines[0]!.layers[0]!;
  const elements: FrameElement[] = [textElement(sampleField({ runs: [{ ...sampleField().runs[0]!, face: 'Fake', postScript: 'Fake', characters: 'AB' }] }), { matrix: translation(10, 20) })];
  return { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements }] }] }] };
};

/** Tudo o que a janela passaria: as dependências com o gate e o progresso gravados. */
function depsOf(over: Partial<SwfExportDeps> = {}): { deps: SwfExportDeps; progress: number[]; totals: Set<number>; calls: string[] } {
  const progress: number[] = [];
  const totals = new Set<number>();
  const calls: string[] = [];
  const deps: SwfExportDeps = {
    fonts: NO_FONTS,
    pixels: async (item) => {
      calls.push(`pixels:${item.id}`);
      return pixelsOf(item);
    },
    deflate: async (raw) => {
      calls.push('deflate');
      return deflate(raw);
    },
    gate: () => 'go',
    progress: (done, total) => {
      progress.push(done);
      totals.add(total);
      calls.push(`progress:${done}`);
    },
    ...over,
  };
  return { deps, progress, totals, calls };
}

describe('títulos', () => {
  it('os títulos das janelas de progresso do SWF não levam a marca', () => {
    expect(SWF_PROGRESS_TITLE).toBe('Exporting SWF Movie');
    expect(PUBLISH_PROGRESS_TITLE).toBe('Publishing');
  });
});

describe('swfStepsTotal', () => {
  it('swfStepsTotal: 2 × quadros + bitmaps + 1, mais quadros com as faces de dispositivo', () => {
    // Um quadro, sem bitmap: 2 + 0 + 1.
    expect(swfStepsTotal(createDocument('x'))).toBe(3);
    expect(swfStepsTotal(createDocument('x'), true)).toBe(4);
    // Cenas: 3 + 1 (cena vazia vale um quadro) + 2 = 6 quadros: 2 × 6 + 1.
    expect(swfStepsTotal(threeScenes())).toBe(13);
    expect(swfStepsTotal(threeScenes(), true)).toBe(19);
    // Dois bitmaps na Library: + 2.
    const bmp = withBitmaps([lossless('media-1'), photo('media-2')]);
    expect(swfStepsTotal(bmp)).toBe(2 + 2 + 1);
    // Um Shape Tween de 30 quadros.
    const tween = tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', null]], b: [['oval', [100, 10, 160, 60], '#0000ff', null]], ease: 0 }, 30);
    expect(swfStepsTotal(tween)).toBe(61);
  });

  it('só as mídias de bitmap contam (outras mídias, não)', () => {
    const doc = { ...withBitmaps([lossless('media-1')]), media: [lossless('media-1'), { kind: 'font' as const, id: 'media-2', name: 'F', family: 'Arial', font: 'Arial', style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, size: 12 }] };
    expect(swfStepsTotal(doc)).toBe(2 + 1 + 1);
  });
});

describe('swfBitmapEntry', () => {
  it('Lossless leva o zlib que já tem, sem pedir pixels; Photo recodifica com os pixels e o alfa vai pelo deflate', async () => {
    const asked: string[] = [];
    const pixels = async (item: BitmapItem) => {
      asked.push(item.id);
      return pixelsOf(item);
    };
    const l = await swfBitmapEntry(lossless('media-1'), FACTORY_PUBLISH, pixels, asyncDeflate);
    expect(l.tag).toBe('DefineBitsLossless');
    expect(asked).toEqual([]);
    const p = await swfBitmapEntry(photo('media-2'), FACTORY_PUBLISH, pixels, asyncDeflate);
    expect(p.tag).toBe('DefineBitsJPEG3');
    expect(asked).toEqual(['media-2']);
    expect(p.jpeg).toBeInstanceOf(Uint8Array);
    expect(p.zlib).toBeInstanceOf(Uint8Array);
  });
});

describe('exportSwf: o gate', () => {
  it('exportSwf: gate pendente não anda; go continua; stop devolve null sem comprimir', async () => {
    // Pendente: nada anda enquanto a resposta não vem; 'go' deixa o 1º passo andar, e o gate seguinte fica pendente de novo.
    let release!: (v: 'go' | 'stop') => void;
    const gate = (): Promise<'go' | 'stop'> => new Promise((r) => (release = r));
    const a = depsOf({ gate });
    const waiting = exportSwf(threeScenes(), FACTORY_PUBLISH, a.deps);
    await new Promise((r) => setTimeout(r, 15));
    expect(a.progress).toEqual([]);
    release('go');
    await new Promise((r) => setTimeout(r, 15));
    expect(a.progress).toEqual([1]);
    // Com o gate sempre 'go' o arquivo sai inteiro, igual ao de antes.
    const live = depsOf();
    expect(same((await exportSwf(threeScenes(), FACTORY_PUBLISH, live.deps)).bytes, encodeSwf(threeScenes(), FACTORY_PUBLISH, deflate))).toBe(true);
    // Yes: o gate pendente que vira 'stop' devolve null e não chama o deflate.
    release('stop');
    const r = await waiting;
    expect(r).toEqual({ bytes: null, frames: 0 });
    expect(a.calls).not.toContain('deflate');
  });

  it('stop em cada passo (montagem, bitmaps, gravação, compressão): null, e o deflate do corpo nunca é chamado', async () => {
    // Um bitmap Lossless e um Photo com alfa: 7 consultas ao gate (montar 2, bitmaps 2, gravar 2, comprimir 1); o zlib do alfa do Photo sai na fase dos bitmaps.
    const fresh = () => withBitmaps([lossless('media-1'), photo('media-2')]);
    for (let n = 0; n < 7; n++) {
      let seen = 0;
      const d = depsOf({ gate: () => (seen++ < n ? 'go' : 'stop') });
      const r = await exportSwf(fresh(), FACTORY_PUBLISH, d.deps);
      expect(r, `parou no gate ${n + 1}`).toEqual({ bytes: null, frames: 0 });
      expect(d.calls.filter((c) => c === 'deflate').length, `parou no gate ${n + 1}`).toBe(n >= 4 ? 1 : 0);
      expect(d.calls.some((c) => c.startsWith('pixels:'))).toBe(n >= 4);
    }
    // Sem parar: as 7 consultas, o alfa e o corpo comprimidos.
    let seen = 0;
    const whole = depsOf({ gate: () => (seen++, 'go') });
    expect((await exportSwf(fresh(), FACTORY_PUBLISH, whole.deps)).bytes).not.toBeNull();
    expect([seen, whole.calls.filter((c) => c === 'deflate').length]).toEqual([7, 2]);
    // Parado já no 1º gate: nada de pixels nem de deflate.
    const first = depsOf({ gate: () => 'stop' });
    expect(await exportSwf(fresh(), FACTORY_PUBLISH, first.deps)).toEqual({ bytes: null, frames: 0 });
    expect(first.calls).toEqual([]);
  });

  it('o gate é chamado antes de cada passo e o progress depois', async () => {
    const order: string[] = [];
    const d = depsOf({
      gate: () => {
        order.push('gate');
        return 'go';
      },
      progress: (done) => order.push(`p${done}`),
    });
    await exportSwf(instanceScene('movieClip'), FACTORY_PUBLISH, d.deps);
    // Montar (1 quadro + o passo final), gravar (1 quadro + o final) e comprimir: cada p vem depois de um gate.
    expect(order[0]).toBe('gate');
    expect(order.indexOf('p1')).toBeGreaterThan(order.indexOf('gate'));
    for (let i = 1; i < order.length; i++) if (order[i]!.startsWith('p')) expect(order[i - 1]).toBe('gate');
  });
});

describe('exportSwf: o progresso', () => {
  it('exportSwf: progress de 1 a swfStepsTotal, a montagem antes de qualquer bitmap ou gravação', async () => {
    const doc = withBitmaps([lossless('media-1'), photo('media-2')]);
    const d = depsOf();
    const r = await exportSwf(doc, FACTORY_PUBLISH, d.deps);
    const total = swfStepsTotal(doc);
    expect(r.bytes).not.toBeNull();
    expect(d.totals).toEqual(new Set([total]));
    expect(d.progress[0]).toBe(1);
    expect(d.progress.at(-1)).toBe(total);
    // Crescente, sem repetir.
    for (let i = 1; i < d.progress.length; i++) expect(d.progress[i]!).toBeGreaterThan(d.progress[i - 1]!);
    // A montagem (F = 1) acaba antes do 1º bitmap pedir pixels (o Photo) e do deflate do alfa dele.
    const firstBitmap = d.calls.findIndex((c) => c.startsWith('pixels:'));
    expect(firstBitmap).toBeGreaterThan(d.calls.indexOf('progress:1'));
    // O deflate do corpo é o último passo antes do fim.
    expect(d.calls.lastIndexOf('deflate')).toBeGreaterThan(d.calls.indexOf(`progress:${total - 1}`) - 2);
  });

  it('um documento de várias cenas anda um passo por quadro nas duas metades', async () => {
    const doc = threeScenes();
    const d = depsOf();
    await exportSwf(doc, FACTORY_PUBLISH, d.deps);
    // F = 6: 1..6 montando, 7..12 gravando, 13 comprimindo.
    expect(d.progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('o resultado traz os quadros do filme e nunca passa de 100%', async () => {
    const d = depsOf();
    const r = await exportSwf(threeScenes(), FACTORY_PUBLISH, d.deps);
    expect(r.frames).toBe(6);
    expect(Math.max(...d.progress)).toBeLessThanOrEqual(swfStepsTotal(threeScenes()));
  });

  it('com a montagem já no memo o progresso segue sem passo de montagem e chega ao total', async () => {
    const doc = threeScenes();
    const warm = depsOf();
    await exportSwf(doc, FACTORY_PUBLISH, warm.deps);
    const again = depsOf();
    await exportSwf(doc, FACTORY_PUBLISH, again.deps);
    expect(again.progress.at(-1)).toBe(swfStepsTotal(doc));
    for (let i = 1; i < again.progress.length; i++) expect(again.progress[i]!).toBeGreaterThan(again.progress[i - 1]!);
  });
});

describe('exportSwf: as faces de dispositivo', () => {
  const face = (family: string, bold = false): FontFaceInfo => ({ file: `${family}${bold ? 'b' : ''}.ttf`, index: 0, family, style: 'Regular', postScript: family, fullName: family, bold, italic: false, outlines: 'truetype' });
  const catalog = [face('Arial'), face('Arial', true), face('Times New Roman'), face('Courier New')];
  const catalogEnv: FontEnvironment = { ...NO_FONTS, catalog };

  it('exportSwf com deviceFaces devolve as faces de testMovieDeviceFaces do filme do Test Movie', async () => {
    const doc = threeScenes();
    const d = depsOf({ fonts: catalogEnv, deviceFaces: true });
    const r = await exportSwf(doc, FACTORY_PUBLISH, d.deps);
    const ready = resolveTexts(withTrueFamilies(doc, catalog), catalogEnv);
    const expected = testMovieDeviceFaces(buildSwfMovie(ready, { includeHiddenLayers: false, player: 10, fonts: catalogEnv }), catalog);
    expect(r.deviceFaces).toEqual(expected);
    // F a mais na barra e o último progresso é o total com as faces.
    expect(d.progress.at(-1)).toBe(swfStepsTotal(doc, true));
    expect(d.totals).toEqual(new Set([swfStepsTotal(doc, true)]));
  });

  it('com o arquivo já montado (built, o memo da janela) só monta o filme do Test Movie: os mesmos bytes e faces, sem bitmaps nem deflate, a barra do fim da compressão ao total', async () => {
    const make = (): Doc => withBitmaps([lossless('media-1'), photo('media-2')]);
    const full = await exportSwf(make(), FACTORY_PUBLISH, depsOf({ fonts: catalogEnv, deviceFaces: true }).deps);
    // Outro objeto do mesmo documento: o memo do buildSwfMovie não ajuda, a montagem das faces acontece de verdade.
    const doc = make();
    const d = depsOf({ fonts: catalogEnv, deviceFaces: true, built: full.bytes! });
    const r = await exportSwf(doc, FACTORY_PUBLISH, d.deps);
    expect(r.bytes).toBe(full.bytes);
    expect(r.frames).toBe(full.frames);
    expect(r.deviceFaces).toEqual(full.deviceFaces);
    expect(d.calls.filter((c) => !c.startsWith('progress:'))).toEqual([]);
    const total = swfStepsTotal(doc, true);
    expect(d.progress[0]).toBe(total - 1);
    expect(d.progress.at(-1)).toBe(total);
    // Um Yes durante as faces: nada (o arquivo pronto não sai sem as faces que o Test Movie pede).
    const stopped = await exportSwf(make(), FACTORY_PUBLISH, depsOf({ fonts: catalogEnv, deviceFaces: true, built: full.bytes!, gate: () => 'stop' }).deps);
    expect(stopped).toEqual({ bytes: null, frames: 0 });
  });

  it('sem deviceFaces não há campo; parado antes das faces dá null e nenhuma face', async () => {
    const plain = await exportSwf(threeScenes(), FACTORY_PUBLISH, depsOf().deps);
    expect('deviceFaces' in plain).toBe(false);
    let n = 0;
    const total = swfStepsTotal(threeScenes());
    const r = await exportSwf(threeScenes(), FACTORY_PUBLISH, depsOf({ deviceFaces: true, gate: () => (n++ < total + 2 ? 'go' : 'stop') }).deps);
    expect(r).toEqual({ bytes: null, frames: 0 });
  });
});

describe('exportSwf: os bytes de antes', () => {
  /** O que o swfBytes de hoje faz: o documento resolvido e o encodeSwf com o deflate de zlib. */
  const before = (doc: Doc, s: PublishSettings, fonts: FontEnvironment): Uint8Array =>
    encodeSwf(resolveTexts(withTrueFamilies(doc, fonts.catalog), fonts), s, deflate, pixelsOf, fonts);

  const cases: [string, () => Doc, FontEnvironment][] = [
    ['formas', () => instanceScene('movieClip'), NO_FONTS],
    ['botão e Graphic', () => instanceScene('button'), NO_FONTS],
    ['Shape Tween', () => tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', null]], b: [['oval', [100, 10, 160, 60], '#0000ff', null]], ease: -50 }, 30), NO_FONTS],
    ['cenas', threeScenes, NO_FONTS],
    ['bitmap Lossless e JPEG', () => withBitmaps([lossless('media-1'), photo('media-2')]), NO_FONTS],
    ['texto', withText, env],
  ];

  it('exportSwf sem parar dá os mesmos bytes do encodeSwf (formas, Shape Tween, cenas, bitmap Lossless e JPEG, texto, Compress ligado e desligado)', async () => {
    for (const [name, make, fonts] of cases) {
      for (const compress of [true, false]) {
        const s: PublishSettings = { ...FACTORY_PUBLISH, compress };
        const result = await exportSwf(make(), s, depsOf({ fonts }).deps);
        expect(same(result.bytes, before(make(), s, fonts)), `${name}, Compress ${compress ? 'ligado' : 'desligado'}`).toBe(true);
      }
    }
  });

  it('Player 7, AS2 e camadas escondidas fora: as opções chegam ao filme', async () => {
    const doc = instanceScene('movieClip');
    for (const s of [{ ...FACTORY_PUBLISH, player: 7 as const }, { ...FACTORY_PUBLISH, script: 2 as const }, { ...FACTORY_PUBLISH, includeHiddenLayers: false }]) {
      const result = await exportSwf(doc, s, depsOf().deps);
      expect(same(result.bytes, before(instanceScene('movieClip'), s, NO_FONTS))).toBe(true);
    }
  });

  it('não muta o documento', async () => {
    for (const doc of [withText(), withBitmaps([lossless('media-1'), photo('media-2')]), threeScenes()]) {
      const snapshot = JSON.stringify(doc);
      await exportSwf(doc, FACTORY_PUBLISH, depsOf({ fonts: env }).deps);
      expect(JSON.stringify(doc)).toBe(snapshot);
    }
  });

  it('rejeita com o erro de quem falha (os pixels de um bitmap, o deflate)', async () => {
    const doc = withBitmaps([photo('media-1')]);
    await expect(exportSwf(doc, FACTORY_PUBLISH, depsOf({ pixels: async () => { throw new Error('sem pixels'); } }).deps)).rejects.toThrow('sem pixels');
    await expect(exportSwf(doc, FACTORY_PUBLISH, depsOf({ deflate: async () => { throw new Error('sem zlib'); } }).deps)).rejects.toThrow('sem zlib');
  });
});

describe('exportSwf: o som', () => {
  /** Um Event de `samples` amostras de um MP3 no quadro 1 (o Audio event de fábrica é MP3). */
  const withSound = (samples: number): Doc => {
    const d = docOf([layerOf(rect(0, 0, 10, 10), 2)]);
    const layer = d.timelines[0]!.layers[0]!;
    const sound = { mediaId: 'media-9', sync: 'event' as const, repeat: 1, effect: 'none' as const, envelope: [], in: 0, out: 0x3fffffff, tail: 0xffff };
    const media = [{ kind: 'sound' as const, id: 'media-9', name: 'a.wav', rate: 3 as const, bits: 16 as const, stereo: false, sampleCount: samples, samples: new Uint8Array(samples * 2) }];
    return { ...d, media, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, sound }] }] }] };
  };

  it('a barra conta um passo por som da Library e o arquivo é o do encodeSwf', async () => {
    const doc = withSound(1000);
    const a = depsOf();
    const made = await exportSwf(doc, FACTORY_PUBLISH, a.deps);
    expect([...a.totals]).toEqual([swfStepsTotal(doc)]);
    expect(swfStepsTotal(doc)).toBe(2 * 2 + 1 + 1);
    expect(same(made.bytes, encodeSwf(doc, FACTORY_PUBLISH, deflate))).toBe(true);
  });

  it('parar durante um som não deixa arquivo', async () => {
    const doc = withSound(3 << 20);
    let asked = 0;
    // Os dois quadros e o passo final da montagem passam; o Yes chega no meio do som.
    const a = depsOf({ gate: () => (++asked > 5 ? 'stop' : 'go') });
    expect(await exportSwf(doc, FACTORY_PUBLISH, a.deps)).toEqual({ bytes: null, frames: 0 });
    expect(asked).toBe(6);
    expect(a.calls).not.toContain('deflate');
  });

  it('parar dentro do Stream de um Movie Clip não deixa arquivo', async () => {
    const d = withSound(3 << 20);
    const sound = d.timelines[0]!.layers[0]!.keyframes[0]!.sound!;
    const inner: Layer = { ...createLayer(1), keyframes: [{ ...blankKeyframe(0, 4), shape: rect(0, 0, 10, 10), sound: { ...sound, sync: 'stream' } }] };
    const clip = { id: 'clip', name: 'clip', symbolType: 'movieClip' as const, timeline: { name: 'clip', layers: [inner] } };
    const element: FrameElement = { kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: 'clip', type: 'movieClip' }, matrix: translation(0, 0), pivot: [0, 0] };
    const doc: Doc = { ...docOf([{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [element] }] }]), media: d.media!, library: [clip], frameRate: 0.01 };
    let asked = 0;
    const a = depsOf({ gate: () => (++asked > 8 ? 'stop' : 'go') });
    expect(await exportSwf(doc, FACTORY_PUBLISH, a.deps)).toEqual({ bytes: null, frames: 0 });
    expect(asked).toBe(9);
    expect(a.calls).not.toContain('deflate');
  });

  it('os sons trocados são avisados uma vez, também pelo memo', async () => {
    const doc = withSound(1000);
    // O Speech sai em ADPCM, com a linha no Output; o MP3 de fábrica não diz nada.
    const settings = { ...FACTORY_PUBLISH, audioEvent: { ...FACTORY_PUBLISH.audioEvent, kind: 'speech' as const } };
    const told: (readonly { readonly name: string }[])[] = [];
    const made = await exportSwf(doc, settings, depsOf({ onSounds: (r) => told.push(r) }).deps);
    expect(told.map((r) => r.map((x) => x.name))).toEqual([['a.wav']]);
    // Com o arquivo já montado não há aviso daqui: quem o guarda o repete.
    await exportSwf(doc, settings, depsOf({ onSounds: (r) => told.push(r), built: made.bytes! }).deps);
    expect(told).toHaveLength(1);
    const memo = createSwfMemo();
    const job = { kind: 'swf' as const, doc, settings, deviceFaces: false };
    const fonts = { catalog: [], mapping: {}, defaultFont: '', defaultStyle: '' as const, faces: [] } as unknown as FontPayload;
    memo.store(job, fonts, { bytes: made.bytes!, frames: 2, sounds: told[0] as never });
    expect(memo.plan(job, fonts)).toMatchObject({ kind: 'done', sounds: told[0] });
  });
});

describe('as linhas do Output de um filme', () => {
  it('o vídeo sem som vira uma linha do Output', () => {
    expect(swfOutputLines('a.mp4', { soundLost: { format: 'mp4', reason: 'encoder' } })).toEqual(['"a.mp4" was exported without sound: this computer cannot encode AAC audio. WebM keeps the sound.']);
    expect(swfOutputLines('a.mp4', {})).toEqual([]);
  });
});
