// O som do keyframe no .nfl: grava e relê igual, campo ausente = fábrica, versão 5 só com som, valor fora do limite recusa o arquivo.
import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, SOUND_LOOP, createDocument, withFrameSound, type Doc, type FrameSound, type SoundItem } from './document';
import { editFrameSound } from './frameSound';
import { NFL_VERSION, parseDocument, serializeDocument } from './nfl';
import { schedulePass, SILENT } from './soundPlay';

const snd: SoundItem = { kind: 'sound', id: 'media-2', name: 'som.wav', rate: 1, bits: 8, stereo: false, sampleCount: 5, samples: new Uint8Array([128, 200, 50, 0, 255]) };

const docWith = (sound: FrameSound | null, media: Doc['media'] = [snd]): Doc => {
  const d = createDocument('t.nfl');
  const layer = d.timelines[0]!.layers[0]!;
  const keyframes = [withFrameSound(layer.keyframes[0]!, sound)];
  return { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes }] }], media };
};
const open = (text: string): Doc => {
  const r = parseDocument(text, 't.nfl');
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const rawWith = (patch: (sound: Record<string, unknown>) => void): string => {
  const json = JSON.parse(serializeDocument(docWith({ ...FACTORY_FRAME_SOUND, mediaId: 'media-2', sync: 'start', repeat: 3 })));
  patch(json.timelines[0].layers[0].keyframes[0].sound);
  return JSON.stringify(json);
};

describe('som no .nfl', () => {
  const full: FrameSound = {
    mediaId: 'media-2',
    sync: 'start',
    repeat: 3,
    effect: 'fadeIn',
    envelope: [{ at: 0, left: 0, right: 0 }, { at: 11025, left: 32768, right: 32768 }],
    in: 8300,
    out: 36100,
    tail: 2,
  };
  it('o som do keyframe grava e relê igual, com Effect, envelope, In, Out e o u16 crus', () => {
    const doc = docWith(full);
    const text = serializeDocument(doc);
    expect(JSON.parse(text).timelines[0].layers[0].keyframes[0].sound).toEqual({
      media: 'media-2', sync: 'start', repeat: 3, effect: 'fadeIn', envelope: [[0, 0, 0], [11025, 32768, 32768]], in: 8300, out: 36100, tail: 2,
    });
    const back = open(text);
    expect(back).toEqual(doc);
    expect(serializeDocument(back)).toBe(text);
  });
  it('keyframe só com Sync e Repeat, sem som, grava e relê', () => {
    const doc = docWith({ ...FACTORY_FRAME_SOUND, sync: 'stream', repeat: SOUND_LOOP }, undefined);
    const text = serializeDocument(doc);
    expect(JSON.parse(text).timelines[0].layers[0].keyframes[0].sound.media).toBeUndefined();
    expect(open(text)).toEqual(doc);
  });
  it('arquivo sem o campo abre com o registro de fábrica e sem a chave', () => {
    const doc = open(serializeDocument(docWith(null)));
    expect('sound' in doc.timelines[0]!.layers[0]!.keyframes[0]!).toBe(false);
    const sparse = open(rawWith((s) => { for (const k of ['sync', 'repeat', 'effect', 'envelope', 'in', 'out', 'tail']) delete s[k]; }));
    expect(sparse.timelines[0]!.layers[0]!.keyframes[0]!.sound).toEqual({ ...FACTORY_FRAME_SOUND, mediaId: 'media-2' });
    // null = sem som; a fábrica explícita some.
    const none = open(rawWith((s) => { delete s.media; s.sync = 'event'; s.repeat = 1; }));
    expect('sound' in none.timelines[0]!.layers[0]!.keyframes[0]!).toBe(false);
  });
  it('documento com som grava a versão 5 e sem som a de antes', () => {
    expect(NFL_VERSION).toBe(7);
    expect(JSON.parse(serializeDocument(docWith(full))).version).toBe(5);
    expect(JSON.parse(serializeDocument(docWith(null))).version).toBe(1);
  });
  it('valor fora do limite ou item que não é som recusam o arquivo com o caminho', () => {
    const where = 'timelines[0].layers[0].keyframes[0].sound';
    const refused = (text: string): string => {
      const r = parseDocument(text, 't.nfl');
      expect(r.ok).toBe(false);
      return r.ok ? '' : r.error.message;
    };
    expect(refused(rawWith((s) => { s.repeat = 70000; }))).toContain(`${where}.repeat must be a whole number from 0 to 65535`);
    expect(refused(rawWith((s) => { s.sync = 'agora'; }))).toContain(`${where}.sync`);
    expect(refused(rawWith((s) => { s.effect = 'eco'; }))).toContain(`${where}.effect`);
    expect(refused(rawWith((s) => { s.envelope = [[0, 70000, 0]]; }))).toContain(`${where}.envelope[0]`);
    expect(refused(rawWith((s) => { s.in = -1; }))).toContain(`${where}.in`);
    expect(refused(rawWith((s) => { s.media = 'media-9'; }))).toContain(`${where}.mediaId must be a sound of the library`);
  });
});

describe('o envelope editado no .nfl', () => {
  const two: SoundItem = { kind: 'sound', id: 'media-2', name: 'dois.wav', rate: 2, bits: 16, stereo: false, sampleCount: 44100, samples: new Uint8Array(88200) };
  const soundOf = (d: Doc): FrameSound => d.timelines[0]!.layers[0]!.keyframes[0]!.sound!;

  it('o envelope editado na janela volta igual do arquivo', () => {
    const base = docWith({ ...FACTORY_FRAME_SOUND, mediaId: 'media-2', envelope: [{ at: 0, left: 32768, right: 32768 }] }, [two]);
    const t = base.timelines[0]!;
    const cells = { rows: { [t.layers[0]!.id]: [{ start: 0, end: 1 }] }, anchor: null, origin: 'timeline' as const };
    const points = [{ at: 0, left: 32768, right: 0 }, { at: 9000, left: 100, right: 32768 }];
    const edited = editFrameSound(t, cells, 0, base.media!, { kind: 'envelope', points, in: 1000, out: 50000, zoom: 4 })!;
    const doc = { ...base, timelines: [edited.timeline] };
    const back = open(serializeDocument(doc));
    expect(soundOf(back)).toMatchObject({ effect: 'custom', envelope: points, in: 1000, out: 50000, tail: 4 });
    expect(back).toEqual(doc);
  });

  it('um arquivo antigo com trecho e pontos toca com eles', () => {
    const doc = open(serializeDocument(docWith({ ...FACTORY_FRAME_SOUND, mediaId: 'media-2', effect: 'custom', envelope: [{ at: 0, left: 16384, right: 32768 }], in: 11025, out: 33075, tail: 2 }, [two])));
    const src = { timelines: doc.timelines, media: doc.media!, fps: 12, owner: 1 };
    const cue = schedulePass(SILENT, src, { from: 0, origin: 0 }).cues[0]!;
    expect(cue.shape).toEqual({ in: 11025, out: 33075, points: [{ at: 0, left: 16384, right: 32768 }] });
    expect(cue.end - cue.at).toBeCloseTo(0.5, 6);
  });
});
