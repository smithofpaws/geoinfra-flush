// Só do e2e: grava o que chega a um nó de áudio, com o número da amostra de cada bloco. Os blocos que não chegaram voltam como trechos perdidos.

import { placeBlocks } from '../core/soundCheck';

export interface RecordedSound {
  readonly rateHz: number;
  /** Instante do contexto (s) da primeira amostra gravada. */
  readonly startTime: number;
  /** Float32 little-endian em base64, um por canal. */
  readonly left: string;
  readonly right: string;
  /** Trechos [de, até) em amostras da gravação que não chegaram (ficam em silêncio). */
  readonly lost: readonly (readonly [number, number])[];
}

export interface SoundRecorder {
  /** O nó a que a fonte se liga. */
  readonly input: AudioNode;
  stop(): Promise<RecordedSound>;
}

const PROCESSOR = `registerProcessor('flush-probe', class extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    const left = input.length ? input[0].slice() : new Float32Array(128);
    const right = input.length > 1 ? input[1].slice() : left.slice();
    this.port.postMessage({ frame: currentFrame, left, right }, [left.buffer, right.buffer]);
    return true;
  }
});`;

const base64 = (data: Float32Array): string => {
  const bytes = new Uint8Array(data.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/** O módulo entra uma vez por contexto: registrar o mesmo processador de novo falha. */
const loaded = new WeakMap<AudioContext, Promise<void>>();

function load(context: AudioContext): Promise<void> {
  let module = loaded.get(context);
  if (!module) {
    const url = URL.createObjectURL(new Blob([PROCESSOR], { type: 'application/javascript' }));
    module = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    loaded.set(context, module);
  }
  return module;
}

/** `connect` liga dois nós sem passar por quem tenha embrulhado AudioNode.connect. */
export async function recordSound(context: AudioContext, connect: (from: AudioNode, to: AudioNode) => void = (from, to) => void from.connect(to)): Promise<SoundRecorder> {
  await load(context);
  const blocks: { frame: number; left: Float32Array; right: Float32Array }[] = [];
  const node = new AudioWorkletNode(context, 'flush-probe', { channelCount: 2, channelCountMode: 'explicit' });
  node.port.onmessage = (e) => void blocks.push(e.data);
  // O nó precisa chegar à saída para ser processado; a saída dele é silêncio.
  connect(node, context.destination);
  return {
    input: node,
    async stop() {
      // Os blocos ainda a caminho chegam antes de montar a gravação.
      await new Promise((r) => setTimeout(r, 100));
      node.port.close();
      node.disconnect();
      const first = blocks[0]?.frame ?? 0;
      const { starts, length, lost } = placeBlocks(blocks.map((b) => b.frame), 128);
      const left = new Float32Array(length);
      const right = new Float32Array(length);
      blocks.forEach((b, k) => {
        left.set(b.left, starts[k]!);
        right.set(b.right, starts[k]!);
      });
      const rateHz = context.sampleRate;
      return { rateHz, startTime: first / rateHz, left: base64(left), right: base64(right), lost };
    },
  };
}
