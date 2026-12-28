import { heardNow } from '../core/soundClock';
import { placeBlocks } from '../core/soundCheck';

// Só do e2e: o código injetado na página exportada, antes do primeiro gesto, para gravar o que ela manda à saída (o AudioNode.connect embrulhado). O gravador liga direto na soma: a saída da
// página só abre uns 150 ms depois do gesto, e o módulo dele carrega antes. Sem DelayNode no caminho (com ele, só o primeiro trecho de um som longo chegava ao gravador). Devolve o mesmo que a sonda
// da interface e, a cada troca de quadro, o instante ouvido e o quadro (a partir de 0). Mede também o atraso da saída (o relógio do contexto
// menos o instante ouvido), a primeira volta de animação da página e os gestos que ela recebeu. E ainda a menor folga entre o pedido de um som e o instante marcado, e o
// passo do relógio da saída, medido aqui à parte da conta do motor.

/** O carimbo da primeira volta de animação e os gestos (tipo e instante, ms): entra antes do código da página e uma vez só. */
const PAGE_TURNS = `if (!window.__nfGestures) {
    window.__nfGestures = [];
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = (f) => raf.call(window, (t) => {
      window.__nfFirstTurn ??= t;
      f(t);
    });
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => void window.__nfGestures.push(type + ' aos ' + Math.round(performance.now()) + ' ms'), true);
  }`;

export const PAGE_SOUND_PROBE = `(() => {
  ${PAGE_TURNS}
  const placeBlocks = ${placeBlocks.toString()};
  const heardNow = ${heardNow.toString()};
  const differences = [];
  let latency = 0;
  let readingSince = null;
  let slack = Infinity;
  let step = 0;
  let turn = null;
  // A diferença da primeira volta com o som aberto (de cada começo): a dos sons marcados na abertura.
  let openedAt = null;
  let marked = null;
  const begin = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, ...rest) {
    if (this.context instanceof AudioContext) slack = Math.min(slack, (when || 0) - this.context.currentTime);
    return begin.call(this, when, ...rest);
  };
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
          const player = window.CanvasPlayer && window.CanvasPlayer.state();
          const frame = player && player.movieFrame;
          const sound = player && player.sound;
          if (sound && sound.on && sound.since !== openedAt) {
            openedAt = sound.since;
            marked = sound.offset;
          }
          const stamp = context.getOutputTimestamp();
          const now = performance.now();
          const heard = heardNow(stamp, now);
          if (heard !== null) {
            // Nos primeiros 100 ms a leitura erra (a página também espera): não entra em nenhuma das duas medidas.
            readingSince ??= now;
            if (now - readingSince >= 100) {
              latency = Math.max(latency, context.currentTime - heard);
              differences.push(stamp.contextTime - stamp.performanceTime / 1000);
              // O maior salto do relógio entre duas voltas da tela próximas.
              const time = context.currentTime;
              if (turn && now - turn.now <= 20) step = Math.max(step, time - turn.time);
              turn = { now, time };
            }
            if (frame !== undefined && frame !== last) {
              last = frame;
              shown.push([heard, frame]);
            }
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
      if (!recorder) throw new Error('a página não ligou som algum; gestos que ela recebeu: ' + (window.__nfGestures.join(', ') || 'nenhum'));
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
      // O instante do contexto que corresponde à primeira volta, pela diferença mediana entre os dois relógios.
      const difference = differences.sort((a, b) => a - b)[differences.length >> 1];
      const firstTurn = difference === undefined || window.__nfFirstTurn === undefined ? null : window.__nfFirstTurn / 1000 + difference;
      return { rateHz, startTime: first / rateHz, left: base64(left), right: base64(right), lost, shown, latency, difference: difference ?? null, marked, firstTurn, slack: Number.isFinite(slack) ? slack : null, step, gestures: window.__nfGestures };
    },
  };
})()`;

/**
 * Uma abertura do som da página, sem gravador (ele segura o começo do som até o módulo dele carregar, e a saída enche nesse tempo): o instante da
 * primeira tecla e o do nascimento do AudioContext e, desde que ele nasce, uma leitura do relógio da saída por volta da tela, com a diferença que a
 * página tem em vigor. Entra antes do código da página.
 */
export const PAGE_OPENING_LOG = `(() => {
  const log = (window.__nfOpening = { key: null, created: null, turns: [] });
  window.addEventListener('keydown', () => void (log.key ??= performance.now()), true);
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(...args) {
      super(...args);
      log.created ??= performance.now();
      const turn = () => {
        const stamp = this.getOutputTimestamp();
        const now = performance.now();
        const sound = window.CanvasPlayer && window.CanvasPlayer.state().sound;
        const on = sound && sound.on;
        log.turns.push({ now, contextTime: stamp.contextTime || 0, performanceTime: stamp.performanceTime || now, offset: on ? sound.offset : null, since: on ? sound.since : null });
        requestAnimationFrame(turn);
      };
      requestAnimationFrame(turn);
    }
  };
})()`;

/** Conta os AudioContext que a página cria (roda antes do código dela): sem gesto não nasce nenhum. */
export const PAGE_CONTEXT_COUNTER = `(() => {
  ${PAGE_TURNS}
  window.__nfContexts = 0;
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(...args) {
      super(...args);
      window.__nfContexts++;
    }
  };
})()`;
