import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, createLayer, SOUND_LOOP, SOUND_OUT_END, type Doc, type FrameElement, type FrameSound, type Keyframe, type Layer, type SoundItem, type SymbolItem } from './document';
import { FACTORY_PUBLISH_SOUND, type PublishSound } from './publishSound';
import { emptyShape } from './shape';
import { FACTORY_SOUND_COMPRESSION } from './soundProperties';
import { buildSwfMovie } from './swfMovie';
import { planSwfSound, soundOutputLines, soundOutputOf, type SoundReplacement, type SwfSoundSettings } from './swfSoundPlan';

const item = (id: string, p: Partial<SoundItem> = {}): SoundItem => ({ kind: 'sound', id, name: `${id}.wav`, rate: 3, bits: 16, stereo: false, sampleCount: 44100, samples: new Uint8Array(88200), ...p });
const sound = (mediaId: string, p: Partial<FrameSound> = {}): FrameSound => ({ mediaId, sync: 'event', repeat: 1, effect: 'none', envelope: [], in: 0, out: SOUND_OUT_END, tail: 0xffff, ...p });
/** Camada com um keyframe por som, um quadro cada. */
const layer = (n: number, sounds: (FrameSound | null)[], p: Partial<Layer> = {}): Layer => ({
  ...createLayer(n),
  ...p,
  keyframes: sounds.map((s, i): Keyframe => ({ ...blankKeyframe(i), ...(s ? { sound: s } : {}) })),
});
const docOf = (layers: Layer[], media: SoundItem[], library: SymbolItem[] = []): Doc => ({ ...createDocument(), frameRate: 12, media, timelines: [{ name: 'Scene 1', layers }], ...(library.length ? { library } : {}) });
const symbol = (id: string, symbolType: SymbolItem['symbolType'], layers: Layer[]): SymbolItem => ({ id, name: id, symbolType, timeline: { name: id, layers } });
const adpcm: PublishSound = { ...FACTORY_PUBLISH_SOUND, kind: 'adpcm' };
const settings: SwfSoundSettings = { stream: adpcm, event: adpcm, override: false };
const none = { sprites: new Set<string>(), buttons: new Set<string>() };
const plan = (doc: Doc, used = none, s = settings, hidden = true) => planSwfSound(doc, used, s, hidden);

describe('planSwfSound', () => {
  it('cada Sync vira a tag certa e o Stop de um som que não sai some', () => {
    const doc = docOf([layer(1, [sound('a'), sound('a', { sync: 'start' }), sound('a', { sync: 'stop', repeat: 5 }), sound('b', { sync: 'stop' })])], [item('a'), item('b')]);
    const got = plan(doc)!;
    expect([...got.timelines.get('')!.starts.values()].flat()).toEqual([{ mediaId: 'a' }, { mediaId: 'a', noMultiple: true }, { mediaId: 'a', stop: true }]);
    expect([...got.defines.keys()]).toEqual(['a']);
  });

  it('um som em vários keyframes é um só, com a união dos trechos', () => {
    const doc = docOf([layer(1, [sound('a', { in: 10000, out: 30000 }), sound('a', { in: 40000, out: 60000 })])], [item('a', { sampleCount: 88200 })]);
    const got = plan(doc)!;
    expect(got.defines.get('a')).toMatchObject({ from: 10000, to: 60000 });
    expect([...got.timelines.get('')!.starts.values()].flat()).toEqual([{ mediaId: 'a', outPoint: 20000 }, { mediaId: 'a', inPoint: 30000, outPoint: 50000 }]);
  });

  it('cada Stream leva os quadros do keyframe dele, também no fim da camada, da cena e num Movie Clip', () => {
    const stream = sound('a', { sync: 'stream', repeat: SOUND_LOOP });
    const keys = (...spans: number[]): Layer => {
      let at = 0;
      return { ...createLayer(1), keyframes: spans.map((n) => ({ ...blankKeyframe((at += n) - n, n), sound: stream })) };
    };
    const scenes = [{ name: 'Scene 1', layers: [keys(3, 4)] }, { name: 'Scene 2', layers: [keys(5)] }];
    const doc: Doc = { ...docOf([], [item('a')], [symbol('m', 'movieClip', [keys(6)])]), timelines: scenes };
    const got = plan(doc, { sprites: new Set(['sprite:m']), buttons: new Set() })!;
    const spans = (key: string) => got.timelines.get(key)!.stream!.parts.map((p) => [p.start, p.span]);
    expect(spans('')).toEqual([[0, 3], [3, 4], [7, 5]]);
    expect(spans('sprite:m')).toEqual([[0, 6]]);
  });

  it('Repeat 0 e 1 não levam o campo e Loop leva o maior valor', () => {
    const doc = docOf([layer(1, [sound('a', { repeat: 0 }), sound('a'), sound('a', { repeat: 3 }), sound('a', { repeat: SOUND_LOOP })])], [item('a')]);
    expect([...plan(doc)!.timelines.get('')!.starts.values()].flat().map((s) => s.loops)).toEqual([undefined, undefined, 3, 32767]);
  });

  it('o Button leva um som por estado, o da camada de cima, e nunca um Stream', () => {
    const button = symbol('k', 'button', [layer(1, [null, sound('a'), sound('a', { sync: 'stream' })]), layer(2, [sound('b'), sound('b'), sound('b', { sync: 'stream' })])]);
    const got = plan(docOf([layer(1, [null])], [item('a'), item('b')], [button]), { sprites: new Set(), buttons: new Set(['button:k:button']) })!;
    expect(got.buttons.get('button:k:button')).toEqual([{ mediaId: 'b' }, { mediaId: 'a' }, null, null]);
    expect(got.timelines.get('')!.stream).toBeNull();
  });

  it('o Movie Clip leva os sons no sprite e o Graphic não leva', () => {
    const library = [symbol('m', 'movieClip', [layer(1, [sound('a')])]), symbol('g', 'graphic', [layer(1, [sound('b')])])];
    const got = plan(docOf([layer(1, [null])], [item('a'), item('b')], library), { sprites: new Set(['sprite:m']), buttons: new Set() })!;
    expect([...got.defines.keys()]).toEqual(['a']);
    expect([...got.timelines.keys()]).toEqual(['', 'sprite:m']);
    // Com um DefineSound no filme, a linha do tempo muda também leva cabeçalho.
    expect(got.timelines.get('')!.head).toMatchObject({ format: null, samples: 0 });
  });

  it('som só na Library fica fora', () => {
    expect(plan(docOf([layer(1, [null])], [item('a')]))).toBeNull();
  });

  it('camada escondida só com Include hidden layers', () => {
    const doc = docOf([layer(1, [sound('a')], { visible: false })], [item('a')]);
    expect(plan(doc)).not.toBeNull();
    expect(plan(doc, none, settings, false)).toBeNull();
  });

  it('Disable cala o tipo inteiro, também o som com compressão própria', () => {
    const own = item('a', { compression: { ...FACTORY_SOUND_COMPRESSION, kind: 'raw' } });
    const off: PublishSound = { ...FACTORY_PUBLISH_SOUND, kind: 'disable' };
    expect(plan(docOf([layer(1, [sound('a')])], [own]), none, { ...settings, event: off })).toBeNull();
    expect(plan(docOf([layer(1, [sound('a', { sync: 'stream' })])], [own]), none, { ...settings, stream: off })).toBeNull();
  });

  it('a compressão do som ganha no Event e não no Stream, e o Override faz a da janela ganhar', () => {
    const own = item('a', { compression: { ...FACTORY_SOUND_COMPRESSION, kind: 'raw' } });
    const doc = docOf([layer(1, [sound('a')]), layer(2, [sound('a', { sync: 'stream' })])], [own]);
    expect(plan(doc)!.defines.get('a')!.format.kind).toBe('raw');
    expect(plan(doc)!.timelines.get('')!.stream!.format.kind).toBe('adpcm');
    expect(plan(doc, none, { ...settings, override: true })!.defines.get('a')!.format.kind).toBe('adpcm');
  });

  it('som de tamanho zero, In depois do Out e fps nos extremos não lançam', () => {
    expect(plan(docOf([layer(1, [sound('a')])], [item('a', { sampleCount: 0, samples: new Uint8Array(0) })]))).toBeNull();
    const inverted = docOf([layer(1, [sound('a', { in: 60000, out: 100 }), sound('a', { sync: 'stream', in: 60000, out: 100 })])], [item('a')]);
    for (const frameRate of [0.01, 120]) expect(plan({ ...inverted, frameRate })).not.toBeNull();
  });
});

describe('o formato de saída', () => {
  const source = { rate: 3, bits: 16, stereo: true } as const;
  const factory = { stream: FACTORY_PUBLISH_SOUND, event: FACTORY_PUBLISH_SOUND, override: false };
  const low = { kind: 'mp3', quality: 'fast', rate: 1, channels: 1, kbps: [16] } as const;

  it('Default e MP3 saem em MP3 e não dizem nada no Output', () => {
    expect(soundOutputOf(FACTORY_PUBLISH_SOUND, source)).toEqual({ format: low });
    const got = plan(docOf([layer(1, [sound('a')]), layer(2, [sound('a', { sync: 'stream' })])], [item('a')]), none, factory)!;
    expect(got.defines.get('a')!.format).toEqual(low);
    expect(got.timelines.get('')!.stream!.format).toEqual(low);
    expect(got.replaced).toEqual([]);
  });

  it('Speech e o MP3 num som de 5 kHz saem em ADPCM; o Use 8kHz sai em MP3 de 11 kHz', () => {
    expect(soundOutputOf({ ...FACTORY_PUBLISH_SOUND, kind: 'speech' }, source)).toMatchObject({ format: { kind: 'adpcm', adpcmBits: 5, channels: 1 }, replaced: 'speech' });
    expect(soundOutputOf(FACTORY_PUBLISH_SOUND, { ...source, rate: 0 })).toMatchObject({ format: { kind: 'adpcm', rate: 0 }, replaced: 'mp3Rate' });
    expect(soundOutputOf({ ...FACTORY_PUBLISH_SOUND, kbps: 128, use8k: true }, source)).toEqual({ format: { kind: 'mp3', quality: 'fast', rate: 1, channels: 1, kbps: [8] }, replaced: 'mp3Use8k' });
  });

  /** `frames` quadros mudos de MP3 MPEG 1 em estéreo, na taxa do índice dado (0 = 44,1 kHz, 1 = 48 kHz). */
  const mp3File = (rateIndex: 0 | 1, frames: number): Uint8Array => {
    const length = Math.floor(144000 * 128 / [44100, 48000][rateIndex]!);
    const bytes = new Uint8Array(3 + length * frames);
    for (let i = 0; i < frames; i++) bytes.set([0xff, 0xfb, 0x90 | (rateIndex << 2), 0x00], i * length);
    return bytes;
  };
  const imported = (p: Partial<SoundItem> = {}, rateIndex: 0 | 1 = 0) => item('a', { name: 'a.mp3', stereo: true, mp3: mp3File(rateIndex, 4), ...p });
  const formatOf = (i: SoundItem, s = factory) => plan(docOf([layer(1, [sound('a')])], [i]), none, s)!.defines.get('a')!;

  it('o MP3 importado é copiado só com a qualidade do arquivo e sem Override', () => {
    expect(formatOf(imported())).toMatchObject({ format: { kind: 'mp3Copy', rate: 3, channels: 2 }, from: 0, to: SOUND_OUT_END });
    expect(formatOf(imported({ compression: { ...FACTORY_SOUND_COMPRESSION, useImportedMp3: true } })).format.kind).toBe('mp3Copy');
    expect(formatOf(imported({ compression: FACTORY_SOUND_COMPRESSION })).format.kind).toBe('mp3');
    expect(formatOf(imported(), { ...factory, override: true }).format.kind).toBe('mp3');
    const byDefault = imported({ compression: { ...FACTORY_SOUND_COMPRESSION, useImportedMp3: true } });
    expect(formatOf(byDefault, { ...factory, event: { ...FACTORY_PUBLISH_SOUND, kind: 'adpcm' } }).format.kind).toBe('adpcm');
  });

  it('uma taxa que o SWF não tem é recodificada e avisada', () => {
    const got = plan(docOf([layer(1, [sound('a')])], [imported({}, 1)]), none, factory)!;
    expect(got.defines.get('a')!.format).toEqual({ kind: 'mp3', quality: 'best', rate: 3, channels: 2, kbps: [128] });
    expect(soundOutputLines('a.swf', got.replaced)).toEqual(['"a.mp3" saved in "a.swf" as MP3 (44 kHz, 128 kbps, Stereo): SWF files cannot hold MP3 at this rate.']);
  });

  const format = { kind: 'adpcm', rate: 1, adpcmBits: 5, channels: 1 } as const;
  const replaced = (name: string, p: Partial<SoundReplacement> = {}): SoundReplacement => ({ name, use: 'event', reason: 'speech', format, ...p });

  it('a linha do Output junta os sons de mesmo motivo e formato', () => {
    const eight = { reason: 'mp3Use8k', use: 'stream', format: { kind: 'mp3', quality: 'fast', rate: 1, channels: 1, kbps: [24, 16] } } as const;
    expect(soundOutputLines('a.swf', [replaced('fala.wav'), replaced('clique.wav'), replaced('musica.wav', eight)])).toEqual([
      '"fala.wav", "clique.wav" saved in "a.swf" as ADPCM (11 kHz, 5 bit, Mono): Speech is not supported.',
      'Stream sound "musica.wav" saved in "a.swf" as MP3 (11 kHz, 20 kbps, Mono): The 8 kHz rate is not supported.',
    ]);
  });

  it('Raw e ADPCM não dizem nada', () => {
    const doc = docOf([layer(1, [sound('a')]), layer(2, [sound('a', { sync: 'stream' })])], [item('a')]);
    expect(plan(doc)!.replaced).toEqual([]);
    expect(soundOutputLines('a.swf', [])).toEqual([]);
  });

  it('acima de 20 nomes a linha resume', () => {
    const [line] = soundOutputLines('a.swf', Array.from({ length: 23 }, (_, i) => replaced(`s${i}`)));
    expect(line).toContain('"s19" and 3 more saved');
    expect(line).not.toContain('"s20"');
  });
});

describe('instância sem desenho no quadro 1', () => {
  const at = (id: string, type: SymbolItem['symbolType']): FrameElement => ({ kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: id, type } });
  /** Uma cena de um quadro com a instância no palco. */
  const placed = (e: FrameElement, library: SymbolItem[]): Doc => docOf([{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [e] }] }], [item('a')], library);
  const movieOf = (doc: Doc, s = settings) => buildSwfMovie(doc, { includeHiddenLayers: true, player: 10, sound: s });

  it('Movie Clip só com som vai ao filme, e o som no sprite dele', () => {
    const movie = movieOf(placed(at('m', 'movieClip'), [symbol('m', 'movieClip', [layer(1, [sound('a')])])]));
    expect(movie.frames[0]!.placements.map((p) => p.character)).toEqual(['sprite:m']);
    expect([...movie.sound!.defines.keys()]).toEqual(['a']);
    expect([...movie.sound!.timelines.get('sprite:m')!.starts.values()].flat()).toEqual([{ mediaId: 'a' }]);
  });

  it('Button só com som no Over, no Down ou invisível (só o Hit desenhado) vai ao filme', () => {
    for (const sounds of [[null, sound('a')], [null, null, sound('a')]]) {
      const movie = movieOf(placed(at('k', 'button'), [symbol('k', 'button', [layer(1, sounds)])]));
      expect(movie.frames[0]!.placements.map((p) => p.character)).toEqual(['button:k:button']);
      expect(movie.sound!.buttons.get('button:k:button')!.filter(Boolean)).toEqual([{ mediaId: 'a' }]);
    }
  });

  it('o som de um símbolo aninhado leva o de fora, também por dentro de um Graphic', () => {
    for (const type of ['movieClip', 'graphic'] as const) {
      const outer = symbol('o', type, [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [at('m', 'movieClip')] }] }]);
      const movie = movieOf(placed(at('o', type), [outer, symbol('m', 'movieClip', [layer(1, [sound('a')])])]));
      expect([...movie.sound!.timelines.keys()]).toContain('sprite:m');
    }
  });

  it('sem som que se ouça, a instância vazia continua fora', () => {
    const off: PublishSound = { ...FACTORY_PUBLISH_SOUND, kind: 'disable' };
    const clip = symbol('m', 'movieClip', [layer(1, [sound('a')])]);
    expect(movieOf(placed(at('m', 'movieClip'), [clip]), { ...settings, event: off }).frames[0]!.placements).toEqual([]);
    expect(movieOf(placed(at('m', 'movieClip'), [symbol('m', 'movieClip', [layer(1, [null])])])).frames[0]!.placements).toEqual([]);
    // O Graphic não toca o som dele, e o Button só os dos quatro estados, sem Stream.
    expect(movieOf(placed(at('g', 'graphic'), [symbol('g', 'graphic', [layer(1, [sound('a')])])])).definitions.size).toBe(0);
    const silent = symbol('k', 'button', [layer(1, [sound('a', { sync: 'stream' }), null, null, null, sound('a')])]);
    expect(movieOf(placed(at('k', 'button'), [silent])).frames[0]!.placements).toEqual([]);
  });
});
