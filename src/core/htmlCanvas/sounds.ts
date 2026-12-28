// Export HTML Canvas: o som. Na exportação, a trilha de cada timeline que toca, os sons usados e o que fica de fora; na página, as trilhas reabertas a partir da tabela do filme e os sons de cada
// passo, entregues um pouco à frente da imagem. Que som toca, quando e de que ponto é decidido em soundPlay.ts: aqui só se leva e se entrega. Puro (a página decodifica o MP3 por parâmetro).

import { FACTORY_FRAME_SOUND, type Doc, type FrameElement, type SoundItem, type SymbolItem, type SymbolType, type Timeline } from '../document';
import { publishSettingsOf } from '../publish';
import { screenTimeline } from '../screenTree';
import { slideShowPlan, type SlideShowPlan } from '../slideshow';
import { soundShapeOf } from '../soundEnvelope';
import { mp3Info, parseWav, pcmSamples } from '../soundImport';
import { enterSoundFrame, settle, soundTrackOf, type SoundKey, type Sounding, type SoundTrack } from '../soundPlay';
import { openClipSounds, type ClipSounds, type ClipTrail } from './clipSounds';
import { fromDataUri } from './dataUri';
import type { HtmlElement, HtmlMovie, HtmlSound, HtmlSoundKey } from './movie';

/** Mais que isto de sons em base64 não cabe com folga num texto do JavaScript. */
export const HTML_SOUND_LIMIT = 400 * 1024 * 1024;
/** A menor taxa de um MP3 dentro da norma (MPEG 1 e 2); abaixo dela nem todo navegador o abre. */
const MP3_PAGE_MIN_HZ = 16000;

export interface HtmlSoundPlan {
  /** Os sons a escrever, na ordem de `HtmlSound.items`; `mp3` = vai o arquivo importado. */
  readonly items: readonly { readonly item: SoundItem; readonly mp3: boolean }[];
  readonly keys: readonly HtmlSoundKey[];
  readonly buttons: HtmlSound['buttons'];
  /** Os sons dos símbolos usados como Movie Clip; vazio sem nenhum. */
  readonly clips: NonNullable<HtmlSound['clips']>;
  /** De um Button vive só o estado à vista (ActionScript 1.0 e 2.0). Falso sem `clips`. */
  readonly oneState: boolean;
  /** Numa apresentação, os keyframes com som de cada tela (`keys` fica vazio); null fora dela. */
  readonly screenKeys: readonly (readonly HtmlSoundKey[])[] | null;
  /** Keyframes de Stream que tocam. */
  readonly streams: number;
  /** Símbolos com som que não toca: usados como Graphic, ou um Stream num Movie Clip de um quadro. */
  readonly innerSymbols: number;
  /** Telas com som que continua mudo, numa apresentação: Stream numa tela de um quadro, ou tela que nunca aparece. */
  readonly screens: number;
}

/** O MP3 vai como arquivo: os quadros são lidos e a taxa é de MPEG 1 ou 2. */
export function mp3ForPage(item: SoundItem): boolean {
  const info = item.mp3 ? mp3Info(item.mp3) : null;
  return info !== null && info.rateHz >= MP3_PAGE_MIN_HZ;
}

const trackOf = (doc: Doc, timelines: readonly Timeline[], hidden = false): SoundTrack => soundTrackOf({ timelines, media: doc.media ?? [], fps: doc.frameRate, owner: 1 }, hidden);
const plays = (keys: readonly SoundKey[]): boolean => keys.some((k) => k.sound.sync !== 'stop');

/** Os símbolos que o filme usa como `type`, na ordem em que a tabela de elementos os cita. */
function symbolsUsedAs(doc: Doc, elements: readonly HtmlElement[], type: SymbolType): SymbolItem[] {
  const ids = new Set<string>();
  for (const e of elements) if (e.k === 'i' && e.r.type === type) ids.add(e.id);
  return [...ids].flatMap((id) => (doc.library ?? []).filter((s) => s.id === id));
}

/**
 * A trilha de cada tela de uma apresentação, por tela de plan.screens: como a página a desenha (sem as camadas escondidas), vazia na que nunca aparece e sem Stream na de um
 * quadro. `muted` = as telas com som que a regra calou.
 */
export function slideSoundTracks(doc: Doc, plan: SlideShowPlan): { readonly tracks: readonly SoundTrack[]; readonly muted: number } {
  const seen = new Set(plan.shown.flat());
  let muted = 0;
  const tracks = plan.screens.map((s, i): SoundTrack => {
    const t = screenTimeline(doc, s.id);
    const track = trackOf(doc, [t ?? { name: s.name, layers: [] }]);
    const keys = !seen.has(i) ? [] : track.frames > 1 ? track.keys : track.keys.filter((k) => k.sound.sync !== 'stream');
    if (plays(track.keys.filter((k) => !keys.includes(k)))) muted++;
    return { ...track, keys };
  });
  return { tracks, muted };
}

/** `elements` = a tabela do filme (diz que símbolos aparecem e como); `wav` = ids dos MP3 que não decodificam. */
export function htmlSoundPlan(doc: Doc, elements: readonly HtmlElement[], wav: ReadonlySet<string>): HtmlSoundPlan {
  const show = slideShowPlan(doc);
  const movie = show ? { ...trackOf(doc, doc.timelines), keys: [] } : trackOf(doc, doc.timelines);
  const { tracks: screenTracks, muted: muteScreens } = show ? slideSoundTracks(doc, show) : { tracks: [] as readonly SoundTrack[], muted: 0 };
  const buttons = symbolsUsedAs(doc, elements, 'button').map((s) => ({ id: s.id, track: trackOf(doc, [s.timeline]) }));
  // Dentro de um Movie Clip a camada escondida também toca: a página a desenha. Num clipe de um quadro o Stream é mudo.
  const clips = symbolsUsedAs(doc, elements, 'movieClip').map((s) => {
    const track = trackOf(doc, [s.timeline], true);
    return { id: s.id, track: track.frames > 1 ? track : { ...track, keys: track.keys.filter((k) => k.sound.sync !== 'stream') } };
  });
  const tracks = [movie, ...screenTracks, ...buttons.map((b) => b.track), ...clips.map((c) => c.track)];
  // Um som usado só por Stop não vai, e o keyframe de Stop dele some.
  const used = new Set(tracks.flatMap((t) => t.keys.filter((k) => k.sound.sync !== 'stop').map((k) => k.item.id)));
  const items: { item: SoundItem; mp3: boolean }[] = [];
  const index = new Map<string, number>();
  const keysOf = (track: SoundTrack): HtmlSoundKey[] =>
    track.keys
      .filter((k) => used.has(k.item.id))
      .map((k) => {
        let i = index.get(k.item.id);
        if (i === undefined) {
          index.set(k.item.id, (i = items.length));
          items.push({ item: k.item, mp3: mp3ForPage(k.item) && !wav.has(k.item.id) });
        }
        const s = soundShapeOf(k.item, k.sound) ? { s: { in: k.sound.in, out: k.sound.out, e: k.sound.envelope } } : {};
        return { f: k.frame, n: k.duration, i, y: k.sound.sync, r: k.sound.repeat, ...s };
      });
  const keys = keysOf(movie);
  const screenKeys = show ? screenTracks.map(keysOf) : null;
  const tableOf = (list: readonly { readonly id: string; readonly track: SoundTrack }[]): Record<string, { n: number; keys: HtmlSoundKey[] }> => {
    const table: Record<string, { n: number; keys: HtmlSoundKey[] }> = {};
    for (const s of list) {
      const own = keysOf(s.track);
      if (own.length > 0) table[s.id] = { n: s.track.frames, keys: own };
    }
    return table;
  };
  const byButton = tableOf(buttons);
  const byClip = tableOf(clips);
  const hasClips = Object.keys(byClip).length > 0;
  const audible = (s: SymbolItem): boolean => plays(trackOf(doc, [s.timeline], true).keys);
  // Os mudos se contam no documento: a tabela do filme não tem a instância sem desenho, e um Graphic só com som é uma.
  const reached = reachedElements(doc);
  const mute = new Set([
    ...symbolsUsedAs(doc, reached, 'graphic').filter(audible),
    ...symbolsUsedAs(doc, reached, 'movieClip').filter((s) => {
      const track = trackOf(doc, [s.timeline], true);
      return track.frames < 2 && track.keys.some((k) => k.sound.sync === 'stream');
    }),
  ].map((s) => s.id));
  return {
    items,
    keys,
    buttons: byButton,
    clips: byClip,
    oneState: hasClips && publishSettingsOf(doc).script !== 3,
    screenKeys,
    streams: [keys, ...(screenKeys ?? []), ...Object.values(byClip).map((c) => c.keys)].reduce((n, list) => n + list.filter((k) => k.y === 'stream').length, 0),
    innerSymbols: mute.size,
    screens: muteScreens,
  };
}

/**
 * Uma instância do símbolo, com o comportamento dado, tem som de Movie Clip: o dela, se é um Movie Clip, ou o de um de dentro. Guarda a resposta por
 * símbolo e não entra em laço.
 */
export function clipSoundCarriers(doc: Doc): (symbolId: string, type: SymbolType) => boolean {
  const sounds = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'sound' && m.sampleCount > 0 ? [m.id] : [])));
  const library = new Map((doc.library ?? []).map((s) => [s.id, s]));
  const memo = new Map<string, boolean>();
  const carries = (symbolId: string, type: SymbolType): boolean => {
    const item = library.get(symbolId);
    if (!item || sounds.size === 0) return false;
    const key = `${type}:${symbolId}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    memo.set(key, false);
    const own = (): boolean => type === 'movieClip' && item.timeline.layers.some((l) => l.keyframes.some((k) => sounds.has(k.sound?.mediaId ?? '')));
    const inside = (elements: readonly FrameElement[]): boolean => elements.some((e) => (e.instance ? carries(e.instance.symbolId, e.instance.type) : inside(e.elements ?? [])));
    const found = own() || item.timeline.layers.some((l) => l.keyframes.some((k) => inside(k.elements)));
    memo.set(key, found);
    return found;
  };
  return carries;
}

/** As instâncias que a cena alcança (por dentro de grupos e de outros símbolos), como a tabela de elementos as citaria. */
function reachedElements(doc: Doc): HtmlElement[] {
  const out: HtmlElement[] = [];
  const seen = new Set<string>();
  const walk = (elements: readonly FrameElement[]): void => {
    for (const e of elements) {
      if (!e.instance) {
        walk(e.elements ?? []);
        continue;
      }
      const { symbolId, type } = e.instance;
      const key = `${type}:${symbolId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const item = (doc.library ?? []).find((s) => s.id === symbolId);
      if (!item) continue;
      out.push({ k: 'i', id: symbolId, r: { type }, t: 0 });
      for (const l of item.timeline.layers) for (const k of l.keyframes) walk(k.elements);
    }
  };
  // A camada guia da cena não vai ao filme. Numa apresentação as cenas são as telas que aparecem em alguma parada.
  const show = slideShowPlan(doc);
  const timelines = show ? [...new Set(show.shown.flat())].flatMap((i) => screenTimeline(doc, show.screens[i]!.id) ?? []) : doc.timelines;
  for (const t of timelines) for (const l of t.layers) if (l.visible && l.layerType !== 'guide') for (const k of l.keyframes) walk(k.elements);
  return out;
}

/** Quantos sons iriam para a página, sem montar o filme (o total dos passos da barra de progresso). */
export const htmlSoundCount = (doc: Doc): number => htmlSoundPlan(doc, reachedElements(doc), new Set()).items.length;

/** Algum som iria para a página? (a caixa da janela). */
export const htmlHasSound = (doc: Doc): boolean => htmlSoundCount(doc) > 0;

// ---- A página ----

export interface OpenedSounds {
  readonly movie: SoundTrack;
  readonly buttons: ReadonlyMap<string, SoundTrack>;
  readonly items: readonly SoundItem[];
  /** null = nenhum clipe com som nem tela: a página usa `advanceSounds`, como sempre. */
  readonly clips: ClipSounds | null;
}

/** As trilhas prontas. As amostras chegam depois, por `fillHtmlSounds`; até lá são silêncio. */
export function openHtmlSounds(movie: HtmlMovie): OpenedSounds | null {
  const sound = movie.sound;
  if (!sound) return null;
  const items = sound.items.map((s, i): SoundItem => {
    const samples = new Uint8Array(s.count * (s.stereo ? 2 : 1) * (s.bits / 8));
    // O silêncio de 8 bits é o meio da faixa.
    if (s.bits === 8) samples.fill(128);
    return { kind: 'sound', id: `s${i}`, name: `s${i}`, rate: s.rate, bits: s.bits, stereo: s.stereo, sampleCount: s.count, samples };
  });
  const track = (keys: readonly HtmlSoundKey[], frames: number): SoundTrack => ({
    frames,
    fps: movie.frameRate,
    owner: 1,
    keys: keys.map((k) => {
      const item = items[k.i]!;
      const section = k.s ? { in: k.s.in, out: k.s.out, envelope: k.s.e } : {};
      return { frame: k.f, duration: k.n, item, sound: { ...FACTORY_FRAME_SOUND, ...section, mediaId: item.id, sync: k.y, repeat: k.r } };
    }),
  });
  const root = track(sound.keys, movie.scenes.reduce((n, s) => n + s.frames.length, 0));
  const tracksOf = (table: HtmlSound['buttons']): Map<string, SoundTrack> => new Map(Object.entries(table).map(([id, b]) => [id, track(b.keys, b.n)]));
  const screens = sound.screens?.map((keys, i) => track(keys, movie.scenes[movie.slides!.screens[i]!.scene]!.frames.length));
  return {
    movie: root,
    buttons: tracksOf(sound.buttons),
    items,
    clips: sound.clips || screens ? openClipSounds(movie, root, tracksOf(sound.clips ?? {}), !sound.oneState, screens) : null,
  };
}

/** O PCM de um MP3, um Float32Array por canal (decodeMp3 da interface). */
export type PageMp3Decoder = (bytes: Uint8Array, rateHz: number, channels: number, sampleCount: number) => Promise<Float32Array[]>;

/**
 * Decodifica um som por vez, cedendo ao laço entre eles, e escreve nas amostras já reservadas por openHtmlSounds (os cues guardam o item, então o PCM é
 * trocado no lugar). O que falha fica em silêncio.
 */
export async function fillHtmlSounds(movie: HtmlMovie, opened: OpenedSounds, decodeMp3: PageMp3Decoder): Promise<void> {
  for (const [i, item] of opened.items.entries()) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      const data = fromDataUri(movie.sound!.items[i]!.uri);
      if (!data) continue;
      let pcm: Uint8Array | undefined;
      if (data.mime === 'audio/mpeg') {
        const info = mp3Info(data.bytes);
        if (info) pcm = pcmSamples(await decodeMp3(data.bytes, info.rateHz, info.channels, info.sampleCount), item.stereo ? 2 : 1, item.sampleCount);
      } else pcm = parseWav(data.bytes)?.samples;
      if (pcm) item.samples.set(pcm.subarray(0, item.samples.length));
    } catch {
      // Sem decodificador para este som: a página segue.
    }
  }
}

/** No instante `at` (s) a imagem mostra o tique `tick`, que é o quadro `frame` do filme. */
export interface PageClock {
  readonly tick: number;
  readonly frame: number;
  readonly at: number;
}

/** O que soa e o próximo tique cujos sons ainda não foram entregues. */
export interface SoundHead {
  readonly sounding: Sounding;
  readonly next: number;
  /** Só com clipes. */
  readonly trail?: ClipTrail;
}

export const SOUND_HEAD_SECONDS = 0.5;

/**
 * Entrega os sons dos tiques que começam antes de `until`, cada tique uma vez (nunca volta, nem com o relógio recomeçado); tira o que acabou em `now`.
 * Um filme de um quadro entra nele só no tique 0: entrar a cada tique dispararia o Event sem parar.
 */
export function advanceSounds(track: SoundTrack, head: SoundHead, clock: PageClock, now: number, until: number): SoundHead {
  let { sounding, next } = head;
  const timeOf = (tick: number): number => clock.at + (tick - clock.tick) / track.fps;
  while ((track.frames > 1 || next === 0) && timeOf(next) < until) {
    const frame = (((clock.frame + next - clock.tick) % track.frames) + track.frames) % track.frames;
    sounding = enterSoundFrame(sounding, track, frame, timeOf(next));
    next++;
  }
  sounding = settle(sounding, now);
  return sounding === head.sounding && next === head.next ? head : { sounding, next };
}
