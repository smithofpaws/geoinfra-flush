// O hospedeiro do decodificador: um iframe escondido com a página do Ruffle (noutro processo, pelo endereço flush-app), que só nasce no primeiro
// pedido. Aqui ficam a fila, a escolha do player e o que fazer quando um quadro falha; a decisão de quais quadros decodificar é do core.

import { decodeRun, pickPlayer } from '../core/videoFrames';
import { PLAYERS, type DecodeReply, type DecodeRequest } from './videoDecoderProtocol';
import type { VideoRequest, VideoSource } from './videoStore';

/** Sem resposta por este tempo, a página é trocada. */
const SILENCE_MS = 5000;
/** A primeira resposta de um player novo inclui carregar o Ruffle. */
const OPENING_MS = 12000;

export interface VideoDecoderEvents {
  /** `image` null = o quadro não se decodifica. A imagem passa a ser de quem recebe. */
  deliver(want: VideoRequest, image: ImageBitmap | null): void;
  /** Um quadro falhou de vez (`frame` a partir de 0); `anyGood` = algum quadro desse vídeo já saiu. */
  failed(name: string, frame: number, anyGood: boolean): void;
  /** O quadro já está guardado (o bloco de quem volta não é capturado de novo). */
  have?(want: VideoRequest): boolean;
}

const pageUrl = (): string => (location.protocol === 'file:' ? 'flush-app://app/videodecoder.html' : new URL('./videodecoder.html', location.href).href);

interface Slot {
  stream: Uint8Array | null;
  position: number;
  use: number;
}

export function createVideoDecoder(events: VideoDecoderEvents): VideoSource & { dispose(): void } {
  let queue: VideoRequest[] = [];
  let frame: HTMLIFrameElement | null = null;
  let ready: Promise<void> = Promise.resolve();
  let settle: ((reply: DecodeReply | null) => void) | null = null;
  let onReady: (() => void) | null = null;
  let running = false;
  let disposed = false;
  let next = 0;
  let clock = 0;
  const slots: Slot[] = [];
  const good = new WeakSet<Uint8Array>();
  /** Depois de um pânico, o quadro e os seguintes do vídeo não são mais tentados. */
  const broken = new WeakMap<Uint8Array, number>();

  const onMessage = (event: MessageEvent<DecodeReply>): void => {
    if (!frame || event.source !== frame.contentWindow) return;
    const reply = event.data;
    if (reply.type === 'ready') onReady?.();
    else if (settle && reply.id === next) settle(reply);
    else if (reply.type === 'frame') reply.image.close();
  };
  const drop = (): void => {
    frame?.remove();
    frame = null;
    slots.length = 0;
    for (let i = 0; i < PLAYERS; i++) slots.push({ stream: null, position: 0, use: 0 });
  };
  drop();

  const page = (): HTMLIFrameElement => {
    if (frame) return frame;
    // O mesmo ouvinte não entra duas vezes.
    window.addEventListener('message', onMessage);
    const el = document.createElement('iframe');
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    el.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    ready = new Promise((resolve) => {
      const timer = setTimeout(resolve, OPENING_MS);
      onReady = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    el.src = pageUrl();
    document.body.appendChild(el);
    frame = el;
    return el;
  };

  const playerOf = (want: VideoRequest): number => pickPlayer(slots.map((s) => ({ video: s.stream, position: s.position, use: s.use })), want.stream, want.frame);

  /** Um pedido à página; null = sem resposta no prazo. */
  async function ask(request: Omit<DecodeRequest, 'id'>): Promise<DecodeReply | null> {
    const el = page();
    await ready;
    if (disposed || el !== frame) return null;
    const id = ++next;
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle?.(null), request.stream ? OPENING_MS : SILENCE_MS);
      settle = (reply) => {
        clearTimeout(timer);
        settle = null;
        resolve(reply);
      };
      // Um envio que lança vale o silêncio: a página é trocada e nenhum pedido fica sem resposta.
      try {
        el.contentWindow!.postMessage({ id, ...request } satisfies DecodeRequest, '*');
      } catch {
        settle?.(null);
      }
    });
  }

  /** Um quadro num player; o pânico e o silêncio trocam a página e tentam mais uma vez. */
  async function decode(want: VideoRequest): Promise<void> {
    const { stream, name } = want;
    const limit = broken.get(stream);
    if (limit !== undefined && want.frame >= limit) return events.deliver(want, null);
    let panicked = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = playerOf(want);
      const slot = slots[at]!;
      const fresh = slot.stream !== stream;
      slot.stream = stream;
      slot.use = ++clock;
      const reply = await ask({ player: at, frame: want.frame, ...(fresh ? { stream } : {}) });
      if (disposed) {
        if (reply?.type === 'frame') reply.image.close();
        return;
      }
      if (reply?.type === 'frame') {
        slot.position = want.frame + 1;
        good.add(stream);
        return events.deliver(want, reply.image);
      }
      slot.position = 0;
      panicked = !reply || (reply.type === 'failed' && reply.panic);
      if (!panicked) break;
      drop();
    }
    if (panicked) broken.set(stream, want.frame);
    events.deliver(want, null);
    events.failed(name, want.frame, good.has(stream));
  }

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    try {
      while (queue.length && !disposed) {
        const want = queue.shift()!;
        const have = (f: number): boolean => events.have?.({ ...want, frame: f }) ?? false;
        if (have(want.frame)) continue;
        const slot = slots[playerOf(want)]!;
        const span = decodeRun(slot.stream === want.stream ? slot.position : 0, want.frame, have);
        // Também no meio do bloco o que já se tem não é capturado de novo.
        for (let f = span.from; f <= span.to && !disposed; f++) if (f === span.to || !have(f)) await decode({ ...want, frame: f });
      }
    } finally {
      running = false;
    }
  }

  return {
    want(list) {
      queue = [...list];
      void run();
    },
    dispose() {
      disposed = true;
      queue = [];
      settle?.(null);
      if (frame) window.removeEventListener('message', onMessage);
      drop();
    },
  };
}
