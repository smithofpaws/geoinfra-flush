// A página escondida que decodifica os vídeos embutidos com o Ruffle: monta o SWF de um vídeo só, pede o quadro pelo ExternalInterface e devolve a
// imagem como ImageBitmap, com 1 pixel de borda repetida em volta. O Ruffle só desenha dentro do requestAnimationFrame: a fila dele é trocada,
// antes de o ruffle.js carregar, por uma que a própria página roda (a de uma janela escondida anda a cerca de 1 quadro por segundo).

import { buildVideoSwf, VIDEO_GOTO } from '../core/videoSwf';
import { videoIndex } from '../core/videoFrames';
import { PLAYERS, type DecodeReply, type DecodeRequest } from './videoDecoderProtocol';

interface RufflePlayerElement extends HTMLElement {
  ruffle(): { load(options: Record<string, unknown>): Promise<void>; callExternalInterface(name: string, ...args: unknown[]): unknown };
}
interface RuffleGlobal {
  newest(): { createPlayer(): RufflePlayerElement };
}

/** Quanto se espera o primeiro quadro de um player novo. */
const OPEN_LIMIT_MS = 4000;

const queue = new Map<number, FrameRequestCallback>();
let nextFrameId = 0;
window.requestAnimationFrame = (callback) => {
  queue.set(++nextFrameId, callback);
  return nextFrameId;
};
window.cancelAnimationFrame = (id) => void queue.delete(id);
// Com a tela a 150% a imagem sairia ampliada.
Object.defineProperty(window, 'devicePixelRatio', { get: () => 1 });

function pump(): void {
  const callbacks = [...queue.values()];
  queue.clear();
  const now = performance.now();
  for (const callback of callbacks) callback(now);
}

/** Cede ao laço de eventos sem o freio do setTimeout numa página escondida. */
const nextTurn = (): Promise<void> =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });

/** O que o Ruffle escreveu desde a última leitura que acusa falha. */
let complaints: string[] = [];
for (const kind of ['error', 'warn', 'log', 'info'] as const) {
  const original = console[kind].bind(console);
  console[kind] = (...args: unknown[]) => {
    const text = args.map(String).join(' ');
    if (/seeking to video frame|panic/i.test(text)) complaints.push(text.slice(0, 300));
    original(...args);
  };
}

const loaded = new Promise<void>((resolve, reject) => {
  const script = document.createElement('script');
  script.src = './ruffle/ruffle.js';
  script.onload = () => resolve();
  script.onerror = () => reject(new Error('ruffle.js não carregou'));
  document.head.appendChild(script);
});

interface Player {
  readonly element: RufflePlayerElement;
  readonly width: number;
  readonly height: number;
  /** O quadro do filme em que parou (a partir de 1). */
  position: number;
  readonly frames: number;
}
const players: (Player | undefined)[] = Array.from({ length: PLAYERS }, () => undefined);
const streams: (Uint8Array | undefined)[] = [];

const probe = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;

const goto = (player: Player, frame: number): number => {
  const got = player.element.ruffle().callExternalInterface(VIDEO_GOTO, frame) as number;
  pump();
  player.position = got;
  return got;
};

const canvasOf = (player: Player): HTMLCanvasElement => player.element.shadowRoot!.querySelector('canvas')!;

async function open(slot: number, stream: Uint8Array): Promise<Player> {
  await loaded;
  players[slot]?.element.remove();
  players[slot] = undefined;
  const { bytes, frames } = buildVideoSwf(stream);
  const { width, height } = videoIndex(stream)!;
  const element = (window as unknown as { RufflePlayer: RuffleGlobal }).RufflePlayer.newest().createPlayer();
  element.style.cssText = `width:${width}px;height:${height}px;display:block`;
  document.body.appendChild(element);
  await element.ruffle().load({ data: bytes, autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false, letterbox: 'off', allowScriptAccess: true, scale: 'noScale', salign: 'TL', quality: 'low', logLevel: 'warn' });
  const player: Player = { element, width, height, position: 0, frames };
  const until = performance.now() + OPEN_LIMIT_MS;
  for (;;) {
    pump();
    await nextTurn();
    if (element.ruffle().callExternalInterface(VIDEO_GOTO, 1) === 1) break;
    if (performance.now() > until) throw new Error('o filme do vídeo não respondeu');
  }
  // Ir ao 2 e voltar obriga o desenho do quadro 1.
  goto(player, 2);
  player.position = 0;
  players[slot] = player;
  return player;
}

/** A imagem que o player mostra, com a borda de 1 pixel repetida; null = leitura vazia. */
function capture(player: Player): ImageBitmap | null {
  const source = canvasOf(player);
  const { width: w, height: h } = player;
  probe.clearRect(0, 0, 1, 1);
  probe.drawImage(source, 0, 0, 1, 1, 0, 0, 1, 1);
  if (probe.getImageData(0, 0, 1, 1).data[3] === 0) return null;
  const out = new OffscreenCanvas(w + 2, h + 2);
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  // O miolo, os quatro lados e os quatro cantos (os de fora repetem a borda).
  const parts: readonly (readonly [number, number, number, number, number, number])[] = [
    [0, 0, w, h, 1, 1],
    [0, 0, w, 1, 1, 0],
    [0, h - 1, w, 1, 1, h + 1],
    [0, 0, 1, h, 0, 1],
    [w - 1, 0, 1, h, w + 1, 1],
    [0, 0, 1, 1, 0, 0],
    [w - 1, 0, 1, 1, w + 1, 0],
    [0, h - 1, 1, 1, 0, h + 1],
    [w - 1, h - 1, 1, 1, w + 1, h + 1],
  ];
  for (const [sx, sy, sw, sh, dx, dy] of parts) ctx.drawImage(source, sx, sy, sw, sh, dx, dy, sw, sh);
  return out.transferToImageBitmap();
}

async function decode(request: DecodeRequest): Promise<ImageBitmap> {
  if (request.stream) streams[request.player] = request.stream;
  let player = players[request.player];
  if (request.stream || !player) player = await open(request.player, streams[request.player]!);
  const target = Math.min(request.frame, player.frames - 1) + 1;
  complaints = [];
  // Pedir de novo o quadro em que está dá imagem vazia: vai a outro e volta.
  if (player.position === target) goto(player, target === 1 ? 2 : 1);
  const got = goto(player, target);
  if (got !== target) throw new Error(`o player parou no quadro ${got} em vez do ${target}`);
  const image = capture(player);
  if (complaints.length) throw new Error(complaints[0]);
  if (!image) throw new Error('leitura sem imagem');
  return image;
}

const reply = (message: DecodeReply, transfer: Transferable[] = []): void => window.parent.postMessage(message, '*', transfer);

/** Um pedido de cada vez, na ordem de chegada. */
let tail: Promise<void> = Promise.resolve();
window.addEventListener('message', (event: MessageEvent<DecodeRequest>) => {
  if (event.source !== window.parent) return;
  const request = event.data;
  tail = tail.then(async () => {
    try {
      const image = await decode(request);
      reply({ type: 'frame', id: request.id, image }, [image]);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const panicked = !!players[request.player]?.element.shadowRoot?.querySelector('#panic') || /panic|unreachable|recursive use/i.test(`${message} ${complaints.join(' ')}`);
      reply({ type: 'failed', id: request.id, panic: panicked, message });
    }
  });
});

reply({ type: 'ready' });
