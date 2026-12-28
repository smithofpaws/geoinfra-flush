// Contextos de áudio falsos dos testes: guardam o que cada nó tocou, sem saída de verdade.
export interface Node { start: number; offset: number; stops: number[]; samples: number; rate: number }

export function fakeContext() {
  const nodes: Node[] = [];
  const buffers: Float32Array[][] = [];
  const ctx = {
    currentTime: 10,
    state: 'running',
    destination: {},
    createGain: () => ({ connect: () => undefined }),
    createBuffer: (channels: number, length: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      buffers.push(data);
      return { length, sampleRate: rate, getChannelData: (i: number) => data[i]! };
    },
    createBufferSource: () => {
      const node = { start: -1, offset: 0, stops: [] as number[], samples: 0, rate: 0 };
      const source = {
        buffer: null as null | { length: number; sampleRate: number },
        connect: () => undefined,
        disconnect: () => undefined,
        start: (at: number, offset: number) => {
          Object.assign(node, { start: at, offset, samples: source.buffer!.length, rate: source.buffer!.sampleRate });
          nodes.push(node);
        },
        stop: (at: number) => void node.stops.push(at),
      };
      return source;
    },
    resume: () => Promise.resolve(),
    suspend: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
  return { ctx, nodes, buffers, open: () => ctx as unknown as AudioContext };
}

export interface SteppedNode {
  readonly when: number;
  readonly offset: number;
  /** Quando soou: `when` ou, se o relógio já tinha passado dele no pedido, o relógio. */
  readonly heard: number;
  /** `when` menos o relógio no pedido. */
  readonly slack: number;
  readonly samples: number;
  readonly rate: number;
  until: number;
}

/**
 * Uma saída que calcula o som em blocos de `step` s. `phase` (s) = onde no passo começa; `latency` (s) = o ouvido atrás do relógio; `declared` = o
 * baseLatency; `cost` = ms que cada trecho leva para ser preparado. O relógio dela (`now`, em ms, para o teste pôr no
 * lugar do performance.now) só anda em advance e no preparo; `timers` adianta junto os temporizadores falsos. `filling`: a saída começa do zero e se
 * enche, com dois passos saindo juntos no primeiro salto; a leitura do relógio dela é a do último salto e, até o som ser ouvido, o instante do
 * contexto fica preso perto de 0.
 */
export function steppedOutput(o: { timers: (ms: number) => void; step: number; phase?: number; latency?: number; declared?: number; cost?: number; filling?: boolean }) {
  const { step, phase = 0, latency = 0, declared, cost = 0, filling = false } = o;
  const base = 1;
  let ms = 0;
  const jumps = (): number => Math.floor((ms / 1000 + phase) / step);
  const read = (): number => (filling ? (jumps() === 0 ? 0 : (jumps() + 1) * step) : base + jumps() * step);
  const nodes: SteppedNode[] = [];
  const ctx = {
    get currentTime() {
      return read();
    },
    ...(declared === undefined ? {} : { baseLatency: declared }),
    state: 'running',
    destination: {},
    createGain: () => ({ connect: () => undefined }),
    createBuffer: (channels: number, length: number, rate: number) => {
      ms += cost;
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { length, sampleRate: rate, getChannelData: (i: number) => data[i]! };
    },
    createBufferSource: () => {
      let node: SteppedNode | null = null;
      const source = {
        buffer: null as null | { length: number; sampleRate: number },
        connect: () => undefined,
        disconnect: () => undefined,
        start: (when: number, offset: number) => {
          node = { when, offset, heard: Math.max(when, read()), slack: when - read(), samples: source.buffer!.length, rate: source.buffer!.sampleRate, until: Infinity };
          nodes.push(node);
        },
        stop: (at: number) => void (node!.until = at),
      };
      return source;
    },
    getOutputTimestamp: () =>
      filling
        ? { contextTime: Math.max(0.0001, (jumps() + 1) * step - latency), performanceTime: (jumps() * step - phase) * 1000 }
        : { contextTime: base + phase + ms / 1000 - latency, performanceTime: ms },
    resume: () => Promise.resolve(),
    suspend: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
  /** O tempo passa, com os temporizadores falsos. */
  const advance = (by: number): void => {
    for (let left = by; left > 0; left -= 5) {
      const slice = Math.min(5, left);
      ms += slice;
      o.timers(slice);
    }
  };
  return { open: () => ctx as unknown as AudioContext, nodes: nodes as readonly SteppedNode[], advance, now: (): number => ms };
}
