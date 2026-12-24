// Só do e2e: grava o som do Test Movie. O player liga cada pedaço de som direto na saída do contexto dele: AudioNode.connect é embrulhado antes de o
// player existir, e o que vai à saída vai também ao gravador, através de um atraso que cobre o carregamento do módulo (nada do começo se perde).
import { recordSound, type SoundRecorder } from './soundRecorder';
import type { SoundRecording } from './soundProbe';

const DELAY_SECONDS = 2;

export function installTestMovieSoundProbe(): void {
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
  const link = (from: AudioNode, to: AudioNode) => void connect.call(from, to);
  let delay: DelayNode | null = null;
  let recorder: Promise<SoundRecorder> | null = null;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    const to = args[0];
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
      if (!delay) {
        const context = this.context;
        const tap = new DelayNode(context, { delayTime: DELAY_SECONDS, maxDelayTime: DELAY_SECONDS });
        delay = tap;
        // Ligado à saída por um ganho zero desde já: sem saída, o atraso só é processado quando o gravador chega, e o começo do primeiro som se perde.
        const sink = new GainNode(context, { gain: 0 });
        link(tap, sink);
        link(sink, context.destination);
        recorder = recordSound(context, link).then((r) => {
          link(tap, r.input);
          return r;
        });
      }
      if (this.context === delay.context) link(this, delay);
    }
    return (connect as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof AudioNode.prototype.connect;
  window.probeSound = {
    async start() {},
    async stop(): Promise<SoundRecording> {
      if (!recorder) throw new Error('o filme não ligou som algum');
      // O que está no atraso ainda vai chegar.
      await new Promise((r) => setTimeout(r, DELAY_SECONDS * 1000));
      return { ...(await (await recorder).stop()), shown: [] };
    },
  };
}
