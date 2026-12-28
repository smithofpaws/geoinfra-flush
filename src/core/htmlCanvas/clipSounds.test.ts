// As linhas do tempo dos Movie Clips na conta do som: quando cada som entra, o que a volta e a saída fazem, os Buttons e a entrega à frente da imagem.
import { describe, expect, it } from 'vitest';
import { createDocument, FACTORY_FRAME_SOUND, type Doc, type Keyframe, type SoundItem, type SoundSync, type SymbolItem, type Timeline } from '../document';
import { publishSettingsOf, setPublishSettings } from '../publish';
import { emptyShape } from '../shape';
import { cueUntil, SILENT } from '../soundPlay';
import { resolveInstances } from '../symbol';
import { buildHtmlMovie } from './build';
import { advanceClipSounds, clipFramesOf, joinClipHead, seatClipHead, type HeldButton } from './clipSounds';
import { at, deckDocument, instance, key, layer, pageMovie, rect, symbol, timeline } from './htmlScenario';
import type { HtmlMovie } from './movie';
import { initialPlayerState, openHtmlMovie, playerPointer, playerTick } from './player';
import { htmlSoundPlan, openHtmlSounds, type OpenedSounds, type SoundHead } from './sounds';

const item = (id: string, seconds: number): SoundItem => ({
  kind: 'sound', id, name: id, rate: 2, bits: 16, stereo: false, sampleCount: Math.round(seconds * 22050), samples: new Uint8Array(Math.round(seconds * 22050) * 2),
});
const sounded = (k: Keyframe, mediaId: string, sync: SoundSync = 'event', repeat = 1): Keyframe => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId, sync, repeat } });
const boxed = (frames: number) => layer(1, [key(0, frames, rect(0, 0, 20, 20))]);
/** Um Movie Clip de `frames` quadros com o som no quadro `frame` (a partir de 0). */
const clip = (id: string, frames: number, media: string, sync: SoundSync = 'event', frame = 0): SymbolItem =>
  symbol(id, 'movieClip', boxed(frames), layer(2, [...(frame ? [key(0, frame)] : []), sounded(key(frame, frames - frame), media, sync)]));
/** O documento a 10 fps, com os sons na Library desde a resolução. */
const docWith = (timelines: Timeline[], library: SymbolItem[], media = [item('a', 3), item('b', 0.5)]): Doc =>
  resolveInstances({ ...createDocument('teste'), frameRate: 10, media, timelines, library });
/** As instâncias resolvidas com a mídia: keyframe de som sem mídia perde o som. */
const movie = (timelines: Timeline[], library: SymbolItem[], script = 3): { doc: Doc; page: HtmlMovie; opened: OpenedSounds; names: string[] } => {
  let doc: Doc = docWith(timelines, library);
  doc = setPublishSettings(doc, { ...publishSettingsOf(doc), script: script as 2 | 3 });
  const built = buildHtmlMovie(doc, true);
  const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
  const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri: '' }));
  const page: HtmlMovie = { ...pageMovie(built.movie), sound: { items, keys: plan.keys, buttons: plan.buttons, clips: plan.clips, ...(plan.oneState ? { oneState: true as const } : {}) } };
  return { doc, page, opened: openHtmlSounds(page)!, names: plan.items.map((i) => i.item.id) };
};
const UP: HeldButton = { over: null, down: null };

/** Anda os tiques 0 a `last`, um de cada vez, 0,5 s à frente. `held` por tique. */
function play(m: ReturnType<typeof movie>, last: number, held: (tick: number) => HeldButton = () => UP, from = 0, start: SoundHead = { sounding: SILENT, next: 0 }): SoundHead {
  let head = start;
  const { frames } = m.opened.movie;
  for (let tick = from; tick <= last; tick++) {
    const clock = { tick, frame: tick % frames, at: tick / 10 };
    head = advanceClipSounds(m.opened.clips!, head, clock, 0, clock.at + 0.5, { held: held(tick), from: clock.at });
  }
  return head;
}
const brief = (m: ReturnType<typeof movie>, head: SoundHead, until = 100) =>
  head.sounding.cues.filter((c) => c.at < until).map((c) => [m.names[Number(c.item.id.slice(1))], c.kind, +c.at.toFixed(2), +(cueUntil(c) - c.at).toFixed(2)]);

const placed = (frames: number, ...ids: string[]) => timeline('Scene 1', layer(1, [key(0, frames, emptyShape(), ids.map((id) => instance(id, 'movieClip')))]));

describe('o som dos Movie Clips', () => {
  it('o som do clipe toca quando ele entra no quadro, a cada volta dele', () => {
    const m = movie([placed(20, 'm')], [clip('m', 4, 'b', 'event', 1)]);
    expect(brief(m, play(m, 10), 1.1)).toEqual([['b', 'event', 0.1, 0.5], ['b', 'event', 0.5, 0.5], ['b', 'event', 0.9, 0.5]]);
  });

  it('na volta do filme o clipe continua e os sons do primeiro quadro dele são dados de novo', () => {
    const m = movie([placed(10, 'm')], [clip('m', 4, 'b')]);
    // O clipe dá a volta nos tiques 4 e 8; no 10 a raiz volta e o quadro 1 dele toca de novo, sem ele recomeçar (o próximo é o 12).
    expect(brief(m, play(m, 12), 1.3).map((c) => c[2])).toEqual([0, 0.4, 0.8, 1, 1.2]);
  });

  it('um Stream num clipe de um quadro fica mudo', () => {
    const m = movie([placed(10, 'u', 'm')], [clip('u', 1, 'a', 'stream'), clip('m', 4, 'b')]);
    expect(brief(m, play(m, 5), 1).map((c) => c[0])).toEqual(['b', 'b', 'b']);
  });

  it('o Event segue quando o clipe sai, o Stream para e o som do quadro da saída ainda toca', () => {
    const gone = timeline('Scene 1', layer(1, [key(0, 4, emptyShape(), [instance('e', 'movieClip'), instance('s', 'movieClip')]), key(4, 20)]));
    const m = movie([gone], [clip('e', 4, 'a'), clip('s', 8, 'a', 'stream')]);
    const cues = brief(m, play(m, 10), 1.1);
    // O clipe de Event dá a volta no tique 4, o mesmo em que sai: o som do quadro 1 dele toca mais uma vez e segue inteiro.
    expect(cues.filter((c) => c[1] === 'event')).toEqual([['a', 'event', 0, 3], ['a', 'event', 0.4, 3]]);
    expect(cues.filter((c) => c[1] === 'stream')).toEqual([['a', 'stream', 0, 0.4]]);
  });

  it('o Stream que dá a volta no quadro da saída para com o clipe', () => {
    const gone = timeline('Scene 1', layer(1, [key(0, 4, emptyShape(), [instance('s', 'movieClip')]), key(4, 20)]));
    const m = movie([gone], [clip('s', 4, 'a', 'stream')]);
    expect(brief(m, play(m, 10), 1.1)).toEqual([['a', 'stream', 0, 0.4]]);
  });

  it('a cena nova recomeça o clipe', () => {
    const one = (name: string) => timeline(name, layer(1, [key(0, 6, emptyShape(), [instance('m', 'movieClip')])]));
    const m = movie([one('um'), one('dois')], [clip('m', 4, 'b')]);
    expect(brief(m, play(m, 9), 1).map((c) => c[2])).toEqual([0, 0.4, 0.6]);
  });
});

/** Um Button com um clipe no Over, e outro no mesmo keyframe dos três estados. */
const buttonDoc = (script: number) => {
  const inner = [clip('o', 4, 'b'), clip('t', 4, 'a')];
  const button = symbol(
    'btn', 'button',
    layer(1, [key(0, 4, rect(0, 0, 40, 40))]),
    layer(2, [key(0, 1), key(1, 1, emptyShape(), [instance('o', 'movieClip')]), key(2, 2)]),
    layer(3, [key(0, 4, emptyShape(), [instance('t', 'movieClip')])]),
  );
  return movie([timeline('Scene 1', layer(1, [key(0, 40, emptyShape(), [instance('btn', 'button', at(100, 100))])]))], [...inner, button], script);
};

describe('os Buttons com clipes', () => {
  it('os três estados do Button vivem juntos ou só o que está à vista', () => {
    const all = buttonDoc(3);
    const got = brief(all, play(all, 2), 0.1).map((c) => c[0]).sort();
    // O clipe dos três estados toca em três cópias e o do Over toca sem o mouse.
    expect(got).toEqual(['a', 'a', 'a', 'b']);
    const shown = buttonDoc(2);
    expect(brief(shown, play(shown, 2), 0.1).map((c) => c[0])).toEqual(['a']);
  });

  it('um Button que muda refaz só o que ainda não soou', () => {
    const m = buttonDoc(2);
    const state = initialPlayerState(openHtmlMovie(m.page));
    const over = playerPointer(openHtmlMovie(m.page), state, { kind: 'move', at: [110, 110] }).over!;
    expect(over).not.toBeNull();
    const before = play(m, 3);
    const after = play(m, 6, () => ({ over, down: null }), 4, before);
    const heard = before.sounding.cues.filter((c) => c.at < 0.4);
    for (const c of heard) expect(after.sounding.cues).toContain(c);
    // O clipe do Over nasce no primeiro tique que ainda pode ser ouvido; o dos três estados continua.
    expect(brief(m, after).filter((c) => c[0] === 'b').map((c) => c[2])[0]).toBe(0.4);
    expect(new Set(after.sounding.cues.map((c) => c.id)).size).toBe(after.sounding.cues.length);
  });

  it('os clipes do som são os do player em todo tique', () => {
    const inner = clip('mc-in', 3, 'b');
    const button = symbol('btn', 'button', boxed(4), layer(2, [key(0, 4, emptyShape(), [instance('mc-in', 'movieClip')])]));
    const outer = symbol('mc-out', 'movieClip', layer(1, [key(0, 1, emptyShape(), [instance('mc-in', 'movieClip', at(5, 5))]), key(1, 2, emptyShape(), [instance('btn', 'button', at(10, 10))])]), layer(2, [sounded(key(0, 3), 'b')]));
    const root = timeline('Scene 1', layer(1, [key(0, 7, emptyShape(), [instance('mc-out', 'movieClip', at(100, 100))]), key(7, 2)]), layer(2, [key(0, 9, emptyShape(), [instance('btn', 'button', at(300, 100))])]));
    const two = timeline('Scene 2', layer(1, [key(0, 5, emptyShape(), [instance('mc-out', 'movieClip', at(100, 100))])]));
    const m = movie([root, two], [inner, button, outer], 2);
    const player = openHtmlMovie(m.page);
    let state = initialPlayerState(player);
    let head: SoundHead = { sounding: SILENT, next: 0 };
    for (let tick = 0; tick <= 200; tick++) {
      // Só até o tique de agora, para comparar com a imagem.
      head = advanceClipSounds(m.opened.clips!, head, { tick, frame: tick % 14, at: tick / 10 }, 0, tick / 10 + 1e-9, { held: UP, from: tick / 10 });
      expect([...clipFramesOf(head)].sort(), `tique ${tick}`).toEqual([...state.clips].sort());
      state = playerTick(player, state);
    }
  });
});

describe('a entrega à frente da imagem', () => {
  const m = movie([placed(40, 'm')], [clip('m', 4, 'b')]);

  it('o relógio recomeçado não entrega de novo, nem com um Button logo depois', () => {
    const b = buttonDoc(2);
    const before = play(b, 3);
    // A aba ficou escondida: o tique 4 aparece 5 s depois.
    const late = advanceClipSounds(b.opened.clips!, before, { tick: 4, frame: 4, at: 5.4 }, 0, 5.9, { held: UP, from: 5.4 });
    const over = playerPointer(openHtmlMovie(b.page), initialPlayerState(openHtmlMovie(b.page)), { kind: 'move', at: [110, 110] }).over!;
    const after = advanceClipSounds(b.opened.clips!, late, { tick: 5, frame: 5, at: 5.5 }, 0, 6, { held: { over, down: null }, from: 5.5 });
    expect(after.next).toBeGreaterThan(late.next - 1);
    for (const c of late.sounding.cues.filter((x) => x.at < 5.5)) expect(after.sounding.cues).toContain(c);
    expect(after.sounding.cues.filter((c) => !late.sounding.cues.includes(c)).every((c) => c.at >= 5.5 - 1e-9)).toBe(true);
  });

  it('nada a entregar devolve o mesmo objeto; sentar no estado do player recomeça dali', () => {
    const head = play(m, 3);
    expect(advanceClipSounds(m.opened.clips!, head, { tick: 3, frame: 3, at: 0.3 }, 0, 0.8, { held: UP, from: 0.3 })).toBe(head);
    const player = openHtmlMovie(m.page);
    let state = initialPlayerState(player);
    for (let i = 0; i < 6; i++) state = playerTick(player, state);
    const seated = seatClipHead(m.opened.clips!, head, state);
    expect([seated.next, [...clipFramesOf(seated).values()]]).toEqual([7, [2]]);
    expect(seated.sounding).toBe(head.sounding);
  });
});

describe('o som das telas com a saída abrindo', () => {
  it('a saída que abre leva a espera das telas para o relógio dela', () => {
    const slide = (name: string, parent: string | null, t: Timeline) => ({ name, parent, timeline: t });
    const quiet = (name: string) => timeline(name, layer(1, [key(0, 1)]));
    const sounds = timeline('slide1', layer(1, [key(0, 4), sounded(key(4, 26, emptyShape()), 'a')]));
    const doc = resolveInstances({
      ...deckDocument([slide('presentation', null, quiet('presentation')), slide('slide1', 'presentation', sounds)], [item('a', 3)]),
      frameRate: 10,
    });
    const built = buildHtmlMovie(doc, true);
    const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
    const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri: '' }));
    const page: HtmlMovie = { ...pageMovie(built.movie), sound: { items, keys: [], buttons: {}, screens: plan.screenKeys! } };
    const player = openHtmlMovie(page);
    let state = initialPlayerState(player);
    const clips = openHtmlSounds(page)!.clips!;
    const advance = (head: SoundHead, tick: number, clockAt: number, lead: number): SoundHead =>
      advanceClipSounds(clips, head, { tick, frame: 0, at: clockAt }, 0, clockAt + 0.05, { held: UP, from: clockAt + lead, lead, state });
    // Antes de a saída abrir os instantes são do performance.now, perto de 1000 s; o contexto abre perto de 1 s.
    let head = advance({ sounding: SILENT, next: 0 }, 0, 1000, 0.2);
    head = joinClipHead(head, -999, 1);
    for (let tick = 1; tick <= 4; tick++) {
      state = playerTick(player, state);
      head = advance(head, tick, 1 + tick / 10, 0);
    }
    expect(head.sounding.cues.map((c) => +c.at.toFixed(6))).toEqual([1.4]);
    // Aberta numa saída rápida, a espera acaba: o quadro 4 sai no instante dele.
    const fast = (): SoundHead => {
      state = initialPlayerState(player);
      let h = joinClipHead(advance({ sounding: SILENT, next: 0 }, 0, 1000, 0.2), -999, 1.5, Infinity, 0.05);
      for (let tick = 1; tick <= 4; tick++) {
        state = playerTick(player, state);
        h = advance(h, tick, 1 + tick / 10, 0);
      }
      return h;
    };
    expect(fast().sounding.cues.map((c) => +c.at.toFixed(6))).toEqual([1.4]);
  });
});
