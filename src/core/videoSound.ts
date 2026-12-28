// O som do vídeo exportado (MP4 e WebM): os itens da lista "Sound format:" e a proposta dela, a configuração do encoder de áudio, a sobra e o corte dos
// pacotes e por que um vídeo saiu sem som. O original não tem estes formatos: o modelo é a janela do Windows AVI dele. Puro.

import type { Doc } from './document';
import { slideSoundTracks } from './htmlCanvas/sounds';
import type { MixChannels } from './movieSound';
import { slideShowPlan } from './slideshow';
import type { VideoFormat, VideoMovie } from './videoExport';

export type VideoSound = 'disable' | 'mono' | 'stereo';
export const VIDEO_SOUND_LABEL = 'Sound format:';
/** Só os formatos que mudam o arquivo: o AAC e o Opus não aceitam as outras taxas nem têm bits por amostra. */
export const VIDEO_SOUND_LIST: readonly { readonly value: VideoSound; readonly label: string }[] = [
  { value: 'disable', label: 'Disable' },
  { value: 'mono', label: '44kHz Mono' },
  { value: 'stereo', label: '44kHz Stereo' },
];

/**
 * A proposta da janela, como no original: o formato mais alto entre os sons postos em quadros (camada escondida e Stop contam; a Library e o interior dos
 * símbolos, não). `scene` = índice da cena aberta; null = todas (quem exporta sem janela).
 * Numa apresentação `scene` não conta: valem as telas que aparecem, sem as camadas escondidas, porque só esses sons podem sair.
 */
export function proposedVideoSound(doc: Doc, scene: number | null): VideoSound {
  const plan = slideShowPlan(doc);
  let found: VideoSound = 'disable';
  if (plan) {
    for (const k of slideSoundTracks(doc, plan).tracks.flatMap((t) => t.keys)) {
      if (k.item.stereo) return 'stereo';
      found = 'mono';
    }
    return found;
  }
  const items = new Map((doc.media ?? []).flatMap((m) => (m.kind === 'sound' ? [[m.id, m] as const] : [])));
  const timelines = scene === null ? doc.timelines : doc.timelines.slice(scene, scene + 1);
  for (const t of timelines) {
    for (const layer of t.layers) {
      for (const k of layer.keyframes) {
        const item = k.sound?.mediaId === undefined ? undefined : items.get(k.sound.mediaId);
        if (!item) continue;
        if (item.stereo) return 'stereo';
        found = 'mono';
      }
    }
  }
  return found;
}

/** A trilha fica inteira na memória (260 MB em 3 h de estéreo): acima disto o vídeo sai sem som. */
export const MAX_VIDEO_SOUND_SECONDS = 3 * 3600;

export interface VideoSoundLoss {
  readonly format: VideoFormat;
  readonly reason: 'encoder' | 'length';
}

/** null = Disable. `canEncode` = a máquina codifica o áudio deste formato. */
export function videoSoundPlan(movie: VideoMovie, sound: VideoSound, canEncode: boolean): { readonly channels: MixChannels } | { readonly lost: VideoSoundLoss } | null {
  if (sound === 'disable') return null;
  if (movie.frameCount / movie.fps > MAX_VIDEO_SOUND_SECONDS) return { lost: { format: movie.format, reason: 'length' } };
  if (!canEncode) return { lost: { format: movie.format, reason: 'encoder' } };
  return { channels: sound === 'mono' ? 1 : 2 };
}

export function videoSoundLines(fileName: string, lost: VideoSoundLoss): string[] {
  const why =
    lost.reason === 'length'
      ? 'the movie is longer than 3 hours.'
      : lost.format === 'mp4'
        ? 'this computer cannot encode AAC audio. WebM keeps the sound.'
        : 'this computer cannot encode Opus audio.';
  return [`"${fileName}" was exported without sound: ${why}`];
}

/** Estrutura do AudioEncoderConfig do WebCodecs, sem o tipo do DOM. */
export interface AudioEncoderSettings {
  readonly codec: 'mp4a.40.2' | 'opus';
  readonly sampleRate: 44100;
  readonly numberOfChannels: MixChannels;
  readonly bitrate: number;
  /** Só no MP4. */
  readonly aac?: { readonly format: 'aac' };
  /** Só no WebM. */
  readonly opus?: { readonly format: 'opus' };
}

/** 96 kbps por canal, fixo: a Quality da janela é só da imagem. */
export function audioEncoderSettings(format: VideoFormat, channels: MixChannels): AudioEncoderSettings {
  const base = { sampleRate: 44100 as const, numberOfChannels: channels, bitrate: 96000 * channels };
  return format === 'mp4' ? { codec: 'mp4a.40.2', ...base, aac: { format: 'aac' } } : { codec: 'opus', ...base, opus: { format: 'opus' } };
}

/**
 * Silêncio que o encoder recebe antes e depois da mistura, em amostras de 44,1 kHz. Sem o da frente as primeiras 1024 amostras do AAC saem estragadas; o de
 * trás garante os pacotes que cobrem o fim.
 */
export const SOUND_PADDING: Readonly<Record<VideoFormat, { readonly lead: number; readonly tail: number }>> = {
  mp4: { lead: 1024, tail: 1024 },
  webm: { lead: 0, tail: 1764 },
};

export interface SoundEncoderOutput {
  readonly packets: readonly Uint8Array[];
  /** AudioSpecificConfig (AAC) ou OpusHead (Opus). */
  readonly description: Uint8Array;
}

/** A faixa pronta para o contêiner. `skip` (descartado na frente) e `samples` contam em `hz`. */
export interface EncodedSound {
  readonly channels: MixChannels;
  readonly description: Uint8Array;
  readonly hz: 44100 | 48000;
  readonly packetSamples: 1024 | 960;
  readonly packets: readonly Uint8Array[];
  readonly skip: number;
  readonly samples: number;
}

/** `samples` = as da mistura entregue (44,1 kHz, sem o silêncio). Só ficam os pacotes precisos. */
export function encodedSoundOf(format: VideoFormat, channels: MixChannels, samples: number, output: SoundEncoderOutput): EncodedSound {
  const { description } = output;
  const mp4 = format === 'mp4';
  if (description.length < (mp4 ? 1 : 19)) throw new Error('O encoder de áudio não devolveu a configuração (description)');
  const hz = mp4 ? 44100 : 48000;
  const packetSamples = mp4 ? 1024 : 960;
  // No Opus o pre-skip está no OpusHead (bytes 10 e 11, little-endian).
  const skip = mp4 ? SOUND_PADDING.mp4.lead : description[10]! | (description[11]! << 8);
  const kept = Math.round((samples * hz) / 44100);
  const needed = Math.ceil((skip + kept) / packetSamples);
  if (output.packets.length < needed) throw new Error(`O encoder de áudio devolveu ${output.packets.length} pacotes (precisos ${needed})`);
  return { channels, description, hz, packetSamples, packets: output.packets.slice(0, needed), skip, samples: kept };
}
