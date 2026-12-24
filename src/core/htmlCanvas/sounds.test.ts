// O som da página exportada: o que vai nela e como os sons de cada passo são entregues.
import { describe, expect, it } from 'vitest';
import { buttonPassages } from '../button';
import { createDocument, FACTORY_FRAME_SOUND, SOUND_LOOP, type Doc, type FrameSound, type Keyframe, type SoundItem, type SoundSync, type SymbolItem, type Timeline } from '../document';
import { resolveInstances } from '../symbol';
import { cueUntil, MAX_SOUNDING, passageSounds, SILENT, buttonSounds, type SoundTrack } from '../soundPlay';
import { emptyShape } from '../shape';
import { publishSettingsOf, setPublishSettings } from '../publish';
import { screensDocument } from '../screensScenario';
import { buildHtmlMovie } from './build';
import { documentOf, instance, key, layer, pageMovie, rect, symbol, timeline } from './htmlScenario';
import { advanceSounds, fillHtmlSounds, htmlHasSound, htmlSoundPlan, mp3ForPage, openHtmlSounds, type SoundHead } from './sounds';
import { readHtmlMovie, type HtmlMovie } from './movie';
import { toDataUri } from './dataUri';
import { wavFile } from '../soundImport';

const item = (id: string, seconds = 1, extra: Partial<SoundItem> = {}): SoundItem => ({
  kind: 'sound', id, name: id, rate: 2, bits: 16, stereo: false, sampleCount: Math.round(seconds * 22050), samples: new Uint8Array(Math.round(seconds * 22050) * 2), ...extra,
});

const sounding = (k: Keyframe, mediaId: string, sync: SoundSync = 'event', more: Partial<FrameSound> = {}): Keyframe => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId, sync, ...more } });
const one = (frames: number, mediaId?: string, sync: SoundSync = 'event', more: Partial<FrameSound> = {}): Keyframe => {
  const k = key(0, frames, rect(0, 0, 9, 9));
  return mediaId ? sounding(k, mediaId, sync, more) : k;
};
/** O documento a 10 fps com os sons na Library (resolvido já com eles: keyframe de som sem mídia perde o som). */
const docWith = (media: SoundItem[], timelines: Timeline[], library: SymbolItem[] = []): Doc =>
  resolveInstances({ ...createDocument('teste'), frameRate: 10, media, timelines, ...(library.length ? { library } : {}) });
const elementsOf = (doc: Doc) => buildHtmlMovie(doc, true).movie.elements;
const planOf = (doc: Doc, wav = new Set<string>()) => htmlSoundPlan(doc, elementsOf(doc), wav);

const track = (frames: number, ...keys: [number, number, SoundSync, number?][]): SoundTrack => ({
  frames,
  fps: 10,
  owner: 1,
  keys: keys.map(([frame, duration, sync, repeat = 1]) => ({ frame, duration, item: item('a', 3), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync, repeat } })),
});
const START: SoundHead = { sounding: SILENT, next: 0 };
const starts = (h: SoundHead): number[] => h.sounding.cues.map((c) => +c.at.toFixed(3));

describe('os sons de cada passo', () => {
  it('cada tique é entregue uma vez, também depois de um relógio recomeçado', () => {
    const t = track(4, [0, 1, 'event'], [2, 1, 'event']);
    let h = advanceSounds(t, START, { tick: 0, frame: 0, at: 5 }, 0, 5.5);
    expect([starts(h), h.next]).toEqual([[5, 5.2, 5.4], 5]);
    expect(advanceSounds(t, h, { tick: 0, frame: 0, at: 5 }, 0, 5.5)).toBe(h);
    // A aba ficou escondida: o tique 3 aparece em 9 s. Os já entregues não voltam.
    h = advanceSounds(t, h, { tick: 3, frame: 3, at: 9 }, 0, 9.5);
    expect([starts(h).slice(3), h.next]).toEqual([[9.3, 9.5].filter((x) => x < 9.5), 8]);
  });

  it('a cada volta os Events disparam de novo e somam até o teto', () => {
    const t = track(2, [0, 2, 'event', SOUND_LOOP]);
    const h = advanceSounds(t, START, { tick: 0, frame: 0, at: 0 }, 0, 10);
    expect(h.sounding.cues.length).toBe(MAX_SOUNDING);
  });

  it('um filme de um quadro entra no quadro uma vez', () => {
    const t = track(1, [0, 1, 'event']);
    const h = advanceSounds(t, START, { tick: 0, frame: 0, at: 0 }, 0, 2);
    expect([starts(h), h.next]).toEqual([[0], 1]);
    expect(advanceSounds(t, h, { tick: 40, frame: 0, at: 1 }, 0, 4)).toBe(h);
  });
});

describe('o que vai na página', () => {
  it('o que não toca fica fora: camada escondida, som só de Stop, dentro de Graphic, apresentação', () => {
    const clip = symbol('mc', 'movieClip', layer(1, [one(2, 'inner')]));
    const graphic = symbol('g', 'graphic', layer(1, [one(2, 'inner')]));
    const doc = docWith(
      [item('a'), item('hidden'), item('stopped'), item('inner')],
        [
          timeline(
            'Scene 1',
            layer(1, [one(4, 'a', 'event', { repeat: 2 })]),
            layer(2, [one(4, 'hidden')], { visible: false }),
            layer(3, [one(4, 'stopped', 'stop')]),
            layer(4, [one(4, 'a', 'stop')]),
            layer(5, [key(0, 4, emptyShape(), [instance('mc', 'movieClip'), instance('g', 'graphic')])]),
          ),
        ],
        [clip, graphic],
    );
    const plan = planOf(doc);
    expect(plan.items.map((x) => x.item.id)).toEqual(['a', 'inner']);
    expect(plan.keys).toEqual([
      { f: 0, n: 4, i: 0, y: 'event', r: 2 },
      { f: 0, n: 4, i: 0, y: 'stop', r: 1 },
    ]);
    expect([plan.innerSymbols, plan.streams, plan.screens]).toEqual([1, 0, 0]);
    expect(htmlHasSound(doc)).toBe(true);
    expect(htmlHasSound({ ...doc, media: [item('hidden')] })).toBe(false);

  });

  it('a apresentação leva os sons das telas; só o Stream de tela de um quadro fica fora', () => {
    const screens = screensDocument(1);
    const deck: Doc = { ...screens, frameRate: 10, media: [item('a'), item('b')], timelines: [timeline('t', layer(1, [one(1, 'a')]), layer(2, [one(1, 'b', 'stream')]))] };
    const plan = planOf(deck);
    expect(plan.items.map((x) => x.item.id)).toEqual(['a']);
    expect(plan.keys).toEqual([]);
    expect(plan.screenKeys!.flat()).toEqual([{ f: 0, n: 1, i: 0, y: 'event', r: 1 }]);
    expect([plan.screens, plan.streams]).toEqual([1, 0]);
    expect(htmlHasSound(deck)).toBe(true);
    // Sem o Stream de um quadro não sobra tela muda, e a linha do Output some.
    expect(planOf({ ...deck, timelines: [timeline('t', layer(1, [one(1, 'a')]))] }).screens).toBe(0);
    // Um filme comum não tem telas.
    expect(planOf(docWith([item('a')], [timeline('Scene 1', layer(1, [one(4, 'a')]))])).screenKeys).toBeNull();
  });

  it('o clipe vai com os sons dele; mudo fica o Graphic e o Stream num clipe de um quadro', () => {
    const clip = symbol('mc', 'movieClip', layer(1, [one(4, 'b')]), layer(2, [one(4, 'c', 'stream')], { visible: false }), layer(3, [one(4, 'a', 'stop')]));
    const still = symbol('um', 'movieClip', layer(1, [one(1, 'mudo', 'stream')]));
    const graphic = symbol('g', 'graphic', layer(1, [one(2, 'mudo')]));
    const doc = docWith(
      [item('a'), item('b'), item('c'), item('mudo')],
      [timeline('Scene 1', layer(1, [sounding(key(0, 4, rect(0, 0, 9, 9), [instance('mc', 'movieClip'), instance('um', 'movieClip'), instance('g', 'graphic')]), 'a')]))],
      [clip, still, graphic],
    );
    const plan = planOf(doc);
    // Os sons dos clipes vêm no fim; o Stop de um som que só a raiz toca fica.
    expect(plan.items.map((x) => x.item.id)).toEqual(['a', 'b', 'c']);
    expect(plan.clips).toEqual({ mc: { n: 4, keys: [{ f: 0, n: 4, i: 1, y: 'event', r: 1 }, { f: 0, n: 4, i: 2, y: 'stream', r: 1 }, { f: 0, n: 4, i: 0, y: 'stop', r: 1 }] } });
    expect([plan.streams, plan.innerSymbols, plan.oneState]).toEqual([1, 2, false]);
    const old = setPublishSettings(doc, { ...publishSettingsOf(doc), script: 2 });
    expect(planOf(old).oneState).toBe(true);
  });

  it('o Graphic sem desenho, só com som, também conta como mudo', () => {
    const graphic = symbol('g', 'graphic', layer(1, [sounding(key(0, 4), 'a')]));
    const doc = docWith([item('a')], [timeline('Scene 1', layer(1, [key(0, 4, emptyShape(), [instance('g', 'graphic')])]))], [graphic]);
    const plan = planOf(doc);
    expect([plan.items.length, plan.innerSymbols]).toEqual([0, 1]);
  });

  it('um clipe sem desenho basta para haver som, e a camada guia da cena não conta', () => {
    const clip = symbol('mc', 'movieClip', layer(1, [sounding(key(0, 4), 'a')]));
    const doc = docWith([item('a')], [timeline('Scene 1', layer(1, [key(0, 4, emptyShape(), [instance('mc', 'movieClip')])]))], [clip]);
    expect(htmlHasSound(doc)).toBe(true);
    const guide = docWith([item('a')], [timeline('Scene 1', layer(1, [key(0, 4, emptyShape(), [instance('mc', 'movieClip')])], { layerType: 'guide' }))], [clip]);
    expect(htmlHasSound(guide)).toBe(false);
  });

  it('sem som em Movie Clip a página não abre os clipes', () => {
    const doc = docWith([item('a')], [timeline('Scene 1', layer(1, [one(2, 'a')]))]);
    const plan = planOf(doc);
    expect([plan.clips, plan.oneState]).toEqual([{}, false]);
    const page = pageWith(doc);
    expect(Object.keys(page.sound!).sort()).toEqual(['buttons', 'items', 'keys']);
    expect(openHtmlSounds(page)!.clips).toBeNull();
  });

  it('o Button da página toca Over, Down, Hit e Up como o do palco', () => {
    const states = [0, 1, 2, 3].map((i) => sounding(key(i, 1, rect(0, 0, 20, 20)), ['u', 'o', 'd', 'h'][i]!, i === 3 ? 'stream' : 'event'));
    const button = symbol('btn', 'button', layer(1, states));
    const doc = docWith([item('u'), item('o'), item('d'), item('h')], [timeline('Scene 1', layer(1, [key(0, 2, emptyShape(), [instance('btn', 'button')])]))], [button]);
    const plan = planOf(doc);
    expect([plan.items.length, plan.keys, Object.keys(plan.buttons), plan.streams]).toEqual([4, [], ['btn'], 0]);
    expect(htmlHasSound(doc)).toBe(true);
    const opened = openHtmlSounds(pageWith(doc))!;
    const page = opened.buttons.get('btn')!;
    for (const passage of ['over', 'down', 'hit', 'up'] as const) {
      const stage = buttonSounds(SILENT, { media: doc.media!, fps: 10, owner: 1 }, button, passage, 2).cues;
      const got = passageSounds(SILENT, page, passage, 2).cues;
      expect(got.map((c) => [plan.items[Number(c.item.id.slice(1))]!.item.id, c.kind, c.at, cueUntil(c)])).toEqual(stage.map((c) => [c.item.id, c.kind, c.at, cueUntil(c)]));
      expect(got.length).toBe(1);
    }
    expect(buttonPassages<string>({ over: null, held: null }, { over: 'x', held: null }, (a, b) => a === b)).toEqual([{ target: 'x', passage: 'over' }]);
  });

  it('o MP3 vai como o arquivo; o de taxa baixa e o que não decodifica vão em WAV', () => {
    // Um quadro MPEG 1 camada III de 44,1 kHz e um MPEG 2.5 de 11,025 kHz.
    const frame = (b1: number, b2: number, size: number): Uint8Array => Uint8Array.from({ length: size }, (_, i) => [0xff, b1, b2, 0xc0][i] ?? 0);
    const high = item('a', 1, { mp3: frame(0xfb, 0x90, 417) });
    const low = item('b', 1, { mp3: frame(0xe3, 0x80, 417) });
    expect([mp3ForPage(high), mp3ForPage(low), mp3ForPage(item('c'))]).toEqual([true, false, false]);
    const doc = docWith([high, low], [timeline('Scene 1', layer(1, [one(2, 'a')]), layer(2, [one(2, 'b')]))]);
    expect(planOf(doc).items.map((x) => x.mp3)).toEqual([true, false]);
    expect(planOf(doc, new Set(['a'])).items.map((x) => x.mp3)).toEqual([false, false]);
  });

  it('as amostras chegam no lugar reservado, do WAV e do MP3; o que falha fica em silêncio', async () => {
    const samples = Uint8Array.from({ length: 8 }, (_, i) => i + 1);
    const wav = { rate: 2, bits: 16, stereo: false, count: 4, uri: toDataUri('audio/wav', wavFile({ rate: 2, bits: 16, stereo: false, samples })) } as const;
    const mp3 = { rate: 3, bits: 16, stereo: false, count: 2, uri: toDataUri('audio/mpeg', Uint8Array.from({ length: 417 }, (_, i) => [0xff, 0xfb, 0x90, 0xc0][i] ?? 0)) } as const;
    const movie = { ...pageMovie(buildHtmlMovie(documentOf([timeline('s', layer(1, [one(1)]))])).movie), sound: { items: [wav, mp3, mp3], keys: [], buttons: {} } };
    const opened = openHtmlSounds(movie)!;
    let calls = 0;
    await fillHtmlSounds(movie, opened, async () => {
      if (calls++ > 0) throw new Error('não abre');
      return [new Float32Array([1, -1, 1])];
    });
    expect(opened.items[0]!.samples).toEqual(samples);
    expect(opened.items[1]!.samples).toEqual(new Uint8Array([255, 127, 0, 128]));
    expect(opened.items[2]!.samples).toEqual(new Uint8Array(4));
  });

  it('a leitura recusa a tabela de som que não fecha', () => {
    const doc = docWith([item('a')], [timeline('Scene 1', layer(1, [one(2, 'a')]))]);
    const good = pageWith(doc);
    expect(readHtmlMovie(good).ok).toBe(true);
    const s = good.sound!;
    const k = s.keys[0]!;
    const bad: unknown[] = [
      { ...s, items: [{ ...s.items[0]!, rate: 4 }] },
      { ...s, items: [{ ...s.items[0]!, count: -1 }] },
      { ...s, items: [{ ...s.items[0]!, uri: 3 }] },
      { ...s, keys: [{ ...k, i: 1 }] },
      { ...s, keys: [{ ...k, n: 3 }] },
      { ...s, keys: [{ ...k, y: 'x' }] },
      { ...s, keys: [{ ...k, r: 65536 }] },
      { ...s, keys: [{ ...k, f: 1, n: 1 }, k] },
      { ...s, keys: [{ ...k, s: { in: 0, out: 1, e: [{ at: 0, left: null, right: 0 }] } }] },
      { ...s, buttons: { x: { n: 0, keys: [] } } },
      { ...s, clips: {} },
      { ...s, clips: { x: { n: 4, keys: [] } } },
      { ...s, clips: 3 },
      { ...s, oneState: true },
    ];
    for (const sound of bad) expect(readHtmlMovie({ ...good, sound }).ok, JSON.stringify(sound)).toBe(false);
    // Com um clipe de verdade: o número de quadros e os keyframes têm de fechar.
    const clip = symbol('mc', 'movieClip', layer(1, [one(3, 'a')]));
    const withClip = pageWith(docWith([item('a')], [timeline('Scene 1', layer(1, [key(0, 2, emptyShape(), [instance('mc', 'movieClip')])]))], [clip]));
    const c = withClip.sound!;
    expect(readHtmlMovie(withClip).ok).toBe(true);
    expect(readHtmlMovie({ ...withClip, sound: { ...c, oneState: true } }).ok).toBe(true);
    for (const sound of [{ ...c, clips: { mc: { ...c.clips!.mc!, n: 4 } } }, { ...c, clips: { mc: { n: 3, keys: [{ ...c.clips!.mc!.keys[0]!, i: 9 }] } } }, { ...c, oneState: false }]) {
      expect(readHtmlMovie({ ...withClip, sound }).ok, JSON.stringify(sound)).toBe(false);
    }
    expect(readHtmlMovie({ ...good, slides: { screens: [], stops: [], number: false } }).ok).toBe(false);
  });
});

/** O filme do documento com a tabela de som, sem os bytes. */
function pageWith(doc: Doc): HtmlMovie {
  const built = buildHtmlMovie(doc, true);
  const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
  const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri: '' }));
  const clips = Object.keys(plan.clips).length > 0 ? { clips: plan.clips } : {};
  return { ...pageMovie(built.movie), sound: { items, keys: plan.keys, buttons: plan.buttons, ...clips } };
}
