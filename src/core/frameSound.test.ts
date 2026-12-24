import { describe, expect, it } from 'vitest';
import {
  FACTORY_FRAME_SOUND,
  SOUND_LOOP,
  blankKeyframe,
  createDocument,
  createLayer,
  frameSoundOf,
  soundWithoutMedia,
  withFrameSound,
  type Doc,
  type FrameSound,
  type Keyframe,
  type Layer,
  type MediaItem,
  type SoundItem,
  type Timeline,
} from './document';
import {
  editFrameSound,
  envelopeTarget,
  layerSoundWaves,
  parseSoundRepeat,
  placeSoundOnKeyframe,
  planSoundEdit,
  scrubSoundRepeat,
  soundEnvelopeEnd,
  soundEnvelopeFor,
  soundField,
  soundNameList,
  soundWavePeaks,
  waveColumnHeight,
  withNewSound,
} from './frameSound';
import { dropLibraryItemsOnStage } from './symbolEdit';
import { deleteLibraryItems, libraryUseCounts, unusedLibraryItems } from './library';
import { clearFrames } from './frameClipboard';
import { copyLibraryItems } from './stageClipboard';
import { createEmptySymbol, resolveInstances } from './symbol';
import { applyFrames, convertToKeyframes, type CellSelection, type FramesStageState } from './frames';
import { stepRecord } from './historyPanel';
import { singleLayer } from './layers';

const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
};

/** Som mono de 16 bits com as amostras dadas (rate 22 kHz = código 2). */
const sound = (id: string, name: string, over: Partial<SoundItem> = {}): SoundItem => {
  const samples = over.samples ?? new Uint8Array(22050 * 2);
  return { kind: 'sound', id, name, rate: 2, bits: 16, stereo: false, sampleCount: samples.length / 2, samples, ...over };
};
const ALFA = sound('media-1', 'alfa.wav');
const ZETA = sound('media-2', 'zeta.wav', { folder: 'Z' });
const MEDIA: readonly MediaItem[] = [ZETA, ALFA];

const layer = (name: string, spec: number[], o: Partial<Layer> = {}): Layer => {
  let start = 0;
  const keyframes: Keyframe[] = spec.map((d) => {
    const k = blankKeyframe(start, d);
    start += d;
    return k;
  });
  return { ...createLayer(1), id: name, name, keyframes, ...o };
};
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
const rects = (t: Timeline, ...flat: number[]): CellSelection => {
  const rows: Record<string, { start: number; end: number }[]> = {};
  for (let i = 0; i < flat.length; i += 3) (rows[t.layers[flat[i]!]!.id] ??= []).push({ start: flat[i + 1]!, end: flat[i + 2]! });
  return { rows, anchor: null, origin: 'timeline' };
};
const withSound = (l: Layer, index: number, s: FrameSound): Layer => ({ ...l, keyframes: l.keyframes.map((k, i) => (i === index ? withFrameSound(k, s) : k)) });
const stateOf = (t: Timeline, o: Partial<FramesStageState> = {}): FramesStageState => ({
  doc: { ...createDocument(), timelines: [t], media: [...MEDIA] },
  selection: null,
  subselection: null,
  pen: null,
  scope: null,
  layers: singleLayer(t.layers.length - 1),
  parked: [],
  frame: 0,
  cells: null,
  ...o,
});
const must = <T>(v: T | null | undefined): T => {
  expect(v).not.toBeNull();
  expect(v).not.toBeUndefined();
  return v as T;
};

describe('withFrameSound', () => {
  it('a fábrica e null tiram a chave; o mesmo registro devolve o mesmo keyframe', () => {
    const k = blankKeyframe(0, 3);
    expect(frameSoundOf(k)).toBe(FACTORY_FRAME_SOUND);
    expect(withFrameSound(k, FACTORY_FRAME_SOUND)).toBe(k);
    expect(withFrameSound(k, null)).toBe(k);
    const s: FrameSound = { ...FACTORY_FRAME_SOUND, sync: 'start' };
    const withS = withFrameSound(k, s);
    expect(withS.sound).toBe(s);
    expect(withFrameSound(withS, { ...s })).toBe(withS);
    const back = withFrameSound(withS, FACTORY_FRAME_SOUND);
    expect('sound' in back).toBe(false);
    expect(back).toEqual(k);
  });
  it('soundWithoutMedia guarda Sync e Repeat e volta o resto à fábrica', () => {
    const s: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', sync: 'stream', repeat: 4, effect: 'fadeIn', envelope: [{ at: 0, left: 0, right: 0 }], in: 5, out: 9, tail: 2 };
    expect(soundWithoutMedia(s)).toEqual({ ...FACTORY_FRAME_SOUND, sync: 'stream', repeat: 4 });
  });
});

describe('lista Name e número', () => {
  it('None e os sons pelo nome do item sem a pasta', () => {
    expect(soundNameList([ZETA, ALFA, { ...ALFA, kind: 'bitmap' } as unknown as MediaItem])).toEqual([
      { id: null, name: 'None' },
      { id: 'media-1', name: 'alfa.wav' },
      { id: 'media-2', name: 'zeta.wav' },
    ]);
  });
  it('dois sons com o mesmo nome aparecem os dois na lista Name', () => {
    const twin = sound('media-9', 'alfa.wav');
    expect(soundNameList([twin, ALFA]).map((n) => n.id)).toEqual([null, 'media-1', 'media-9']);
  });
  it('o número: truncado, preso a 0..65535, sem número vale 0', () => {
    expect([' 5 ', '2.6', '65536', '100000', '', 'abc', '-3', '32767', '1,9'].map(parseSoundRepeat)).toEqual([5, 2, 65535, 65535, 0, 0, 0, 32767, 1]);
    expect(scrubSoundRepeat(7, 89)).toBe(96);
    expect(scrubSoundRepeat(7, -50)).toBe(0);
    expect(scrubSoundRepeat(65530, 50)).toBe(65535);
  });
});

describe('envelope de cada Effect', () => {
  it('os pontos que o original grava', () => {
    const half = sound('media-3', 'meio.wav'); // 1 s a 22 kHz
    const end = soundEnvelopeEnd(half);
    expect(end).toBe(44100);
    const F = 32768;
    expect(soundEnvelopeFor('none', half, [])).toEqual([{ at: 0, left: F, right: F }]);
    expect(soundEnvelopeFor('left', half, [])).toEqual([{ at: 0, left: F, right: 0 }]);
    expect(soundEnvelopeFor('fadeIn', half, [])).toEqual([{ at: 0, left: 0, right: 0 }, { at: 11025, left: F, right: F }]);
    expect(soundEnvelopeFor('fadeOut', half, [])).toEqual([{ at: 33075, left: F, right: F }, { at: 44100, left: 0, right: 0 }]);
    expect(soundEnvelopeFor('fadeRight', half, [])).toEqual([{ at: 0, left: F, right: 0 }, { at: end, left: 0, right: F }]);
    const mine = [{ at: 5, left: 1, right: 2 }];
    expect(soundEnvelopeFor('custom', half, mine)).toBe(mine);
    expect(soundEnvelopeFor('custom', half, [])).toEqual([{ at: 0, left: F, right: F }]);
  });
});

describe('seção SOUND e edições', () => {
  const base = (): Timeline => tl(layer('A', [3, 5]));
  it('com None: Effect desabilitado, linha "No sound selected"; Sync e Repeat mudam o keyframe', () => {
    const t = base();
    const field = must(soundField(MEDIA, t, rects(t, 0, 0, 1)));
    expect(field).toMatchObject({ mediaId: null, sync: 'event', loop: false, repeat: 1, effect: 'none', info: 'No sound selected', keyframes: 1, effectEnabled: false });
    const out = must(editFrameSound(t, rects(t, 0, 0, 1), 0, MEDIA, { kind: 'sync', sync: 'stream' }));
    expect(out.timeline.layers[0]!.keyframes[0]!.sound).toEqual({ ...FACTORY_FRAME_SOUND, sync: 'stream' });
    expect(out.stage).toBe('keep');
  });
  it('célula de pasta ou sem células: sem seção', () => {
    const t = base();
    expect(soundField(MEDIA, t, null)).toBeNull();
    expect(editFrameSound(t, null, 0, MEDIA, { kind: 'sync', sync: 'stop' })).toBeNull();
  });
  it('som novo entra com Event e mantém Repeat, Loop e Effect', () => {
    const t0 = base();
    const t = tl(withSound(t0.layers[0]!, 0, { ...FACTORY_FRAME_SOUND, sync: 'stop', repeat: SOUND_LOOP, effect: 'fadeIn' }));
    const cells = rects(t, 0, 0, 1);
    const out = must(editFrameSound(deepFreeze(t), cells, 0, MEDIA, { kind: 'name', mediaId: 'media-1' }));
    const s = out.timeline.layers[0]!.keyframes[0]!.sound!;
    expect(s).toMatchObject({ mediaId: 'media-1', sync: 'event', repeat: SOUND_LOOP, effect: 'fadeIn' });
    expect(s.envelope).toEqual(soundEnvelopeFor('fadeIn', ALFA, []));
    // O mesmo item não muda nada; id que não é som idem.
    expect(editFrameSound(out.timeline, cells, 0, MEDIA, { kind: 'name', mediaId: 'media-1' })).toBeNull();
    expect(editFrameSound(t, cells, 0, MEDIA, { kind: 'name', mediaId: 'nada' })).toBeNull();
    // None tira o item e guarda o resto.
    const none = must(editFrameSound(out.timeline, cells, 0, MEDIA, { kind: 'name', mediaId: null }));
    expect(none.timeline.layers[0]!.keyframes[0]!.sound).toEqual({ ...FACTORY_FRAME_SOUND, repeat: SOUND_LOOP });
    const field = must(soundField(MEDIA, out.timeline, cells));
    expect(field).toMatchObject({ mediaId: 'media-1', loop: true, repeat: 1, effectEnabled: true, info: '22 kHz Mono 16 Bit 1.0 s 44.1 kB' });
  });
  it('Repeat e Loop: 32767 vira Loop, Repeat depois de Loop volta a 1', () => {
    const t = base();
    const cells = rects(t, 0, 0, 1);
    const a = must(editFrameSound(t, cells, 0, MEDIA, { kind: 'repeat', value: 32767 }));
    expect(a.timeline.layers[0]!.keyframes[0]!.sound!.repeat).toBe(SOUND_LOOP);
    const b = must(editFrameSound(a.timeline, cells, 0, MEDIA, { kind: 'loop', loop: false }));
    expect(b.timeline.layers[0]!.keyframes[0]!.sound).toBeUndefined();
    expect(editFrameSound(t, cells, 0, MEDIA, { kind: 'loop', loop: false })).toBeNull();
    const c = must(editFrameSound(t, cells, 0, MEDIA, { kind: 'repeat', value: 70000 }));
    expect(c.timeline.layers[0]!.keyframes[0]!.sound!.repeat).toBe(65535);
  });
  it('vale para todos os keyframes tocados e a seção mostra o primeiro', () => {
    const t = base();
    const cells = rects(t, 0, 0, 8);
    const out = must(editFrameSound(t, cells, 0, MEDIA, { kind: 'repeat', value: 4 }));
    expect(out.timeline.layers[0]!.keyframes.map((k) => k.sound?.repeat)).toEqual([4, 4]);
    expect(must(soundField(MEDIA, out.timeline, cells)).keyframes).toBe(2);
  });
  it('cada troca é um passo Frame Property e a mesma escolha não grava passo', () => {
    const t = base();
    const state = stateOf(t, { cells: rects(t, 0, 0, 1) });
    const plan = must(planSoundEdit(state, { kind: 'sync', sync: 'start' }));
    expect(stepRecord(plan.action).name).toBe('Frame Property');
    expect(plan.released).toBe(state);
    const next = applyFrames(plan.released, plan.result);
    expect(planSoundEdit(next, { kind: 'sync', sync: 'start' })).toBeNull();
    expect(planSoundEdit(state, { kind: 'name', mediaId: null })).toBeNull();
  });
});

describe('soltar um som no keyframe', () => {
  const docOf = (t: Timeline): Doc => deepFreeze({ ...createDocument(), timelines: [t], media: [...MEDIA] });
  it('põe o som no keyframe do trecho, sem keyframe novo', () => {
    const t = tl(layer('A', [5, 5]));
    const doc = docOf(t);
    const out = must(placeSoundOnKeyframe(doc, { layer: 0, frame: 2 }, 'media-1'));
    const keys = out.timelines[0]!.layers[0]!.keyframes;
    expect(keys).toHaveLength(2);
    expect(keys[0]!.sound).toMatchObject({ mediaId: 'media-1', sync: 'event' });
    expect(keys[1]!.sound).toBeUndefined();
  });
  it('travada, escondida, pasta, depois do fim, meio de tween e id que não é som recusam', () => {
    const t = tl(layer('A', [5], { locked: true }), layer('B', [5], { visible: false }), layer('C', [], { layerType: 'folder' }), layer('D', [5]), {
      ...layer('E', [4, 1]),
      keyframes: [{ ...blankKeyframe(0, 4), tween: 'shape' }, blankKeyframe(4, 1)],
    });
    const doc = docOf(t);
    expect(placeSoundOnKeyframe(doc, { layer: 0, frame: 1 }, 'media-1')).toBeNull();
    expect(placeSoundOnKeyframe(doc, { layer: 1, frame: 1 }, 'media-1')).toBeNull();
    expect(placeSoundOnKeyframe(doc, { layer: 2, frame: 0 }, 'media-1')).toBeNull();
    expect(placeSoundOnKeyframe(doc, { layer: 3, frame: 9 }, 'media-1')).toBeNull();
    expect(placeSoundOnKeyframe(doc, { layer: 4, frame: 2 }, 'media-1')).toBeNull();
    expect(placeSoundOnKeyframe(doc, { layer: 3, frame: 0 }, 'nada')).toBeNull();
    expect(placeSoundOnKeyframe(doc, { layer: 4, frame: 0 }, 'media-1')).not.toBeNull();
  });
});

describe('a onda', () => {
  const fps = 12;
  const two = sound('media-5', 'dois.wav', { samples: new Uint8Array(44100 * 2), sampleCount: 44100 }); // 2 s a 22 kHz
  it('comprimento proporcional, Repeat multiplica, Loop uma passada, corte no keyframe e no fim', () => {
    const media = [two];
    const mk = (s: Partial<FrameSound>, spec: number[]) => withSound(layer('A', spec), 0, { ...FACTORY_FRAME_SOUND, mediaId: 'media-5', ...s });
    expect(layerSoundWaves(mk({}, [30]), media, fps)).toEqual([{ frame: 0, mediaId: 'media-5', stop: false, passFrames: 24, frames: 24, from: 0, to: media[0]!.kind === 'sound' ? media[0]!.sampleCount : 0 }]);
    expect(layerSoundWaves(mk({ repeat: 3 }, [30]), media, fps)[0]!.frames).toBe(30);
    expect(layerSoundWaves(mk({ repeat: SOUND_LOOP }, [30]), media, fps)[0]!.frames).toBe(24);
    expect(layerSoundWaves(mk({}, [10, 20]), media, fps)[0]!.frames).toBe(10);
    expect(layerSoundWaves(mk({ repeat: 0 }, [30]), media, fps)[0]!.frames).toBe(24);
    expect(layerSoundWaves(mk({ sync: 'stop' }, [30]), media, fps)[0]).toMatchObject({ stop: true, frames: 0, passFrames: 0 });
    expect(layerSoundWaves(mk({}, []), media, fps)).toEqual([]);
    expect(layerSoundWaves({ ...mk({}, [30]), layerType: 'folder' }, media, fps)).toEqual([]);
    expect(layerSoundWaves(mk({ mediaId: 'sumiu' }, [30]), media, fps)).toEqual([]);
  });
  it('o estéreo mostra em cada coluna o maior dos dois canais', () => {
    const samples = new Uint8Array(8 * 4);
    const v = new DataView(samples.buffer);
    // 8 amostras estéreo: esquerdo cheio nas 4 primeiras, direito metade nas 4 últimas.
    for (let i = 0; i < 4; i++) v.setInt16(i * 4, 32767, true);
    for (let i = 4; i < 8; i++) v.setInt16(i * 4 + 2, -16384, true);
    const st = sound('media-6', 'st.wav', { stereo: true, samples, sampleCount: 8 });
    const peaks = soundWavePeaks(st, 2, 2);
    expect(peaks[0]).toBeCloseTo(1, 3);
    expect(peaks[1]).toBeCloseTo(0.5, 3);
    expect(waveColumnHeight(1, 17)).toBe(15);
    expect(waveColumnHeight(0.5, 17)).toBe(7);
    expect(waveColumnHeight(1, 51)).toBe(49);
    expect(waveColumnHeight(0, 17)).toBe(1);
  });
  it('a passada com fração repete do começo do som', () => {
    const samples = new Uint8Array(4 * 2);
    const v = new DataView(samples.buffer);
    v.setInt16(0, 32767, true); // só a primeira amostra é alta
    const s = sound('media-7', 'p.wav', { samples, sampleCount: 4 });
    // Passada de 2,5 px: a coluna 2 cobre [2, 3), que é 2..2,5 do fim da passada 1 e 0..0,5 da 2.
    const peaks = soundWavePeaks(s, 2.5, 5);
    expect(peaks[0]).toBeCloseTo(1, 3);
    expect(peaks[1]).toBeLessThan(1);
    expect(peaks[2]).toBeCloseTo(1, 3);
    // A coluna 5 já é o começo da terceira passada (5 = 2 × 2,5).
    expect(soundWavePeaks(s, 2.5, 6)[5]).toBeCloseTo(1, 3);
  });
});

describe('withNewSound', () => {
  it('guarda In, Out e o u16 e refaz o envelope pelo Effect', () => {
    const s: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-2', sync: 'stream', effect: 'fadeIn', envelope: [], in: 8, out: 90, tail: 2 };
    const n = withNewSound(s, ALFA);
    expect(n).toMatchObject({ mediaId: 'media-1', sync: 'event', in: 8, out: 90, tail: 2 });
    expect(n.envelope).toEqual(soundEnvelopeFor('fadeIn', ALFA, []));
  });
});

describe('o som nas operações de quadro', () => {
  const S = { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', sync: 'start' as const, repeat: 2 };
  const playing = () => tl(withSound(layer('L', [3, 3]), 0, S));

  it('F6, F7 e Convert to Keyframes criam keyframes sem som', () => {
    const t = playing();
    for (const blank of [false, true]) {
      const r = must(convertToKeyframes(t, rects(t, 0, 1, 2), 0, 0, blank));
      const keys = r.timeline.layers[0]!.keyframes;
      expect(keys[0]!.sound).toEqual(S);
      expect(keys[1]!.start).toBe(1);
      expect(keys[1]!.sound).toBeUndefined();
    }
  });

  it('Clear Frames no meio deixa o keyframe seguinte sem som e no primeiro quadro deixa o som no resto', () => {
    const t = tl(withSound(withSound(layer('L', [3, 3]), 0, S), 1, { ...S, mediaId: 'media-2' }));
    const middle = must(clearFrames(t, rects(t, 0, 4, 5), 0));
    expect(middle.timeline.layers[0]!.keyframes.map((k) => k.sound?.mediaId)).toEqual(['media-1', 'media-2', undefined, undefined]);
    const first = must(clearFrames(t, rects(t, 0, 0, 1), 0));
    expect(first.timeline.layers[0]!.keyframes.map((k) => k.sound?.mediaId)).toEqual([undefined, 'media-1', 'media-2']);
  });
});

describe('o som e a Library', () => {
  const doc = (): Doc => ({ ...createDocument(), media: [ALFA, ZETA], timelines: [tl(withSound(layer('L', [3]), 0, { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', sync: 'stream', repeat: 4 }))] });

  it('apagar um som da Library tira o item do keyframe e guarda Sync e Repeat', () => {
    const out = must(deleteLibraryItems(doc(), ['media-1']));
    const k = out.doc.timelines[0]!.layers[0]!.keyframes[0]!;
    expect(k.sound?.mediaId).toBeUndefined();
    expect(k.sound).toMatchObject({ sync: 'stream', repeat: 4 });
  });

  it('o som em uso conta no Use Count e fica fora do Select Unused', () => {
    const d = doc();
    expect(unusedLibraryItems(d)).toEqual(['media-2']);
    expect(libraryUseCounts(d).get('media-1')).toBe(1);
    expect(libraryUseCounts(d).get('media-2') ?? 0).toBe(0);
  });

  it('resolveInstances tira do keyframe o som cujo item não está na Library', () => {
    const d = { ...doc(), media: [ZETA] };
    const k = resolveInstances(d).timelines[0]!.layers[0]!.keyframes[0]!;
    expect(k.sound?.mediaId).toBeUndefined();
    expect(k.sound).toMatchObject({ sync: 'stream', repeat: 4 });
  });

  it('copiar um símbolo leva o som dos keyframes dele', () => {
    const made = createEmptySymbol(doc(), { name: 'Sym', type: 'graphic' });
    const symbol = { ...made.doc.library!.find((i) => i.id === made.symbolId)!, timeline: tl(withSound(layer('L', [2]), 0, { ...FACTORY_FRAME_SOUND, mediaId: 'media-1' })) };
    const d = { ...made.doc, library: [symbol] };
    const clip = must(copyLibraryItems(d, [symbol.id], 1));
    expect(clip.media.map((m) => m.name)).toContain('alfa.wav');
  });
});

describe('soltar um som da Library no palco', () => {
  const t = tl(layer('A', [5, 5]), layer('B', [5], { locked: true }));
  it('põe o som no keyframe do quadro atual como Add Library Item To Document, sem mexer no palco', () => {
    const state = stateOf(t, { layers: singleLayer(0), frame: 2 });
    const out = dropLibraryItemsOnStage(state, ['media-2'], [10, 10], null);
    if ('refused' in out) throw new Error('recusou');
    expect(out.action).toBe('symbol.place');
    expect(out.state.doc.timelines[0]!.layers[0]!.keyframes[0]!.sound?.mediaId).toBe('media-2');
    expect(out.state.selection).toBe(state.selection);
  });
  it('camada travada recusa e o doc não muda', () => {
    const state = stateOf(t, { layers: singleLayer(1), frame: 2 });
    expect(dropLibraryItemsOnStage(state, ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
  });
});

describe('o Effect e o envelope do keyframe', () => {
  const custom = [{ at: 0, left: 100, right: 200 }, { at: 9000, left: 1, right: 2 }];
  const t = (s: Partial<FrameSound>) => tl(withSound(layer('Layer 1', [5]), 0, { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', envelope: [{ at: 0, left: 32768, right: 32768 }], ...s }));
  const edited = (s: Partial<FrameSound>, edit: Parameters<typeof editFrameSound>[4]) => {
    const timeline = t(s);
    const r = editFrameSound(timeline, rects(timeline, 0, 0, 1), 0, MEDIA, edit);
    return r && frameSoundOf(r.timeline.layers[0]!.keyframes[0]!);
  };

  it('escolher um Effect refaz os pontos para o som inteiro e mantém In e Out', () => {
    const r = edited({ in: 100, out: 2000 }, { kind: 'effect', effect: 'fadeIn' })!;
    expect(r).toMatchObject({ effect: 'fadeIn', in: 100, out: 2000 });
    expect(r.envelope).toEqual([{ at: 0, left: 0, right: 0 }, { at: 11025, left: 32768, right: 32768 }]);
    expect(edited({ envelope: custom }, { kind: 'effect', effect: 'custom' })).toMatchObject({ effect: 'custom', envelope: custom });
    expect(edited({}, { kind: 'effect', effect: 'none' })).toBeNull();
    expect(edited({ mediaId: undefined }, { kind: 'effect', effect: 'fadeIn' })).toBeNull();
  });

  it('o OK da janela grava um passo mesmo sem mudança', () => {
    const timeline = t({});
    expect(editFrameSound(timeline, rects(timeline, 0, 0, 1), 0, MEDIA, { kind: 'envelope' })).not.toBeNull();
    expect(edited({ mediaId: undefined }, { kind: 'envelope' })).toBeNull();
    expect(edited({}, { kind: 'envelope', points: custom, in: 7, out: 999999, zoom: 3 })).toMatchObject({ envelope: custom, effect: 'custom', in: 7, out: 44100, tail: 3 });
    expect(edited({ effect: 'custom' }, { kind: 'envelope', points: [{ at: 0, left: 32768, right: 0 }] })).toMatchObject({ effect: 'left', out: 44100, tail: 0xffff });
  });

  it('trocar o som mantém os pontos de um Custom e refaz os de um Effect pronto', () => {
    expect(edited({ effect: 'custom', envelope: custom }, { kind: 'name', mediaId: 'media-2' })!.envelope).toEqual(custom);
    expect(edited({ effect: 'fadeOut', envelope: custom }, { kind: 'name', mediaId: 'media-2' })!.envelope[0]!.at).toBe(33075);
  });
});

describe('o alvo da janela do envelope', () => {
  it('é o som do primeiro keyframe tocado; sem som não há', () => {
    const t = tl(withSound(layer('A', [5, 5]), 0, { ...FACTORY_FRAME_SOUND, mediaId: 'media-1' }));
    expect(envelopeTarget(MEDIA, t, rects(t, 0, 0, 10))?.item.id).toBe('media-1');
    expect(envelopeTarget(MEDIA, t, rects(t, 0, 5, 6))).toBeNull();
  });
});
