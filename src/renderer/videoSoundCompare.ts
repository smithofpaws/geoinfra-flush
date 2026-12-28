// A prova do som do vídeo gravado (e2e `compareVideo` com `sound`): o arquivo é decodificado inteiro pelo decodeAudioData do Chromium e comparado com a mistura
// do documento (comprimento, atraso e erro) e, com `sync`, tocado num <video> para medir a hora do som contra a hora em que o quadro é apresentado. Nada soa: o
// ganho antes da saída é 0 (o volume do sistema não é tocado).

import type { Doc } from '../core/document';
import type { SlideMovie } from '../core/slideMovie';
import { movieMixer, movieSampleAt, movieSoundOf, MIX_HZ, type MixChannels } from '../core/movieSound';

export interface SoundCompareInput {
  readonly channels: MixChannels;
  /** O quadro (de 1) em que começa o segundo som, para medir a sincronia tocando. */
  readonly sync?: { readonly frame: number };
}

export interface SoundCompareResult {
  readonly channels: number;
  /** Amostras de 44,1 kHz decodificadas e as da mistura até o último quadro do arquivo. */
  readonly length: number;
  readonly expected: number;
  /** O atraso (em amostras) de menor erro, entre −300 e 300. */
  readonly lag: number;
  /** Erro RMS dividido pelo RMS da mistura, nesse atraso. */
  readonly error: number;
  /** A hora do som menos a do quadro, em ms; null sem `sync`. */
  readonly syncMs: number | null;
}

const MAX_LAG = 300;
/** Quanto da mistura entra na procura do atraso (4 s). */
const LAG_WINDOW = 4 * MIX_HZ;

export async function compareSound(bytes: Uint8Array, format: 'mp4' | 'webm', doc: Doc, frames: number, input: SoundCompareInput, slides: SlideMovie | null = null): Promise<SoundCompareResult> {
  const decoded = await new OfflineAudioContext(input.channels, 1, MIX_HZ).decodeAudioData(bytes.slice().buffer as ArrayBuffer);
  const expected = movieSampleAt(frames, doc.frameRate);
  const mix = movieMixer(movieSoundOf(doc, input.channels, slides)).next(expected);
  const got = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c));
  /** A soma dos quadrados da diferença nas primeiras `count` amostras, com o decodificado `lag` amostras atrasado. */
  const squares = (lag: number, count: number): number => {
    let sum = 0;
    mix.forEach((want, c) => {
      const data = got[Math.min(c, got.length - 1)]!;
      for (let i = 0; i < count; i++) {
        const d = (data[i + lag] ?? 0) - want[i]!;
        sum += d * d;
      }
    });
    return sum;
  };
  let lag = 0;
  let best = Infinity;
  for (let at = -MAX_LAG; at <= MAX_LAG; at++) {
    const sum = squares(at, Math.min(expected, LAG_WINDOW));
    if (sum < best) [best, lag] = [sum, at];
  }
  const power = mix.reduce((n, c) => n + c.reduce((s, v) => s + v * v, 0), 0);
  return {
    channels: decoded.numberOfChannels,
    length: decoded.length,
    expected,
    lag,
    error: power > 0 ? Math.sqrt(squares(lag, expected) / power) : Math.sqrt(squares(lag, expected)),
    syncMs: input.sync ? await playedSync(bytes, format, doc.frameRate, input.sync.frame) : null,
  };
}

/** Passa o som adiante e avisa cada começo depois de 50 ms de silêncio, com a hora no relógio do contexto. */
const ONSET_WORKLET = `
registerProcessor('onsets', class extends AudioWorkletProcessor {
  constructor() { super(); this.quiet = Infinity; }
  process(inputs, outputs) {
    const input = inputs[0];
    for (let i = 0; input.length && i < input[0].length; i++) {
      const loud = input.some((c) => Math.abs(c[i]) > 0.02);
      if (loud && this.quiet > sampleRate / 20) this.port.postMessage(currentTime + i / sampleRate);
      this.quiet = loud ? 0 : this.quiet + 1;
    }
    return true;
  }
});
`;

/**
 * Toca o arquivo: a hora em que o segundo som começa menos a hora em que o quadro `frame` é apresentado, em ms. A latência de saída do aparelho fica de fora:
 * `getOutputTimestamp` dá a hora em que a amostra é ouvida, e o quadro do <video> ligado ao grafo não é atrasado por ela, que é da máquina e não do arquivo.
 */
async function playedSync(bytes: Uint8Array, format: 'mp4' | 'webm', fps: number, frame: number): Promise<number> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' }));
  const module = URL.createObjectURL(new Blob([ONSET_WORKLET], { type: 'text/javascript' }));
  const context = new AudioContext({ sampleRate: MIX_HZ });
  const video = document.createElement('video');
  try {
    await context.audioWorklet.addModule(module);
    const node = new AudioWorkletNode(context, 'onsets');
    const onsets: number[] = [];
    node.port.onmessage = (e: MessageEvent<number>) => onsets.push(e.data);
    const mute = new GainNode(context, { gain: 0 });
    video.preload = 'auto';
    video.src = url;
    document.body.append(video);
    context.createMediaElementSource(video).connect(node).connect(mute).connect(context.destination);
    let shown: number | null = null;
    const watch = (_now: number, meta: VideoFrameCallbackMetadata): void => {
      // O primeiro quadro apresentado cujo tempo já é o do quadro pedido.
      if (shown === null && meta.mediaTime >= (frame - 1) / fps - 1e-3) shown = meta.expectedDisplayTime;
      else video.requestVideoFrameCallback(watch);
    };
    video.requestVideoFrameCallback(watch);
    const ended = new Promise<void>((resolve, reject) => {
      video.onended = () => resolve();
      video.onerror = () => reject(new Error(video.error?.message || 'o <video> não tocou o arquivo'));
      setTimeout(() => reject(new Error('o arquivo não acabou de tocar em 30 s')), 30000);
    });
    await context.resume();
    await video.play();
    await ended;
    const stamp = context.getOutputTimestamp();
    const second = onsets[1];
    if (second === undefined || shown === null) throw new Error(`sincronia sem medida: ${onsets.length} começos de som, quadro ${shown === null ? 'não ' : ''}apresentado`);
    return stamp.performanceTime! + (second - stamp.contextTime!) * 1000 - shown - context.outputLatency * 1000;
  } finally {
    video.remove();
    await context.close();
    URL.revokeObjectURL(url);
    URL.revokeObjectURL(module);
  }
}
