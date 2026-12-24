import { placeBlocks } from '../core/soundCheck';

// Só do e2e: o código injetado na página exportada, antes do primeiro gesto, para gravar o que ela manda à saída (o AudioNode.connect embrulhado). O gravador liga direto na soma: a saída da
// página só abre uns 150 ms depois do gesto, e o módulo dele carrega antes. Sem DelayNode no caminho (com ele, só o primeiro trecho de um som longo chegava ao gravador). Devolve o mesmo que a sonda
// da interface e, a cada troca de quadro, o instante ouvido e o quadro (a partir de 0).

export const PAGE_SOUND_PROBE = `(() => {
  const placeBlocks = ${placeBlocks.toString()};
  const PROCESSOR = "registerProcessor('nf-page-probe', class extends AudioWorkletProcessor { process(inputs) { const input = inputs[0]; const left = input.length ? input[0].slice() : new Float32Array(128); const right = input.length > 1 ? input[1].slice() : left.slice(); this.port.postMessage({ frame: currentFrame, left, right }, [left.buffer, right.buffer]); return true; } });";
  const connect = AudioNode.prototype.connect;
  const link = (from, to) => void connect.call(from, to);
  const blocks = [];
  const shown = [];
  let tapped = null;
  let recorder = null;
  AudioNode.prototype.connect = function (...args) {
    const to = args[0];
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
      if (!tapped) {
        const context = this.context;
        tapped = context;
        const url = URL.createObjectURL(new Blob([PROCESSOR], { type: 'application/javascript' }));
        recorder = context.audioWorklet.addModule(url).then(() => {
          const node = new AudioWorkletNode(context, 'nf-page-probe', { channelCount: 2, channelCountMode: 'explicit' });
          node.port.onmessage = (e) => void blocks.push(e.data);
          link(node, context.destination);
          return node;
        });
        let last = -1;
        const watch = () => {
          // A saída de um filme de teste abre antes de a página publicar o estado.
          const frame = window.CanvasPlayer && window.CanvasPlayer.state().movieFrame;
          const stamp = context.getOutputTimestamp();
          if (frame !== undefined && frame !== last && stamp.contextTime > 0) {
            last = frame;
            shown.push([stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000, frame]);
          }
          requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      }
      if (this.context === tapped) {
        const from = this;
        recorder.then((node) => link(from, node));
      }
    }
    return connect.apply(this, args);
  };
  const base64 = (data) => {
    const bytes = new Uint8Array(data.buffer);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };
  window.probeSound = {
    async start() {},
    async stop() {
      if (!recorder) throw new Error('a página não ligou som algum');
      await new Promise((r) => setTimeout(r, 100));
      const node = await recorder;
      node.port.close();
      node.disconnect();
      const first = blocks.length ? blocks[0].frame : 0;
      const { starts, length, lost } = placeBlocks(blocks.map((b) => b.frame), 128);
      const left = new Float32Array(length);
      const right = new Float32Array(length);
      blocks.forEach((b, k) => {
        left.set(b.left, starts[k]);
        right.set(b.right, starts[k]);
      });
      const rateHz = tapped.sampleRate;
      return { rateHz, startTime: first / rateHz, left: base64(left), right: base64(right), lost, shown };
    },
  };
})()`;

/** Conta os AudioContext que a página cria (roda antes do código dela): sem gesto não nasce nenhum. */
export const PAGE_CONTEXT_COUNTER = `(() => {
  window.__nfContexts = 0;
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(...args) {
      super(...args);
      window.__nfContexts++;
    }
  };
})()`;
